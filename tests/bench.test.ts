import { describe, expect, it } from "vitest";
import { runScenario, runMultiSeed } from "../src/bench-runner.js";
import { MemoryCounterStore } from "../src/memory-store.js";
import { buildLoadSchedule } from "../src/load-schedule.js";

describe("bench scenarios", () => {
  it("mesh-uniform: central overshoot ~0 with memory store", async () => {
    const r = await runScenario("mesh-uniform", {
      store: new MemoryCounterStore(),
      requests: 60,
      seed: 1,
      limit: 10,
    });
    expect(r.events).toBe(60);
    expect(r.central.overshootSum).toBe(0);
    expect(r.central.costOps).toBe(60);
    expect(r.gossip.costOps).toBeGreaterThan(0); // gossip msgs
  });

  it("store-down: central allows 0, gossip may allow", async () => {
    const r = await runScenario("store-down", {
      store: new MemoryCounterStore(),
      requests: 40,
      seed: 2,
      limit: 10,
    });
    expect(r.central.allowed).toBe(0);
    expect(r.central.overshootSum).toBe(0);
    expect(r.gossip.allowed).toBeGreaterThan(0);
  });

  it("part-heal reports during/after overshoot fields", async () => {
    const r = await runScenario("part-heal", {
      store: new MemoryCounterStore(),
      requests: 40,
      seed: 3,
      limit: 5,
      users: ["u1"],
    });
    expect(r.gossip.overshootDuring).toBeDefined();
    expect(r.gossip.overshootAfter).toBeDefined();
  });

  it("hot-key schedule is ~80% uHot", () => {
    const ev = buildLoadSchedule({
      nodes: ["n1", "n2", "n3"],
      requests: 100,
      users: ["u1", "u2"],
      route: "rr",
      seed: 1,
      hotKeyFraction: 0.8,
    });
    const hot = ev.filter((e) => e.userId === "uHot").length;
    expect(hot).toBe(80);
  });
});

describe("multi-seed", () => {
  it("aggregates mean min max", async () => {
    const s = await runMultiSeed("mesh-uniform", {
      store: new MemoryCounterStore(),
      requests: 30,
      seed: 10,
      seedCount: 3,
      limit: 10,
    });
    expect(s.seeds).toBe(3);
    expect(s.centralOver.max).toBe(0);
    expect(s.gossipAllow.mean).toBeGreaterThan(0);
  });
});
