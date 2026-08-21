# gossip-limit

In-process simulation of **approximate fleet quota via gossip**, compared to a **central Redis (or memory) counter** under the **same load**.

Gossip edges keep local counts and push them to peers. Admission uses a local estimate. There is no shared counter on that path, so partitions can **over-allow**. The central path does an atomic check-and-increment (Redis when `REDIS_URL` is set) and is **fail-closed** if the store is down.

This is a systems-design / teaching sim, not production rate limiting.

## Docs

- [docs/sim-dual.html](./docs/sim-dual.html) — live twin UI (gossip vs central)
- [docs/sim.html](./docs/sim.html) — classic gossip mesh lab
- [docs/compare-results.md](./docs/compare-results.md) — scenario results
- [docs/architecture.md](./docs/architecture.md) — design notes
- [docs/bench.md](./docs/bench.md) — in-process ops/s snapshot
- [SPEC.md](./SPEC.md) · [CONTEXT.md](./CONTEXT.md)

## Results (short)

Params: 3 nodes, limit 10, 200 requests, random LB.

| Scenario | Gossip | Central |
|----------|--------|---------|
| Healthy mesh | Overshoot 0 | Overshoot 0 |
| Partition then heal | Overshoot ~10 during cut, 0 after | Overshoot 0 |
| Store down | Still admits | Allow 0 (fail-closed) |
| Slow store 25ms | Fast admit | p99 ~25ms+ |

Overshoot is per-user: sum of max(0, allows − limit), not total allows − limit.

Cost under mesh load is roughly several gossip messages per admit vs one store op per admit on the central path.

Full tables: [docs/compare-results.md](./docs/compare-results.md).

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
