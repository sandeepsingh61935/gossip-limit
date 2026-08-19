# gossip-limit — merged spec

Portfolio backend MVP: **approximate fleet quota** via **gossip** of per-node counters.  
Merged from project design grill + weakness-elimination grill.

**Status:** Spec locked. Weaknesses eliminated only when `npm run verify` is green.

---

## 1. Goals

| Item | Decision |
|------|----------|
| Primary job | Resume skim + “tell me about a project” |
| Depth | Enough for a systems/backend interview deep-dive |
| Audience | Platform / infra leaning |
| Time box | **4–6 hours** hard |
| Language | **TypeScript** (Node; Bun optional) |
| Integrity rule | Isolated node state + message bus — **no shared counter** |

**Non-goals:** multi-host deploy, sticky sessions, sliding window, token bucket, real HTTP proxy to upstreams, HTML dashboard, “Go-like perf” claims, replacing Redis.

---

## 2. Core design

### Allow semantics
On node A, for user U in the current fixed window:

```text
estimate = A.local[U] + sum(fresh peer snapshots' counts for U)
allow if estimate < limit
```

### Window
- Fixed **60s** windows (or logical window id in simulation).
- On rollover: clear `local`, bump window, drop peer snapshots for old window.

### Gossip
- **Fanout = 2** random **reachable** peers per tick (push).
- Payload: `{ nodeId, windowStart, counts }`.
- Receiver stores/replaces `peerViews[from]` with `receivedAt` / tick stamp.
- In-process transport: **sync** `Network.deliver` (deterministic tests/demo).
- Multi-hop / transitive rumor: **out of scope** unless verify already green and time left.

### Freshness / death
- Snapshot **fresh** if age ≤ **TTL ticks** (default **3**).
- `kill(node)`: remove from cluster; others stop delivering; snapshots expire after TTL.
- Status may show `fresh | stale | missing` (nice-to-have).

### Partition
- `partition({ isolate: nodeId })` — cut edges to/from node (or equivalent).
- `heal()` — full mesh restored.
- Demo **must** compare mesh vs partition under the **same** fixed load.

### Oracle (telemetry only)
- Counts **allows** (admitted requests) globally for scoring.
- **Never** read inside `allow()`.
- Used for overshoot table: `overshoot = max(0, allowed - limit)`.

### Network model
- Explicit `Network`: deliver or drop by edge set.
- Each `Node`: **private** `local`, `peerViews`, `peers` — no package-level counters.

---

## 3. API / surface

Verify does **not** require HTTP. Optional thin HTTP later.

**Cluster library surface:**

| Op | Purpose |
|----|---------|
| `init({ nodes, limit, gossipFanout, ttlTicks })` | Create cluster |
| `request({ nodeId, userId })` | Try allow; returns `{ allowed, estimate, local, limit }` |
| `tick()` | One gossip round (all nodes fanout push) |
| `partition({ isolate })` | Isolate node |
| `heal()` | Restore mesh |
| `kill(nodeId)` | Remove node |
| `status()` | Per-node local + peerViews + estimates |
| `oracle.allowedTotal` | Telemetry |

Optional HTTP mirror: `init`, `request`, `tick`, `partition`, `heal`, `kill`, `status`, `oracle/debug`.

---

## 4. Repo layout

```text
gossip-limit/
  package.json          # test, demo, verify
  SPEC.md               # this file
  README.md
  src/
    network.ts
    node.ts
    cluster.ts
    oracle.ts
    index.ts
    api.ts              # optional
  scripts/demo.ts
  tests/*.test.ts
```

**Scripts:**

```json
"test": "vitest run",
"demo": "tsx scripts/demo.ts",
"verify": "npm test && npm run demo"
```

---

## 5. Weakness kill-gates (mandatory)

Weaknesses are **not** eliminated by this doc. They die only when gates pass.

| Weakness | Kill-gate |
|----------|-----------|
| Fake distribution / shared state | Test: n1-only increment → n2 estimate unchanged until tick/deliver; demo shows divergent `local` maps |
| Overselling accuracy | README: “approximate” + **Guarantees** + **Non-guarantees**; demo overshoot table |
| Weak partition story | `demo.ts`: mesh **and** partition; **exit ≠ 0** if `allowed_partition <= allowed_mesh` |
| Zombie counts | `kill` + TTL; test: estimate drops within 3 ticks |
| Dishonest tests | Never assert global `allowed === limit`; require local cap + (isolation/gossip or stale) |
| Production cosplay | Ban: “production-ready”, “exactly enforces”, “strong consistency”, “replaces Redis”. Require: “in-process network simulation” |
| Clock pressure | See cut order — never cut isolation, estimate-allow, partition, honest README |

### Exact verify assertions

**`npm test`:**
1. Single node never allows more than `limit` in-window.
2. Isolation: n1 local++ → n2 unchanged pre-gossip; after tick, n2 sees n1 counts.
3. Stale: kill node with counts → after 3 ticks, counts excluded from estimates.

**`npm run demo`:**
4. Fixed load (below): `allowed_partition > allowed_mesh`.
5. Print table: mesh/partition allowed + oracle + overshoot.
6. Print per-node `local` checkpoint (divergence visible mid-run).

### Fixed demo load
- 3 nodes, `limit = 10`, fanout 2, TTL 3 ticks  
- 30 requests round-robin across nodes  
- Gossip tick on a fixed schedule (e.g. every request or every K — **deterministic**)  
- Repeat identical pattern under **full mesh** vs **n3 isolated**  
- Same RNG seed if peer choice is random  

### No-resume-until
1. `npm run verify` exit 0  
2. README has guarantees / non-guarantees / in-process simulation  
3. Resume bullets say **approximate**; do not claim Redis replacement  
4. You can explain partition over-allow cold  

If verify is red: **do not** list fleet-quota claims. Emergency downgrade only: “gossip membership playground” without quota claims.

---

## 6. Cut order (clock wins)

Drop first → last:

1. Multi-hop gossip  
2. Soft global bound tests (`allowed <= limit + N`)  
3. Background ticker (manual `tick` OK)  
4. `fresh|stale|missing` labels  
5. HTTP API  
6. Kill/stale **only if forced** — then do not claim death handling on resume  

**Never cut:** per-node isolation, estimate-based allow, partition/heal, demo numbers, honest README copy.

---

## 7. README / resume copy

### Required framing
- Approximate fleet quota via gossip  
- In-process network simulation  
- Guarantees vs non-guarantees  
- Why not Redis (strict/billing vs edge abuse soft cap)  

### Banned phrases
- production-ready  
- exactly enforces  
- strong consistency  
- replaces Redis  

### Resume pack (when verify green)

- Approximate fleet quota via epidemic/gossip counter exchange (TypeScript)  
- Per-node state, fanout push, partition injection, stale expiry  
- Measured overshoot vs telemetry oracle; documented AP-style tradeoffs vs centralized limiters  

### Interview soundbite
> Intentionally approximate. Gateways share counters epidemically—no central hot key. You pay with bounded overshoot and weaker behavior under partition. Hard billing caps → central store; edge abuse throttle → this tradeoff can be enough.

---

## 8. Done bar (merged)

- [ ] ≥3 nodes, separate state, fanout-2 push gossip  
- [ ] Allow uses estimate; oracle not in allow path  
- [ ] Partition demo: higher over-allow than mesh  
- [ ] Kill + stale TTL tested  
- [ ] `demo.ts` prints table; `npm run verify` green  
- [ ] README framing complete  
- [ ] Resume uses approximate pack only after green  

---

## 9. Implementation order (4–6h)

1. `Network` + `Node` + local-only allow  
2. Gossip tick + estimate allow  
3. Oracle telemetry  
4. Partition/heal + demo mesh vs partition assert  
5. Kill + stale TTL + tests  
6. README + verify script  

**Day-one code goal:** three nodes, gossip on, denies before ~2× limit under scripted load; then lock partition assert.
