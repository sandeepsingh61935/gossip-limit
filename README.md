# gossip-limit

In-process simulation of **approximate fleet quota via gossip**, compared to a **central Redis (or memory) counter** under the **same load**.

Gossip edges keep local counts and push them to peers. Admission uses a local estimate. There is no shared counter on that path, so partitions can **over-allow**. The central path does an atomic check-and-increment (Redis when `REDIS_URL` is set) and is **fail-closed** if the store is down.

This is a systems-design / teaching sim, not production rate limiting.

## Architecture

```text
  clients
     │
     ▼
  LoadBalancer  (rr | random | sticky)     ← no quota state
     │
     ├──────────────────────┐
     ▼                      ▼
  Gossip path            Central path
  ───────────            ────────────
  edge node              edge node (entry only)
  local + peer estimate  atomic INCR on store
  fanout push gossip     Redis or memory
  over-allow if cut      fail-closed if store down
     │                      │
     └──────── same LoadEvents ────────┘
                    │
                    ▼
         compare: allow / deny / overshoot / cost
```

| Piece | Role |
|-------|------|
| LoadBalancer | Picks edge; holds no counters |
| GossipLimiter | Admit from local + fresh peer views |
| CentralLimiter | Admit via `CounterStore` (Redis Lua / memory) |
| TwinEngine / LiveWorld | One event stream → both paths |
| Network / Cluster | In-process mesh, partition, heal, kill |

More detail: [docs/architecture.md](./docs/architecture.md)

## Compare results

Identical synthetic `LoadEvent` stream · in-process sim · **not** production WAN RTT or multi-AZ cost.  
Overshoot = `Σ_u max(0, allows_u − L)` (per-user), not `totalAllows − L`.

```bash
npm run compare -- --requests 200 --seeds 5          # memory store
npm run compare:redis -- --requests 200 --seeds 5    # real Redis when up
# UI: npm run dev:redis → docs/sim-dual.html → Run bench
```

### Locked parameters

| Param | Value |
|-------|------:|
| nodes | n1, n2, n3 |
| limit L | 10 |
| requests N | 200 |
| LB | random |
| seed (primary) | `0x90551b` |
| multi-seed R | 5 (memory run below) / 3 (Redis run) |

### Primary matrix (memory store)

Machine: Node v24 · linux · local · date captured with project finish run.

| scenario | gAllow | cAllow | gOver Σ/max | cOver Σ/max | gDeny% | cDeny% | gMsgs | storeOps | p99g ms | p99c ms |
|----------|-------:|-------:|------------:|------------:|-------:|-------:|------:|---------:|--------:|--------:|
| mesh / uniform | 50 | 50 | 0/0 | 0/0 | 75% | 75% | 1200 | 200 | ~0.02 | ~0.01 |
| mesh / hot-key 80% | 50 | 50 | 0/0 | 0/0 | 75% | 75% | 1200 | 200 | ~0 | ~0 |
| **partition then heal** | **20** | **10** | **10/10** | **0/0** | 90% | 95% | 800 | 200 | ~0.01 | ~0.02 |
| → during cut / after heal | | | **d=10 / a=0** | d=0 / a=0 | | | | | | |
| store down | 50 | **0** | 0/0 | 0/0 | 75% | **100%** | 1200 | 200 | ~0 | ~0 |
| slow store 25ms | 50 | 50 | 0/0 | 0/0 | 75% | 75% | 1200 | 200 | ~0.01 | **~26.4** |
| slow store 5ms | 50 | 50 | 0/0 | 0/0 | 75% | 75% | 1200 | 200 | ~0 | **~5.3** |

### Multi-seed stability (R=5, N≤80 for speed on seed sweep)

| scenario | gAllow mean [min,max] | cAllow | gOver mean [min,max] | cOver |
|----------|----------------------:|-------:|---------------------:|------:|
| mesh-uniform | 50 [50,50] | 50 | 0 [0,0] | 0 |
| mesh-hot | 10 [10,10] | 10 | 0 [0,0] | 0 |
| **part-heal** | **19.8 [19,20]** | **10** | **9.8 [9,10]** | **0** |
| store-down | 50 | 0 | 0 | 0 |
| slow-25ms | 50 | 50 | 0 | 0 |

### Redis backend (same matrix, N=200, R=3 seeds)

Same outcome shape; central p99 rises slightly (~0.3ms) vs memory (~0.01ms) on healthy paths. Injected slow-store still dominates (~26ms @ 25ms delay).

| headline | gossip | central (Redis) |
|----------|--------|-----------------|
| part-heal overshoot | **10** during cut, **0** after heal | **0** always |
| store-down allows | continues (~50) | **0** (fail-closed) |
| cost model | ~6 gossip msgs/admit (fanout mesh) | **1** store op/admit |

### Tradeoff map (system-design axes)

| Axis | Scenario evidence | Gossip | Central |
|------|-------------------|--------|---------|
| **Consistency / safety** | part-heal, mesh | overshoot under cut | overshoot 0 while store up |
| **Availability** | store-down | keeps admitting | fail-closed (0 allows) |
| **Partition behavior** | part-heal during/after | overshoot during only | unchanged total cap |
| **Coordination cost** | mesh cost columns | ~6 msgs/admit | 1 store op/admit |
| **Latency cost** | slow-5ms / slow-25ms | ~0 in-process | ~delay + overhead |
| **Fairness of A/B** | all rows | same LoadEvents + params | same LoadEvents + params |

Source write-up: [docs/compare-results.md](./docs/compare-results.md)

## Microbench (in-process ops/s)

Single-process TypeScript cost of the cluster facade — not multi-host latency or Redis QPS. Full snapshot: [docs/bench.md](./docs/bench.md).

| Workload | mean | ops/s |
|----------|------|------:|
| `request` (3 nodes, 1 user) | ~114 ns | ~8.8M |
| `request` (51 nodes, 1000 users) | ~196 ns | ~5.1M |
| `tick` gossip round (3 nodes) | ~3.5 µs | ~282k |
| `tick` (51 nodes, 1000 users) | ~13 ms | ~76 |
| demo-mesh scenario (30 req + ticks) | ~129 µs | ~7.8k |

Admission is cheap; **gossip tick** dominates as nodes × user maps grow. Re-run: `npm run bench`.

## Docs

- [docs/sim-dual.html](./docs/sim-dual.html) — live twin UI  
- [docs/sim.html](./docs/sim.html) — classic mesh lab  
- [docs/compare-results.md](./docs/compare-results.md) · [docs/bench.md](./docs/bench.md) · [docs/architecture.md](./docs/architecture.md)  
- [SPEC.md](./SPEC.md) · [CONTEXT.md](./CONTEXT.md)

## Quickstart

```bash
npm install
npm test
npm run demo
npm run compare -- --requests 200 --seeds 5

# optional Redis
docker compose up -d    # or: npm run redis:up
npm run compare:redis -- --requests 200 --seeds 5
npm run dev:redis
# http://127.0.0.1:8787/docs/sim-dual.html
```

| Command | What it does |
|---------|----------------|
| `npm test` | Unit tests |
| `npm run demo` | Mesh vs partition overshoot |
| `npm run compare` | Gossip vs central matrix |
| `npm run dev` / `dev:redis` | Twin API + UI |
| `npm run bench` | Microbenchmark → docs/bench.md |

## License

MIT
