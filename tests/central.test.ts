import { describe, expect, it } from "vitest";
import { CentralLimiter } from "../src/central.js";
import { MemoryCounterStore } from "../src/memory-store.js";
import { Cluster } from "../src/cluster.js";
import { GossipLimiter } from "../src/gossip-limiter.js";
import { TwinEngine } from "../src/twin-engine.js";
import { buildLoadSchedule } from "../src/load-schedule.js";

const USER = "u1";
const NODES = ["n1", "n2", "n3"] as const;

describe("CentralLimiter + MemoryCounterStore", () => {
  it("never allows more than limit across all nodes (exact global cap)", async () => {
    const store = new MemoryCounterStore();
    const lim = new CentralLimiter({ limit: 5, store });
    let allowed = 0;
    for (let i = 0; i < 20; i++) {
      const node = NODES[i % 3]!;
      if ((await lim.tryAllow(node, USER)).allowed) allowed += 1;
    }
    expect(allowed).toBe(5);
    expect(lim.getAllowedTotal()).toBe(5);
    expect(await store.get(USER)).toBe(5);
  });

  it("store down + fail-closed denies all", async () => {
    const store = new MemoryCounterStore();
    const lim = new CentralLimiter({ limit: 10, store, failureMode: "fail-closed" });
    expect((await lim.tryAllow("n1", USER)).allowed).toBe(true);
    store.setUp(false);
    expect((await lim.tryAllow("n2", USER)).allowed).toBe(false);
    expect((await lim.tryAllow("n3", USER)).allowed).toBe(false);
    expect(lim.getAllowedTotal()).toBe(1);
  });

  it("store down + fail-open allows without recording in store", async () => {
    const store = new MemoryCounterStore();
    const lim = new CentralLimiter({ limit: 1, store, failureMode: "fail-open" });
    expect((await lim.tryAllow("n1", USER)).allowed).toBe(true);
    expect((await lim.tryAllow("n1", USER)).allowed).toBe(false);
    store.setUp(false);
    expect((await lim.tryAllow("n2", USER)).allowed).toBe(true);
    expect(await store.get(USER)).toBe(1);
  });
});

describe("TwinEngine shared LoadEvent stream", () => {
  it("feeds identical events; central exact on mesh", async () => {
    const store = new MemoryCounterStore();
    const engine = new TwinEngine({ store, limit: 10, seed: 1 });
    const events = buildLoadSchedule({
      nodes: [...NODES],
      requests: 30,
      userId: USER,
      route: "rr",
      seed: 1,
    });
    engine.setEvents(events);
    const summary = await engine.runAll({});
    expect(summary.centralAllowed).toBe(10);
    expect(summary.centralOvershoot).toBe(0);
    expect(summary.events).toBe(30);
    expect(summary.gossipAllowed).toBeGreaterThan(0);
  });

  it("partition increases gossip allows vs mesh baseline", async () => {
    const meshStore = new MemoryCounterStore();
    const mesh = new TwinEngine({ store: meshStore, limit: 10, seed: 0x90551b });
    mesh.loadSchedule(30, 0x90551b);
    const meshSum = await mesh.runAll({});

    const partStore = new MemoryCounterStore();
    const part = new TwinEngine({
      store: partStore,
      limit: 10,
      seed: 0x90551b,
      gossipIsolate: "n3",
    });
    part.loadSchedule(30, 0x90551b);
    const partSum = await part.runAll({});

    expect(partSum.gossipAllowed).toBeGreaterThan(meshSum.gossipAllowed);
    expect(partSum.centralAllowed).toBe(10);
  });
});

describe("Limiter seam gossip", () => {
  it("GossipLimiter matches cluster oracle", () => {
    const cluster = Cluster.init({
      nodes: [...NODES],
      limit: 10,
      seed: 1,
    });
    const g = new GossipLimiter(cluster);
    let n = 0;
    for (let i = 0; i < 15; i++) {
      if (g.tryAllow(NODES[i % 3]!, USER).allowed) n++;
      cluster.tick();
    }
    expect(g.getAllowedTotal()).toBe(n);
  });
});
