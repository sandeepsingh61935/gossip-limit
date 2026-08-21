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

Params: **3 nodes · limit L=10 · N=200 requests · LB=random · seed `0x90551b`**  
Overshoot = Σ per user max(0, allows − L).

| Scenario | Gossip | Central | What it shows |
|----------|--------|---------|----------------|
| Mesh / uniform | overshoot **0** | overshoot **0** | Baseline under same load |
| Hot-key 80% | overshoot **0** | overshoot **0** | Skewed traffic, still capped on central |
| **Partition → heal** | allow 20, **overshoot 10** (during cut; 0 after) | allow 10, **overshoot 0** | Gossip over-admits while split |
| **Store down** | still admits | **allow 0** | Central unavailable → deny all |
| Slow store 25ms | p99 ~0 | p99 **~26ms** | Store latency hits central only |

**Cost (mesh):** ~6 gossip messages / admit vs **1** store op / admit.

**Multi-seed (R=5), partition-heal:** gossip overshoot 9.8 [9,10] · central 0 [0,0].

Full tables: [docs/compare-results.md](./docs/compare-results.md) · re-run: `npm run compare -- --requests 200 --seeds 5`

## Microbench (in-process ops/s)

Single-process TypeScript cost of the cluster facade — **not** multi-host latency or Redis QPS. Snapshot: [docs/bench.md](./docs/bench.md).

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
