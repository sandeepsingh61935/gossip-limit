# Resume & interview kit — gossip-limit

Use these as-is or trim. **Keep the sim caveat** so you stay credible.

---

## One-liners (pick one)

1. **Systems:** Built a fair twin simulation of gossip-based approximate rate limiting vs Redis atomic quotas to quantify consistency, availability, and coordination-cost tradeoffs under identical load.
2. **Backend:** Implemented epidemic fleet counters and a Redis-backed central limiter behind one load-balancer + event stream, with multi-scenario analysis (partition-heal, store-down, slow store, hot-key).
3. **Short:** In-process AP vs CP rate-limit twin: shared load, honest per-user overshoot, Redis path, dual-pane live UI.

---

## Bullet bank (experience / projects)

### Strong (recommended)

- Designed and implemented **gossip-limit**, an in-process **twin** of **approximate fleet quota (epidemic counters)** vs **central Redis atomic admit**, driven by a **shared LoadEvent stream** and **edge load balancer** so both paths observe identical traffic.
- Formalized multi-tenant **overshoot** as `Σ max(0, allows_u − L)` (not `total − limit`), with run/window metrics, max/p95, and live per-user tables for both paths.
- Built an **analysis matrix** (mesh, hot-key 80%, partition-then-heal, store-down, slow-store) plus **multi-seed** CLI aggregation; showed gossip **over-admits under partition** (~10 overshoot during cut → 0 after heal) while central stayed at **0** overshoot.
- Demonstrated **availability vs safety**: on store-down, central **fail-closed** (0 allows) while gossip continued admitting; measured **coordination cost** (~6 gossip messages/admit vs 1 Redis INCR/admit) and injected store latency (p99 ~26ms @ 25ms delay).
- Shipped a **pixel dual-pane UI** and TypeScript library seams (`Limiter`, `CounterStore`, `TwinEngine`) with unit tests and reproducible compare scripts — labeled as a **systems-design simulation**, not production billing enforcement.

### Compact (3 bullets)

- Built gossip vs Redis rate-limit **twin** under identical synthetic load (LB + shared events).
- Quantified **safety / availability / cost**: partition overshoot, fail-closed store-down, msgs vs INCR, slow-store latency.
- Delivered analysis CLI, multi-seed summaries, and live dual-pane scorecards in TypeScript.

### Skills-facing

- **Distributed systems:** gossip / epidemic state, AP vs CP tradeoffs, fail-closed vs fail-open, load balancing to stateless edges.
- **Backend:** TypeScript, Redis atomic check-and-increment (Lua), clean ports/adapters (`CounterStore`, `Limiter`).
- **Measurement:** fair A/B harness, scenario matrix, multi-seed stability, latency + cost telemetry (not vanity QPS alone).

---

## STAR (60–90s interview story)

| | |
|--|--|
| **S** | Edge fleets often need soft quotas without a global hot key; Redis is exact but couples availability to the store. |
| **T** | Show the tradeoff **honestly** under the **same load**, not two unrelated demos. |
| **A** | Built in-process gossip mesh + central path; LB routes; one event stream; per-user overshoot math; scenarios for partition-heal, store-down, slow store, hot-key; UI + multi-seed CLI. |
| **R** | Part-heal: gossip overshoot ~10 during cut, 0 after; central 0. Store-down: central 0 allows, gossip continues. Cost: ~6 msgs vs 1 INCR per admit. Explicit non-claim: sim ≠ prod RTT. |

---

## What to say if they push “is this production?”

> It’s a **controlled simulation** to make the AP/CP rate-limit tradeoff measurable and interview-defensible. Production would add real networks, multi-AZ Redis, auth, and SLOs — the **seams** (`Limiter`, `CounterStore`) are where those adapters plug in.

---

## Keywords (ATS-ish)

`distributed systems` · `gossip protocol` · `rate limiting` · `Redis` · `TypeScript` · `load balancing` · `eventual consistency` · `fail-closed` · `systems design` · `benchmarking` · `observability metrics`

---

## Link pack

| Artifact | Path |
|----------|------|
| Repo home | [README.md](../README.md) |
| Numbers | [compare-results.md](./compare-results.md) |
| Twin UI | [sim-dual.html](./sim-dual.html) |
| Architecture | [architecture.md](./architecture.md) |
