import type { UserId } from "./types.js";

export type IncrementResult = { allowed: boolean; count: number };

/**
 * Port for global per-user counts (central admit path).
 * Memory adapter = tests/offline; Redis adapter = real shared counter.
 */
export interface CounterStore {
  readonly backend: "memory" | "redis";
  isUp(): boolean;
  /** App-level outage injection (fail-closed demos without killing Redis). */
  setUp(up: boolean): void;
  get(userId: UserId): Promise<number>;
  /**
   * Atomic check-and-increment if under limit.
   * @returns null if store marked down or unreachable (caller applies fail mode)
   */
  tryIncrement(userId: UserId, limit: number): Promise<IncrementResult | null>;
  reset(): Promise<void>;
  snapshot(): Promise<Record<UserId, number>>;
  /** Optional cleanup for Redis clients. */
  close?(): Promise<void>;
}
