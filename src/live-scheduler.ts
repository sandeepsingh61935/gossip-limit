import type { NodeId, UserId } from "./types.js";
import { createRng, type Rng } from "./types.js";
import type { LoadEvent } from "./load-schedule.js";
import { LoadBalancer, type LbPolicy } from "./load-balancer.js";

const COOL_BASE = 400;
const COOL_CAP = 2500;
const COOL_MULT = 2;
const MAX_USERS = 12;
const JOIN_MEAN_MS = 1600;
const LEAVE_MEAN_MS = 12000;

export type UserLimitStatus =
  | "ok"
  | "near"
  | "at_limit"
  | "cool"
  | "blocked_store";

export interface LiveClient {
  id: string;
  userId: UserId;
  stickySalt: number;
  rateMs: number;
  nextFireAt: number;
  leaveAt: number;
  coolUntil: number;
  backoffMs: number;
  slot: number;
  /** Monotonic join order for table ascend. */
  joinSeq: number;
}

export interface LiveSchedulerOptions {
  nodes: NodeId[];
  seed?: number;
  maxUsers?: number;
  /** @deprecated use lbPolicy — forwarded to LoadBalancer */
  route?: LbPolicy;
  lbPolicy?: LbPolicy;
  loadBalancer?: LoadBalancer;
}

function expMs(mean: number, rng: Rng): number {
  return -mean * Math.log(Math.max(1e-9, rng()));
}

/**
 * Multi-user churn + jittered request schedule.
 * One stream of LoadEvents for fair gossip vs central compare.
 */
export class LiveScheduler {
  readonly nodes: NodeId[];
  readonly maxUsers: number;
  readonly lb: LoadBalancer;
  private seed: number;
  private rng: Rng;
  private seq = 0;
  private t = 0;
  private nextJoinAt = 0;
  clients = new Map<UserId, LiveClient>();

  constructor(opts: LiveSchedulerOptions) {
    this.nodes = opts.nodes;
    this.maxUsers = opts.maxUsers ?? MAX_USERS;
    this.seed = opts.seed ?? 0xa11ce;
    this.rng = createRng(this.seed);
    this.lb =
      opts.loadBalancer ??
      new LoadBalancer({
        nodes: opts.nodes,
        policy: opts.lbPolicy ?? opts.route ?? "random",
        seed: this.seed ^ 0x1b00,
      });
  }

  get route(): LbPolicy {
    return this.lb.getPolicy();
  }

  reset(now = Date.now()): void {
    this.seq = 0;
    this.t = 0;
    this.clients.clear();
    this.rng = createRng((this.seed ^ (now & 0xffff)) >>> 0);
    this.lb.resetStats();
    this.nextJoinAt = now + 100;
    for (let i = 0; i < 3; i++) this.join(now);
  }

  private join(now: number): LiveClient | null {
    if (this.clients.size >= this.maxUsers) return null;
    this.seq += 1;
    const userId = `u${this.seq}`;
    const used = new Set([...this.clients.values()].map((c) => c.slot));
    let slot = 0;
    while (used.has(slot) && slot < this.maxUsers) slot++;
    const c: LiveClient = {
      id: `c${this.seq}`,
      userId,
      stickySalt: (this.seq * 17 + 3) | 0,
      rateMs: 180 + this.rng() * 620,
      nextFireAt: now + this.rng() * 900,
      leaveAt: now + expMs(LEAVE_MEAN_MS, this.rng),
      coolUntil: 0,
      backoffMs: COOL_BASE,
      slot,
      joinSeq: this.seq,
    };
    this.clients.set(userId, c);
    return c;
  }

  stepChurn(now: number): { joined: UserId[]; left: UserId[] } {
    const left: UserId[] = [];
    for (const [uid, c] of [...this.clients.entries()]) {
      if (now >= c.leaveAt) {
        this.clients.delete(uid);
        left.push(uid);
      }
    }
    const joined: UserId[] = [];
    while (now >= this.nextJoinAt) {
      const c = this.join(now);
      if (c) joined.push(c.userId);
      this.nextJoinAt = now + expMs(JOIN_MEAN_MS, this.rng);
    }
    return { joined, left };
  }

  /** Route via LoadBalancer (shared entry for gossip edges + central/Redis path). */
  pickNode(client: LiveClient, liveNodes: NodeId[]): NodeId {
    return this.lb.pick(client.userId, liveNodes.length ? liveNodes : this.nodes)
      .nodeId;
  }

  /**
   * Next ready request, or null if everyone cooling / not due.
   * Picks uniformly at random among ready clients (not arrival-order).
   */
  pollRequest(now: number, liveNodes: NodeId[]): LoadEvent | null {
    const batch = this.pollRequests(now, liveNodes, 1);
    return batch[0] ?? null;
  }

  /** Up to `maxN` concurrent ready clients in one scheduler poll. */
  pollRequests(now: number, liveNodes: NodeId[], maxN = 4): LoadEvent[] {
    this.stepChurn(now);
    const ready = [...this.clients.values()].filter(
      (c) => c.coolUntil <= now && c.nextFireAt <= now,
    );
    if (!ready.length) return [];
    // Fisher–Yates shuffle — avoid sorted sequential user order
    for (let i = ready.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [ready[i], ready[j]] = [ready[j]!, ready[i]!];
    }
    const n = Math.min(maxN, ready.length);
    const out: LoadEvent[] = [];
    for (let i = 0; i < n; i++) {
      const client = ready[i]!;
      const nodeId = this.pickNode(client, liveNodes);
      this.t += 1;
      // heavy jitter so next fires don't re-align into a marching line
      client.nextFireAt = now + client.rateMs * (0.25 + this.rng() * 1.75);
      out.push({ t: this.t, userId: client.userId, nodeId });
    }
    return out;
  }

  onDecision(userId: UserId, allowed: boolean, now: number): void {
    const c = this.clients.get(userId);
    if (!c) return;
    if (allowed) {
      c.coolUntil = 0;
      c.backoffMs = COOL_BASE;
    } else {
      c.coolUntil = now + c.backoffMs;
      c.backoffMs = Math.min(COOL_CAP, c.backoffMs * COOL_MULT);
      c.nextFireAt = c.coolUntil + this.rng() * 80;
    }
  }

  listClients(): LiveClient[] {
    return [...this.clients.values()].sort((a, b) => a.joinSeq - b.joinSeq);
  }
}
