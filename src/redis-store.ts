import { createClient, type RedisClientType } from "redis";
import type { UserId } from "./types.js";
import type { CounterStore, IncrementResult } from "./store.js";

/** Atomic admit: INCR only when under limit. */
const ADMIT_LUA = `
local key = KEYS[1]
local limit = tonumber(ARGV[1])
local current = tonumber(redis.call('GET', key) or '0')
if current < limit then
  local nxt = redis.call('INCR', key)
  return {1, nxt}
end
return {0, current}
`;

export interface RedisCounterStoreOptions {
  url?: string;
  /** Key prefix to avoid clobbering other apps. */
  keyPrefix?: string;
}

/**
 * Real Redis shared counter.
 * setUp(false) = app-level fail-closed without dropping the TCP connection.
 */
export class RedisCounterStore implements CounterStore {
  readonly backend = "redis" as const;
  private client: RedisClientType;
  private up = true;
  private prefix: string;
  private ready: Promise<void>;

  constructor(opts: RedisCounterStoreOptions = {}) {
    const url = opts.url ?? process.env.REDIS_URL ?? "redis://127.0.0.1:6379";
    this.prefix = opts.keyPrefix ?? "gossip-limit:quota:";
    this.client = createClient({ url });
    this.client.on("error", (err) => {
      // surface in isUp path via tryIncrement catch
      console.error("[redis]", err.message);
    });
    this.ready = this.client.connect().then(() => undefined);
  }

  private key(userId: UserId): string {
    return this.prefix + userId;
  }

  async waitUntilReady(): Promise<void> {
    await this.ready;
  }

  isUp(): boolean {
    return this.up && this.client.isReady;
  }

  setUp(up: boolean): void {
    this.up = up;
  }

  async get(userId: UserId): Promise<number> {
    await this.ready;
    if (!this.up) return 0;
    try {
      const v = await this.client.get(this.key(userId));
      return v ? Number(v) : 0;
    } catch {
      return 0;
    }
  }

  async tryIncrement(userId: UserId, limit: number): Promise<IncrementResult | null> {
    if (!this.up) return null;
    await this.ready;
    try {
      const raw = (await this.client.eval(ADMIT_LUA, {
        keys: [this.key(userId)],
        arguments: [String(limit)],
      })) as [number, number];
      const allowed = Number(raw[0]) === 1;
      const count = Number(raw[1]);
      return { allowed, count };
    } catch {
      return null; // treat transport errors as down
    }
  }

  async reset(): Promise<void> {
    await this.ready;
    this.up = true;
    try {
      for await (const key of this.client.scanIterator({
        MATCH: this.prefix + "*",
        COUNT: 100,
      })) {
        await this.client.del(key);
      }
    } catch {
      /* ignore */
    }
  }

  async snapshot(): Promise<Record<UserId, number>> {
    await this.ready;
    const out: Record<UserId, number> = {};
    try {
      for await (const key of this.client.scanIterator({
        MATCH: this.prefix + "*",
        COUNT: 100,
      })) {
        const k = String(key);
        const userId = k.slice(this.prefix.length);
        const v = await this.client.get(k);
        out[userId] = v ? Number(v) : 0;
      }
    } catch {
      /* empty */
    }
    return out;
  }

  async close(): Promise<void> {
    if (this.client.isOpen) await this.client.quit();
  }
}

export async function createCounterStoreFromEnv(): Promise<CounterStore> {
  const url = process.env.REDIS_URL;
  if (!url) {
    const { MemoryCounterStore } = await import("./memory-store.js");
    return new MemoryCounterStore();
  }
  const store = new RedisCounterStore({ url });
  await store.waitUntilReady();
  return store;
}
