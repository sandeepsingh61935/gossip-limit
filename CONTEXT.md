# Domain glossary — gossip-limit

| Term | Meaning |
|------|---------|
| **Node** | One simulated gateway instance with private counters and peer views |
| **Cluster** | Facade owning nodes, network, and oracle |
| **Network** | In-process fabric: edges up/down, deliver or drop, peer selection |
| **Local count** | Per-user admits this node has granted in the current window |
| **Peer snapshot** | Last ingested gossip payload from a peer (counts + tick metadata) |
| **Estimate** | `local + sum(fresh peer snapshots)` for a user |
| **Fresh** | Snapshot in-window and age &lt; TTL ticks (kill-gate aligned) |
| **Stale** | Snapshot too old; excluded from estimate |
| **Gossip tick** | One round: each live node push-fanout outbound counters |
| **Fanout** | Number of random reachable peers per node per tick (default 2) |
| **Fixed window** | Quota epoch; counts reset on rollover |
| **Partition** | Intentional edge cut (e.g. isolate one node) |
| **Heal** | Restore full mesh among live nodes |
| **Kill** | Remove node; others expire its data via TTL |
| **Oracle** | Telemetry counter of allows; never inputs to estimate |
| **Overshoot** | `Σ_u max(0, allows_u − L)` (per-user sum); also max/p95 across users |
| **Allow path** | tryAllow → decide → maybe commit; gossip never reads oracle |
| **Limiter** | Admit seam: `tryAllow(nodeId, userId) → Decision` |
| **GossipLimiter** | Adapter: Cluster request path behind Limiter |
| **CentralLimiter** | Shared-counter admit path (Redis-style); `nodeId` is routing only |
| **CentralStore** | Port for global counts: memory test double or **Redis** backend |
| **Fail-closed** | When store is down, deny admits (default central policy) |
| **Fail-open** | When store is down, allow without recording (optional; availability over exactness) |
| **LoadEvent** | Shared compare input: `(t, userId, nodeId)` — same stream to both limiters |
| **LoadBalancer** | Routes client → edge node (`rr` / `random` / `sticky`); holds **no** quota state |
| **Edge** | Gateway that receives LB traffic; gossip admits locally; central only forwards count to store |
| **Dual-pane compare** | Left gossip / right central; identical LoadEvents; separate meters + Δ |
| **EventScheduler** | Owns the shared LoadEvent stream for fair compare (server-side live) |
| **Bench matrix** | mesh-uniform, mesh-hot, part-heal, store-down, slow-store — same params both paths |
| **PathStats** | Telemetry allows/denies/latency/overshoot per path (never on allow decision) |

## Architecture vocabulary (seams)

| Term | Meaning here |
|------|----------------|
| **Seam** | `Limiter.tryAllow`; `CentralStore.tryIncrement`; Network deliver path |
| **Adapter** | `GossipLimiter`, demo/compare scripts, sim UI, future Redis store + HTTP API |
| **Deep module** | `Node` (estimate/allow/ingest); future Redis store adapter hides protocol detail |

See [docs/architecture.md](./docs/architecture.md) for HLD/LLD diagrams.
