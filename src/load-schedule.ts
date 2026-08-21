import type { NodeId, UserId } from "./types.js";
import { LoadBalancer, type LbPolicy } from "./load-balancer.js";

/** One admit attempt shared by both limiters for fair compare. */
export interface LoadEvent {
  /** Monotonic index / logical time. */
  t: number;
  userId: UserId;
  nodeId: NodeId;
}

export interface ScheduleOptions {
  nodes: NodeId[];
  requests: number;
  /** Single user for SPEC-style demos. */
  userId?: UserId;
  /** multi = u1..uN rotating */
  users?: UserId[];
  /** rr | random | sticky — via LoadBalancer */
  route?: LbPolicy;
  seed?: number;
  loadBalancer?: LoadBalancer;
  /**
   * Hot-key mix: fraction of traffic to hotUser (rest uniform over users).
   * e.g. 0.8 → 80% uHot. Ignored if unset.
   */
  hotKeyFraction?: number;
  hotUser?: UserId;
}

/** Deterministic shared event list — identical inputs to gossip and central. */
export function buildLoadSchedule(opts: ScheduleOptions): LoadEvent[] {
  const nodes = opts.nodes;
  if (!nodes.length) throw new Error("nodes required");
  const users = opts.users?.length
    ? opts.users
    : [opts.userId ?? "u1"];
  const lb =
    opts.loadBalancer ??
    new LoadBalancer({
      nodes,
      policy: opts.route ?? "rr",
      seed: opts.seed ?? 0x90551b,
    });
  const hotFrac = opts.hotKeyFraction;
  const hotUser = opts.hotUser ?? "uHot";
  // deterministic hot pick without extra RNG: index-based
  const events: LoadEvent[] = [];
  for (let t = 0; t < opts.requests; t++) {
    let userId: UserId;
    if (hotFrac != null && hotFrac > 0) {
      // first floor(hotFrac*100) of every 100 indices → hot
      const bucket = t % 100;
      if (bucket < Math.round(hotFrac * 100)) userId = hotUser;
      else userId = users[t % users.length]!;
    } else {
      userId = users[t % users.length]!;
    }
    const { nodeId } = lb.pick(userId, nodes);
    events.push({ t, userId, nodeId });
  }
  return events;
}
