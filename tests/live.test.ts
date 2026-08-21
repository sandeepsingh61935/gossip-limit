import { describe, expect, it } from "vitest";
import { LiveScheduler } from "../src/live-scheduler.js";
import { LiveWorld } from "../src/live-world.js";
import { MemoryCounterStore } from "../src/memory-store.js";

describe("LiveScheduler", () => {
  it("joins users and emits requests over time", () => {
    const s = new LiveScheduler({ nodes: ["n1", "n2", "n3"], seed: 1 });
    const t0 = 1_000_000;
    s.reset(t0);
    expect(s.listClients().length).toBeGreaterThanOrEqual(3);
    let events = 0;
    for (let t = t0; t < t0 + 5000; t += 50) {
      const e = s.pollRequest(t, ["n1", "n2", "n3"]);
      if (e) {
        events++;
        s.onDecision(e.userId, false, t); // force cool-off sometimes
      }
    }
    expect(events).toBeGreaterThan(0);
  });
});

describe("LiveWorld", () => {
  it("steps both limiters and builds user status rows", async () => {
    const store = new MemoryCounterStore();
    const w = new LiveWorld({ store, limit: 5, seed: 42 });
    const t0 = Date.now();
    let steps = 0;
    for (let i = 0; i < 40; i++) {
      const s = await w.liveTick(t0 + i * 100);
      if (s) steps++;
    }
    expect(steps).toBeGreaterThan(0);
    const snap = await w.snapshot();
    expect(snap.backend).toBe("memory");
    expect(snap.users.length).toBeGreaterThan(0);
    expect(snap.rates.reqPerSec).toBeGreaterThanOrEqual(0);
    // per-user overshoot stays 0 on central while store up
    expect(snap.central.overshootSum ?? snap.overshoot?.run?.central ?? 0).toBe(0);
  });
});
