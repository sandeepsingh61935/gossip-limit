# gossip-limit

**Approximate fleet quota** via **gossip** of per-node request counters.

In-process **network simulation** (not a multi-host deployment): each gateway node keeps isolated state and exchanges counters with fanout push gossip. Useful mental model for edge rate limiting **without** a shared counter store.

> Spec: [SPEC.md](./SPEC.md) · Architecture: [docs/architecture.md](./docs/architecture.md) · **Pan/zoom diagrams:** [docs/architecture-viewer.html](./docs/architecture-viewer.html) · **Live sim (pixel):** [docs/sim.html](./docs/sim.html) · Bench: [docs/bench.md](./docs/bench.md) · Glossary: [CONTEXT.md](./CONTEXT.md)
>
> Do not treat this as production rate limiting.

## Status

`npm run verify` is green — kill-gates pass (unit isolation/stale + mesh vs partition demo).

## Guarantees

- Per-node state is isolated; counts move only over the simulated network.
- Under full mesh, nodes converge on a shared **estimate** of fleet volume (eventual).
- Single node never admits more than `limit` based on its own local count alone in the trivial N=1 case; with N&gt;1, admission uses the gossip estimate.

## Non-guarantees

- **Not** an exact global cap.
- **Not** strongly consistent.
- Partitions **over-allow** (each component underestimates global volume).
- Overshoot grows with message delay, fanout gaps, and concurrent requests between gossip ticks.
- Does **not** replace Redis/central limiters for billing-grade enforcement.

## Why not Redis?

| Approach | Fit |
|----------|-----|
| Central counter (Redis, etc.) | Strict global caps, billing, simple ops story |
| Sticky sessions + local limit | Easy, uneven load, weak if clients spread |
| **Gossip approximate quota** | Soft abuse throttle at many edges; no central hot key; AP-flavored |

### Comparative analysis (in-repo)

Same fixed load against **gossip** vs an **in-process Redis-style counter** (not a real Redis deploy):

```bash
npm run compare
```

| Concept | Gossip | Central (simulated) |
|---------|--------|---------------------|
| Global exactness | Approximate; overshoot OK | `allowed ≤ limit` while store up |
| Shared hot key | No | Yes (one counter map) |
| Partition | Components **over-allow** | Irrelevant to total (one store) |
| Store / dependency down | Admits continue | **Fail-closed** denies (default) |
| Node death | Counts expire via TTL; can under-count | Survives if store survives |

Library seam: `Limiter` + `GossipLimiter` + `CentralLimiter` / `CentralStore`.

Sim UI: mode **gossip | central** (see `docs/sim.html`).

## Quickstart

```bash
npm install
npm run verify   # tests + demo + compare; must be green before resume claims
npm test         # vitest kill-gates + central compare unit tests
npm run demo     # mesh vs partition overshoot table
npm run compare  # gossip vs central tradeoff table
npm run bench    # in-process ops/s + heap snapshot → docs/bench.md
```

Open the visual mesh sim in a browser:

```bash
open docs/sim.html   # or: python -m http.server -d . 5173  →  http://localhost:5173/docs/sim.html
```

### Library surface

```ts
import { Cluster } from "./src/cluster.js";

const c = Cluster.init({
  nodes: ["n1", "n2", "n3"],
  limit: 10,
  gossipFanout: 2,
  ttlTicks: 3,
  seed: 1, // deterministic peer pick
});

c.request("n1", "u1"); // { allowed, estimate, local, limit }
c.tick();               // one gossip round
c.partition("n3");
c.heal();
c.kill("n2");
c.status();
c.getOracleAllowedTotal();
```

## Demo load (fixed)

3 nodes · limit 10 · 30 round-robin requests · mesh vs isolated node · expect `allowed_partition > allowed_mesh`.

## Benchmarks (in-process)

Full grid + method: **[docs/bench.md](./docs/bench.md)** · re-run with `npm run bench`.

These are **single-process TypeScript simulation costs** on the cluster facade. They are **not** multi-host gossip latency, **not** production edge QPS, and **not** a Redis comparison.

Headline snapshot (Node v24 · linux/x64 · i5-8250U · 7 outer runs, mean):

| bench | mean | ops/s |
|-------|------|------:|
| `request` nodes=3 users=1 | 114 ns | 8.8M |
| `request` nodes=51 users=1000 | 196 ns | 5.1M |
| `tick` nodes=3 users=1 | 3.5 µs | 282k |
| `tick` nodes=51 users=1000 | **13.1 ms** | 76 |
| `request+tick` nodes=3 users=1 rpt=1 | 3.7 µs | 270k |
| scenario demo-mesh (30 req + ticks) | 129 µs / scenario | 7.8k |

**Takeaway:** admission is cheap; **gossip `tick` dominates** as node count × populated user maps grow (fanout push clones counters).

## License

MIT
