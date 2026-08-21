import { TwinEngine } from "./twin-engine.js";
import { DelayStore } from "./delay-store.js";
import { MemoryCounterStore } from "./memory-store.js";
import { PathStats, minMax } from "./metrics.js";
import type { CounterStore } from "./store.js";
import type { NodeId } from "./types.js";
import { buildLoadSchedule } from "./load-schedule.js";
import type { LbPolicy } from "./load-balancer.js";

export interface BenchParams {
  limit: number;
  nodes: NodeId[];
  requests: number;
  seed: number;
  lbPolicy: LbPolicy;
  /** multi-user pool for non-hot traffic */
  users?: string[];
}

export const DEFAULT_BENCH_PARAMS: BenchParams = {
  limit: 10,
  nodes: ["n1", "n2", "n3"],
  requests: 200,
  seed: 0x90551b,
  lbPolicy: "random",
  users: ["u1", "u2", "u3", "u4", "u5"],
};

export type ScenarioId =
  | "mesh-uniform"
  | "mesh-hot"
  | "part-heal"
  | "store-down"
  | "slow-5ms"
  | "slow-25ms";

export const UI_SCENARIOS: ScenarioId[] = [
  "mesh-uniform",
  "mesh-hot",
  "part-heal",
  "store-down",
  "slow-25ms",
];

export interface PathScore {
  allowed: number;
  denied: number;
  denyRate: number;
  overshootSum: number;
  overshootMax: number;
  overshootP95: number;
  latencyP50Ms: number;
  latencyP99Ms: number;
  costOps: number;
  costPerAdmit: number;
  /** part-heal only */
  overshootDuring?: number;
  overshootAfter?: number;
}

export interface ScenarioResult {
  id: ScenarioId;
  label: string;
  note: string;
  params: BenchParams;
  backend: string;
  storeDelayMs: number;
  events: number;
  durationMs: number;
  gossip: PathScore;
  central: PathScore;
  delta: {
    allowed: number;
    overshootSum: number;
    denyRate: number;
  };
}

export interface BenchParamsInput extends Partial<BenchParams> {
  store?: CounterStore;
  scenarios?: ScenarioId[];
}

function scoreFrom(
  stats: PathStats,
  limit: number,
  costOps: number,
  extra?: Partial<PathScore>,
): PathScore {
  const s = stats.summary(limit);
  return {
    allowed: s.allowed,
    denied: s.denied,
    denyRate: s.denyRate,
    overshootSum: s.overshootSum,
    overshootMax: s.overshootMax,
    overshootP95: s.overshootP95,
    latencyP50Ms: s.latencyP50Ms,
    latencyP99Ms: s.latencyP99Ms,
    costOps,
    costPerAdmit: s.allowed + s.denied > 0 ? costOps / (s.allowed + s.denied) : 0,
    ...extra,
  };
}

/**
 * Fair comparative bench: same LoadEvents → gossip + central.
 * Analysis scenarios from locked design brief.
 */
export async function runScenario(
  id: ScenarioId,
  input: BenchParamsInput = {},
): Promise<ScenarioResult> {
  const params: BenchParams = {
    ...DEFAULT_BENCH_PARAMS,
    ...input,
    nodes: input.nodes ?? DEFAULT_BENCH_PARAMS.nodes,
    users: input.users ?? DEFAULT_BENCH_PARAMS.users,
  };

  const baseStore = input.store ?? new MemoryCounterStore();
  let delayMs = 0;
  if (id === "slow-5ms") delayMs = 5;
  if (id === "slow-25ms") delayMs = 25;
  const delayStore = new DelayStore(baseStore, delayMs);
  await delayStore.reset();
  delayStore.setUp(true);
  delayStore.resetStoreOps();

  const hot = id === "mesh-hot";
  // part-heal: single user so fleet overshoot is visible (classic AP story)
  const users =
    id === "part-heal" ? ["u1"] : hot ? params.users : params.users;
  const engine = new TwinEngine({
    store: delayStore,
    limit: params.limit,
    seed: params.seed,
    nodes: params.nodes,
    tickEachRequest: true,
    gossipIsolate: null,
  });

  const events = buildLoadSchedule({
    nodes: params.nodes,
    requests: params.requests,
    users,
    route: params.lbPolicy,
    seed: params.seed,
    hotKeyFraction: hot ? 0.8 : undefined,
    hotUser: "uHot",
  });
  engine.setEvents(events);

  const gStats = new PathStats();
  const cStats = new PathStats();
  const t0 = Date.now();
  const half = Math.floor(params.requests / 2);
  let healed = false;

  if (id === "part-heal") {
    engine.cluster.partition("n3");
  }

  for (let i = 0; i < events.length; i++) {
    if (id === "part-heal" && i === half && !healed) {
      engine.cluster.heal();
      healed = true;
    }
    if (id === "store-down" && i === 0) {
      delayStore.setUp(false);
    }

    const phase =
      id === "part-heal" ? (i < half ? "during" : "after") : undefined;

    const step = await engine.stepTimed();
    if (!step) continue;
    gStats.record(
      step.event.userId,
      step.gossip.allowed,
      step.gossipMs ?? 0,
      phase,
    );
    cStats.record(
      step.event.userId,
      step.central.allowed,
      step.centralMs ?? 0,
      phase,
    );
  }

  const durationMs = Date.now() - t0;
  const gCost = engine.cluster.getGossipMsgCount();
  const cCost = delayStore.getStoreOps();

  const gExtra =
    id === "part-heal"
      ? {
          overshootDuring: gStats.phaseOvershoot("during", params.limit).sum,
          overshootAfter: gStats.phaseOvershoot("after", params.limit).sum,
        }
      : {};
  const cExtra =
    id === "part-heal"
      ? {
          overshootDuring: cStats.phaseOvershoot("during", params.limit).sum,
          overshootAfter: cStats.phaseOvershoot("after", params.limit).sum,
        }
      : {};

  const gossip = scoreFrom(gStats, params.limit, gCost, gExtra);
  const central = scoreFrom(cStats, params.limit, cCost, cExtra);

  const labels: Record<ScenarioId, { label: string; note: string }> = {
    "mesh-uniform": {
      label: "mesh / uniform",
      note: "healthy mesh · uniform multi-user",
    },
    "mesh-hot": {
      label: "mesh / hot-key 80%",
      note: "80% traffic → uHot · hot-key pressure",
    },
    "part-heal": {
      label: "partition then heal",
      note: "isolate n3 for N/2 · heal · overshoot during/after",
    },
    "store-down": {
      label: "store down",
      note: "central fail-closed · gossip still admits",
    },
    "slow-5ms": {
      label: "slow store 5ms",
      note: "DelayStore 5ms per INCR · LAN-ish",
    },
    "slow-25ms": {
      label: "slow store 25ms",
      note: "DelayStore 25ms per INCR · mild remote",
    },
  };

  return {
    id,
    ...labels[id],
    // never embed CounterStore (Redis client) in JSON responses
    params: {
      limit: params.limit,
      nodes: params.nodes,
      requests: params.requests,
      seed: params.seed,
      lbPolicy: params.lbPolicy,
      users: params.users,
    },
    backend: delayStore.backend,
    storeDelayMs: delayMs,
    events: gStats.allowed + gStats.denied,
    durationMs,
    gossip,
    central,
    delta: {
      allowed: gossip.allowed - central.allowed,
      overshootSum: gossip.overshootSum - central.overshootSum,
      denyRate: gossip.denyRate - central.denyRate,
    },
  };
}

export async function runBenchMatrix(
  input: BenchParamsInput = {},
): Promise<ScenarioResult[]> {
  const ids = input.scenarios ?? UI_SCENARIOS;
  const out: ScenarioResult[] = [];
  for (const id of ids) {
    out.push(await runScenario(id, input));
  }
  return out;
}

export interface MultiSeedSummary {
  id: ScenarioId;
  seeds: number;
  gossipAllow: { mean: number; min: number; max: number };
  centralAllow: { mean: number; min: number; max: number };
  gossipOver: { mean: number; min: number; max: number };
  centralOver: { mean: number; min: number; max: number };
  gossipDenyRate: { mean: number; min: number; max: number };
  centralDenyRate: { mean: number; min: number; max: number };
}

/** CLI multi-seed: R seeds base..base+R-1 */
export async function runMultiSeed(
  id: ScenarioId,
  input: BenchParamsInput & { seedCount?: number } = {},
): Promise<MultiSeedSummary> {
  const R = input.seedCount ?? 5;
  const base = input.seed ?? DEFAULT_BENCH_PARAMS.seed;
  const gA: number[] = [];
  const cA: number[] = [];
  const gO: number[] = [];
  const cO: number[] = [];
  const gD: number[] = [];
  const cD: number[] = [];

  for (let i = 0; i < R; i++) {
    const r = await runScenario(id, { ...input, seed: base + i });
    gA.push(r.gossip.allowed);
    cA.push(r.central.allowed);
    gO.push(r.gossip.overshootSum);
    cO.push(r.central.overshootSum);
    gD.push(r.gossip.denyRate);
    cD.push(r.central.denyRate);
  }

  return {
    id,
    seeds: R,
    gossipAllow: minMax(gA),
    centralAllow: minMax(cA),
    gossipOver: minMax(gO),
    centralOver: minMax(cO),
    gossipDenyRate: minMax(gD),
    centralDenyRate: minMax(cD),
  };
}
