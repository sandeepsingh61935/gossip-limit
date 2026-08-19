# Domain glossary — gossip-limit

| Term | Meaning |
|------|---------|
| **Node** | One simulated gateway instance with private counters and peer views |
| **Cluster** | Facade owning nodes, network, and oracle |
| **Network** | In-process fabric: edges up/down, deliver or drop, peer selection |
| **Local count** | Per-user admits this node has granted in the current window |
| **Peer snapshot** | Last ingested gossip payload from a peer (counts + tick metadata) |
| **Estimate** | `local + sum(fresh peer snapshots)` for a user |
| **Fresh** | Snapshot in-window and age ≤ TTL ticks |
| **Stale** | Snapshot too old; excluded from estimate |
| **Gossip tick** | One round: each live node push-fanout outbound counters |
| **Fanout** | Number of random reachable peers per node per tick (default 2) |
| **Fixed window** | Quota epoch; counts reset on rollover |
| **Partition** | Intentional edge cut (e.g. isolate one node) |
| **Heal** | Restore full mesh among live nodes |
| **Kill** | Remove node; others expire its data via TTL |
| **Oracle** | Telemetry counter of allows; never inputs to estimate |
| **Overshoot** | `max(0, allowedTotal - limit)` under a scenario |
| **Allow path** | tryAllow → estimate → decide → maybe local++; no oracle read |

See [docs/architecture.md](./docs/architecture.md) for HLD/LLD diagrams.
