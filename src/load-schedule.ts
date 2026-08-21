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
  const events: LoadEvent[] = [];
  for (let t = 0; t < opts.requests; t++) {
    const userId = users[t % users.length]!;
    const { nodeId } = lb.pick(userId, nodes);
    events.push({ t, userId, nodeId });
  }
  return events;
}
