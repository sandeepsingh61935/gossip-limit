import type { Decision, NodeId, UserId } from "./types.js";

/**
 * Narrow admit seam for comparative analysis.
 * Implementations may be sync or async — callers should always await.
 */
export type LimiterKind = "gossip" | "central";

export interface Limiter {
  readonly kind: LimiterKind;
  tryAllow(nodeId: NodeId, userId: UserId): Decision | Promise<Decision>;
  getAllowedTotal(): number;
}
