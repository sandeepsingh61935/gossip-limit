import { describe, expect, it } from "vitest";
import { LoadBalancer } from "../src/load-balancer.js";
import { buildLoadSchedule } from "../src/load-schedule.js";

describe("LoadBalancer", () => {
  it("rr cycles through nodes", () => {
    const lb = new LoadBalancer({
      nodes: ["n1", "n2", "n3"],
      policy: "rr",
      seed: 1,
    });
    const got = [lb.pick("u1"), lb.pick("u1"), lb.pick("u1"), lb.pick("u1")].map(
      (p) => p.nodeId,
    );
    expect(got).toEqual(["n1", "n2", "n3", "n1"]);
  });

  it("sticky keeps same user on same node", () => {
    const lb = new LoadBalancer({
      nodes: ["n1", "n2", "n3"],
      policy: "sticky",
      seed: 1,
    });
    const a = lb.pick("u42").nodeId;
    const b = lb.pick("u42").nodeId;
    const c = lb.pick("u99").nodeId;
    expect(a).toBe(b);
    // different users may differ
    expect(["n1", "n2", "n3"]).toContain(c);
  });

  it("random distributes across nodes over many picks", () => {
    const lb = new LoadBalancer({
      nodes: ["n1", "n2", "n3"],
      policy: "random",
      seed: 7,
    });
    for (let i = 0; i < 90; i++) lb.pick(`u${i}`);
    const s = lb.stats();
    expect(s.total).toBe(90);
    expect(s.perNode.n1).toBeGreaterThan(0);
    expect(s.perNode.n2).toBeGreaterThan(0);
    expect(s.perNode.n3).toBeGreaterThan(0);
  });
});

describe("buildLoadSchedule via LB", () => {
  it("produces LB-routed events", () => {
    const events = buildLoadSchedule({
      nodes: ["n1", "n2", "n3"],
      requests: 6,
      userId: "u1",
      route: "rr",
      seed: 1,
    });
    expect(events.map((e) => e.nodeId)).toEqual([
      "n1",
      "n2",
      "n3",
      "n1",
      "n2",
      "n3",
    ]);
  });
});
