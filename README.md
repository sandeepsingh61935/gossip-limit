# gossip-limit

**Approximate fleet quota** via **gossip** of per-node request counters.

In-process **network simulation** (not a multi-host deployment): each gateway node keeps isolated state and exchanges counters with fanout push gossip. Useful mental model for edge rate limiting **without** a shared counter store.

> Spec: see [SPEC.md](./SPEC.md). Do not treat this as production rate limiting.

## Status

Scaffold / spec only until `npm run verify` is green.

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

## Quickstart (after implement)

```bash
npm install
npm run verify   # tests + demo; must be green before resume claims
```

## Demo load (fixed)

3 nodes · limit 10 · 30 round-robin requests · mesh vs isolated node · expect `allowed_partition > allowed_mesh`.

## License

MIT (or your choice once code lands).
