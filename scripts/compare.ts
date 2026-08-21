/**
 * Comparative analysis: gossip approximate quota vs Redis-style central counter.
 *
 * Central store is **in-process** (simulated) — not a real Redis deployment.
 * Same fixed load as demo where applicable.
 *
 * Concepts traded:
 *   exact global cap  ↔  no shared hot key / partition-tolerant admits
 *   store availability ↔  admit path independence
 */
import { CentralLimiter, CentralStore } from "../src/central.js";
import { Cluster } from "../src/cluster.js";
import { GossipLimiter } from "../src/gossip-limiter.js";
import type { NodeId } from "../src/types.js";

const NODES: NodeId[] = ["n1", "n2", "n3"];
const LIMIT = 10;
const REQUESTS = 30;
const USER = "u1";
const SEED = 0x90551b;

interface Row {
  scenario: string;
  mode: string;
  allowed: number;
  limit: number;
  overshoot: number;
  note: string;
}

function overshoot(allowed: number, limit: number): number {
  return Math.max(0, allowed - limit);
}

function loadGossip(opts: {
  isolate?: NodeId | null;
  killAfter?: number;
}): { allowed: number; note: string } {
  const c = Cluster.init({
    nodes: [...NODES],
    limit: LIMIT,
    gossipFanout: 2,
    ttlTicks: 3,
    seed: SEED,
  });
  const g = new GossipLimiter(c);
  if (opts.isolate) c.partition(opts.isolate);

  let allowed = 0;
  const live = () => c.status().liveNodes;
  for (let i = 0; i < REQUESTS; i++) {
    if (opts.killAfter != null && i === opts.killAfter) {
      c.kill("n2");
    }
    const nodes = live();
    if (!nodes.length) break;
    const nodeId = nodes[i % nodes.length]!;
    if (g.tryAllow(nodeId, USER).allowed) allowed += 1;
    c.tick();
  }

  let note = "fanout=2 tick/req";
  if (opts.isolate) note = `isolate ${opts.isolate}; over-allow expected`;
  if (opts.killAfter != null) note = `kill n2 at req ${opts.killAfter}; TTL stale`;
  return { allowed, note };
}

function loadCentral(opts: { storeDownAt?: number }): {
  allowed: number;
  note: string;
  store: CentralStore;
} {
  const store = new CentralStore();
  const lim = new CentralLimiter({
    limit: LIMIT,
    store,
    failureMode: "fail-closed",
  });
  let allowed = 0;
  for (let i = 0; i < REQUESTS; i++) {
    if (opts.storeDownAt != null && i === opts.storeDownAt) {
      store.setUp(false);
    }
    if (lim.tryAllow(NODES[i % 3]!, USER).allowed) allowed += 1;
  }
  let note = "shared counter; nodeId ignored for total";
  if (opts.storeDownAt != null) {
    note = `store down at req ${opts.storeDownAt}; fail-closed`;
  }
  return { allowed, note, store };
}

function main(): void {
  const rows: Row[] = [];

  const gMesh = loadGossip({});
  rows.push({
    scenario: "mesh load",
    mode: "gossip",
    allowed: gMesh.allowed,
    limit: LIMIT,
    overshoot: overshoot(gMesh.allowed, LIMIT),
    note: gMesh.note,
  });

  const gPart = loadGossip({ isolate: "n3" });
  rows.push({
    scenario: "partition n3",
    mode: "gossip",
    allowed: gPart.allowed,
    limit: LIMIT,
    overshoot: overshoot(gPart.allowed, LIMIT),
    note: gPart.note,
  });

  const gKill = loadGossip({ killAfter: 10 });
  rows.push({
    scenario: "kill n2 mid-load",
    mode: "gossip",
    allowed: gKill.allowed,
    limit: LIMIT,
    overshoot: overshoot(gKill.allowed, LIMIT),
    note: gKill.note,
  });

  const cMesh = loadCentral({});
  rows.push({
    scenario: "mesh load",
    mode: "central (sim)",
    allowed: cMesh.allowed,
    limit: LIMIT,
    overshoot: overshoot(cMesh.allowed, LIMIT),
    note: cMesh.note,
  });

  const cDown = loadCentral({ storeDownAt: 5 });
  rows.push({
    scenario: "store down @5",
    mode: "central (sim)",
    allowed: cDown.allowed,
    limit: LIMIT,
    overshoot: overshoot(cDown.allowed, LIMIT),
    note: cDown.note,
  });

  // Partition does not split the central counter — still exact while store up.
  const cPartNote = loadCentral({});
  rows.push({
    scenario: "partition n3 (N/A)",
    mode: "central (sim)",
    allowed: cPartNote.allowed,
    limit: LIMIT,
    overshoot: overshoot(cPartNote.allowed, LIMIT),
    note: "edge cut irrelevant; one shared total",
  });

  console.log("gossip-limit compare — gossip vs Redis-style central (in-process store)");
  console.log(
    `load: ${NODES.length} nodes, limit=${LIMIT}, requests=${REQUESTS}, user=${USER}, seed=${SEED}`,
  );
  console.log("");
  console.log("Tradeoffs:");
  console.log("  gossip  — no shared hot key; admits under partition; overshoot / lost counts on death");
  console.log("  central — exact cap while store up; fail-closed when store down; coordination dependency");
  console.log("");
  console.log(
    "| scenario            | mode          | allowed | limit | overshoot | note |",
  );
  console.log(
    "| ------------------- | ------------- | ------- | ----- | --------- | ---- |",
  );
  for (const r of rows) {
    const sc = r.scenario.padEnd(19);
    const mode = r.mode.padEnd(13);
    console.log(
      `| ${sc} | ${mode} | ${String(r.allowed).padStart(7)} | ${String(r.limit).padStart(5)} | ${String(r.overshoot).padStart(9)} | ${r.note} |`,
    );
  }
  console.log("");

  // Assertions (behavioral, resume-honest)
  let failed = false;
  function check(name: string, ok: boolean, detail: string): void {
    if (ok) console.log(`OK  ${name}: ${detail}`);
    else {
      console.error(`FAIL ${name}: ${detail}`);
      failed = true;
    }
  }

  check(
    "central mesh exact",
    cMesh.allowed <= LIMIT && cMesh.allowed === LIMIT,
    `allowed=${cMesh.allowed} limit=${LIMIT}`,
  );
  check(
    "central store-down fail-closed",
    cDown.allowed <= 5,
    `allowed=${cDown.allowed} (at most pre-outage admits)`,
  );
  check(
    "gossip partition over-allows vs mesh",
    gPart.allowed > gMesh.allowed,
    `part=${gPart.allowed} mesh=${gMesh.allowed}`,
  );
  check(
    "central ignores partition for totals",
    cPartNote.allowed === LIMIT,
    `still exact allowed=${cPartNote.allowed}`,
  );

  console.log("");
  if (failed) {
    console.error("compare failed");
    process.exit(1);
  }
  console.log("compare passed — use central for hard caps; gossip for soft edge throttle.");
}

main();
