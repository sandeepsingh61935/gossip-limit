export type NodeId = string;
export type UserId = string;
export type WindowId = number;

export interface Decision {
  allowed: boolean;
  estimate: number;
  local: number;
  limit: number;
}

export interface GossipMessage {
  from: NodeId;
  windowStart: WindowId;
  counts: Map<UserId, number>;
}

export interface PeerSnapshot {
  from: NodeId;
  windowStart: WindowId;
  counts: Map<UserId, number>;
  receivedTick: number;
}

export interface ClusterConfig {
  nodes: NodeId[];
  limit: number;
  gossipFanout?: number;
  ttlTicks?: number;
  /** Seed for deterministic peer selection. */
  seed?: number;
}

export interface NodeStatus {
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
}

export interface ClusterStatus {
  currentTick: number;
  liveNodes: NodeId[];
  isolated: NodeId | null;
  oracleAllowedTotal: number;
  nodes: NodeStatus[];
}

/** Mulberry32 — small deterministic PRNG. */
export type Rng = () => number;

export function createRng(seed: number): Rng {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

export function mapToRecord(m: Map<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of m) out[k] = v;
  return out;
}

export function cloneCounts(m: Map<UserId, number>): Map<UserId, number> {
  return new Map(m);
}
