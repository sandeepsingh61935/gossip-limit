import { describe, expect, it } from "vitest";
import { Cluster } from "../src/cluster.js";

const USER = "u1";

describe("gossip-limit kill-gates", () => {
  it("single node never allows more than limit in-window", () => {
    const c = Cluster.init({
      nodes: ["n1"],
      limit: 5,
      gossipFanout: 2,
      ttlTicks: 3,
      seed: 1,
    });

    let allowed = 0;
    for (let i = 0; i < 20; i++) {
      const d = c.request("n1", USER);
      if (d.allowed) allowed += 1;
      c.tick();
    }

    expect(allowed).toBe(5);
    expect(c.getOracleAllowedTotal()).toBe(5);
    expect(c.getNode("n1")!.getLocal(USER)).toBe(5);
    // further requests denied
    expect(c.request("n1", USER).allowed).toBe(false);
  });

  it("isolation: n1 local++ does not change n2 estimate until gossip deliver", () => {
    const c = Cluster.init({
      nodes: ["n1", "n2", "n3"],
      limit: 100,
      gossipFanout: 2,
      ttlTicks: 3,
      seed: 42,
    });

    expect(c.estimate("n2", USER)).toBe(0);

    const d = c.request("n1", USER);
    expect(d.allowed).toBe(true);
    expect(c.getNode("n1")!.getLocal(USER)).toBe(1);

    // Pre-gossip: n2 must not see n1's local count (no shared counter).
    expect(c.estimate("n2", USER)).toBe(0);
    expect(c.getNode("n2")!.getPeerView("n1")).toBeUndefined();

    // Drive ticks until n2 observes n1 (fanout is random; bound attempts).
    let saw = false;
    for (let i = 0; i < 20; i++) {
      c.tick();
      const view = c.getNode("n2")!.getPeerView("n1");
      if (view && (view.counts.get(USER) ?? 0) >= 1) {
        saw = true;
        break;
      }
    }
    expect(saw).toBe(true);
    expect(c.estimate("n2", USER)).toBeGreaterThanOrEqual(1);
  });

  it("stale: kill node with counts → after 3 ticks counts excluded from estimates", () => {
    const c = Cluster.init({
      nodes: ["n1", "n2"],
      limit: 100,
      gossipFanout: 2,
      ttlTicks: 3,
      seed: 7,
    });

    // Build local counts on n2.
    for (let i = 0; i < 4; i++) {
      expect(c.request("n2", USER).allowed).toBe(true);
    }

    // Gossip until n1 has a fresh view of n2.
    let synced = false;
    for (let i = 0; i < 20; i++) {
      c.tick();
      const view = c.getNode("n1")!.getPeerView("n2");
      if (view && c.getNode("n1")!.isFresh(view) && (view.counts.get(USER) ?? 0) === 4) {
        synced = true;
        break;
      }
    }
    expect(synced).toBe(true);
    expect(c.estimate("n1", USER)).toBe(4);

    c.kill("n2");
    expect(c.getNode("n2")).toBeUndefined();

    // After TTL ticks, n2's snapshot must not contribute.
    for (let i = 0; i < 3; i++) {
      c.tick();
    }

    expect(c.estimate("n1", USER)).toBe(0);
    const leftover = c.getNode("n1")!.getPeerView("n2");
    if (leftover) {
      expect(c.getNode("n1")!.isFresh(leftover)).toBe(false);
    }
  });

  it("oracle is telemetry only: allows match oracle, deny does not increment", () => {
    const c = Cluster.init({
      nodes: ["n1"],
      limit: 2,
      seed: 1,
    });
    expect(c.request("n1", USER).allowed).toBe(true);
    expect(c.request("n1", USER).allowed).toBe(true);
    expect(c.request("n1", USER).allowed).toBe(false);
    expect(c.getOracleAllowedTotal()).toBe(2);
  });
});
