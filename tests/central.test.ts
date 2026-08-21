import { describe, expect, it } from "vitest";
import { CentralLimiter, CentralStore } from "../src/central.js";
import { Cluster } from "../src/cluster.js";
import { GossipLimiter } from "../src/gossip-limiter.js";

const USER = "u1";
const NODES = ["n1", "n2", "n3"] as const;

describe("CentralLimiter (Redis-style simulated store)", () => {
  it("never allows more than limit across all nodes (exact global cap)", () => {
    const lim = new CentralLimiter({ limit: 5 });
    let allowed = 0;
    for (let i = 0; i < 20; i++) {
      const node = NODES[i % 3]!;
      if (lim.tryAllow(node, USER).allowed) allowed += 1;
    }
    expect(allowed).toBe(5);
    expect(lim.getAllowedTotal()).toBe(5);
    expect(lim.getStore().get(USER)).toBe(5);
  });

  it("store down + fail-closed denies all", () => {
    const store = new CentralStore();
    const lim = new CentralLimiter({ limit: 10, store, failureMode: "fail-closed" });
    expect(lim.tryAllow("n1", USER).allowed).toBe(true);
    store.setUp(false);
    expect(lim.tryAllow("n2", USER).allowed).toBe(false);
    expect(lim.tryAllow("n3", USER).allowed).toBe(false);
    expect(lim.getAllowedTotal()).toBe(1);
  });

  it("store down + fail-open allows without recording in store", () => {
    const store = new CentralStore();
    const lim = new CentralLimiter({ limit: 1, store, failureMode: "fail-open" });
    expect(lim.tryAllow("n1", USER).allowed).toBe(true); // hits cap in store
    expect(lim.tryAllow("n1", USER).allowed).toBe(false);
    store.setUp(false);
    expect(lim.tryAllow("n2", USER).allowed).toBe(true); // fail-open
    expect(store.get(USER)).toBe(1); // unchanged while down
  });
});

describe("Limiter seam: gossip vs central under same load shape", () => {
  it("central stays at limit; gossip mesh may match or slightly overshoot", () => {
    const limit = 10;
    const requests = 30;

    const central = new CentralLimiter({ limit });
    let cAllow = 0;
    for (let i = 0; i < requests; i++) {
      if (central.tryAllow(NODES[i % 3]!, USER).allowed) cAllow += 1;
    }
    expect(cAllow).toBe(limit);
    expect(cAllow).toBeLessThanOrEqual(limit);

    const cluster = Cluster.init({
      nodes: [...NODES],
      limit,
      gossipFanout: 2,
      ttlTicks: 3,
      seed: 0x90551b,
    });
    const gossip = new GossipLimiter(cluster);
    let gAllow = 0;
    for (let i = 0; i < requests; i++) {
      if (gossip.tryAllow(NODES[i % 3]!, USER).allowed) gAllow += 1;
      cluster.tick();
    }
    // behavioral: central exact; gossip at least can run (no shared map)
    expect(central.getAllowedTotal()).toBe(limit);
    expect(gAllow).toBeGreaterThan(0);
    // mesh with tick/request often near limit — do not require equality
    expect(gossip.getAllowedTotal()).toBe(gAllow);
  });
});
