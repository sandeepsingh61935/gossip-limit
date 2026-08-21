# gossip-limit — benchmark snapshot

> **In-process network simulation only.** These numbers are single-process
> TypeScript runtime costs for the cluster facade. They are **not**
> multi-host gossip latency, **not** production edge QPS, and **not** a
> comparison to Redis or any centralized limiter.

## Machine

```
date: 2026-08-19T17:57:35.603Z
node: v24.18.0
platform: linux/x64
cpu: Intel(R) Core(TM) i5-8250U CPU @ 1.60GHz (nlogical=8)
mem: 15738.75 MiB ram, 7944.42 MiB free
outer_runs: 7, warmup: 1, target_sample_ms: 80
gc_exposed: true
```

## Method

- Harness: `scripts/bench.ts` (`perf_hooks` + `process.memoryUsage()`)
- Outer runs: **7** (report mean / stdev / min); 1 warmup pass
- Inner iters calibrated so each timed sample is ~80ms
- Heap delta: `heapUsed` after sample minus before (GC before each outer run when `--expose-gc`); best read as **alloc pressure during the sample**, not steady retained size
- Correctness is **not** measured here — see `npm test` / `npm run demo`

## Results

| bench | mean ns/op | stdev | min | ops/s (mean) | heap Δ mean | notes |
| ----- | ---------- | ----- | --- | ------------ | ----------- | ----- |
| request nodes=11 users=1 | 119.2 ns | ±1.8 ns | 117.1 ns | 8.39M | 11.46 MiB | admission path only; high limit so rarely deny-bound |
| request nodes=11 users=100 | 147.7 ns | ±0.6 ns | 147.0 ns | 6.77M | 8.36 MiB | admission path only; high limit so rarely deny-bound |
| request nodes=11 users=1000 | 169.9 ns | ±0.5 ns | 169.2 ns | 5.89M | 9.09 MiB | admission path only; high limit so rarely deny-bound |
| request nodes=3 users=1 | 113.9 ns | ±3.5 ns | 109.4 ns | 8.78M | 2.85 MiB | admission path only; high limit so rarely deny-bound |
| request nodes=3 users=100 | 142.1 ns | ±0.4 ns | 141.6 ns | 7.04M | 7.93 MiB | admission path only; high limit so rarely deny-bound |
| request nodes=3 users=1000 | 151.4 ns | ±0.4 ns | 150.8 ns | 6.60M | 8.73 MiB | admission path only; high limit so rarely deny-bound |
| request nodes=51 users=1 | 121.3 ns | ±2.1 ns | 118.2 ns | 8.24M | 11.34 MiB | admission path only; high limit so rarely deny-bound |
| request nodes=51 users=100 | 159.5 ns | ±0.8 ns | 158.5 ns | 6.27M | 10.99 MiB | admission path only; high limit so rarely deny-bound |
| request nodes=51 users=1000 | 195.6 ns | ±4.3 ns | 191.9 ns | 5.11M | 10.62 MiB | admission path only; high limit so rarely deny-bound |
| request+tick nodes=11 users=1 rpt=1 | 25.20 µs | ±273.8 ns | 25.02 µs | 39.7k | 32.83 MiB | coupled unit = reqPerTick requests + 1 tick |
| request+tick nodes=11 users=1 rpt=10 | 28.15 µs | ±82.6 ns | 28.05 µs | 35.5k | 21.17 MiB | coupled unit = reqPerTick requests + 1 tick |
| request+tick nodes=11 users=100 rpt=1 | 202.80 µs | ±374.4 ns | 202.37 µs | 4.9k | 9.01 MiB | coupled unit = reqPerTick requests + 1 tick |
| request+tick nodes=11 users=100 rpt=10 | 254.37 µs | ±1.34 µs | 252.49 µs | 3.9k | 12.45 MiB | coupled unit = reqPerTick requests + 1 tick |
| request+tick nodes=11 users=1000 rpt=1 | 243.02 µs | ±1.87 µs | 241.07 µs | 4.1k | 63.75 MiB | coupled unit = reqPerTick requests + 1 tick |
| request+tick nodes=11 users=1000 rpt=10 | 285.25 µs | ±3.79 µs | 277.69 µs | 3.5k | 50.14 MiB | coupled unit = reqPerTick requests + 1 tick |
| request+tick nodes=3 users=1 rpt=1 | 3.71 µs | ±18.5 ns | 3.68 µs | 269.8k | 2.90 MiB | coupled unit = reqPerTick requests + 1 tick |
| request+tick nodes=3 users=1 rpt=10 | 4.77 µs | ±5.4 ns | 4.76 µs | 209.5k | 23.15 MiB | coupled unit = reqPerTick requests + 1 tick |
| request+tick nodes=3 users=100 rpt=1 | 67.39 µs | ±203.1 ns | 67.20 µs | 14.8k | 12.98 MiB | coupled unit = reqPerTick requests + 1 tick |
| request+tick nodes=3 users=100 rpt=10 | 71.51 µs | ±149.4 ns | 71.36 µs | 14.0k | 56.06 MiB | coupled unit = reqPerTick requests + 1 tick |
| request+tick nodes=3 users=1000 rpt=1 | 380.65 µs | ±4.92 µs | 374.93 µs | 2.6k | 52.08 MiB | coupled unit = reqPerTick requests + 1 tick |
| request+tick nodes=3 users=1000 rpt=10 | 251.31 µs | ±4.60 µs | 247.90 µs | 4.0k | 48.63 MiB | coupled unit = reqPerTick requests + 1 tick |
| request+tick nodes=51 users=1 rpt=1 | 438.42 µs | ±4.26 µs | 430.07 µs | 2.3k | 23.64 MiB | coupled unit = reqPerTick requests + 1 tick |
| request+tick nodes=51 users=1 rpt=10 | 444.96 µs | ±4.31 µs | 440.58 µs | 2.2k | 24.04 MiB | coupled unit = reqPerTick requests + 1 tick |
| request+tick nodes=51 users=100 rpt=1 | 438.83 µs | ±1.63 µs | 436.26 µs | 2.3k | 26.99 MiB | coupled unit = reqPerTick requests + 1 tick |
| request+tick nodes=51 users=100 rpt=10 | 700.65 µs | ±2.52 µs | 696.86 µs | 1.4k | 64.65 MiB | coupled unit = reqPerTick requests + 1 tick |
| request+tick nodes=51 users=1000 rpt=1 | 438.57 µs | ±3.05 µs | 436.79 µs | 2.3k | 26.98 MiB | coupled unit = reqPerTick requests + 1 tick |
| request+tick nodes=51 users=1000 rpt=10 | 705.79 µs | ±2.44 µs | 703.46 µs | 1.4k | 64.77 MiB | coupled unit = reqPerTick requests + 1 tick |
| scenario demo-mesh requests=30 nodes=3 | 128.73 µs | ±3.86 µs | 124.30 µs | 7.8k | 2.11 MiB | full demo mesh load replay (limit=10); ns/op = ns/scenario |
| tick nodes=11 users=1 | 24.70 µs | ±99.5 ns | 24.58 µs | 40.5k | 34.34 MiB | one full gossip round (fanout=2 push) |
| tick nodes=11 users=100 | 262.17 µs | ±3.10 µs | 259.66 µs | 3.8k | 52.60 MiB | one full gossip round (fanout=2 push) |
| tick nodes=11 users=1000 | 2.49 ms | ±53.34 µs | 2.44 ms | 401 | 61.71 MiB | one full gossip round (fanout=2 push) |
| tick nodes=3 users=1 | 3.54 µs | ±27.8 ns | 3.52 µs | 282.1k | 3.05 MiB | one full gossip round (fanout=2 push) |
| tick nodes=3 users=100 | 66.69 µs | ±589.0 ns | 66.37 µs | 15.0k | 58.26 MiB | one full gossip round (fanout=2 push) |
| tick nodes=3 users=1000 | 651.74 µs | ±5.25 µs | 644.12 µs | 1.5k | 25.75 MiB | one full gossip round (fanout=2 push) |
| tick nodes=51 users=1 | 440.86 µs | ±4.23 µs | 434.78 µs | 2.3k | 24.03 MiB | one full gossip round (fanout=2 push) |
| tick nodes=51 users=100 | 1.62 ms | ±8.31 µs | 1.61 ms | 616 | 34.68 MiB | one full gossip round (fanout=2 push) |
| tick nodes=51 users=1000 | 13.14 ms | ±167.66 µs | 12.89 ms | 76 | 330.53 MiB | one full gossip round (fanout=2 push) |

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
