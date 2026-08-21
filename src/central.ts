import type { Decision, UserId } from "./types.js";
import type { Limiter } from "./limiter.js";

export type CentralFailureMode = "fail-closed" | "fail-open";

/**
 * In-process stand-in for a Redis-style shared counter.
 * Not a network client — labeled "simulated central store" in demos.
 */
export class CentralStore {
  private up = true;
  private counts = new Map<UserId, number>();

  isUp(): boolean {
    return this.up;
  }

  /** Simulate store outage / recovery. */
  setUp(up: boolean): void {
    this.up = up;
  }

  get(userId: UserId): number {
    return this.counts.get(userId) ?? 0;
  }

  /**
   * Atomically read-check-increment if under limit.
   * @returns null if store is down (caller applies fail mode)
   */
  tryIncrement(userId: UserId, limit: number): { allowed: boolean; count: number } | null {
    if (!this.up) return null;
    const cur = this.get(userId);
    if (cur < limit) {
      const next = cur + 1;
      this.counts.set(userId, next);
      return { allowed: true, count: next };
    }
    return { allowed: false, count: cur };
  }

  reset(): void {
    this.counts.clear();
    this.up = true;
  }

  snapshot(): Record<UserId, number> {
    const out: Record<UserId, number> = {};
    for (const [k, v] of this.counts) out[k] = v;
    return out;
  }
}

export interface CentralLimiterOptions {
  limit: number;
  store?: CentralStore;
  /** When store is down: deny all (billing-safe default) or allow all. */
  failureMode?: CentralFailureMode;
}

/**
 * Exact global quota via shared counter (Redis-style semantics, in-process).
 * `nodeId` is ignored for the count — any edge sees the same total.
 */
export class CentralLimiter implements Limiter {
  readonly kind = "central" as const;
  private readonly limit: number;
  private readonly store: CentralStore;
  private readonly failureMode: CentralFailureMode;
  private allowedTotal = 0;

  constructor(opts: CentralLimiterOptions) {
    if (opts.limit < 1) throw new Error("limit must be >= 1");
    this.limit = opts.limit;
    this.store = opts.store ?? new CentralStore();
    this.failureMode = opts.failureMode ?? "fail-closed";
  }

  getStore(): CentralStore {
    return this.store;
  }

  tryAllow(_nodeId: string, userId: UserId): Decision {
    const result = this.store.tryIncrement(userId, this.limit);
    if (result === null) {
      // store down
      if (this.failureMode === "fail-open") {
        // cannot track count — admit without recording (availability over exactness)
        this.allowedTotal += 1;
        return {
          allowed: true,
          estimate: this.limit, // unknown; surface as at-cap signal
          local: 0,
          limit: this.limit,
        };
      }
      // fail-closed
      return {
        allowed: false,
        estimate: this.limit,
        local: 0,
        limit: this.limit,
      };
    }
    if (result.allowed) this.allowedTotal += 1;
    return {
      allowed: result.allowed,
      estimate: result.count, // global count is the estimate
      local: result.count,
      limit: this.limit,
    };
  }

  getAllowedTotal(): number {
    return this.allowedTotal;
  }

  resetTelemetry(): void {
    this.allowedTotal = 0;
  }
}
