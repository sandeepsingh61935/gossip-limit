import { TwinEngine } from "./twin-engine.js";
import { LiveScheduler, type UserLimitStatus } from "./live-scheduler.js";
import type { CounterStore } from "./store.js";
import { MemoryCounterStore } from "./memory-store.js";
import type { Decision, NodeId, UserId } from "./types.js";

export interface RateBucket {
  t: number;
  kind: "req" | "gAllow" | "gDeny" | "cAllow" | "cDeny" | "gsp";
}

export interface UserRow {
  userId: UserId;
  clientId: string;
  slot: number;
  joinSeq: number;
  justJoined?: boolean;
  count: number;
  limit: number;
  remaining: number;
  ratio: number;
  status: UserLimitStatus;
  gossipStatus: UserLimitStatus;
  gossipMaxEst: number;
  gossipSumLocal: number;
  gossipRemaining: number;
  gossipRatio: number;
  /** Run overshoot (admit tallies) */
  gossipOver: number;
  centralOver: number;
  gossipAllows: number;
  centralAllows: number;
  coolMs: number;
  gossipLocals: Record<NodeId, number>;
  gossipEstimates: Record<NodeId, number>;
}

export interface LiveStepResult {
  event: { t: number; userId: UserId; nodeId: NodeId };
  gossip: Decision;
  central: Decision;
  churn: { joined: UserId[]; left: UserId[] };
  lb?: { policy: string; total: number; perNode: Record<string, number> };
}

/**
 * Live multi-user world: shared scheduler → TwinEngine (gossip + central).
 */
export class LiveWorld {
  engine: TwinEngine;
  readonly scheduler: LiveScheduler;
  readonly store: CounterStore;
  private readonly limitVal: number;
  private readonly seed: number;
  private buckets: RateBucket[] = [];
  private running = false;

  constructor(opts?: { store?: CounterStore; limit?: number; seed?: number }) {
    this.store = opts?.store ?? new MemoryCounterStore();
    this.limitVal = opts?.limit ?? 10;
    this.seed = opts?.seed ?? 0x90551b;
    this.engine = new TwinEngine({
      store: this.store,
      limit: this.limitVal,
      seed: this.seed,
      tickEachRequest: true,
    });
    this.scheduler = new LiveScheduler({
      nodes: [...this.engine.nodes],
      seed: this.seed ^ 0x1111,
      route: "random",
    });
    this.scheduler.reset(Date.now());
  }

  get limit(): number {
    return this.limitVal;
  }

  get backend(): "memory" | "redis" {
    return this.store.backend;
  }

  isRunning(): boolean {
    return this.running;
  }

  setRunning(v: boolean): void {
    this.running = v;
  }

  async reset(isolate?: string | null): Promise<void> {
    await this.store.reset();
    this.store.setUp(true);
    this.engine = new TwinEngine({
      store: this.store,
      limit: this.limitVal,
      seed: this.seed,
      tickEachRequest: true,
      gossipIsolate: isolate ?? null,
    });
    this.scheduler.reset(Date.now());
    this.buckets = [];
    this.running = false;
  }

  private hit(kind: RateBucket["kind"]): void {
    this.buckets.push({ t: Date.now(), kind });
    const cut = Date.now() - 1200;
    while (this.buckets.length && this.buckets[0]!.t < cut) this.buckets.shift();
  }

  rate(kind: RateBucket["kind"]): number {
    const cut = Date.now() - 1000;
    return this.buckets.filter((b) => b.t >= cut && b.kind === kind).length;
  }

  async liveTick(now = Date.now()): Promise<LiveStepResult | null> {
    const steps = await this.liveTicks(now, 1);
    return steps[0] ?? null;
  }

  /** Process up to maxEvents ready clients (random order) in one wall-clock beat. */
  async liveTicks(now = Date.now(), maxEvents = 3): Promise<LiveStepResult[]> {
    const churn = this.scheduler.stepChurn(now);
    const live = this.engine.cluster.status().liveNodes;
    const events = this.scheduler.pollRequests(now, live, maxEvents);
    if (!events.length) return [];

    const out: LiveStepResult[] = [];
    for (const event of events) {
      this.hit("req");

      let gNode = event.nodeId;
      if (!this.engine.cluster.getNode(gNode)) {
        if (!live.length) break;
        gNode = live[Math.floor(Math.random() * live.length)]!;
      }

      // Same LB-chosen edge for both paths (fair compare).
      // Gossip: admit on that node via estimate.
      // Central: edge is entry only — quota is Redis/atomic store.
      const edgeId = gNode;
      const tg0 = performance.now();
      const gossip = await Promise.resolve(
        this.engine.gossip.tryAllow(edgeId, event.userId),
      );
      const gMs = performance.now() - tg0;
      const tc0 = performance.now();
      const central = await this.engine.central.tryAllow(edgeId, event.userId);
      const cMs = performance.now() - tc0;
      this.engine.recordLive(event.userId, gossip, central, gMs, cMs);

      if (gossip.allowed) this.hit("gAllow");
      else this.hit("gDeny");
      if (central.allowed) this.hit("cAllow");
      else this.hit("cDeny");

      // cool-off if *either* path denies (user backs off on limit pressure)
      this.scheduler.onDecision(
        event.userId,
        gossip.allowed && central.allowed,
        now,
      );

      out.push({
        event: { ...event, nodeId: edgeId },
        gossip,
        central,
        churn,
        lb: this.scheduler.lb.stats(),
      });
    }
    // one gossip round after the burst
    this.engine.cluster.tick();
    this.hit("gsp");
    return out;
  }

  private userStatus(
    _userId: UserId,
    count: number,
    coolUntil: number,
    now: number,
  ): UserLimitStatus {
    if (!this.store.isUp()) return "blocked_store";
    if (coolUntil > now) return "cool";
    if (count >= this.limit) return "at_limit";
    if (count / this.limit >= 0.8) return "near";
    return "ok";
  }

  async snapshot() {
    const now = Date.now();
    const engSnap = await this.engine.snapshot();
    const counts = engSnap.central.counts;
    const clients = this.scheduler.listClients();
    const users: UserRow[] = [];

    const gAllows = engSnap.gossip.allowsByUser ?? {};
    const cAllows = engSnap.central.allowsByUser ?? {};

    for (const c of clients) {
      const count = counts[c.userId] ?? 0;
      const gossipLocals: Record<string, number> = {};
      const gossipEstimates: Record<string, number> = {};
      let maxEst = 0;
      let sumLocal = 0;
      for (const n of engSnap.gossip.status.nodes) {
        const node = this.engine.cluster.getNode(n.id);
        const loc = n.local[c.userId] ?? 0;
        gossipLocals[n.id] = loc;
        sumLocal += loc;
        const est = node
          ? node.estimate(c.userId)
          : (() => {
              let e = loc;
              for (const pv of Object.values(n.peerViews)) {
                if (pv.fresh) e += pv.counts[c.userId] ?? 0;
              }
              return e;
            })();
        gossipEstimates[n.id] = est;
        if (est > maxEst) maxEst = est;
      }
      const centralStatus = this.userStatus(c.userId, count, c.coolUntil, now);
      let gossipStatus: UserLimitStatus = "ok";
      if (c.coolUntil > now) gossipStatus = "cool";
      else if (maxEst >= this.limit) gossipStatus = "at_limit";
      else if (maxEst / this.limit >= 0.8) gossipStatus = "near";

      const gA = gAllows[c.userId] ?? 0;
      const cA = cAllows[c.userId] ?? 0;

      users.push({
        userId: c.userId,
        clientId: c.id,
        slot: c.slot,
        joinSeq: c.joinSeq,
        count,
        limit: this.limit,
        remaining: Math.max(0, this.limit - count),
        ratio: count / this.limit,
        status: centralStatus,
        gossipStatus,
        gossipMaxEst: maxEst,
        gossipSumLocal: sumLocal,
        gossipRemaining: Math.max(0, this.limit - maxEst),
        gossipRatio: maxEst / this.limit,
        gossipOver: Math.max(0, gA - this.limit),
        centralOver: Math.max(0, cA - this.limit),
        gossipAllows: gA,
        centralAllows: cA,
        coolMs: Math.max(0, c.coolUntil - now),
        gossipLocals,
        gossipEstimates,
      });
    }

    // join-order only — live clients (ascend); no departed ghosts
    users.sort((a, b) => a.joinSeq - b.joinSeq);

    const gOs = engSnap.gossip.overshootSum ?? 0;
    const cOs = engSnap.central.overshootSum ?? 0;
    // window ≈ current store / estimate fill excess (same window model)
    let winG = 0;
    let winC = 0;
    for (const u of users) {
      winG += Math.max(0, u.gossipMaxEst - this.limit);
      winC += Math.max(0, u.count - this.limit);
    }

    return {
      ...engSnap,
      live: true,
      running: this.running,
      lb: this.scheduler.lb.stats(),
      users,
      rates: {
        reqPerSec: this.rate("req"),
        gossipAllowPerSec: this.rate("gAllow"),
        gossipDenyPerSec: this.rate("gDeny"),
        centralAllowPerSec: this.rate("cAllow"),
        centralDenyPerSec: this.rate("cDeny"),
        gossipPerSec: this.rate("gsp"),
      },
      overshoot: {
        run: { gossip: gOs, central: cOs, delta: gOs - cOs },
        window: { gossip: winG, central: winC, delta: winG - winC },
        gossipMax: engSnap.gossip.overshootMax ?? 0,
        centralMax: engSnap.central.overshootMax ?? 0,
        gossipP95: engSnap.gossip.overshootP95 ?? 0,
        centralP95: engSnap.central.overshootP95 ?? 0,
      },
      cost: {
        gossipMsgs: engSnap.gossip.gossipMsgs ?? 0,
        storeOps: undefined as number | undefined,
      },
      delta: {
        allowed:
          (engSnap.gossip.allowed ?? 0) - (engSnap.central.allowed ?? 0),
        overshoot: gOs - cOs,
      },
      disclaimer:
        "Identical synthetic load · in-process sim · not prod RTT/cost",
    };
  }
}
