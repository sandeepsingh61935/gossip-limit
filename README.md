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

Identical synthetic load on both paths. Overshoot = `Σ_u max(0, allows_u − L)` (per-user), not `totalAllows − L`.  
Not production WAN RTT or multi-AZ cost.

### Parameters

| Param | Value |
|-------|------:|
| nodes | n1, n2, n3 |
| limit L | 10 |
| requests N | 200 |
| LB | random |
| seed (primary) | `0x90551b` |
| multi-seed R | 5 (memory) / 3 (Redis check) |
| runtime | Node v24 · linux · local |

Re-run:

```bash
npm run compare -- --requests 200 --seeds 5
npm run compare:redis -- --requests 200 --seeds 5
```

### Primary matrix (memory store)

| scenario | gAllow | cAllow | gOver Σ/max | cOver Σ/max | gDeny% | cDeny% | gMsgs | storeOps | p99g ms | p99c ms |
|----------|-------:|-------:|------------:|------------:|-------:|-------:|------:|---------:|--------:|--------:|
| mesh / uniform | 50 | 50 | 0/0 | 0/0 | 75% | 75% | 1200 | 200 | ~0.02 | ~0.01 |
| mesh / hot-key 80% | 50 | 50 | 0/0 | 0/0 | 75% | 75% | 1200 | 200 | ~0 | ~0 |
| **partition then heal** | **20** | **10** | **10/10** | **0/0** | 90% | 95% | 800 | 200 | ~0.01 | ~0.02 |
| → during cut / after heal | | | **d=10 / a=0** | d=0 / a=0 | | | | | | |
| store down | 50 | **0** | 0/0 | 0/0 | 75% | **100%** | 1200 | 200 | ~0 | ~0 |
| slow store 25ms | 50 | 50 | 0/0 | 0/0 | 75% | 75% | 1200 | 200 | ~0.01 | **~26.4** |
| slow store 5ms | 50 | 50 | 0/0 | 0/0 | 75% | 75% | 1200 | 200 | ~0 | **~5.3** |

### Multi-seed stability (R=5)

Seed sweep uses N≤80 for speed; shape matches the primary run.

| scenario | gAllow mean [min,max] | cAllow mean [min,max] | gOver mean [min,max] | cOver mean [min,max] |
|----------|----------------------:|----------------------:|---------------------:|---------------------:|
| mesh-uniform | 50 [50,50] | 50 [50,50] | 0 [0,0] | 0 [0,0] |
| mesh-hot | 10 [10,10] | 10 [10,10] | 0 [0,0] | 0 [0,0] |
| **part-heal** | **19.8 [19,20]** | **10 [10,10]** | **9.8 [9,10]** | **0 [0,0]** |
| store-down | 50 [50,50] | 0 [0,0] | 0 [0,0] | 0 [0,0] |
| slow-25ms | 50 [50,50] | 50 [50,50] | 0 [0,0] | 0 [0,0] |

### Redis backend (same matrix, N=200)

Same outcome shape on real Redis. Healthy central p99 ~0.3ms (local); slow-store still ~26ms at 25ms inject.

| headline | gossip | central (Redis) |
|----------|--------|-----------------|
| part-heal overshoot | **10** during cut, **0** after heal | **0** always |
| store-down allows | continues (~50) | **0** (fail-closed) |
| cost | ~6 gossip msgs / admit | **1** store op / admit |

### How to read

| Axis | Evidence |
|------|----------|
| Safety | part-heal: gossip overshoots under cut; central stays at 0 |
| Availability | store-down: central allow 0; gossip still admits |
| Cost | gMsgs vs storeOps columns |
| Latency | slow-store p99 on central only |
| Fairness | same LoadEvents and params both paths |

Notes and extras: [docs/compare-results.md](./docs/compare-results.md)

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
