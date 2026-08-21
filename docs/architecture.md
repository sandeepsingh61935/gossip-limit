# gossip-limit — Architecture

System design for **approximate fleet quota via gossip**, with a **comparative central (Redis) baseline**.

Related: [SPEC.md](../SPEC.md) · [README.md](../README.md) · [CONTEXT.md](../CONTEXT.md) · [sim.html](./sim.html)

**Interactive diagrams:** open [`architecture-viewer.html`](./architecture-viewer.html) (serve `docs/` if needed).

**Status of paths**

| Path | Reality |
|------|---------|
| Gossip fleet (Node / Network / Cluster) | **In-process network simulation** — implemented |
| `Limiter` seam + `CounterStore` port | **Implemented** |
| Memory central adapter | **Implemented** (tests / offline fallback) |
| **Real Redis** central backend | **Implemented** — `RedisCounterStore` + Lua admit · primary: `docker compose up -d` · fallback: `npm run redis:up` |
| Shared `LoadEvent` + `TwinEngine` | **Implemented** |
| Dual-pane UI + dev server | **Implemented** — `npm run dev` · `docs/sim-dual.html` |
| Multi-host gossip transport | **Out of scope** |

---

## 1. Problem framing

**Problem:** N gateway instances each see only local traffic. A global per-user quota is desired.

**Two approaches under one admit seam:**

| | **Gossip** | **Central (Redis)** |
|--|------------|---------------------|
| State | Per-node `local` + peer snapshots | One shared counter per user |
| Admit | `local + Σ fresh peers < limit` | atomic `count < limit` then incr |
| Coordination | Epidemic fanout push | Every admit hits the store |
| Partition | Components **over-allow** | Total unchanged if store reachable |
| Store / process death | Dead node counts expire via TTL → under-count | Fail-closed (default) when store down |
| Fit | Soft edge abuse throttle | Hard / billing-grade cap |

**Gossip consistency posture:** AP-flavored — exact global enforcement is a non-goal.

**Central posture:** CP-leaning on the counter while Redis is up; availability collapses to fail-closed (or documented fail-open) when the store is down.

---

## 2. High-level design (HLD)

### 2.1 System context (target)

```mermaid
flowchart TB
  DEV["Developer / CI / browser"]
  DEV --> API["Compare API · event schedule"]
  DEV --> SCRIPTS["demo · compare · verify"]

  subgraph HOST["One machine · dev"]
    direction TB
    API --> GL["GossipLimiter"]
    API --> CLIM["CentralLimiter"]
    GL --> CLUSTER["Cluster · Nodes · Network · Oracle"]
    CLIM --> REDIS[("Redis\nREDIS_URL")]
    SCRIPTS --> GL
    SCRIPTS --> CLIM
  end

  API --> UI["Dual-pane sim UI"]
  SCRIPTS --> TABLE["Overshoot / tradeoff tables"]
```

*Today:* scripts and tests call `Cluster` / `CentralLimiter` in-process; UI embeds a JS twin of the domain. *Target:* server owns both limiters + shared load events; UI renders only.

### 2.2 Logical view — dual admit paths

```mermaid
flowchart TB
  LOAD["Shared client load\nsame t · userId · target nodeId"]

  subgraph LEFT["Left pane · Gossip"]
    G1["Gateway n1"]
    G2["Gateway n2"]
    G3["Gateway n3"]
    G1 -.->|fanout push| G2
    G2 -.->|fanout push| G3
  end

  subgraph RIGHT["Right pane · Central"]
    E1["Edge n1"]
    E2["Edge n2"]
    E3["Edge n3"]
    STORE[("Shared counter\nRedis or test double")]
    E1 --> STORE
    E2 --> STORE
    E3 --> STORE
  end

  LOAD --> G1
  LOAD --> G2
  LOAD --> G3
  LOAD --> E1
  LOAD --> E2
  LOAD --> E3
```

**Invariant for fair compare:** one **event stream** `(t, userId, nodeId)` feeds both panes. Only the admit implementation differs.

### 2.3 Deployment view (honest)

```mermaid
flowchart LR
  subgraph NOW["Implemented now"]
    TS["TypeScript process"]
    HEAP["Cluster + in-memory CentralStore"]
    TS --> HEAP
  end

  subgraph TARGET["With Docker + Redis"]
    TS2["TypeScript process"]
    HEAP2["Cluster in heap"]
    R[("Redis via Compose")]
    UI["Browser dual-pane"]
    TS2 --> HEAP2
    TS2 --> R
    UI --> TS2
  end

  OUT["Still out of scope:\nmulti-host gossip · K8s mesh"]
  TARGET -.-> OUT
```

### 2.4 Capability map

```mermaid
flowchart TD
  ROOT["gossip-limit"] --> AD["Admission via Limiter.tryAllow"]
  AD --> GO["Gossip path: estimate · local++ · fanout · TTL"]
  AD --> CE["Central path: atomic shared incr"]
  GO --> FA["Failure: partition · heal · kill"]
  CE --> SD["Failure: store down fail-closed"]
  FA --> CMP["Compare: same load · Δallowed · overshoot"]
  SD --> CMP
  CMP --> VE["Verify: test · demo · compare"]
```

### 2.5 Request path — gossip (unchanged core)

```mermaid
sequenceDiagram
  autonumber
  actor Load as Load
  participant L as GossipLimiter
  participant C as Cluster
  participant N as Node
  participant O as Oracle
  participant Net as Network

  Load->>L: tryAllow(nodeId, userId)
  L->>C: request(nodeId, userId)
  C->>N: tryAllow(userId)
  N->>N: estimate = local + fresh peers
  alt estimate less than limit
    N->>N: local++
    N->>O: recordAllow
    N-->>L: allowed true
  else
    N-->>L: allowed false
  end

  Note over Load,Net: Gossip is NOT on the request path
  Load->>C: tick
  C->>Net: fanout deliver snapshots
  Net->>N: ingest if edge up
```

### 2.6 Request path — central (Redis target)

```mermaid
sequenceDiagram
  autonumber
  actor Load as Load
  participant L as CentralLimiter
  participant S as CentralStore / Redis

  Load->>L: tryAllow(nodeId, userId)
  Note over L: nodeId is routing only — not part of the key
  L->>S: atomic tryIncrement(userId, limit)
  alt store down
    S-->>L: null
    L-->>Load: deny fail-closed
  else count less than limit
    S-->>L: allowed + new count
    L-->>Load: allowed true
  else at cap
    S-->>L: denied + count
    L-->>Load: allowed false
  end
```

### 2.7 Partition vs store-down (compare scenarios)

```mermaid
flowchart TB
  subgraph G["Gossip left"]
    GP["partition isolate n3"] --> GOV["over-allow\ncomponents underestimate"]
    GK["kill node"] --> GST["TTL drops peer counts\nunder-count risk"]
  end

  subgraph C["Central right"]
    CP["partition edges"] --> CIG["ignored for total\nif store up"]
    CS["store down"] --> CFC["fail-closed\nno admits"]
  end
```

### 2.8 Consistency / tradeoff view

```mermaid
flowchart TB
  subgraph HARD["Harder global cap"]
    REDIS["Real Redis central\nhigh coordination"]
  end

  subgraph SOFT["Softer / approximate cap"]
    STICKY["Sticky local only"]
    GOSSIP["Gossip fleet\nin-process mesh"]
  end

  STICKY --- GOSSIP
  GOSSIP --- REDIS
```

| Concept traded | Choose gossip when… | Choose central when… |
|----------------|----------------------|----------------------|
| Exactness | Soft throttle; overshoot OK | Billing / contract cap |
| Hot key | Avoid shared counter | Ops wants one source of truth |
| Partition | Prefer availability of admits | Prefer consistent deny/allow via store |
| Dependency | No Redis on admit path | Accept store as hard dependency |

---

## 3. Low-level design (LLD)

### 3.1 Module map (seams)

```mermaid
flowchart TB
  subgraph ADAPTERS["Adapters"]
    DEMO["scripts/demo.ts"]
    CMP["scripts/compare.ts"]
    TEST["tests/*"]
    API["api / dev-server target"]
    UI["docs/sim.html"]
  end

  subgraph SEAM["Admit seam"]
    LIM["limiter.ts Limiter"]
    GL["gossip-limiter.ts"]
    CL["central.ts CentralLimiter"]
  end

  subgraph GOSSIP_CORE["Gossip deep core"]
    CLUSTER["cluster.ts"]
    NODE["node.ts"]
    NET["network.ts"]
    OR["oracle.ts"]
  end

  subgraph CENTRAL_CORE["Central deep core"]
    STORE["CentralStore port"]
    MEM["Memory adapter · tests"]
    REDIS["Redis adapter · target"]
  end

  DEMO --> GL
  CMP --> GL
  CMP --> CL
  TEST --> GL
  TEST --> CL
  TEST --> NODE
  API --> GL
  API --> CL
  UI -.-> API
  UI -.->|"today: embedded JS twin"| CLUSTER

  GL --> CLUSTER
  CL --> STORE
  STORE --> MEM
  STORE --> REDIS
  CLUSTER --> NODE
  CLUSTER --> NET
  CLUSTER --> OR
  NODE --> NET
  NODE -.->|"onAllow"| OR
```

**Dependency rules**

- `Node` must not import adapters, Redis, or demo.
- Oracle / central telemetry never **feeds** gossip estimate.
- `Limiter` is the compare **interface** (test surface for admit behavior).
- Two store adapters (memory + Redis) justify the `CentralStore` port; memory is a **test double**, not the marketed central path once Redis is wired.

### 3.2 Static structure (types)

```mermaid
classDiagram
  direction TB

  class Limiter {
    <<interface>>
    +kind gossip|central
    +tryAllow(nodeId, userId) Decision
    +getAllowedTotal() number
  }

  class GossipLimiter {
    +tryAllow(nodeId, userId) Decision
  }

  class CentralLimiter {
    +tryAllow(nodeId, userId) Decision
    +failureMode fail-closed|fail-open
  }

  class CentralStore {
    <<port>>
    +isUp() bool
    +setUp(up)
    +tryIncrement(userId, limit) result|null
  }

  class Cluster {
    +request(nodeId, userId) Decision
    +tick()
    +partition(isolate)
    +heal()
    +kill(nodeId)
    +status()
  }

  class Node {
    +tryAllow(userId) Decision
    +estimate(userId) number
    +gossipOutbound()
    +ingest(msg, atTick)
  }

  class Network {
    +canDeliver(from, to) bool
    +deliver(from, to, msg)
    +pickPeers(from, fanout, rng)
  }

  class Oracle {
    +recordAllow()
    +getAllowedTotal() number
  }

  class Decision {
    +allowed
    +estimate
    +local
    +limit
  }

  class LoadEvent {
    +t
    +userId
    +nodeId
  }

  Limiter <|.. GossipLimiter
  Limiter <|.. CentralLimiter
  GossipLimiter --> Cluster
  CentralLimiter --> CentralStore
  Cluster *-- Network
  Cluster *-- Oracle
  Cluster o-- Node
  Cluster ..> Decision
  LoadEvent ..> Limiter : same stream both panes
```

### 3.3 Data model

```mermaid
erDiagram
  CLUSTER ||--|{ NODE : manages
  CLUSTER ||--|| NETWORK : owns
  CLUSTER ||--|| ORACLE : owns
  NODE ||--o{ LOCAL_COUNT : has
  NODE ||--o{ PEER_VIEW : caches
  NETWORK ||--o{ EDGE : has
  CENTRAL_STORE ||--o{ GLOBAL_COUNT : has

  NODE {
    string id PK
    int windowStart
    int currentTick
  }

  LOCAL_COUNT {
    string userId
    int count
  }

  PEER_VIEW {
    string fromNodeId
    int windowStart
    int receivedTick
  }

  EDGE {
    string fromId
    string toId
    boolean up
  }

  ORACLE {
    int allowedTotal
  }

  GLOBAL_COUNT {
    string userId PK
    int count
  }

  CENTRAL_STORE {
    boolean up
    string backend memory|redis
  }
```

### 3.4 Gossip estimate algorithm (LLD)

```mermaid
flowchart TD
  Start(["tryAllow userId"]) --> Est["estimate = local + sum fresh peer counts"]
  Est --> Cmp{"estimate < limit?"}
  Cmp -->|yes| Inc["local += 1 then onAllow"]
  Inc --> OK(["allowed true"])
  Cmp -->|no| NO(["allowed false"])
```

Fresh: same window AND age &lt; ttlTicks (kill-gate: excluded after TTL ticks).

### 3.5 Central atomic admit (target Redis)

```mermaid
flowchart TD
  Start(["tryAllow userId"]) --> Up{"store up?"}
  Up -->|no| FC["fail-closed deny"]
  Up -->|yes| Lua["Redis EVAL: if GET lt limit then INCR else deny"]
  Lua --> OK(["allowed + count"])
  Lua --> NO(["denied + count"])
```

*Implemented today:* single-threaded in-process Map (equivalent under one event loop). *Target:* Lua (or equivalent) so concurrent Node processes stay exact.

### 3.6 Gossip tick (LLD)

```mermaid
sequenceDiagram
  autonumber
  participant C as Cluster
  participant Net as Network
  participant A as NodeA
  participant B as NodeB

  C->>C: currentTick++
  C->>A: onTick
  C->>B: onTick
  C->>A: gossipOutbound
  C->>Net: pickPeers fanout=2
  Net->>B: deliver + ingest
```

### 3.7 Partition / heal / kill / store-down

```mermaid
stateDiagram-v2
  [*] --> FullMesh
  FullMesh --> Partitioned: partition isolate
  Partitioned --> FullMesh: heal
  FullMesh --> NodeLost: kill
  Partitioned --> NodeLost: kill
  NodeLost --> FullMesh: heal remaining

  [*] --> StoreUp
  StoreUp --> StoreDown: setUp false / Redis unreachable
  StoreDown --> StoreUp: recover
```

| Op | Gossip effect | Central effect |
|----|---------------|----------------|
| `partition` | Edges down; estimates diverge | Visual routing only; counter shared |
| `heal` | Full mesh among live | n/a to counter |
| `kill` | Node removed; peers TTL-expire views | Counter unchanged |
| `store down` | n/a | fail-closed denials |

### 3.8 Oracle / telemetry seam

```mermaid
flowchart TB
  subgraph GOSSIP_ALLOW["Gossip allow path"]
    TA["tryAllow"] --> EST["estimate"] --> DEC{"allow?"}
    DEC -->|yes| LOC["local++"]
    DEC -->|no| DENY["false"]
  end

  subgraph TELE["Telemetry"]
    CB["onAllow / allowedTotal++"]
  end

  LOC -.->|after commit only| CB
```

Central path increments its own `allowedTotal` on admit; still not an input to gossip estimate.

### 3.9 Shared load schedule (compare fairness)

```mermaid
sequenceDiagram
  participant Sch as EventScheduler
  participant G as GossipLimiter
  participant R as CentralLimiter

  loop same fixed or live stream
    Sch->>Sch: next LoadEvent t userId nodeId
    Sch->>G: tryAllow(nodeId, userId)
    Sch->>R: tryAllow(nodeId, userId)
    Note over G,R: Identical inputs · different decisions possible
  end
```

### 3.10 Verify / compare pipeline

```mermaid
flowchart TB
  V["npm run verify"] --> T["vitest"]
  V --> D["demo.ts mesh vs partition"]
  V --> C["compare.ts gossip vs central"]

  T --> T1["gossip kill-gates"]
  T --> T2["central exact + fail-closed"]

  C --> C1["central mesh allowed equals limit"]
  C --> C2["gossip part greater than mesh"]
  C --> C3["store-down caps admits"]
```

### 3.11 Dual-pane UI (target)

```mermaid
flowchart LR
  subgraph PAGE["docs/sim.html or server-hosted UI"]
    LEFT["Canvas gossip\nmeters · matrix"]
    RIGHT["Canvas central\nmeters · global counts"]
    DELTA["Δ allowed · Δ overshoot"]
    FAIL["Shared failures:\npartition · kill · store down"]
  end

  FAIL --> LEFT
  FAIL --> RIGHT
  LEFT --> DELTA
  RIGHT --> DELTA
```

**Today:** single canvas with mode toggle + `compare modes` table. **Target:** true side-by-side; server-fed shared events.

### 3.12 File ↔ responsibility

| File | Responsibility | Depth |
|------|----------------|-------|
| `src/node.ts` | Window, local, peerViews, estimate, allow, ingest | **Deepest** gossip domain |
| `src/network.ts` | Edges, deliver/drop, peer pick | Deep on delivery rules |
| `src/cluster.ts` | Wire nodes+network+oracle; tick; failure ops | Facade |
| `src/oracle.ts` | Allow counter only | Thin by design |
| `src/limiter.ts` | Admit **interface** | Seam |
| `src/gossip-limiter.ts` | Adapter Cluster → Limiter | Thin adapter |
| `src/central.ts` | CentralLimiter + store port / memory adapter | Deepening toward Redis adapter |
| `src/index.ts` | Public exports | Thin |
| `scripts/demo.ts` | Mesh vs partition assert | Adapter |
| `scripts/compare.ts` | Gossip vs central table + asserts | Adapter |
| `scripts/bench.ts` | In-process cost snapshot | Adapter |
| `docs/sim.html` | Pixel teaching UI (embedded domain twin today) | Adapter / target client |
| `tests/*.test.ts` | Kill-gates + central behavioral tests | Consumers of interfaces |

---

## 4. Key scenarios

### 4.1 Mesh soft-cap (gossip)

Fixed load, full mesh, tick each request → small or zero overshoot; locals diverge visibly.

### 4.2 Partition over-allow (gossip)

Same load with `n3` isolated → `allowed_partition > allowed_mesh`.

### 4.3 Kill + stale (gossip)

Kill node with counts → after TTL ticks, estimates drop that contribution.

### 4.4 Central exact mesh

Same load through `CentralLimiter` → `allowed === limit` (no overshoot) while store up.

### 4.5 Store down fail-closed

After N admits, mark store down → further `tryAllow` denied; allowed stays at pre-outage total.

### 4.6 Twin compare (target UI)

One shared event stream; left partition overshoots; right stays exact until store-down freezes admits.

---

## 5. Threats to correctness

```mermaid
flowchart TB
  subgraph Mitigated
    G1["Shared Map on gossip path"] --> P1["Node-private state + Network only"]
    G2["Oracle steers allow"] --> P2["onAllow one-way"]
    G3["Flaky exact global assert on gossip"] --> P3["Behavioral asserts only"]
    G4["Non-atomic central under multi-process"] --> P4["Redis Lua target"]
  end

  subgraph Accepted
    A1["Gossip overshoot between ticks"]
    A2["Partition / death over-allow or under-count"]
    A3["Central unavailable when store down"]
  end
```

---

## 6. Adapters roadmap

```mermaid
flowchart LR
  CORE["Node + Network + Limiter"]
  CORE --> MEM["Memory CentralStore · tests"]
  CORE --> REDIS["Redis CentralStore · target"]
  CORE --> HTTP["Compare HTTP API · target"]
  CORE --> UI["Dual-pane client · target"]
  CORE -.-> REAL["Real gossip transport · non-goal"]
```

---

## 7. Diagram index

| § | Diagram | Level |
|---|---------|-------|
| 2.1 | System context (target) | HLD |
| 2.2 | Dual admit paths | HLD |
| 2.3 | Deployment honesty | HLD |
| 2.4 | Capability map | HLD |
| 2.5–2.6 | Request paths | HLD |
| 2.7–2.8 | Failures & tradeoffs | HLD |
| 3.1–3.12 | Seams, types, algorithms, UI, files | LLD |
| 4.x | Scenarios | LLD |

Use **[architecture-viewer.html](./architecture-viewer.html)** for pan/zoom.

---

## 8. Implementation mapping checklist

- [x] `Network.canDeliver` / `deliver` — only gossip counter movement path  
- [x] `Node.tryAllow` — estimate algorithm §3.4  
- [x] `Cluster.tick` — §3.6  
- [x] `partition` / `heal` / `kill`  
- [x] Oracle one-way §3.8  
- [x] `Limiter` + `GossipLimiter` + in-memory `CentralLimiter`  
- [x] `npm run compare` behavioral asserts  
- [x] Redis adapter + Compose + `REDIS_URL`  
- [x] Atomic Lua admit  
- [x] Server-authoritative shared `LoadEvent` stream (`TwinEngine`)  
- [x] Dual-pane UI bound to server (`sim-dual.html` + `npm run dev`)  
- [x] `compare` uses Redis when URL set; memory fallback labeled  
- [ ] CI job with Redis service (optional hardening)

Architecture is satisfied for **gossip MVP + compare seam** when SPEC kill-gates and `compare` pass. **Real Redis + twin UI** are grill-locked targets, not yet completion criteria for the original portfolio MVP alone.
