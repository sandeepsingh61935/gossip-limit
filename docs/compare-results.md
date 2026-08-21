# Comparative analysis results — gossip vs central

> **Claim (read first):** identical synthetic `LoadEvent` stream · in-process sim ·  
> **not** production WAN RTT or multi-AZ cost.  
> Overshoot = `Σ_u max(0, allows_u − L)` (per-user), not `totalAllows − L`.

Re-run:

```bash
npm run compare -- --requests 200 --seeds 5          # memory store
npm run compare:redis -- --requests 200 --seeds 5    # real Redis when up
# UI scorecards: npm run dev:redis → docs/sim-dual.html → Run bench
```

## Locked parameters

| Param | Value |
|-------|------:|
| nodes | n1, n2, n3 |
| limit L | 10 |
| requests N | 200 |
| LB | random |
| seed (primary) | `0x90551b` |
| multi-seed R | 5 (memory run below) / 3 (Redis run) |

## Primary matrix (memory store)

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

## Redis backend (same matrix, N=200, R=3 seeds)

Same outcome shape; central p99 rises slightly (~0.3ms) vs memory (~0.01ms) on healthy paths. Injected slow-store still dominates (~26ms @ 25ms delay).

| headline | gossip | central (Redis) |
|----------|--------|-----------------|
| part-heal overshoot | **10** during cut, **0** after heal | **0** always |
| store-down allows | continues (~50) | **0** (fail-closed) |
| cost model | ~6 gossip msgs/admit (fanout mesh) | **1** store op/admit |

## Tradeoff map (system-design axes)

| Axis | Scenario evidence | Gossip | Central |
|------|-------------------|--------|---------|
| **Consistency / safety** | part-heal, mesh | overshoot under cut | overshoot 0 while store up |
| **Availability** | store-down | keeps admitting | fail-closed (0 allows) |
| **Partition behavior** | part-heal during/after | overshoot during only | unchanged total cap |
| **Coordination cost** | mesh cost columns | ~6 msgs/admit | 1 store op/admit |
| **Latency cost** | slow-5ms / slow-25ms | ~0 in-process | ~delay + overhead |
| **Fairness of A/B** | all rows | same LoadEvents + params | same LoadEvents + params |

## How to read this (interview / resume)

1. **Fairness:** both paths see the **same** LB-routed events; only the admit mechanism differs.  
2. **Safety:** central keeps `overshoot = 0` while the store is up; gossip **over-admits under partition** (AP).  
3. **Availability:** store-down → central deny-all; gossip still admits.  
4. **Cost:** gossip pays **message fanout**; central pays **atomic INCR** (and latency if store is slow).  
5. **Heal:** overshoot accrues **during** the cut, not after heal — convergence does not rewrite history.  
6. **Non-claim:** p99 here is in-process (+ DelayStore), not multi-AZ Redis RTT.

Resume copy-paste: [RESUME.md](./RESUME.md)

## Related

- Microbench (ops/s, not correctness): [bench.md](./bench.md)  
- Twin UI: [sim-dual.html](./sim-dual.html)  
- Architecture: [architecture.md](./architecture.md)
