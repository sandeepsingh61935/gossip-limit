import type { Decision, UserId } from "./types.js";
import type { Limiter } from "./limiter.js";
import type { CounterStore } from "./store.js";
import { MemoryCounterStore } from "./memory-store.js";

export type CentralFailureMode = "fail-closed" | "fail-open";

export interface CentralLimiterOptions {
  limit: number;
  store?: CounterStore;
  /** When store is down: deny all (billing-safe default) or allow all. */
  failureMode?: CentralFailureMode;
}

/**
 * Exact global quota via shared CounterStore (memory or Redis).
 * `nodeId` is routing only — not part of the counter key.
 */
export class CentralLimiter implements Limiter {
  readonly kind = "central" as const;
  private readonly limit: number;
  private readonly store: CounterStore;
  private readonly failureMode: CentralFailureMode;
  private allowedTotal = 0;

  constructor(opts: CentralLimiterOptions) {
    if (opts.limit < 1) throw new Error("limit must be >= 1");
    this.limit = opts.limit;
    this.store = opts.store ?? new MemoryCounterStore();
    this.failureMode = opts.failureMode ?? "fail-closed";
  }

  getStore(): CounterStore {
    return this.store;
  }

  async tryAllow(_nodeId: string, userId: UserId): Promise<Decision> {
    const result = await this.store.tryIncrement(userId, this.limit);
    if (result === null) {
      if (this.failureMode === "fail-open") {
        this.allowedTotal += 1;
        return {
          allowed: true,
          estimate: this.limit,
          local: 0,
          limit: this.limit,
        };
      }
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
      estimate: result.count,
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

// Re-export memory store under historical name for tests/scripts
export { MemoryCounterStore, MemoryCounterStore as CentralStore } from "./memory-store.js";
export type { CounterStore } from "./store.js";
