import { describe, expect, it } from "vitest";
import {
  overshootSum,
  overshootMax,
  overshootP95,
  denyRate,
  PathStats,
} from "../src/metrics.js";
import { DelayStore } from "../src/delay-store.js";
import { MemoryCounterStore } from "../src/memory-store.js";

describe("overshoot math", () => {
  it("sums per-user excess over limit", () => {
    // u1: 12, u2: 10, u3: 3  L=10 → 2+0+0 = 2
    expect(overshootSum({ u1: 12, u2: 10, u3: 3 }, 10)).toBe(2);
  });

  it("is not totalAllows - L", () => {
    // 3 users each at cap: total 30, honest overshoot 0
    expect(overshootSum({ u1: 10, u2: 10, u3: 10 }, 10)).toBe(0);
    expect(Math.max(0, 30 - 10)).toBe(20); // the old wrong formula
  });

  it("max and p95", () => {
    const bag = { a: 15, b: 12, c: 10, d: 0 }; // overs: 5,2,0,0
    expect(overshootMax(bag, 10)).toBe(5);
    expect(overshootP95(bag, 10)).toBeGreaterThanOrEqual(2);
  });

  it("denyRate", () => {
    expect(denyRate(8, 2)).toBeCloseTo(0.2);
    expect(denyRate(0, 0)).toBe(0);
  });
});

describe("PathStats", () => {
  it("tracks allows and overshoot", () => {
    const p = new PathStats();
    for (let i = 0; i < 12; i++) p.record("u1", true, 0.1);
    p.record("u1", false, 0.1);
    const s = p.summary(10);
    expect(s.allowed).toBe(12);
    expect(s.denied).toBe(1);
    expect(s.overshootSum).toBe(2);
  });

  it("phase overshoot for heal", () => {
    const p = new PathStats();
    for (let i = 0; i < 15; i++) p.record("u1", true, 0, "during");
    for (let i = 0; i < 5; i++) p.record("u1", true, 0, "after");
    expect(p.phaseOvershoot("during", 10).sum).toBe(5);
    expect(p.phaseOvershoot("after", 10).sum).toBe(0);
  });
});

describe("DelayStore", () => {
  it("counts ops and delays increment", async () => {
    const inner = new MemoryCounterStore();
    const d = new DelayStore(inner, 5);
    const t0 = Date.now();
    const r = await d.tryIncrement("u1", 10);
    const dt = Date.now() - t0;
    expect(r?.allowed).toBe(true);
    expect(d.getStoreOps()).toBe(1);
    expect(dt).toBeGreaterThanOrEqual(4);
  });

  it("forwards setUp/fail-closed null", async () => {
    const inner = new MemoryCounterStore();
    const d = new DelayStore(inner, 0);
    d.setUp(false);
    expect(await d.tryIncrement("u1", 10)).toBeNull();
    expect(d.getStoreOps()).toBe(1);
  });
});
