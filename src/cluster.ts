import { Network } from "./network.js";
import { Node } from "./node.js";
import { Oracle } from "./oracle.js";
import {
  createRng,
  type ClusterConfig,
  type ClusterStatus,
  type Decision,
  type NodeId,
  type Rng,
  type UserId,
} from "./types.js";

/**
 * Shallow facade: wires nodes + network + oracle; tick; failure ops.
 */
export class Cluster {
  private nodes = new Map<NodeId, Node>();
  private network = new Network();
  private oracle = new Oracle();
  private rng: Rng;
  private gossipFanout: number;
  private ttlTicks: number;
  private currentTick = 0;
  private isolated: NodeId | null = null;

  private constructor(config: ClusterConfig) {
    this.gossipFanout = config.gossipFanout ?? 2;
    this.ttlTicks = config.ttlTicks ?? 3;
    this.rng = createRng(config.seed ?? 0xc0ffee);

    for (const id of config.nodes) {
      const node = new Node({
        id,
        limit: config.limit,
        ttlTicks: this.ttlTicks,
        onAllow: () => this.oracle.recordAllow(),
      });
      this.nodes.set(id, node);
      this.network.register(node);
    }
    this.network.linkAll([...this.nodes.keys()]);
  }

  static init(config: ClusterConfig): Cluster {
    if (!config.nodes.length) {
      throw new Error("Cluster.init requires at least one node id");
    }
    if (config.limit < 1) {
      throw new Error("limit must be >= 1");
    }
    return new Cluster(config);
  }

  request(nodeId: NodeId, userId: UserId): Decision {
    const node = this.requireNode(nodeId);
    return node.tryAllow(userId);
  }

  /**
   * One gossip round (architecture §3.5):
   * bump tick → onTick all → each live node push fanout.
   */
  getGossipMsgCount(): number {
    return this.network.getDeliveredCount();
  }

  resetGossipMsgCount(): void {
    this.network.resetDeliveredCount();
  }

  tick(): void {
    this.currentTick += 1;
    const tick = this.currentTick;
    for (const node of this.nodes.values()) {
      node.onTick(tick);
    }
    for (const node of this.nodes.values()) {
      const msg = node.gossipOutbound();
      const peers = this.network.pickPeers(node.id, this.gossipFanout, this.rng);
      for (const peer of peers) {
        this.network.deliver(node.id, peer, msg, tick);
      }
    }
  }

  partition(isolate: NodeId): void {
    this.requireNode(isolate);
    this.isolated = isolate;
    this.network.isolate(isolate);
  }

  heal(): void {
    this.isolated = null;
    this.network.heal([...this.nodes.keys()]);
  }

  kill(nodeId: NodeId): void {
    this.requireNode(nodeId);
    this.nodes.delete(nodeId);
    this.network.removeNode(nodeId);
    if (this.isolated === nodeId) this.isolated = null;
  }

  status(): ClusterStatus {
    return {
      currentTick: this.currentTick,
      liveNodes: [...this.nodes.keys()],
      isolated: this.isolated,
      oracleAllowedTotal: this.oracle.getAllowedTotal(),
      nodes: [...this.nodes.values()].map((n) => n.status()),
    };
  }

  getOracleAllowedTotal(): number {
    return this.oracle.getAllowedTotal();
  }

  resetOracle(): void {
    this.oracle.reset();
  }

  getNode(nodeId: NodeId): Node | undefined {
    return this.nodes.get(nodeId);
  }

  estimate(nodeId: NodeId, userId: UserId): number {
    return this.requireNode(nodeId).estimate(userId);
  }

  /** Test/demo helper: logical window bump on all live nodes. */
  rollover(): void {
    for (const node of this.nodes.values()) node.rollover();
  }

  private requireNode(nodeId: NodeId): Node {
    const node = this.nodes.get(nodeId);
    if (!node) throw new Error(`unknown or dead node: ${nodeId}`);
    return node;
  }
}

/** Convenience matching SPEC table naming. */
export function init(config: ClusterConfig): Cluster {
  return Cluster.init(config);
}
