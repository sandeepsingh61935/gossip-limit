/**
 * Fixed-load mesh vs partition demo (SPEC §5).
 * Exit ≠ 0 if allowed_partition <= allowed_mesh.
 */
import { Cluster } from "../src/cluster.js";
import type { NodeId } from "../src/types.js";

const NODES: NodeId[] = ["n1", "n2", "n3"];
const LIMIT = 10;
const REQUESTS = 30;
const USER = "u1";
const DEMO_SEED = 0x90551b;

interface RunResult {
  label: string;
  allowed: number;
  overshoot: number;
  localsCheckpoint: Record<string, number>;
  localsFinal: Record<NodeId, Record<string, number>>;
}

function runScenario(isolate: NodeId | null): RunResult {
  const c = Cluster.init({
    nodes: [...NODES],
    limit: LIMIT,
    gossipFanout: 2,
    ttlTicks: 3,
    seed: DEMO_SEED,
  });

  if (isolate) {
    c.partition(isolate);
  }

  const label = isolate ? `partition(isolate ${isolate})` : "full mesh";
  let allowed = 0;
  let localsCheckpoint: Record<string, number> = {};

  for (let i = 0; i < REQUESTS; i++) {
    const nodeId = NODES[i % NODES.length]!;
    const d = c.request(nodeId, USER);
    if (d.allowed) allowed += 1;

    // Deterministic gossip: tick every request.
    c.tick();

    // Mid-run checkpoint so divergent locals are visible.
    if (i === Math.floor(REQUESTS / 2) - 1) {
      const st = c.status();
      localsCheckpoint = Object.fromEntries(
        st.nodes.map((n) => [n.id, n.local[USER] ?? 0]),
      );
    }
  }

  const status = c.status();
  const oracle = c.getOracleAllowedTotal();
  if (oracle !== allowed) {
    throw new Error(`oracle drift: oracle=${oracle} counted=${allowed}`);
  }

  const localsFinal: Record<NodeId, Record<string, number>> = {};
  for (const n of status.nodes) {
    localsFinal[n.id] = { ...n.local };
  }

  return {
    label,
    allowed,
    overshoot: Math.max(0, allowed - LIMIT),
    localsCheckpoint,
    localsFinal,
  };
}

function main(): void {
  console.log("gossip-limit demo — approximate fleet quota (in-process simulation)");
  console.log(
    `load: ${NODES.length} nodes, limit=${LIMIT}, requests=${REQUESTS} round-robin, tick/request, seed=${DEMO_SEED}`,
  );
  console.log("");

  const mesh = runScenario(null);
  const part = runScenario("n3");

  console.log("Mid-run local[u1] checkpoint (divergence should be visible under partition):");
  console.log(`  mesh:      ${JSON.stringify(mesh.localsCheckpoint)}`);
  console.log(`  partition: ${JSON.stringify(part.localsCheckpoint)}`);
  console.log("");

  console.log("Final per-node local maps:");
  console.log(`  mesh:      ${JSON.stringify(mesh.localsFinal)}`);
  console.log(`  partition: ${JSON.stringify(part.localsFinal)}`);
  console.log("");

  const rows = [
    {
      scenario: "mesh",
      allowed: mesh.allowed,
      oracle: mesh.allowed,
      limit: LIMIT,
      overshoot: mesh.overshoot,
    },
    {
      scenario: "partition (n3 isolated)",
      allowed: part.allowed,
      oracle: part.allowed,
      limit: LIMIT,
      overshoot: part.overshoot,
    },
  ];

  console.log("Overshoot table (oracle = admitted allows only; not on allow path):");
  console.log("| scenario                 | allowed | oracle | limit | overshoot |");
  console.log("| ------------------------ | ------- | ------ | ----- | --------- |");
  for (const r of rows) {
    const scen = r.scenario.padEnd(24);
    console.log(
      `| ${scen} | ${String(r.allowed).padStart(7)} | ${String(r.oracle).padStart(6)} | ${String(r.limit).padStart(5)} | ${String(r.overshoot).padStart(9)} |`,
    );
  }
  console.log("");

  if (part.allowed <= mesh.allowed) {
    console.error(
      `FAIL: expected allowed_partition (${part.allowed}) > allowed_mesh (${mesh.allowed})`,
    );
    process.exit(1);
  }

  console.log(
    `OK: allowed_partition (${part.allowed}) > allowed_mesh (${mesh.allowed}) — partition over-allows as designed.`,
  );
}

main();
