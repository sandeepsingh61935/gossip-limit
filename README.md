# gossip-limit

### Approximate fleet quota · gossip vs Redis · fair twin under identical load

[![verify](https://img.shields.io/badge/verify-tests%20%2B%20demo%20%2B%20compare-2ea44f)](./package.json)
[![typescript](https://img.shields.io/badge/TypeScript-Node%2018%2B-3178c6)](./tsconfig.json)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](./package.json)

In-process **network simulation** of **epidemic (gossip) rate limiting** beside a **central Redis atomic counter** — same clients, same load balancer, same events.

Built to make a systems-design tradeoff **measurable**:

| | **Gossip (AP-leaning)** | **Central / Redis (CP-leaning)** |
|--|-------------------------|----------------------------------|
| **Consistency / safety** | Approximate; **over-admits under partition** | Exact cap while store up (`≤ L` per user) |
| **Availability** | Admits continue if peers/store diverge | **Fail-closed** when store is down |
| **Cost** | Gossip **messages** per tick/admit | **1 atomic INCR** per admit (+ RTT) |
| **Hot key** | No shared counter | Yes — global key per user |

> **Not production rate limiting.** Numbers are from a controlled sim (+ local Redis). Full write-up: [docs/compare-results.md](./docs/compare-results.md) · Resume kit: [docs/RESUME.md](./docs/RESUME.md)

---

## Navigate

| | |
|--|--|
| **Live twin UI** | [`docs/sim-dual.html`](./docs/sim-dual.html) → `npm run dev:redis` → *Run live* / *Run bench* |
| **Classic mesh lab** | [`docs/sim.html`](./docs/sim.html) |
| **Compare results** | [docs/compare-results.md](./docs/compare-results.md) |
| **Resume statements** | [docs/RESUME.md](./docs/RESUME.md) |
| **Architecture** | [docs/architecture.md](./docs/architecture.md) · [viewer](./docs/architecture-viewer.html) |
| **Microbench (ops/s)** | [docs/bench.md](./docs/bench.md) |
| **Spec / glossary** | [SPEC.md](./SPEC.md) · [CONTEXT.md](./CONTEXT.md) |

---

## Architecture (one picture)

```text
                    ┌──────────── users / clients ────────────┐
                    │         shared LoadEvent stream         │
                    └──────────────────┬──────────────────────┘
                                       ▼
                              ┌────────────────┐
                              │ LoadBalancer   │  rr | random | sticky
                              │ (no quota)     │
                              └────────┬───────┘
                     ┌─────────────────┴─────────────────┐
                     ▼                                   ▼
            ┌─────────────────┐                 ┌─────────────────┐
            │  Gossip path    │                 │  Central path   │
            │  edge estimate  │                 │  edge = entry   │
            │  + peer views   │                 │       │         │
            │  fanout push    │                 │       ▼         │
            │                 │                 │  Redis / memory │
            │  overshoot OK   │                 │  atomic INCR    │
            │  under partition│                 │  fail-closed    │
            └─────────────────┘                 └─────────────────┘
                     │                                   │
                     └────────── PathStats / Δ ──────────┘
                         overshoot · deny% · msgs vs ops · p99
```

**Seams:** `Limiter` · `LoadBalancer` · `CounterStore` · `TwinEngine` / `LiveWorld` · `bench-runner`

---

## Headline results

**Params:** 3 nodes · limit **L = 10** · **N = 200** requests · LB = random · seed `0x90551b`  
**Overshoot:** `Σ_u max(0, allows_u − L)` (honest multi-tenant — not `total − L`)

| Scenario | Maps to | Gossip | Central |
|----------|---------|--------|---------|
| Mesh / uniform | baseline parity | overshoot **0** | overshoot **0** |
| Hot-key 80% | skewed traffic | overshoot **0** | overshoot **0** |
| **Partition → heal** | **consistency under split** | allow 20, **overshoot 10** (during cut; **0 after heal**) | allow 10, **overshoot 0** |
| **Store down** | **availability** | still admits | **allow 0** (fail-closed) |
| Slow store 25ms | **latency cost** | p99 ~0 | p99 **~26 ms** |
| Cost (typical mesh) | **coordination** | ~**6 msgs** / admit | **1** store op / admit |

**Multi-seed (R=5) part-heal:** gossip overshoot **9.8 [9, 10]** · central **0 [0, 0]**

Reproduce:

```bash
npm run compare -- --requests 200 --seeds 5
npm run compare:redis -- --requests 200 --seeds 5   # real Redis when up
```

---

## Resume (copy-paste)

Full bank + STAR story: **[docs/RESUME.md](./docs/RESUME.md)**

**One-liner**

> Built a fair twin of gossip-based approximate fleet quota vs Redis atomic rate limiting under identical synthetic load — quantifying safety, availability, and coordination cost.

**Bullets**

- Designed an in-process **twin** of **epidemic fleet counters** vs **Redis atomic admit**, with a **shared event stream** and **edge load balancer** so both paths see the same traffic.
- Defined multi-tenant **overshoot** as `Σ max(0, allows_u − L)`, plus an analysis matrix (partition-heal, store-down, slow-store, hot-key) and multi-seed CLI summaries.
- Showed **AP vs CP behavior in numbers**: ~10 gossip overshoot during partition (0 after heal), central overshoot 0; store-down → central 0 allows while gossip continues; ~6 gossip msgs vs 1 INCR per admit.
- Shipped TypeScript library seams, dual-pane live UI, and reproducible benches — framed as a **systems-design simulation**, not a billing enforcer.

---

## Quickstart

```bash
npm install
npm run verify                 # unit tests + demo + compare
npm run compare -- --requests 200 --seeds 5
npm run demo                   # classic mesh vs partition table

# Live twin + Redis
docker compose up -d           # or: npm run redis:up
npm run dev:redis
# open http://127.0.0.1:8787/docs/sim-dual.html
# → Run live · Run bench · overshoot strip + scorecards
```

| Script | Purpose |
|--------|---------|
| `npm test` | Vitest kill-gates + compare unit tests |
| `npm run compare` | Analysis matrix (memory if no `REDIS_URL`) |
| `npm run compare:redis` | Same matrix on Redis |
| `npm run dev` / `dev:redis` | Twin API + UI |
| `npm run bench` | In-process ops/s → [docs/bench.md](./docs/bench.md) |
| `npm run redis:up` / `down` | Fallback Redis without Compose |

---

## Guarantees & non-guarantees

**This project guarantees**

- Isolated per-node gossip state; counts move only over the simulated network.
- Central path: per-user `allowed ≤ L` while the store is up (atomic check-and-increment).
- Fair compare: identical `LoadEvent`s and locked parameters on both paths.

**This project does not guarantee**

- Exact global caps on the gossip path (partitions **over-allow** by design).
- Production multi-host latency, multi-AZ Redis, or billing-grade enforcement.
- That in-process p99 equals WAN RTT.

---

## Library surface

```ts
import { Cluster, runBenchMatrix, LoadBalancer } from "./src/index.js";

const c = Cluster.init({
  nodes: ["n1", "n2", "n3"],
  limit: 10,
  gossipFanout: 2,
  ttlTicks: 3,
  seed: 1,
});

c.request("n1", "u1"); // { allowed, estimate, local, limit }
c.tick();
c.partition("n3");
c.heal();
```

---

## Project layout

```text
src/           Cluster, Node, Network, limiters, LB, TwinEngine, bench-runner
scripts/       demo, compare, dev-server, microbench, redis helpers
tests/         isolation, central store, LB, metrics, live, bench
docs/          architecture, compare-results, RESUME, sim UIs, bench snapshot
```

---

## License

MIT
