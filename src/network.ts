import type { GossipMessage, NodeId, Rng } from "./types.js";
import type { Node } from "./node.js";

function edgeKey(from: NodeId, to: NodeId): string {
  return `${from}->${to}`;
}

/**
 * In-process fabric: edges up/down, sync deliver or drop, peer pick.
 * Only path for counter movement between nodes.
 */
export class Network {
  private edges = new Set<string>();
  private nodes = new Map<NodeId, Node>();
  /** Successful deliver count (cost telemetry). */
  private delivered = 0;

  register(node: Node): void {
    this.nodes.set(node.id, node);
  }

  linkAll(ids: NodeId[]): void {
    this.edges.clear();
    for (const a of ids) {
      for (const b of ids) {
        if (a !== b) this.edges.add(edgeKey(a, b));
      }
    }
  }

  /** Drop all edges to/from id (directed both ways). */
  isolate(id: NodeId): void {
    for (const key of [...this.edges]) {
      const [from, to] = key.split("->");
      if (from === id || to === id) this.edges.delete(key);
    }
  }

  /** Full mesh among the given live ids. */
  heal(ids: NodeId[]): void {
    this.linkAll(ids);
  }

  removeNode(id: NodeId): void {
    this.nodes.delete(id);
    this.isolate(id);
  }

  canDeliver(from: NodeId, to: NodeId): boolean {
    if (from === to) return false;
    if (!this.nodes.has(from) || !this.nodes.has(to)) return false;
    return this.edges.has(edgeKey(from, to));
  }

  deliver(from: NodeId, to: NodeId, msg: GossipMessage, atTick: number): boolean {
    if (!this.canDeliver(from, to)) return false;
    const target = this.nodes.get(to);
    if (!target) return false;
    target.ingest(msg, atTick);
    this.delivered += 1;
    return true;
  }

  getDeliveredCount(): number {
    return this.delivered;
  }

  resetDeliveredCount(): void {
    this.delivered = 0;
  }

  /**
   * Pick up to `fanout` random reachable peers (unique).
   * Reachable = edge up and node still registered.
   */
  pickPeers(from: NodeId, fanout: number, rng: Rng): NodeId[] {
    const candidates: NodeId[] = [];
    for (const id of this.nodes.keys()) {
      if (this.canDeliver(from, id)) candidates.push(id);
    }
    // Fisher–Yates partial shuffle
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
    }
    return candidates.slice(0, Math.max(0, fanout));
  }

  liveIds(): NodeId[] {
    return [...this.nodes.keys()];
  }
}
