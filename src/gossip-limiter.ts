import type { Cluster } from "./cluster.js";
import type { Limiter } from "./limiter.js";
import type { Decision, NodeId, UserId } from "./types.js";

/**
 * Adapter: existing gossip Cluster behind the Limiter seam.
 * Partition / kill / tick remain on Cluster — not on Limiter.
 */
export class GossipLimiter implements Limiter {
  readonly kind = "gossip" as const;

  constructor(private readonly cluster: Cluster) {}

  tryAllow(nodeId: NodeId, userId: UserId): Decision {
    return this.cluster.request(nodeId, userId);
  }

  getAllowedTotal(): number {
    return this.cluster.getOracleAllowedTotal();
  }

  getCluster(): Cluster {
    return this.cluster;
  }
}
