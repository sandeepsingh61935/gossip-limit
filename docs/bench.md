# gossip-limit — benchmark snapshot

> **In-process network simulation only.** These numbers are single-process
> TypeScript runtime costs for the cluster facade. They are **not**
> multi-host gossip latency, **not** production edge QPS, and **not** a
> comparison to Redis or any centralized limiter.

## Machine

```
date: 2026-08-19T17:52:46.003Z
node: v24.18.0
platform: linux/x64
cpu: Intel(R) Core(TM) i5-8250U CPU @ 1.60GHz (nlogical=8)
mem: 15738.75 MiB ram, 5823.93 MiB free
outer_runs: 7, warmup: 1, target_sample_ms: 80
gc_exposed: true
```

## Method

- Harness: `scripts/bench.ts` (`perf_hooks` + `process.memoryUsage()`)
- Outer runs: **7** (report mean / stdev / min); 1 warmup pass
- Inner iters calibrated so each timed sample is ~80ms
- Heap delta: `heapUsed` after sample minus before (noisy without `--expose-gc`)
- Correctness is **not** measured here — see `npm test` / `npm run demo`

## Results

| bench | mean ns/op | stdev | min | ops/s (mean) | heap Δ mean | notes |
| ----- | ---------- | ----- | --- | ------------ | ----------- | ----- |
| request nodes=11 users=1 | 119.4 ns | ±0.3 ns | 119.0 ns | 8.38M | 11.37 MiB | admission path only; high limit so rarely deny-bound |
| request nodes=11 users=100 | 152.1 ns | ±2.0 ns | 148.5 ns | 6.57M | 8.37 MiB | admission path only; high limit so rarely deny-bound |
| request nodes=11 users=1000 | 175.3 ns | ±1.8 ns | 172.3 ns | 5.70M | 7.62 MiB | admission path only; high limit so rarely deny-bound |
| request nodes=3 users=1 | 115.8 ns | ±4.3 ns | 112.8 ns | 8.64M | 1.74 MiB | admission path only; high limit so rarely deny-bound |
| request nodes=3 users=100 | 146.8 ns | ±2.2 ns | 143.7 ns | 6.81M | 10.95 MiB | admission path only; high limit so rarely deny-bound |
| request nodes=3 users=1000 | 157.5 ns | ±2.4 ns | 153.3 ns | 6.35M | 8.77 MiB | admission path only; high limit so rarely deny-bound |
| request nodes=51 users=1 | 123.1 ns | ±1.8 ns | 120.9 ns | 8.12M | 11.25 MiB | admission path only; high limit so rarely deny-bound |
| request nodes=51 users=100 | 238.3 ns | ±42.6 ns | 183.5 ns | 4.20M | 10.74 MiB | admission path only; high limit so rarely deny-bound |
| request nodes=51 users=1000 | 221.3 ns | ±10.5 ns | 209.0 ns | 4.52M | 10.20 MiB | admission path only; high limit so rarely deny-bound |
| request+tick nodes=11 users=1 rpt=1 | 25.55 µs | ±471.8 ns | 25.15 µs | 39.1k | 26.66 MiB | coupled unit = reqPerTick requests + 1 tick |
| request+tick nodes=11 users=1 rpt=10 | 28.61 µs | ±289.6 ns | 28.12 µs | 35.0k | 21.90 MiB | coupled unit = reqPerTick requests + 1 tick |
| request+tick nodes=11 users=100 rpt=1 | 204.56 µs | ±913.5 ns | 203.46 µs | 4.9k | 63.90 MiB | coupled unit = reqPerTick requests + 1 tick |
| request+tick nodes=11 users=100 rpt=10 | 258.35 µs | ±2.07 µs | 256.01 µs | 3.9k | 12.45 MiB | coupled unit = reqPerTick requests + 1 tick |
| request+tick nodes=11 users=1000 rpt=1 | 247.20 µs | ±1.51 µs | 245.12 µs | 4.0k | 11.78 MiB | coupled unit = reqPerTick requests + 1 tick |
| request+tick nodes=11 users=1000 rpt=10 | 282.78 µs | ±3.58 µs | 279.27 µs | 3.5k | 50.14 MiB | coupled unit = reqPerTick requests + 1 tick |
| request+tick nodes=3 users=1 rpt=1 | 3.86 µs | ±44.5 ns | 3.80 µs | 259.1k | 3.94 MiB | coupled unit = reqPerTick requests + 1 tick |
| request+tick nodes=3 users=1 rpt=10 | 4.89 µs | ±14.6 ns | 4.86 µs | 204.7k | 23.78 MiB | coupled unit = reqPerTick requests + 1 tick |
| request+tick nodes=3 users=100 rpt=1 | 68.64 µs | ±663.2 ns | 67.92 µs | 14.6k | 21.67 MiB | coupled unit = reqPerTick requests + 1 tick |
| request+tick nodes=3 users=100 rpt=10 | 72.48 µs | ±68.9 ns | 72.39 µs | 13.8k | 56.68 MiB | coupled unit = reqPerTick requests + 1 tick |
| request+tick nodes=3 users=1000 rpt=1 | 387.36 µs | ±5.29 µs | 382.46 µs | 2.6k | 59.19 MiB | coupled unit = reqPerTick requests + 1 tick |
| request+tick nodes=3 users=1000 rpt=10 | 249.20 µs | ±890.2 ns | 248.15 µs | 4.0k | 48.63 MiB | coupled unit = reqPerTick requests + 1 tick |
| request+tick nodes=51 users=1 rpt=1 | 585.12 µs | ±149.16 µs | 428.55 µs | 1.7k | 23.65 MiB | coupled unit = reqPerTick requests + 1 tick |
| request+tick nodes=51 users=1 rpt=10 | 514.98 µs | ±39.81 µs | 478.14 µs | 1.9k | 24.05 MiB | coupled unit = reqPerTick requests + 1 tick |
| request+tick nodes=51 users=100 rpt=1 | 498.93 µs | ±36.21 µs | 466.63 µs | 2.0k | 26.99 MiB | coupled unit = reqPerTick requests + 1 tick |
| request+tick nodes=51 users=100 rpt=10 | 842.00 µs | ±42.92 µs | 791.27 µs | 1.2k | 64.66 MiB | coupled unit = reqPerTick requests + 1 tick |
| request+tick nodes=51 users=1000 rpt=1 | 565.25 µs | ±23.01 µs | 535.30 µs | 1.8k | 26.96 MiB | coupled unit = reqPerTick requests + 1 tick |
| request+tick nodes=51 users=1000 rpt=10 | 727.92 µs | ±15.23 µs | 717.67 µs | 1.4k | 64.78 MiB | coupled unit = reqPerTick requests + 1 tick |
| scenario demo-mesh requests=30 nodes=3 | 129.47 µs | ±2.82 µs | 125.26 µs | 7.7k | 2.26 MiB | full demo mesh load replay (limit=10); ns/op = ns/scenario |
| tick nodes=11 users=1 | 24.87 µs | ±419.7 ns | 24.59 µs | 40.2k | 33.68 MiB | one full gossip round (fanout=2 push) |
| tick nodes=11 users=100 | 266.68 µs | ±3.81 µs | 261.32 µs | 3.7k | 52.60 MiB | one full gossip round (fanout=2 push) |
| tick nodes=11 users=1000 | 2.59 ms | ±83.58 µs | 2.50 ms | 387 | 62.43 MiB | one full gossip round (fanout=2 push) |
| tick nodes=3 users=1 | 3.67 µs | ±49.0 ns | 3.63 µs | 272.3k | 2.49 MiB | one full gossip round (fanout=2 push) |
| tick nodes=3 users=100 | 68.88 µs | ±955.0 ns | 68.14 µs | 14.5k | 58.56 MiB | one full gossip round (fanout=2 push) |
| tick nodes=3 users=1000 | 670.17 µs | ±14.71 µs | 652.23 µs | 1.5k | 25.75 MiB | one full gossip round (fanout=2 push) |
| tick nodes=51 users=1 | 445.58 µs | ±16.61 µs | 425.75 µs | 2.2k | 24.02 MiB | one full gossip round (fanout=2 push) |
| tick nodes=51 users=100 | 2.43 ms | ±550.12 µs | 1.83 ms | 412 | 34.69 MiB | one full gossip round (fanout=2 push) |
| tick nodes=51 users=1000 | 13.32 ms | ±200.12 µs | 13.11 ms | 75 | 337.08 MiB | one full gossip round (fanout=2 push) |

## Reading the grid

- **request**: admission/estimate path; cost grows with peerViews × users touched.
- **tick**: gossip fanout over live nodes; payload size tracks populated local maps.
- **request+tick**: demo-like coupling; `rpt` = requests before each gossip round.
- **scenario demo-mesh**: end-to-end fixed load; ns/op is **per full scenario**, not per request.

## Re-run

```bash
npm run bench
# optional tighter heap signal:
node --expose-gc --import tsx scripts/bench.ts
```

This file is overwritten by the bench script on each run.
