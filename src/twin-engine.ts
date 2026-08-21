import { Cluster } from "./cluster.js";
import { CentralLimiter } from "./central.js";
import { GossipLimiter } from "./gossip-limiter.js";
import type { CounterStore } from "./store.js";
import { MemoryCounterStore } from "./memory-store.js";
import { buildLoadSchedule, type LoadEvent } from "./load-schedule.js";
import { PathStats, overshootSum } from "./metrics.js";
import type { Decision, NodeId } from "./types.js";

export interface TwinConfig {
  nodes?: NodeId[];
  limit?: number;
  requests?: number;
  seed?: number;
  store?: CounterStore;
  /** Isolate this node on gossip side only. */
  gossipIsolate?: NodeId | null;
  /** After this event index, mark store down (central only). */
  storeDownAt?: number | null;
  /** After this event index, kill node on gossip side. */
  gossipKillAt?: number | null;
  gossipKillId?: NodeId;
  tickEachRequest?: boolean;
}

export interface TwinStepResult {
  event: LoadEvent;
  gossip: Decision;
  central: Decision;
  gossipAllowedTotal: number;
  centralAllowedTotal: number;
  gossipMs?: number;
  centralMs?: number;
}

export interface TwinRunSummary {
  backend: "memory" | "redis";
  limit: number;
  events: number;
  gossipAllowed: number;
  centralAllowed: number;
  /** Per-user Σ max(0, a_u − L) — not totalAllows − L */
  gossipOvershoot: number;
  centralOvershoot: number;
  gossipOvershootMax: number;
  centralOvershootMax: number;
  steps: TwinStepResult[];
  gossipAllowsByUser: Record<string, number>;
  centralAllowsByUser: Record<string, number>;
}

/**
 * Server-side fair compare: one LoadEvent stream → both limiters.
 */
export class TwinEngine {
  readonly nodes: NodeId[];
  readonly limit: number;
  readonly cluster: Cluster;
  readonly gossip: GossipLimiter;
  readonly central: CentralLimiter;
  readonly store: CounterStore;
  private events: LoadEvent[] = [];
  private cursor = 0;
  private tickEach: boolean;
  readonly gossipStats = new PathStats();
  readonly centralStats = new PathStats();

  constructor(cfg: TwinConfig = {}) {
    this.nodes = cfg.nodes ?? ["n1", "n2", "n3"];
    this.limit = cfg.limit ?? 10;
    this.store = cfg.store ?? new MemoryCounterStore();
    this.cluster = Cluster.init({
      nodes: [...this.nodes],
      limit: this.limit,
      gossipFanout: 2,
      ttlTicks: 3,
      seed: cfg.seed ?? 0x90551b,
    });
    this.gossip = new GossipLimiter(this.cluster);
    this.central = new CentralLimiter({
      limit: this.limit,
      store: this.store,
      failureMode: "fail-closed",
    });
    this.tickEach = cfg.tickEachRequest ?? true;
    if (cfg.gossipIsolate) this.cluster.partition(cfg.gossipIsolate);
  }

  loadSchedule(requests = 30, seed = 0x90551b): LoadEvent[] {
    this.events = buildLoadSchedule({
      nodes: this.nodes,
      requests,
      userId: "u1",
      route: "rr",
      seed,
    });
    this.cursor = 0;
    this.gossipStats.reset();
    this.centralStats.reset();
    this.cluster.resetGossipMsgCount();
    return this.events;
  }

  setEvents(events: LoadEvent[]): void {
    this.events = events;
    this.cursor = 0;
    this.gossipStats.reset();
    this.centralStats.reset();
    this.cluster.resetGossipMsgCount();
  }

  remaining(): number {
    return Math.max(0, this.events.length - this.cursor);
  }

  async step(opts?: {
    storeDownAt?: number | null;
    gossipKillAt?: number | null;
    gossipKillId?: NodeId;
  }): Promise<TwinStepResult | null> {
    return this.stepTimed(opts);
  }

  /** Step with per-path latency samples + PathStats. */
  async stepTimed(opts?: {
    storeDownAt?: number | null;
    gossipKillAt?: number | null;
    gossipKillId?: NodeId;
  }): Promise<TwinStepResult | null> {
    if (this.cursor >= this.events.length) return null;
    const event = this.events[this.cursor]!;
    const i = this.cursor;

    if (opts?.storeDownAt != null && i === opts.storeDownAt) {
      this.store.setUp(false);
    }
    if (
      opts?.gossipKillAt != null &&
      i === opts.gossipKillAt &&
      opts.gossipKillId
    ) {
      if (this.cluster.getNode(opts.gossipKillId)) {
        this.cluster.kill(opts.gossipKillId);
      }
    }

    let gNode = event.nodeId;
    if (!this.cluster.getNode(gNode)) {
      const live = this.cluster.status().liveNodes;
      if (!live.length) {
        this.cursor++;
        return null;
      }
      gNode = live[i % live.length]!;
    }

    const tg0 = performance.now();
    const gossip = await Promise.resolve(
      this.gossip.tryAllow(gNode, event.userId),
    );
    const gossipMs = performance.now() - tg0;

    const tc0 = performance.now();
    const central = await this.central.tryAllow(gNode, event.userId);
    const centralMs = performance.now() - tc0;

    if (this.tickEach) this.cluster.tick();

    this.gossipStats.record(event.userId, gossip.allowed, gossipMs);
    this.centralStats.record(event.userId, central.allowed, centralMs);

    this.cursor++;
    return {
      event: { ...event, nodeId: gNode },
      gossip,
      central,
      gossipAllowedTotal: this.gossip.getAllowedTotal(),
      centralAllowedTotal: this.central.getAllowedTotal(),
      gossipMs,
      centralMs,
    };
  }

  async runAll(cfg: TwinConfig = {}): Promise<TwinRunSummary> {
    if (!this.events.length) {
      this.loadSchedule(cfg.requests ?? 30, cfg.seed ?? 0x90551b);
    }
    const steps: TwinStepResult[] = [];
    while (this.remaining() > 0) {
      const s = await this.step({
        storeDownAt: cfg.storeDownAt,
        gossipKillAt: cfg.gossipKillAt,
        gossipKillId: cfg.gossipKillId ?? "n2",
      });
      if (s) steps.push(s);
    }
    const g = this.gossipStats.summary(this.limit);
    const c = this.centralStats.summary(this.limit);
    return {
      backend: this.store.backend,
      limit: this.limit,
      events: steps.length,
      gossipAllowed: g.allowed,
      centralAllowed: c.allowed,
      gossipOvershoot: g.overshootSum,
      centralOvershoot: c.overshootSum,
      gossipOvershootMax: g.overshootMax,
      centralOvershootMax: c.overshootMax,
      steps,
      gossipAllowsByUser: g.allowsByUser,
      centralAllowsByUser: c.allowsByUser,
    };
  }

  /** Live path: record one external twin step into stats. */
  recordLive(
    userId: string,
    gossip: Decision,
    central: Decision,
    gossipMs: number,
    centralMs: number,
  ): void {
    this.gossipStats.record(userId, gossip.allowed, gossipMs);
    this.centralStats.record(userId, central.allowed, centralMs);
  }

  async snapshot() {
    const g = this.gossipStats.summary(this.limit);
    const c = this.centralStats.summary(this.limit);
    return {
      backend: this.store.backend,
      storeUp: this.store.isUp(),
      limit: this.limit,
      gossip: {
        allowed: this.gossip.getAllowedTotal(),
        status: this.cluster.status(),
        overshootSum: g.overshootSum,
        overshootMax: g.overshootMax,
        overshootP95: g.overshootP95,
        denied: g.denied,
        allowsByUser: g.allowsByUser,
        latencyP50Ms: g.latencyP50Ms,
        latencyP99Ms: g.latencyP99Ms,
        gossipMsgs: this.cluster.getGossipMsgCount(),
      },
      central: {
        allowed: this.central.getAllowedTotal(),
        counts: await this.store.snapshot(),
        overshootSum: c.overshootSum,
        overshootMax: c.overshootMax,
        overshootP95: c.overshootP95,
        denied: c.denied,
        allowsByUser: c.allowsByUser,
        latencyP50Ms: c.latencyP50Ms,
        latencyP99Ms: c.latencyP99Ms,
      },
      cursor: this.cursor,
      remaining: this.remaining(),
    };
  }
}

export { overshootSum };
