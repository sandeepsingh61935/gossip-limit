# gossip-limit

**Approximate fleet quota** via **gossip** of per-node counters — compared honestly to a **central / Redis** path under the **same load**.

In-process network simulation (not multi-host prod). Built to explain **AP vs CP rate limiting**: partitions over-allow on gossip; Redis stays exact while up and **fail-closed** when down.

> Spec: [SPEC.md](./SPEC.md) · Architecture: [docs/architecture.md](./docs/architecture.md) · **Compare results:** [docs/compare-results.md](./docs/compare-results.md) · Microbench: [docs/bench.md](./docs/bench.md) · Glossary: [CONTEXT.md](./CONTEXT.md)  
> **Live twin UI:** [docs/sim-dual.html](./docs/sim-dual.html) (via `npm run dev:redis`) · Classic mesh lab: [docs/sim.html](./docs/sim.html)

**Do not treat this as production rate limiting.**

---

## Resume / interview highlights

Copy-paste bullets (keep the caveats):

- Designed and built an **in-process twin** of **gossip-based approximate fleet quota** vs **central Redis atomic admit**, driven by a **shared `LoadEvent` stream** and **load balancer** (rr / random / sticky) so both paths see identical traffic.
- Defined **honest multi-tenant overshoot** as `Σ_u max(0, allows_u − L)` (not `total − L`), with run/window metrics, max/p95, and per-user tables.
- Ran an **analysis matrix** (mesh, hot-key 80%, partition-then-heal, store-down, slow-store 5/25ms) with **multi-seed** CLI summaries and a pixel dual-pane UI scorecard.
- Showed **partition-then-heal**: gossip overshoot **~10 during cut → 0 after heal**; central overshoot **0**; **store-down**: central allows **0** (fail-closed) while gossip continues; **cost**: ~**6 gossip msgs/admit** vs **1 Redis INCR/admit**.
- Explicit non-claims: in-process latency ≠ prod WAN RTT; sim is a **teaching / systems-design artifact**, not a billing enforcer.

**One-liner:** *Fair A/B of epidemic vs centralized quota under identical synthetic load — safety, availability, and coordination cost.*

---

## Status

`npm run verify` · unit + demo + compare · twin UI + analysis bench green.

| Seam | Role |
|------|------|
| `LoadBalancer` | client → edge (no quota state) |
| `GossipLimiter` | local + peer estimate admit |
| `CentralLimiter` + `CounterStore` | Redis Lua / memory atomic admit |
| `TwinEngine` / `LiveWorld` | same events → both paths |
| `bench-runner` | scenario matrix + multi-seed |

---

## Comparative results (headline)

Params: **3 nodes · L=10 · N=200 · LB=random · seed `0x90551b`**.  
Overshoot = **Σ max(0, allows_u − L)**. Full tables: **[docs/compare-results.md](./docs/compare-results.md)**.

### Memory store (primary finish run)

| scenario | gossip allow | central allow | g overshoot Σ | c overshoot Σ | cost note |
|----------|-------------:|--------------:|--------------:|--------------:|-----------|
| mesh / uniform | 50 | 50 | 0 | 0 | gMsgs 1200 · storeOps 200 |
| mesh / hot-key 80% | 50 | 50 | 0 | 0 | same N, hot key |
| **partition → heal** | **20** | **10** | **10** (during=10, after=0) | **0** | AP over-admit under cut |
| **store down** | 50 | **0** | 0 | 0 | central fail-closed |
| slow store 25ms | 50 | 50 | 0 | 0 | central p99 **~26ms** |

### Multi-seed (R=5) — part-heal stability

| metric | mean [min, max] |
|--------|-----------------|
| gossip allow | 19.8 [19, 20] |
| central allow | 10.0 [10, 10] |
| gossip overshoot | **9.8 [9, 10]** |
| central overshoot | **0 [0, 0]** |

### Redis backend

Same shape with real Redis (`npm run compare:redis`): part-heal **gOver=10 / cOver=0**; store-down **cAllow=0**; healthy central p99 ~**0.3ms** (local Redis), not WAN.

```bash
npm run compare -- --requests 200 --seeds 5
npm run compare:redis -- --requests 200 --seeds 5
```

---

## Guarantees / non-guarantees

**Guarantees**

- Per-node state isolated; gossip only via simulated network delivers.
- Central: `allowed ≤ L` per user while store up (atomic check-and-incr).
- Fair compare: identical events + locked params both paths.

**Non-guarantees**

- Gossip is **not** an exact global cap; partitions **over-allow**.
- Not strongly consistent; not billing-grade.
- UI/CLI latency is **in-process** (+ optional DelayStore), not multi-host RTT.

---

## Quickstart

```bash
npm install
npm run verify              # tests + demo + compare
npm test
npm run demo                # classic mesh vs partition table
npm run compare -- --requests 200 --seeds 5
npm run bench               # micro ops/s → docs/bench.md

# Redis twin
docker compose up -d        # or: npm run redis:up
npm run compare:redis -- --requests 200 --seeds 5
npm run dev:redis
# → http://127.0.0.1:8787/docs/sim-dual.html
#    Run live · Run bench · overshoot strip + scorecards
```

### Twin UI

[`docs/sim-dual.html`](./docs/sim-dual.html) — left **gossip mesh**, right **LB → edge → Redis**, shared multi-user load, **overshoot strip**, analysis **scorecards** (Gossip | Central | Δ).

[`docs/sim.html`](./docs/sim.html) — classic single-canvas gossip lab.

---

## Why not only Redis?

| Approach | Fit |
|----------|-----|
| Central counter (Redis) | Strict caps, billing, simple ops; hot key + availability coupling |
| Sticky + local limit | Easy; weak if clients spread |
| **Gossip approximate quota** | Soft edge throttle; no shared counter; AP overshoot under partition |

This repo **implements both** and measures the tradeoff under the same load.

---

## Library surface

```ts
import { Cluster, TwinEngine, runBenchMatrix } from "./src/index.js";

const c = Cluster.init({
  nodes: ["n1", "n2", "n3"],
  limit: 10,
  gossipFanout: 2,
  ttlTicks: 3,
  seed: 1,
});
c.request("n1", "u1");
c.tick();
c.partition("n3");
```

---

## Benchmarks

| Kind | Doc | Command |
|------|-----|---------|
| **Correctness / tradeoff matrix** | [docs/compare-results.md](./docs/compare-results.md) | `npm run compare` |
| **In-process ops/s** | [docs/bench.md](./docs/bench.md) | `npm run bench` |

Microbench headline (not a Redis bakeoff): admission ~100–200ns; **gossip `tick` dominates** as nodes × user maps grow.

---

## License

MIT
