import type { UserId } from "./types.js";
import type { CounterStore, IncrementResult } from "./store.js";

/**
 * Injects artificial delay on tryIncrement for slow-store scenarios.
 * Does not change correctness — only latency / cost of waiting.
 */
export class DelayStore implements CounterStore {
  readonly backend: "memory" | "redis";
  private delayMs: number;
  private ops = 0;

  constructor(
    private readonly inner: CounterStore,
    delayMs = 0,
  ) {
    this.backend = inner.backend;
    this.delayMs = Math.max(0, delayMs);
  }

  setDelayMs(ms: number): void {
    this.delayMs = Math.max(0, ms);
  }

  getDelayMs(): number {
    return this.delayMs;
  }

  getStoreOps(): number {
    return this.ops;
  }

  resetStoreOps(): void {
    this.ops = 0;
  }

  isUp(): boolean {
    return this.inner.isUp();
  }

  setUp(up: boolean): void {
    this.inner.setUp(up);
  }

  async get(userId: UserId): Promise<number> {
    return this.inner.get(userId);
  }

  async tryIncrement(
    userId: UserId,
    limit: number,
  ): Promise<IncrementResult | null> {
    this.ops += 1;
    if (this.delayMs > 0) {
      await new Promise((r) => setTimeout(r, this.delayMs));
    }
    return this.inner.tryIncrement(userId, limit);
  }

  async reset(): Promise<void> {
    this.ops = 0;
    return this.inner.reset();
  }

  async snapshot(): Promise<Record<UserId, number>> {
    return this.inner.snapshot();
  }

  async close(): Promise<void> {
    await this.inner.close?.();
  }
}
