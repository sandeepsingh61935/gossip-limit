/**
 * In-process simulation benchmarks (not multi-host / prod QPS / Redis).
 *
 * Metrics: ops/s-class timing + heap deltas.
 * Stats: outer runs ≥5 → min / mean / stdev.
 * Correctness stays in tests — this script does not assert quotas.
 *
 * Usage: npx tsx scripts/bench.ts
 *        npm run bench
 */
import { performance } from "node:perf_hooks";
import { cpus, freemem, totalmem } from "node:os";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { Cluster } from "../src/cluster.js";
import type { NodeId } from "../src/types.js";

const OUTER = 7;
const WARMUP = 1;
const TARGET_MS = 80; // adapt inner iters so each timed sample ~this long
const SEED = 0xbec12;

const NODES_GRID = [3, 11, 51] as const;
const USERS_GRID = [1, 100, 1000] as const;
const REQ_PER_TICK_GRID = [1, 10] as const;

interface SampleStats {
  mean: number;
  min: number;
  stdev: number;
  n: number;
}

interface BenchRow {
  name: string;
  nsPerOp: SampleStats;
  opsPerSec: number;
  heapDeltaBytes: SampleStats;
  notes?: string;
}

function mean(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

function stdev(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  const v = xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1);
  return Math.sqrt(v);
}

function stats(xs: number[]): SampleStats {
  return { mean: mean(xs), min: Math.min(...xs), stdev: stdev(xs), n: xs.length };
}

function fmtNs(ns: number): string {
  if (ns >= 1e6) return `${(ns / 1e6).toFixed(2)} ms`;
  if (ns >= 1e3) return `${(ns / 1e3).toFixed(2)} µs`;
  return `${ns.toFixed(1)} ns`;
}

function fmtOps(ops: number): string {
  if (ops >= 1e6) return `${(ops / 1e6).toFixed(2)}M`;
  if (ops >= 1e3) return `${(ops / 1e3).toFixed(1)}k`;
  return ops.toFixed(0);
}

function fmtBytes(b: number): string {
  const sign = b < 0 ? "-" : "";
  const v = Math.abs(b);
  if (v >= 1 << 20) return `${sign}${(v / (1 << 20)).toFixed(2)} MiB`;
  if (v >= 1 << 10) return `${sign}${(v / (1 << 10)).toFixed(1)} KiB`;
  return `${sign}${v.toFixed(0)} B`;
}

function maybeGc(): void {
  const g = (globalThis as { gc?: () => void }).gc;
  if (g) g();
}

function heapUsed(): number {
  return process.memoryUsage().heapUsed;
}

function makeNodes(n: number): NodeId[] {
  return Array.from({ length: n }, (_, i) => `n${i + 1}`);
}

function makeCluster(nodeCount: number, limit = 1_000_000_000): Cluster {
  return Cluster.init({
    nodes: makeNodes(nodeCount),
    limit,
    gossipFanout: 2,
    ttlTicks: 3,
    seed: SEED,
  });
}

/**
 * Time `fn` for `iters` iterations; return average ns/op for that sample.
 * `fn` receives iteration index.
 */
function timeOnce(iters: number, fn: (i: number) => void): number {
  const t0 = performance.now();
  for (let i = 0; i < iters; i++) fn(i);
  const t1 = performance.now();
  return ((t1 - t0) * 1e6) / iters; // ns/op
}

/** Pick iters so one sample is roughly TARGET_MS. */
function calibrate(fn: (i: number) => void, minIters = 200): number {
  let iters = minIters;
  for (let k = 0; k < 8; k++) {
    const ns = timeOnce(iters, fn);
    const ms = (ns * iters) / 1e6;
    if (ms >= TARGET_MS * 0.6) return iters;
    const scale = Math.ceil((TARGET_MS * 1e6) / Math.max(ns, 1));
    iters = Math.min(Math.max(scale, iters * 2), 5_000_000);
  }
  return iters;
}

function runBench(
  name: string,
  setup: () => { fn: (i: number) => void; heapProbe?: () => void },
  notes?: string,
): BenchRow {
  // warmup + calibrate with a fresh setup each time path is stable enough
  let ctx = setup();
  for (let w = 0; w < WARMUP; w++) timeOnce(500, ctx.fn);

  ctx = setup();
  const iters = calibrate(ctx.fn);

  const nsSamples: number[] = [];
  const heapSamples: number[] = [];

  for (let r = 0; r < OUTER; r++) {
    ctx = setup();
    maybeGc();
    const h0 = heapUsed();
    const ns = timeOnce(iters, ctx.fn);
    // touch heap after work
    ctx.heapProbe?.();
    const h1 = heapUsed();
    nsSamples.push(ns);
    heapSamples.push(h1 - h0);
  }

  const nsPerOp = stats(nsSamples);
  const opsPerSec = 1e9 / nsPerOp.mean;
  return {
    name,
    nsPerOp,
    opsPerSec,
    heapDeltaBytes: stats(heapSamples),
    notes,
  };
}

// --- benchmark definitions -------------------------------------------------

function benchRequestMicro(nodes: number, users: number): BenchRow {
  const nodeIds = makeNodes(nodes);
  return runBench(
    `request nodes=${nodes} users=${users}`,
    () => {
      const c = makeCluster(nodes);
      // prime one allow path
      c.request(nodeIds[0]!, "u0");
      return {
        fn: (i) => {
          const node = nodeIds[i % nodes]!;
          const user = `u${i % users}`;
          c.request(node, user);
        },
      };
    },
    "admission path only; high limit so rarely deny-bound",
  );
}

function benchTickMicro(nodes: number, users: number): BenchRow {
  const nodeIds = makeNodes(nodes);
  return runBench(
    `tick nodes=${nodes} users=${users}`,
    () => {
      const c = makeCluster(nodes);
      // populate local maps so gossip payload is non-trivial
      for (let u = 0; u < users; u++) {
        for (let n = 0; n < nodes; n++) {
          c.request(nodeIds[n]!, `u${u}`);
        }
      }
      return { fn: () => c.tick() };
    },
    "one full gossip round (fanout=2 push)",
  );
}

function benchCoupled(nodes: number, users: number, reqPerTick: number): BenchRow {
  const nodeIds = makeNodes(nodes);
  return runBench(
    `request+tick nodes=${nodes} users=${users} rpt=${reqPerTick}`,
    () => {
      const c = makeCluster(nodes);
      let i = 0;
      return {
        fn: () => {
          for (let r = 0; r < reqPerTick; r++) {
            const node = nodeIds[i % nodes]!;
            const user = `u${i % users}`;
            c.request(node, user);
            i++;
          }
          c.tick();
        },
      };
    },
    "coupled unit = reqPerTick requests + 1 tick",
  );
}

function benchDemoScenario(): BenchRow {
  // Fixed demo shape: 3 nodes, 30 RR requests, tick each request — timed as whole scenario
  return runBench(
    `scenario demo-mesh requests=30 nodes=3`,
    () => {
      return {
        fn: () => {
          const c = makeCluster(3, 10);
          const nodes = makeNodes(3);
          for (let i = 0; i < 30; i++) {
            c.request(nodes[i % 3]!, "u1");
            c.tick();
          }
        },
      };
    },
    "full demo mesh load replay (limit=10); ns/op = ns/scenario",
  );
}

function machineLine(): string {
  const cpu = cpus()[0]?.model?.trim() ?? "unknown-cpu";
  const parallel = cpus().length;
  const mem = `${fmtBytes(totalmem())} ram, ${fmtBytes(freemem())} free`;
  return [
    `date: ${new Date().toISOString()}`,
    `node: ${process.version}`,
    `platform: ${process.platform}/${process.arch}`,
    `cpu: ${cpu} (nlogical=${parallel})`,
    `mem: ${mem}`,
    `outer_runs: ${OUTER}, warmup: ${WARMUP}, target_sample_ms: ${TARGET_MS}`,
    `gc_exposed: ${typeof (globalThis as { gc?: unknown }).gc === "function"}`,
  ].join("\n");
}

function rowMarkdown(r: BenchRow): string {
  const ns = r.nsPerOp;
  const hb = r.heapDeltaBytes;
  return (
    `| ${r.name} | ${fmtNs(ns.mean)} | ±${fmtNs(ns.stdev)} | ${fmtNs(ns.min)} | ` +
    `${fmtOps(r.opsPerSec)} | ${fmtBytes(hb.mean)} | ${r.notes ?? ""} |`
  );
}

function buildMarkdown(rows: BenchRow[]): string {
  const lines: string[] = [
    "# gossip-limit — benchmark snapshot",
    "",
    "> **In-process network simulation only.** These numbers are single-process",
    "> TypeScript runtime costs for the cluster facade. They are **not**",
    "> multi-host gossip latency, **not** production edge QPS, and **not** a",
    "> comparison to Redis or any centralized limiter.",
    "",
    "## Machine",
    "",
    "```",
    machineLine(),
    "```",
    "",
    "## Method",
    "",
    "- Harness: `scripts/bench.ts` (`perf_hooks` + `process.memoryUsage()`)",
    `- Outer runs: **${OUTER}** (report mean / stdev / min); ${WARMUP} warmup pass`,
    "- Inner iters calibrated so each timed sample is ~${TARGET_MS}ms".replace(
      "${TARGET_MS}",
      String(TARGET_MS),
    ),
    "- Heap delta: `heapUsed` after sample minus before (GC before each outer run when `--expose-gc`); best read as **alloc pressure during the sample**, not steady retained size",
    "- Correctness is **not** measured here — see `npm test` / `npm run demo`",
    "",
    "## Results",
    "",
    "| bench | mean ns/op | stdev | min | ops/s (mean) | heap Δ mean | notes |",
    "| ----- | ---------- | ----- | --- | ------------ | ----------- | ----- |",
    ...rows.map(rowMarkdown),
    "",
    "## Reading the grid",
    "",
    "- **request**: admission/estimate path; cost grows with peerViews × users touched.",
    "- **tick**: gossip fanout over live nodes; payload size tracks populated local maps.",
    "- **request+tick**: demo-like coupling; `rpt` = requests before each gossip round.",
    "- **scenario demo-mesh**: end-to-end fixed load; ns/op is **per full scenario**, not per request.",
    "",
    "## Re-run",
    "",
    "```bash",
    "npm run bench",
    "# optional tighter heap signal:",
    "node --expose-gc --import tsx scripts/bench.ts",
    "```",
    "",
    "This file is overwritten by the bench script on each run.",
    "",
  ];
  return lines.join("\n");
}

function main(): void {
  console.log("gossip-limit bench — in-process simulation (not prod/multi-host/Redis)\n");
  console.log(machineLine());
  console.log("");

  const rows: BenchRow[] = [];

  // Anchors first
  console.log("… anchors");
  rows.push(benchRequestMicro(3, 1));
  rows.push(benchTickMicro(3, 1));
  rows.push(benchCoupled(3, 1, 1));
  rows.push(benchDemoScenario());
  rows.push(benchRequestMicro(51, 1000));
  rows.push(benchTickMicro(51, 1000));
  rows.push(benchCoupled(51, 1000, 10));

  // Full light grid (skip duplicates already run)
  const seen = new Set(rows.map((r) => r.name));
  console.log("… grid");
  for (const n of NODES_GRID) {
    for (const u of USERS_GRID) {
      const reqName = `request nodes=${n} users=${u}`;
      if (!seen.has(reqName)) {
        rows.push(benchRequestMicro(n, u));
        seen.add(reqName);
      }
      const tickName = `tick nodes=${n} users=${u}`;
      if (!seen.has(tickName)) {
        rows.push(benchTickMicro(n, u));
        seen.add(tickName);
      }
      for (const rpt of REQ_PER_TICK_GRID) {
        const cName = `request+tick nodes=${n} users=${u} rpt=${rpt}`;
        if (!seen.has(cName)) {
          rows.push(benchCoupled(n, u, rpt));
          seen.add(cName);
        }
      }
    }
  }

  // Stable sort: scenario first-ish, then by name
  rows.sort((a, b) => a.name.localeCompare(b.name));

  console.log("\nResults:\n");
  console.log(
    "bench".padEnd(48),
    "mean".padStart(12),
    "±".padStart(12),
    "ops/s".padStart(10),
    "heapΔ".padStart(12),
  );
  for (const r of rows) {
    console.log(
      r.name.padEnd(48),
      fmtNs(r.nsPerOp.mean).padStart(12),
      (`±${fmtNs(r.nsPerOp.stdev)}`).padStart(12),
      fmtOps(r.opsPerSec).padStart(10),
      fmtBytes(r.heapDeltaBytes.mean).padStart(12),
    );
  }

  const md = buildMarkdown(rows);
  const here = dirname(fileURLToPath(import.meta.url));
  const out = join(here, "..", "docs", "bench.md");
  writeFileSync(out, md, "utf8");
  console.log(`\nWrote ${out}`);
}

main();
