# gossip-limit — Architecture

System design for an **in-process network simulation** of approximate fleet quotas via gossip.

Related: [SPEC.md](../SPEC.md) (decisions & kill-gates) · [README.md](../README.md)

**Interactive diagrams (pan / zoom / fit / fullscreen):** open [`architecture-viewer.html`](./architecture-viewer.html) in a browser.

---

## 1. Problem framing

**Problem:** N gateway instances each see only local traffic. A global per-user quota is desired without a shared counter store (e.g. Redis).

**Approach:** Each node counts locally, **pushes** counters to a fanout of peers each gossip tick, and **admits** a request only if:

```text
local[user] + sum(fresh peer snapshots[user]) < limit
```

**Consistency posture:** AP-flavored — under partition, components **over-allow**. Exact global enforcement is a non-goal.

---

## 2. High-level design (HLD)

### 2.1 System context

What sits outside the simulation vs inside.

```mermaid
C4Context
title System context — gossip-limit

Person(dev, "Developer / CI", "Runs verify, demo, tests")
System_Boundary(gl, "gossip-limit process") {
  System(sim, "Cluster simulation", "In-process gateways + network")
  SystemDb(orcl, "Telemetry oracle", "Counts allows only; not on allow path")
}
System_Ext(resume, "Resume / interview", "Consumes demo narrative")

Rel(dev, sim, "init, request, tick, partition, heal, kill")
Rel(sim, orcl, "recordAllow() on admit")
Rel(dev, resume, "green verify + honest framing")
```

*If C4 Mermaid is unavailable in your viewer, use the flowchart below.*

```mermaid
flowchart TB
  subgraph External
    DEV[Developer / CI]
    RES[Resume story / demo output]
  end

  subgraph Process["gossip-limit (single OS process)"]
    CL[Cluster facade]
    NET[Network fabric]
    N1[Node n1]
    N2[Node n2]
    N3[Node n3]
    OR[Oracle telemetry]
  end

  DEV -->|init / request / tick / partition / heal / kill / status| CL
  CL --> N1 & N2 & N3
  CL --> NET
  N1 & N2 & N3 <-->|deliver or drop| NET
  N1 & N2 & N3 -->|on allow only| OR
  CL --> RES
  OR --> RES
```

### 2.2 Logical view — fleet of gateways

```mermaid
flowchart LR
  subgraph Mesh["Logical fleet (simulated)"]
    direction TB
    A["Gateway Node A<br/>local counts<br/>peerViews"]
    B["Gateway Node B<br/>local counts<br/>peerViews"]
    C["Gateway Node C<br/>local counts<br/>peerViews"]
  end

  CLI[Client load<br/>demo / tests] -->|request user U| A
  CLI -->|request user U| B
  CLI -->|request user U| C

  A -.->|gossip fanout=2| B
  A -.->|gossip fanout=2| C
  B -.->|gossip fanout=2| A
  B -.->|gossip fanout=2| C
  C -.->|gossip fanout=2| A
  C -.->|gossip fanout=2| B
```

### 2.3 Deployment view (honest)

```mermaid
flowchart TB
  subgraph Host["One machine · one Node.js process"]
    RT[TypeScript runtime]
    MEM[Heap: Cluster + Nodes + Network edges]
    RT --> MEM
  end

  NOTE[Not deployed: multi-host gossip, gRPC mesh, K8s]
  Host -.-x NOTE
```

### 2.4 Capability map

```mermaid
mindmap
  root((gossip-limit))
    Admission
      Fixed window
      Estimate sum
      Local increment on allow
    Gossip
      Fanout push
      Peer snapshots
      Freshness TTL ticks
    Failure injection
      Partition isolate
      Heal mesh
      Kill node
    Telemetry
      Oracle allow counter
      Status dumps
      Demo overshoot table
    Verify
      Unit invariants
      Demo assert partition worse
```

### 2.5 End-to-end request path (HLD sequence)

```mermaid
sequenceDiagram
  autonumber
  actor Load as Load (demo/test)
  participant C as Cluster
  participant N as Node (target)
  participant O as Oracle
  participant Net as Network

  Load->>C: request(nodeId, userId)
  C->>N: tryAllow(userId)
  N->>N: rollover window if needed
  N->>N: estimate = local + sum(fresh peers)
  alt estimate < limit
    N->>N: local[user]++
    N->>O: recordAllow()
    N-->>C: { allowed: true, estimate, local }
  else over quota estimate
    N-->>C: { allowed: false, estimate, local }
  end
  C-->>Load: result

  Note over N,Net: Gossip is NOT on the request path
  Load->>C: tick()
  C->>N: gossipRound()
  N->>Net: deliver(snapshot) to fanout peers
  Net->>N: ingest on peers (if edge up)
```

### 2.6 Partition behavior (HLD)

```mermaid
flowchart TB
  subgraph FullMesh["Full mesh"]
    M1[n1] <--> M2[n2]
    M2 <--> M3[n3]
    M1 <--> M3
    FM[Estimates ≈ fleet sum<br/>overshoot small]
  end

  subgraph Split["n3 isolated"]
    S1[n1] <--> S2[n2]
    S3[n3]
    S1 -.-x S3
    S2 -.-x S3
    SP[Two components each underestimate<br/>→ over-allow]
  end

  FullMesh -->|partition isolate n3| Split
  Split -->|heal| FullMesh
```

### 2.7 Consistency / tradeoff view

```mermaid
quadrantChart
  title Design posture
  x-axis Low coordination --> High coordination
  y-axis Soft / approximate cap --> Hard global cap
  quadrant-1 Central limiter
  quadrant-2 Idealized strict + cheap
  quadrant-3 Sticky local only
  quadrant-4 gossip-limit
  gossip-limit: [0.35, 0.35]
  Redis central: [0.85, 0.88]
  Sticky local: [0.15, 0.25]
```

---

## 3. Low-level design (LLD)

### 3.1 Module map (seams)

Deep modules hide estimate/gossip/freshness. Shallow facade wires them.

```mermaid
flowchart TB
  subgraph Adapters["Optional adapters"]
    HTTP[api.ts HTTP]
    DEMO[scripts/demo.ts]
    TEST[tests/*]
  end

  subgraph Facade["cluster.ts"]
    CL[Cluster]
  end

  subgraph Core["Deep core"]
    NODE[node.ts — Node]
    NET[network.ts — Network]
    OR[oracle.ts — Oracle]
  end

  DEMO --> CL
  TEST --> CL
  TEST --> NET
  TEST --> NODE
  HTTP -.-> CL

  CL --> NODE
  CL --> NET
  CL --> OR
  NODE --> NET
  NODE -.->|recordAllow only| OR
```

**Dependency rule:** `Node` must not import demo/HTTP. `Oracle` must not be read by `Node.tryAllow` logic (Cluster or Node may *call* `recordAllow` as a side effect after a true allow — implementation keeps oracle behind a narrow callback/`onAllow` so tests can omit it).

### 3.2 Static structure (types)

```mermaid
classDiagram
  class Cluster {
    -nodes: Map~NodeId, Node~
    -network: Network
    -oracle: Oracle
    -rng: RNG
    +init(config) Cluster
    +request(nodeId, userId) Decision
    +tick() void
    +partition(isolate) void
    +heal() void
    +kill(nodeId) void
    +status() ClusterStatus
  }

  class Network {
    -edges: Set~EdgeKey~
    -nodes: Map~NodeId, Node~
    +linkAll(ids) void
    +isolate(id) void
    +heal(ids) void
    +removeNode(id) void
    +canDeliver(from, to) bool
    +deliver(from, to, msg) void
    +pickPeers(from, fanout, rng) NodeId[]
  }

  class Node {
    +id: NodeId
    -limit: number
    -windowStart: WindowId
    -local: Map~UserId, number~
    -peerViews: Map~NodeId, PeerSnapshot~
    -ttlTicks: number
    -currentTick: number
    +tryAllow(userId) Decision
    +gossipOutbound() GossipMessage
    +ingest(msg, atTick) void
    +onTick(tick) void
    +estimate(userId) number
    +snapshotLocal() Map
  }

  class PeerSnapshot {
    +from: NodeId
    +windowStart: WindowId
    +counts: Map~UserId, number~
    +receivedTick: number
  }

  class GossipMessage {
    +from: NodeId
    +windowStart: WindowId
    +counts: Map~UserId, number~
  }

  class Oracle {
    -allowedTotal: number
    +recordAllow() void
    +getAllowedTotal() number
    +reset() void
  }

  class Decision {
    +allowed: bool
    +estimate: number
    +local: number
    +limit: number
  }

  Cluster *-- Network
  Cluster *-- Oracle
  Cluster o-- Node
  Network o-- Node
  Node *-- PeerSnapshot
  Node ..> GossipMessage : produces/consumes
  Cluster ..> Decision : returns
```

### 3.3 Data model

```mermaid
erDiagram
  NODE ||--o{ LOCAL_COUNT : holds
  NODE ||--o{ PEER_VIEW : caches
  PEER_VIEW ||--o{ REMOTE_COUNT : contains
  CLUSTER ||--|{ NODE : manages
  CLUSTER ||--|| NETWORK : owns
  CLUSTER ||--|| ORACLE : owns
  NETWORK ||--o{ EDGE : permits

  NODE {
    string id PK
    int limit
    string windowStart
    int currentTick
    int ttlTicks
  }

  LOCAL_COUNT {
    string userId
    int count
  }

  PEER_VIEW {
    string fromNodeId
    string windowStart
    int receivedTick
  }

  REMOTE_COUNT {
    string userId
    int count
  }

  EDGE {
    string fromId
    string toId
    bool up
  }

  ORACLE {
    int allowedTotal
  }
```

### 3.4 Estimate algorithm (LLD)

```mermaid
flowchart TD
  Start([tryAllow userId]) --> Roll{window expired?}
  Roll -->|yes| Clear[clear local + drop old peerViews<br/>bump windowStart]
  Roll -->|no| Est
  Clear --> Est[estimate = local userId]
  Est --> Loop[for each peerView]
  Loop --> Fresh{same window AND<br/>currentTick - receivedTick ≤ ttlTicks?}
  Fresh -->|yes| Add[estimate += peer.counts userId]
  Fresh -->|no| Skip[ignore stale/wrong window]
  Add --> Loop
  Skip --> Loop
  Loop --> Cmp{estimate < limit?}
  Cmp -->|yes| Inc[local userId ++= 1]
  Inc --> Or[onAllow / oracle.recordAllow]
  Or --> OK([allowed true])
  Cmp -->|no| NO([allowed false])
```

### 3.5 Gossip tick (LLD sequence)

```mermaid
sequenceDiagram
  autonumber
  participant C as Cluster
  participant Net as Network
  participant A as Node A
  participant B as Node B
  participant D as Node D

  C->>C: currentTick++
  C->>A: onTick(currentTick)
  C->>B: onTick(currentTick)
  C->>D: onTick(currentTick)

  loop each live node S
    C->>S: msg = gossipOutbound()
    C->>Net: peers = pickPeers(S, fanout=2, rng)
    loop for p in peers
      alt canDeliver(S → p)
        Net->>Net: deliver(S, p, msg)
        Net->>p: ingest(msg, currentTick)
        p->>p: peerViews[S] = snapshot
      else edge down or dead
        Net-->>C: drop
      end
    end
  end
```

### 3.6 Partition / heal / kill (LLD)

```mermaid
stateDiagram-v2
  [*] --> FullMesh

  FullMesh --> Partitioned: partition(isolate n3)
  Partitioned --> FullMesh: heal()

  FullMesh --> NodeLost: kill(nX)
  Partitioned --> NodeLost: kill(nX)

  NodeLost --> FullMesh: heal() + only among remaining\n(optional re-init peers)

  note right of Partitioned
    Edges to isolated node down.
    Gossip drops; estimates diverge.
  end note

  note right of NodeLost
    Node removed from map.
    PeerViews expire via TTL ticks.
  end note
```

```mermaid
flowchart LR
  subgraph partition_op
    P1[Record isolated id]
    P2[Network: remove edges<br/>n3↔*]
    P1 --> P2
  end

  subgraph heal_op
    H1[Clear isolation]
    H2[Network: linkAll live ids]
    H1 --> H2
  end

  subgraph kill_op
    K1[nodes.delete id]
    K2[Network.removeNode]
    K3[Others keep last snapshot<br/>until TTL]
    K1 --> K2 --> K3
  end
```

### 3.7 Window lifecycle

```mermaid
stateDiagram-v2
  [*] --> ActiveWindow
  ActiveWindow --> ActiveWindow: tryAllow / gossip same window
  ActiveWindow --> Rollover: now - start ≥ windowMs\nOR logical window bump
  Rollover --> ActiveWindow: local cleared\nstale other-window views dropped
```

*MVP may use logical windows advanced by demo/tests instead of wall clock for determinism.*

### 3.8 Oracle seam (critical)

```mermaid
flowchart TB
  subgraph AllowPath["Allow path — pure decision + local mut"]
    TA[tryAllow]
    EST[estimate]
    DEC{allow?}
    LOC[local++]
    TA --> EST --> DEC -->|yes| LOC
    DEC -->|no| DENY[return false]
  end

  subgraph Telemetry["Side channel"]
    CB[onAllow callback]
    OR[Oracle.allowedTotal++]
    CB --> OR
  end

  LOC -.->|after commit allow| CB

  style OR fill:#333,color:#fff
  style EST fill:#225,color:#fff
```

**Invariant:** no arrow from `Oracle` into `estimate` / `DEC`.

### 3.9 Verify architecture

```mermaid
flowchart TB
  V[npm run verify] --> T[vitest]
  V --> D[tsx scripts/demo.ts]

  subgraph Tests
    T1[local cap N=1]
    T2[no leak pre-gossip]
    T3[stale after kill+TTL]
  end

  subgraph Demo
    D1[mesh load fixed]
    D2[partition load fixed]
    D3{allowed_P > allowed_M ?}
    D4[print table + locals]
  end

  T --> T1 & T2 & T3
  D --> D1 --> D2 --> D3
  D3 -->|yes| D4
  D3 -->|no| Fail[exit 1]
```

### 3.10 File ↔ responsibility

| File | Responsibility | Depth |
|------|----------------|-------|
| `src/network.ts` | Edges, deliver/drop, peer pick | Deep on delivery rules |
| `src/node.ts` | Window, local, peerViews, estimate, allow, ingest | **Deepest** domain module |
| `src/oracle.ts` | Allow counter only | Thin by design |
| `src/cluster.ts` | Wire nodes+network+oracle; tick; failure ops | Facade |
| `src/index.ts` | Public exports | Thin |
| `src/api.ts` | Optional HTTP adapter | Optional adapter |
| `scripts/demo.ts` | Fixed load, table, assert | Adapter |
| `tests/*.test.ts` | Kill-gates | Consumer of interfaces |

---

## 4. Key scenarios (LLD walkthroughs)

### 4.1 Mesh soft-cap

```mermaid
sequenceDiagram
  participant L as Demo load
  participant C as Cluster
  Note over L,C: limit=10, 3 nodes, tick every request
  loop 30 round-robin requests
    L->>C: request(ni, u1)
    C-->>L: allow/deny
    L->>C: tick()
  end
  L->>C: oracle + status
  Note over L: allowed_mesh often in (10, 10+ε]
```

### 4.2 Partition over-allow

```mermaid
sequenceDiagram
  participant L as Demo
  participant C as Cluster
  L->>C: init + heal baseline
  L->>C: partition(isolate n3)
  loop same 30 RR requests + ticks
    L->>C: request / tick
  end
  L->>L: assert allowed_partition > allowed_mesh
```

### 4.3 Kill and stale

```mermaid
sequenceDiagram
  participant T as Test
  participant C as Cluster
  participant N1 as n1
  participant N2 as n2

  T->>C: allow several on n2 (local high)
  T->>C: tick until n1 has peerView n2
  T->>C: kill(n2)
  loop ttlTicks=3
    T->>C: tick()
  end
  T->>N1: estimate(u)
  Note over N1: n2 counts excluded
```

---

## 5. Threats to correctness (design-level)

```mermaid
flowchart TB
  subgraph Mitigated
    G1[Shared global Map] -->|prevented by| P1[Node-private state + Network only path]
    G2[Oracle steers allow] -->|prevented by| P2[onAllow one-way seam]
    G3[Flaky exact global assert] -->|prevented by| P3[Behavioral asserts only]
  end

  subgraph Accepted
    A1[Overshoot between ticks]
    A2[Partition over-allow]
    A3[Fanout misses delay convergence]
  end
```

---

## 6. Future adapters (not MVP)

```mermaid
flowchart LR
  CORE[Node + Network semantics]
  CORE -.->|adapter| HTTP[HTTP / JSON API]
  CORE -.->|adapter| REAL[Real transport gRPC/UDP]
  CORE -.->|adapter| PROM[Metrics export]
```

Real transport would re-implement `Network.deliver` only if the `Node` ingest/allow interface stays stable — hypothetical second adapter; MVP has one in-process network.

---

## 7. Diagram index

> GitHub/markdown Mermaid is fixed-size and awkward for large diagrams. Use **[architecture-viewer.html](./architecture-viewer.html)** to scroll, drag-pan, wheel-zoom, fit, and fullscreen each diagram.

| § | Diagram | Level |
|---|---------|-------|
| 2.1 | System context | HLD |
| 2.2 | Logical fleet | HLD |
| 2.3 | Deployment honesty | HLD |
| 2.4 | Capability mindmap | HLD |
| 2.5 | Request + gossip split | HLD |
| 2.6 | Partition | HLD |
| 2.7 | Tradeoff quadrant | HLD |
| 3.1 | Module map | LLD |
| 3.2 | Class diagram | LLD |
| 3.3 | Data model | LLD |
| 3.4 | Estimate flowchart | LLD |
| 3.5 | Gossip tick sequence | LLD |
| 3.6 | Failure state machine | LLD |
| 3.7 | Window lifecycle | LLD |
| 3.8 | Oracle seam | LLD |
| 3.9 | Verify pipeline | LLD |
| 4.x | Scenario sequences | LLD |

---

## 8. Implementation mapping checklist

When coding, map 1:1:

- [ ] `Network.canDeliver` / `deliver` — only counter movement path  
- [ ] `Node.tryAllow` — estimate algorithm §3.4  
- [ ] `Cluster.tick` — sequence §3.5  
- [ ] `partition` / `heal` / `kill` — §3.6  
- [ ] Oracle — §3.8 one-way  
- [ ] `npm run verify` — §3.9  

Architecture is satisfied when SPEC kill-gates pass, not when diagrams exist alone.
