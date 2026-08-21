# gossip-limit — Architecture

System design for an **in-process network simulation** of approximate fleet quotas via gossip.

Related: [SPEC.md](../SPEC.md) · [README.md](../README.md) · [CONTEXT.md](../CONTEXT.md)

**Interactive diagrams (crisp pan / zoom / fit):** open [`architecture-viewer.html`](./architecture-viewer.html) in a browser (double-click or serve the `docs/` folder).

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

```mermaid
flowchart TB
  DEV["Developer / CI"]
  DEV --> CL["Cluster facade"]

  subgraph PROC["Single OS process"]
    direction TB
    CL --> NODES["Nodes n1 n2 n3"]
    CL --> NET["Network fabric"]
    CL --> OR["Oracle telemetry"]
    NODES --> NET
    NODES --> OR
  end

  CL --> RES["Demo / resume output"]
  OR --> RES
```

### 2.2 Logical view — fleet of gateways

```mermaid
flowchart TB
  CLI["Client load — demo / tests"]

  subgraph FLEET["Logical fleet simulated"]
    direction LR
    A["Gateway A\nlocal + peerViews"]
    B["Gateway B\nlocal + peerViews"]
    C["Gateway C\nlocal + peerViews"]
  end

  CLI --> A
  CLI --> B
  CLI --> C
  A -.->|"gossip"| B
  B -.->|"gossip"| C
  C -.->|"gossip"| A
```

### 2.3 Deployment view (honest)

```mermaid
flowchart LR
  subgraph HOST["One machine"]
    RT["TypeScript runtime"]
    MEM["Heap: Cluster + Nodes + Network"]
    RT --> MEM
  end

  NO["Not in MVP:\nmulti-host · gRPC · K8s"]
  HOST -.-> NO
```

### 2.4 Capability map

```mermaid
flowchart TD
  ROOT["gossip-limit"] --> AD["Admission: window · estimate · local++"]
  AD --> GO["Gossip: fanout push · snapshots · TTL"]
  GO --> FA["Failure: partition · heal · kill"]
  FA --> TE["Telemetry: oracle · status · overshoot table"]
  TE --> VE["Verify: unit invariants · demo assert"]
```

### 2.5 End-to-end request path (HLD sequence)

```mermaid
sequenceDiagram
  autonumber
  actor Load as Load
  participant C as Cluster
  participant N as Node
  participant O as Oracle
  participant Net as Network

  Load->>C: request(nodeId, userId)
  C->>N: tryAllow(userId)
  N->>N: rollover window if needed
  N->>N: estimate equals local plus fresh peers
  alt estimate less than limit
    N->>N: local user plus plus
    N->>O: recordAllow
    N-->>C: allowed true
  else over estimate
    N-->>C: allowed false
  end
  C-->>Load: Decision

  Note over Load,Net: Gossip is separate from request path
  Load->>C: tick
  C->>N: build outbound snapshot
  N->>Net: deliver to fanout peers
  Net->>N: ingest on receivers if edge up
```

### 2.6 Partition behavior (HLD)

```mermaid
flowchart LR
  subgraph MESH["Full mesh"]
    direction TB
    M1["n1"]
    M2["n2"]
    M3["n3"]
    M1 --- M2
    M2 --- M3
    M3 --- M1
    FM["Estimates near fleet sum\nsmall overshoot"]
    M2 --- FM
  end

  subgraph PART["n3 isolated"]
    direction TB
    S1["n1"]
    S2["n2"]
    S3["n3 alone"]
    S1 --- S2
    SP["Components underestimate\nover-allow"]
    S1 --- SP
  end

  MESH -->|"partition n3"| PART
  PART -->|"heal"| MESH
```

### 2.7 Consistency / tradeoff view

```mermaid
flowchart TB
  subgraph HARD["Harder global cap"]
    REDIS["Redis / central counter\nhigh coordination"]
  end

  subgraph SOFT["Softer / approximate cap"]
    STICKY["Sticky local limits\nlow coordination"]
    GOSSIP["gossip-limit\nmedium coordination"]
  end

  STICKY --- GOSSIP
  GOSSIP --- REDIS
```

---

## 3. Low-level design (LLD)

### 3.1 Module map (seams)

```mermaid
flowchart TB
  subgraph ADAPTERS["Adapters"]
    DEMO["scripts/demo.ts"]
    TEST["tests"]
    HTTP["api.ts optional"]
  end

  subgraph FACADE["Facade"]
    CL["cluster.ts"]
  end

  subgraph CORE["Deep core"]
    NODE["node.ts"]
    NET["network.ts"]
    OR["oracle.ts"]
  end

  DEMO --> CL
  TEST --> CL
  TEST --> NODE
  TEST --> NET
  HTTP -.-> CL
  CL --> NODE
  CL --> NET
  CL --> OR
  NODE --> NET
  NODE -.->|"onAllow callback"| OR
```

**Dependency rule:** `Node` must not import demo/HTTP. Oracle is never **read** on the allow path — only notified after a successful allow.

### 3.2 Static structure (types)

```mermaid
classDiagram
  direction TB

  class Cluster {
    +init(config)
    +request(nodeId, userId) Decision
    +tick()
    +partition(isolate)
    +heal()
    +kill(nodeId)
    +status()
  }

  class Network {
    +linkAll(ids)
    +isolate(id)
    +heal(ids)
    +removeNode(id)
    +canDeliver(from, to) bool
    +deliver(from, to, msg)
    +pickPeers(from, fanout, rng) ids
  }

  class Node {
    +id
    +tryAllow(userId) Decision
    +gossipOutbound() GossipMessage
    +ingest(msg, atTick)
    +onTick(tick)
    +estimate(userId) number
  }

  class PeerSnapshot {
    +from
    +windowStart
    +counts
    +receivedTick
  }

  class GossipMessage {
    +from
    +windowStart
    +counts
  }

  class Oracle {
    +recordAllow()
    +getAllowedTotal() number
    +reset()
  }

  class Decision {
    +allowed
    +estimate
    +local
    +limit
  }

  Cluster *-- Network
  Cluster *-- Oracle
  Cluster o-- "1..*" Node
  Node *-- "0..*" PeerSnapshot
  Node ..> GossipMessage : produces
  Cluster ..> Decision : returns
```

### 3.3 Data model

```mermaid
erDiagram
  CLUSTER ||--|{ NODE : manages
  CLUSTER ||--|| NETWORK : owns
  CLUSTER ||--|| ORACLE : owns
  NODE ||--o{ LOCAL_COUNT : has
  NODE ||--o{ PEER_VIEW : caches
  PEER_VIEW ||--o{ REMOTE_COUNT : has
  NETWORK ||--o{ EDGE : has

  CLUSTER {
    int limit
    int fanout
    int ttlTicks
  }

  NODE {
    string id PK
    string windowStart
    int currentTick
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
    boolean up
  }

  ORACLE {
    int allowedTotal
  }

  NETWORK {
    string note
  }
```

### 3.4 Estimate algorithm (LLD)

```mermaid
flowchart TD
  Start(["tryAllow userId"]) --> Roll{"window expired?"}
  Roll -->|yes| Clear["clear local, drop old views, bump window"]
  Roll -->|no| Est
  Clear --> Est["estimate = local + sum of fresh peer counts"]
  Est --> Cmp{"estimate < limit?"}
  Cmp -->|yes| Inc["local += 1 then onAllow"]
  Inc --> OK(["allowed true"])
  Cmp -->|no| NO(["allowed false"])
```

### 3.5 Gossip tick (LLD sequence)

```mermaid
sequenceDiagram
  autonumber
  participant C as Cluster
  participant Net as Network
  participant A as NodeA
  participant B as NodeB
  participant D as NodeD

  C->>C: currentTick plus plus
  C->>A: onTick
  C->>B: onTick
  C->>D: onTick

  C->>A: gossipOutbound
  C->>Net: pickPeers A fanout 2
  Net-->>C: e.g. B and D
  C->>Net: deliver A to B
  Net->>B: ingest
  C->>Net: deliver A to D
  Net->>D: ingest

  Note over C,D: Repeat outbound for B and D
```

### 3.6 Partition / heal / kill (LLD)

```mermaid
stateDiagram-v2
  [*] --> FullMesh
  FullMesh --> Partitioned: partition isolate
  Partitioned --> FullMesh: heal
  FullMesh --> NodeLost: kill
  Partitioned --> NodeLost: kill
  NodeLost --> FullMesh: heal remaining
```

```mermaid
flowchart LR
  subgraph P["partition"]
    direction TB
    P1["mark isolated id"]
    P2["drop edges to id"]
    P1 --> P2
  end

  subgraph H["heal"]
    direction TB
    H1["clear isolation"]
    H2["linkAll live ids"]
    H1 --> H2
  end

  subgraph K["kill"]
    direction TB
    K1["delete node"]
    K2["remove from network"]
    K3["peers expire via TTL"]
    K1 --> K2 --> K3
  end
```

### 3.7 Window lifecycle

```mermaid
stateDiagram-v2
  [*] --> ActiveWindow
  ActiveWindow --> ActiveWindow: same window ops
  ActiveWindow --> Rollover: window elapsed or bump
  Rollover --> ActiveWindow: local cleared
```

### 3.8 Oracle seam (critical)

```mermaid
flowchart TB
  subgraph ALLOW["Allow path"]
    direction TB
    TA["tryAllow"]
    EST["estimate"]
    DEC{"allow?"}
    LOC["local plus plus"]
    DENY["return false"]
    TA --> EST --> DEC
    DEC -->|yes| LOC
    DEC -->|no| DENY
  end

  subgraph TELE["Telemetry side channel"]
    CB["onAllow callback"]
    ORC["Oracle allowedTotal plus plus"]
    CB --> ORC
  end

  LOC -.->|"after allow only"| CB
```

**Invariant:** no data flows from Oracle into estimate or the allow decision.

### 3.9 Verify architecture

```mermaid
flowchart TB
  V["npm run verify"]
  V --> T["vitest"]
  V --> D["tsx scripts/demo.ts"]

  T --> T1["local cap N=1"]
  T --> T2["no leak pre-gossip"]
  T --> T3["stale after kill plus TTL"]

  D --> D1["mesh fixed load"]
  D1 --> D2["partition fixed load"]
  D2 --> D3{"allowed_P greater than allowed_M?"}
  D3 -->|yes| D4["print table"]
  D3 -->|no| FAIL["exit 1"]
```

---

## 4. Key scenarios (LLD walkthroughs)

### 4.1 Mesh soft-cap

```mermaid
sequenceDiagram
  participant L as Demo
  participant C as Cluster
  Note over L,C: limit 10, 3 nodes, tick each request
  loop 30 round robin requests
    L->>C: request
    C-->>L: allow or deny
    L->>C: tick
  end
  L->>C: read oracle and status
```

### 4.2 Partition over-allow

```mermaid
sequenceDiagram
  participant L as Demo
  participant C as Cluster
  L->>C: init mesh
  L->>C: partition isolate n3
  loop same 30 requests and ticks
    L->>C: request and tick
  end
  L->>L: assert partition allows more than mesh
```

### 4.3 Kill and stale

```mermaid
sequenceDiagram
  participant T as Test
  participant C as Cluster
  participant N1 as n1

  T->>C: allows on n2
  T->>C: tick until n1 sees n2
  T->>C: kill n2
  loop TTL 3 ticks
    T->>C: tick
  end
  T->>N1: estimate user
  Note over N1: n2 counts excluded
```

---

## 5. Threats to correctness (design-level)

```mermaid
flowchart TD
  G1["Risk: shared global Map"] --> P1["Mitigated: private Node state + Network path"]
  P1 --> G2["Risk: oracle steers allow"]
  G2 --> P2["Mitigated: onAllow one-way only"]
  P2 --> G3["Risk: exact global assert"]
  G3 --> P3["Mitigated: behavioral asserts"]
  P3 --> A1["Accepted: overshoot between ticks"]
  A1 --> A2["Accepted: partition over-allow"]
  A2 --> A3["Accepted: fanout delay"]
```

---

## 6. Future adapters (not MVP)

```mermaid
flowchart LR
  CORE["Node + Network semantics"]
  CORE -.-> HTTP["HTTP JSON API"]
  CORE -.-> REAL["Real transport"]
  CORE -.-> PROM["Metrics export"]
```

---

## 7. Diagram index

> Prefer **[architecture-viewer.html](./architecture-viewer.html)** for pan, zoom, fit, and fullscreen. Diagrams are simplified for reliable Mermaid layout (no C4 / mindmap / quadrantChart).

| § | Diagram | Level |
|---|---------|-------|
| 2.1–2.7 | Context, fleet, deploy, caps, sequences, partition, tradeoffs | HLD |
| 3.1–3.9 | Modules, types, data, algorithms, verify | LLD |
| 4.x | Scenarios | LLD |
| 5–6 | Threats, future | LLD |

---

## 8. Implementation mapping checklist

- [ ] `Network.canDeliver` / `deliver` — only counter movement path  
- [ ] `Node.tryAllow` — estimate algorithm §3.4  
- [ ] `Cluster.tick` — sequence §3.5  
- [ ] `partition` / `heal` / `kill` — §3.6  
- [ ] Oracle — §3.8 one-way  
- [ ] `npm run verify` — §3.9  

Architecture is satisfied when SPEC kill-gates pass, not when diagrams exist alone.
