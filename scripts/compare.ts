/**
 * Comparative analysis: gossip vs central counter.
 *
 * Central uses REAL Redis when REDIS_URL is set; otherwise memory
 * (labeled clearly). Same LoadEvent stream via TwinEngine.
 */
import { TwinEngine } from "../src/twin-engine.js";
import { createCounterStoreFromEnv } from "../src/redis-store.js";
import { MemoryCounterStore } from "../src/memory-store.js";
import type { CounterStore } from "../src/store.js";

const LIMIT = 10;
const REQUESTS = 30;
const SEED = 0x90551b;

interface Row {
  scenario: string;
  gossipAllowed: number;
  centralAllowed: number;
  limit: number;
  gOver: number;
  cOver: number;
  note: string;
}

async function runScenario(
  store: CounterStore,
  label: string,
  note: string,
  cfg: {
    isolate?: string | null;
    storeDownAt?: number | null;
    gossipKillAt?: number | null;
  },
): Promise<Row> {
  await store.reset();
  store.setUp(true);
  const engine = new TwinEngine({
    store,
    limit: LIMIT,
    seed: SEED,
    gossipIsolate: cfg.isolate ?? null,
  });
  engine.loadSchedule(REQUESTS, SEED);
  const summary = await engine.runAll({
    storeDownAt: cfg.storeDownAt ?? null,
    gossipKillAt: cfg.gossipKillAt ?? null,
    gossipKillId: "n2",
  });
  return {
    scenario: label,
    gossipAllowed: summary.gossipAllowed,
    centralAllowed: summary.centralAllowed,
    limit: LIMIT,
    gOver: summary.gossipOvershoot,
    cOver: summary.centralOvershoot,
    note: `${note} · backend=${summary.backend}`,
  };
}

async function main(): Promise<void> {
  let store: CounterStore;
  let backendLabel: string;
  try {
    store = await createCounterStoreFromEnv();
    backendLabel = store.backend;
    if (store.backend === "redis") {
      await store.reset();
    }
  } catch (e) {
    console.warn("Redis unavailable, falling back to memory:", e);
    store = new MemoryCounterStore();
    backendLabel = "memory (fallback)";
  }

  console.log("gossip-limit compare — gossip vs central");
  console.log(
    `load: 3 nodes, limit=${LIMIT}, requests=${REQUESTS}, seed=${SEED}, store=${backendLabel}`,
  );
  console.log("");
  console.log("Tradeoffs:");
  console.log("  gossip  — no shared hot key; over-allow under partition/death");
  console.log("  central — exact cap while store up; fail-closed when down");
  if (backendLabel.startsWith("memory")) {
    console.log("  note    — set REDIS_URL + docker compose up for real Redis");
  }
  console.log("");

  const rows: Row[] = [];
  rows.push(
    await runScenario(store, "mesh load", "shared LoadEvent RR", {}),
  );
  rows.push(
    await runScenario(store, "partition n3", "gossip isolate only", {
      isolate: "n3",
    }),
  );
  rows.push(
    await runScenario(store, "kill n2 @10", "gossip kill + TTL", {
      gossipKillAt: 10,
    }),
  );
  rows.push(
    await runScenario(store, "store down @5", "central fail-closed", {
      storeDownAt: 5,
    }),
  );

  console.log(
    "| scenario        | gossip | g_over | central | c_over | limit | note |",
  );
  console.log(
    "| --------------- | ------ | ------ | ------- | ------ | ----- | ---- |",
  );
  for (const r of rows) {
    console.log(
      `| ${r.scenario.padEnd(15)} | ${String(r.gossipAllowed).padStart(6)} | ${String(r.gOver).padStart(6)} | ${String(r.centralAllowed).padStart(7)} | ${String(r.cOver).padStart(6)} | ${String(r.limit).padStart(5)} | ${r.note} |`,
    );
  }
  console.log("");

  let failed = false;
  function check(name: string, ok: boolean, detail: string): void {
    if (ok) console.log(`OK  ${name}: ${detail}`);
    else {
      console.error(`FAIL ${name}: ${detail}`);
      failed = true;
    }
  }

  const mesh = rows[0]!;
  const part = rows[1]!;
  const down = rows[3]!;

  check(
    "central mesh exact",
    mesh.centralAllowed === LIMIT && mesh.cOver === 0,
    `central=${mesh.centralAllowed}`,
  );
  check(
    "gossip partition over-allows vs mesh",
    part.gossipAllowed > mesh.gossipAllowed,
    `part=${part.gossipAllowed} mesh=${mesh.gossipAllowed}`,
  );
  check(
    "central store-down fail-closed",
    down.centralAllowed <= 5,
    `central=${down.centralAllowed}`,
  );
  check(
    "central never overshoots when store up (mesh)",
    mesh.centralAllowed <= LIMIT,
    `central=${mesh.centralAllowed}`,
  );

  if (store.close) await store.close();

  console.log("");
  if (failed) {
    console.error("compare failed");
    process.exit(1);
  }
  console.log(
    "compare passed — hard caps → central/Redis; soft edge throttle → gossip.",
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
