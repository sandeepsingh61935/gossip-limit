import type { UserId } from "./types.js";
import type { CounterStore, IncrementResult } from "./store.js";

/** In-process CounterStore — unit tests and offline compare fallback. */
export class MemoryCounterStore implements CounterStore {
  readonly backend = "memory" as const;
  private up = true;
  private counts = new Map<UserId, number>();

  isUp(): boolean {
    return this.up;
  }

  setUp(up: boolean): void {
    this.up = up;
  }

  async get(userId: UserId): Promise<number> {
    return this.counts.get(userId) ?? 0;
  }

  async tryIncrement(userId: UserId, limit: number): Promise<IncrementResult | null> {
    if (!this.up) return null;
    const cur = this.counts.get(userId) ?? 0;
    if (cur < limit) {
      const next = cur + 1;
      this.counts.set(userId, next);
      return { allowed: true, count: next };
    }
    return { allowed: false, count: cur };
  }

  async reset(): Promise<void> {
    this.counts.clear();
    this.up = true;
  }

  async snapshot(): Promise<Record<UserId, number>> {
    const out: Record<UserId, number> = {};
    for (const [k, v] of this.counts) out[k] = v;
    return out;
  }
}

/** @deprecated Use MemoryCounterStore — alias kept for older imports. */
export { MemoryCounterStore as CentralStore };
