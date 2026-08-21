/**
 * Comparative analysis: gossip vs central (same LoadEvent stream).
 * Multi-seed summary + full scenario matrix.
 *
 *   npm run compare
 *   npm run compare -- --seeds 5 --requests 200
 */
import {
  runBenchMatrix,
  runMultiSeed,
  UI_SCENARIOS,
  DEFAULT_BENCH_PARAMS,
  type ScenarioId,
} from "../src/bench-runner.js";
import { createCounterStoreFromEnv } from "../src/redis-store.js";
import { MemoryCounterStore } from "../src/memory-store.js";
import type { CounterStore } from "../src/store.js";

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(name);
  if (i >= 0 && process.argv[i + 1]) return process.argv[i + 1]!;
  return fallback;
}

async function main(): Promise<void> {
  const seeds = Number(arg("--seeds", "5"));
  const requests = Number(arg("--requests", String(DEFAULT_BENCH_PARAMS.requests)));
  const limit = Number(arg("--limit", String(DEFAULT_BENCH_PARAMS.limit)));
  const seed = Number(arg("--seed", String(DEFAULT_BENCH_PARAMS.seed)));

  let store: CounterStore;
  let backendLabel: string;
  try {
    store = await createCounterStoreFromEnv();
    backendLabel = store.backend;
    if (store.backend === "redis") await store.reset();
  } catch (e) {
    console.warn("Redis unavailable, memory fallback:", e);
    store = new MemoryCounterStore();
    backendLabel = "memory (fallback)";
  }

  console.log("gossip-limit compare — analysis-grade matrix");
  console.log(
    `params: L=${limit} N=${requests} seed=${seed} seeds=${seeds} LB=random store=${backendLabel}`,
  );
  console.log(
    "claim: identical synthetic load · in-process sim · not prod RTT/cost",
  );
  console.log(
    "overshoot: Σ max(0, allows_u − L) per path · central edge-invariant",
  );
  console.log("");

  const matrix = await runBenchMatrix({
    store,
    limit,
    requests,
    seed,
    scenarios: [...UI_SCENARIOS, "slow-5ms"] as ScenarioId[],
  });

  console.log(
    "| scenario              | gAllow | cAllow | gOver Σ/max | cOver Σ/max | gDeny% | cDeny% | gMsgs | storeOps | p99g | p99c |",
  );
  console.log(
    "| --------------------- | -----: | -----: | ----------- | ----------- | -----: | -----: | ----: | -------: | ---: | ---: |",
  );
  for (const r of matrix) {
    const g = r.gossip;
    const c = r.central;
    console.log(
      `| ${r.label.padEnd(21)} | ${String(g.allowed).padStart(5)} | ${String(c.allowed).padStart(5)} | ${`${g.overshootSum}/${g.overshootMax}`.padStart(11)} | ${`${c.overshootSum}/${c.overshootMax}`.padStart(11)} | ${(g.denyRate * 100).toFixed(0).padStart(5)}% | ${(c.denyRate * 100).toFixed(0).padStart(5)}% | ${String(g.costOps).padStart(5)} | ${String(c.costOps).padStart(8)} | ${g.latencyP99Ms.toFixed(2).padStart(4)} | ${c.latencyP99Ms.toFixed(2).padStart(4)} |`,
    );
    if (r.id === "part-heal") {
      console.log(
        `|   ↳ heal phases       |        |        | d=${g.overshootDuring} a=${g.overshootAfter}`.padEnd(21) +
          ` | d=${c.overshootDuring} a=${c.overshootAfter} |`,
      );
    }
    console.log(`|   note: ${r.note}`);
  }

  console.log("");
  console.log(`Multi-seed (R=${seeds}) mean ± [min,max] overshoot / allow:`);
  for (const id of UI_SCENARIOS) {
    const s = await runMultiSeed(id, {
      store,
      limit,
      requests: Math.min(requests, 80),
      seed,
      seedCount: seeds,
    });
    console.log(
      `  ${id}: gAllow ${s.gossipAllow.mean.toFixed(1)} [${s.gossipAllow.min},${s.gossipAllow.max}]` +
        `  cAllow ${s.centralAllow.mean.toFixed(1)} [${s.centralAllow.min},${s.centralAllow.max}]` +
        `  gOver ${s.gossipOver.mean.toFixed(1)} [${s.gossipOver.min},${s.gossipOver.max}]` +
        `  cOver ${s.centralOver.mean.toFixed(1)} [${s.centralOver.min},${s.centralOver.max}]`,
    );
  }

  console.log("");
  console.log("Footnotes:");
  console.log("  · gossip overshoot under partition is expected AP behavior");
  console.log("  · central exact while store up; fail-closed when down");
  console.log("  · latency includes DelayStore when slow-* scenarios");
  console.log("  · cost: gossipMsgs delivered vs store tryIncrement ops");

  await store.close?.();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
