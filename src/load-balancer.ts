import type { NodeId, UserId } from "./types.js";
import { createRng, type Rng } from "./types.js";

export type LbPolicy = "rr" | "random" | "sticky";

export interface LoadBalancerOptions {
  nodes: NodeId[];
  policy?: LbPolicy;
  seed?: number;
}

export interface LbPick {
  nodeId: NodeId;
  policy: LbPolicy;
  /** Stable sticky bucket when policy=sticky */
  bucket?: number;
}

/**
 * Edge load balancer — routes clients to a gateway node.
 * Does NOT hold quota state. Central path: LB → edge → Redis counter.
 * Gossip path: LB → edge → local+peer estimate.
 */
export class LoadBalancer {
  private nodes: NodeId[];
  private policy: LbPolicy;
  private rng: Rng;
  private rr = 0;
  /** Observability: how many times each node was chosen. */
  private picks = new Map<NodeId, number>();
  private totalPicks = 0;

  constructor(opts: LoadBalancerOptions) {
    if (!opts.nodes.length) throw new Error("LoadBalancer requires nodes");
    this.nodes = [...opts.nodes];
    this.policy = opts.policy ?? "random";
    this.rng = createRng(opts.seed ?? 0xba1a);
    for (const id of this.nodes) this.picks.set(id, 0);
  }

  setPolicy(policy: LbPolicy): void {
    this.policy = policy;
  }

  getPolicy(): LbPolicy {
    return this.policy;
  }

  setNodes(nodes: NodeId[]): void {
    this.nodes = [...nodes];
    for (const id of nodes) {
      if (!this.picks.has(id)) this.picks.set(id, 0);
    }
  }

  /**
   * Choose an edge among live nodes.
   * @param userId used for sticky affinity
   * @param liveNodes current healthy/routable gateways (gossip may shrink this)
   */
  pick(userId: UserId, liveNodes?: NodeId[]): LbPick {
    const pool =
      liveNodes && liveNodes.length
        ? liveNodes.filter((id) => this.nodes.includes(id) || true)
        : this.nodes;
    const nodes = pool.length ? pool : this.nodes;
    let nodeId: NodeId;
    let bucket: number | undefined;

    if (this.policy === "rr") {
      nodeId = nodes[this.rr % nodes.length]!;
      this.rr++;
    } else if (this.policy === "sticky") {
      bucket = hashUser(userId) % nodes.length;
      nodeId = nodes[bucket]!;
    } else {
      nodeId = nodes[Math.floor(this.rng() * nodes.length)]!;
    }

    this.picks.set(nodeId, (this.picks.get(nodeId) ?? 0) + 1);
    this.totalPicks++;
    return { nodeId, policy: this.policy, bucket };
  }

  stats(): { policy: LbPolicy; total: number; perNode: Record<NodeId, number> } {
    const perNode: Record<NodeId, number> = {};
    for (const [k, v] of this.picks) perNode[k] = v;
    return { policy: this.policy, total: this.totalPicks, perNode };
  }

  resetStats(): void {
    this.rr = 0;
    this.totalPicks = 0;
    for (const id of this.picks.keys()) this.picks.set(id, 0);
  }
}

function hashUser(userId: string): number {
  let h = 2166136261;
  for (let i = 0; i < userId.length; i++) {
    h ^= userId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
