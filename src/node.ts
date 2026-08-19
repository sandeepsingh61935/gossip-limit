import type {
  Decision,
  GossipMessage,
  NodeId,
  PeerSnapshot,
  UserId,
  WindowId,
} from "./types.js";
import { cloneCounts, mapToRecord } from "./types.js";

export interface NodeOptions {
  id: NodeId;
  limit: number;
  ttlTicks: number;
  /** Optional side effect after a committed allow — never read for decisions. */
  onAllow?: () => void;
}

/**
 * Deep domain module: window, local counts, peerViews, estimate, allow, ingest.
 * No shared package-level counters; no oracle reads.
 */
export class Node {
  readonly id: NodeId;
  private readonly limit: number;
  private readonly ttlTicks: number;
  private readonly onAllow?: () => void;

  private windowStart: WindowId = 0;
  private currentTick = 0;
  private local = new Map<UserId, number>();
  private peerViews = new Map<NodeId, PeerSnapshot>();

  constructor(opts: NodeOptions) {
    this.id = opts.id;
    this.limit = opts.limit;
    this.ttlTicks = opts.ttlTicks;
    this.onAllow = opts.onAllow;
  }

  onTick(tick: number): void {
    this.currentTick = tick;
  }

  /** Logical window rollover — clears local and drops other-window views. */
  rollover(nextWindow: WindowId = this.windowStart + 1): void {
    this.windowStart = nextWindow;
    this.local.clear();
    for (const [from, snap] of this.peerViews) {
      if (snap.windowStart !== this.windowStart) this.peerViews.delete(from);
    }
  }

  tryAllow(userId: UserId): Decision {
    const estimate = this.estimate(userId);
    const local = this.local.get(userId) ?? 0;
    if (estimate < this.limit) {
      const next = local + 1;
      this.local.set(userId, next);
      this.onAllow?.();
      return {
        allowed: true,
        estimate, // decision-time estimate (pre-increment)
        local: next,
        limit: this.limit,
      };
    }
    return {
      allowed: false,
      estimate,
      local,
      limit: this.limit,
    };
  }

  /**
   * estimate = local[U] + sum(fresh peer snapshots' counts for U)
   * Fresh: same window AND age < ttlTicks (TTL=3 ⇒ excluded after 3 ticks).
   */
  estimate(userId: UserId): number {
    let total = this.local.get(userId) ?? 0;
    for (const snap of this.peerViews.values()) {
      if (!this.isFresh(snap)) continue;
      total += snap.counts.get(userId) ?? 0;
    }
    return total;
  }

  isFresh(snap: PeerSnapshot): boolean {
    if (snap.windowStart !== this.windowStart) return false;
    const age = this.currentTick - snap.receivedTick;
    return age < this.ttlTicks;
  }

  gossipOutbound(): GossipMessage {
    return {
      from: this.id,
      windowStart: this.windowStart,
      counts: cloneCounts(this.local),
    };
  }

  ingest(msg: GossipMessage, atTick: number): void {
    if (msg.from === this.id) return;
    // Store/replace; estimate path ignores wrong-window snapshots.
    this.peerViews.set(msg.from, {
      from: msg.from,
      windowStart: msg.windowStart,
      counts: cloneCounts(msg.counts),
      receivedTick: atTick,
    });
  }

  snapshotLocal(): Map<UserId, number> {
    return cloneCounts(this.local);
  }

  getLocal(userId: UserId): number {
    return this.local.get(userId) ?? 0;
  }

  getWindowStart(): WindowId {
    return this.windowStart;
  }

  getCurrentTick(): number {
    return this.currentTick;
  }

  getPeerView(from: NodeId): PeerSnapshot | undefined {
    return this.peerViews.get(from);
  }

  status(): {
    id: NodeId;
    windowStart: WindowId;
    currentTick: number;
    local: Record<UserId, number>;
    peerViews: Record<
      NodeId,
      {
        windowStart: WindowId;
        receivedTick: number;
        ageTicks: number;
        fresh: boolean;
        counts: Record<UserId, number>;
      }
    >;
  } {
    const peerViews: Record<
      string,
      {
        windowStart: WindowId;
        receivedTick: number;
        ageTicks: number;
        fresh: boolean;
        counts: Record<UserId, number>;
      }
    > = {};
    for (const [from, snap] of this.peerViews) {
      peerViews[from] = {
        windowStart: snap.windowStart,
        receivedTick: snap.receivedTick,
        ageTicks: this.currentTick - snap.receivedTick,
        fresh: this.isFresh(snap),
        counts: mapToRecord(snap.counts),
      };
    }
    return {
      id: this.id,
      windowStart: this.windowStart,
      currentTick: this.currentTick,
      local: mapToRecord(this.local),
      peerViews,
    };
  }
}
