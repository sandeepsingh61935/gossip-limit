import type { Decision, NodeId, UserId } from "./types.js";

/**
 * Narrow admit seam for comparative analysis.
 * Gossip and central both answer tryAllow; failure modes differ.
 */
export type LimiterKind = "gossip" | "central";

export interface Limiter {
  readonly kind: LimiterKind;
  /** Attempt one admit. `nodeId` is the edge that received the request. */
  tryAllow(nodeId: NodeId, userId: UserId): Decision;
  /** Telemetry: admits granted (not used inside allow logic for either mode). */
  getAllowedTotal(): number;
}
