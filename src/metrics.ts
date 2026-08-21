import type { UserId } from "./types.js";

/** Per-user allow counts → fleet overshoot Σ max(0, a_u − L). */
export function overshootSum(
  allowsByUser: Record<string, number>,
  limit: number,
): number {
  let s = 0;
  for (const a of Object.values(allowsByUser)) {
    s += Math.max(0, a - limit);
  }
  return s;
}

export function overshootMax(
  allowsByUser: Record<string, number>,
  limit: number,
): number {
  let m = 0;
  for (const a of Object.values(allowsByUser)) {
    m = Math.max(m, Math.max(0, a - limit));
  }
  return m;
}

/** p95 of per-user overshoots (0 if no users). */
export function overshootP95(
  allowsByUser: Record<string, number>,
  limit: number,
): number {
  const xs = Object.values(allowsByUser)
    .map((a) => Math.max(0, a - limit))
    .sort((a, b) => a - b);
  if (!xs.length) return 0;
  const idx = Math.min(xs.length - 1, Math.ceil(0.95 * xs.length) - 1);
  return xs[Math.max(0, idx)]!;
}

export function userOvershoot(allows: number, limit: number): number {
  return Math.max(0, allows - limit);
}

export function percentile(sortedAsc: number[], p: number): number {
  if (!sortedAsc.length) return 0;
  const idx = Math.min(
    sortedAsc.length - 1,
    Math.max(0, Math.ceil((p / 100) * sortedAsc.length) - 1),
  );
  return sortedAsc[idx]!;
}

export function latencyPct(samplesMs: number[], p: number): number {
  if (!samplesMs.length) return 0;
  const s = [...samplesMs].sort((a, b) => a - b);
  return percentile(s, p);
}

export function denyRate(allowed: number, denied: number): number {
  const t = allowed + denied;
  return t === 0 ? 0 : denied / t;
}

export function mean(xs: number[]): number {
  if (!xs.length) return 0;
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

export function minMax(xs: number[]): { min: number; max: number; mean: number } {
  if (!xs.length) return { min: 0, max: 0, mean: 0 };
  return {
    min: Math.min(...xs),
    max: Math.max(...xs),
    mean: mean(xs),
  };
}

/** Mutable admit-path tallies (telemetry only — never on allow decision). */
export class PathStats {
  allowsByUser: Record<UserId, number> = {};
  allowed = 0;
  denied = 0;
  latenciesMs: number[] = [];
  /** Phase tags for partition-heal */
  private phaseAllows: Record<string, Record<UserId, number>> = {};

  record(userId: UserId, allowed: boolean, latencyMs: number, phase?: string): void {
    if (allowed) {
      this.allowed += 1;
      this.allowsByUser[userId] = (this.allowsByUser[userId] ?? 0) + 1;
      if (phase) {
        const bag = (this.phaseAllows[phase] ??= {});
        bag[userId] = (bag[userId] ?? 0) + 1;
      }
    } else {
      this.denied += 1;
    }
    this.latenciesMs.push(latencyMs);
  }

  overshoot(limit: number) {
    return {
      sum: overshootSum(this.allowsByUser, limit),
      max: overshootMax(this.allowsByUser, limit),
      p95: overshootP95(this.allowsByUser, limit),
    };
  }

  phaseOvershoot(phase: string, limit: number) {
    const bag = this.phaseAllows[phase] ?? {};
    return {
      sum: overshootSum(bag, limit),
      max: overshootMax(bag, limit),
      p95: overshootP95(bag, limit),
    };
  }

  summary(limit: number) {
    const o = this.overshoot(limit);
    return {
      allowed: this.allowed,
      denied: this.denied,
      denyRate: denyRate(this.allowed, this.denied),
      overshootSum: o.sum,
      overshootMax: o.max,
      overshootP95: o.p95,
      allowsByUser: { ...this.allowsByUser },
      latencyP50Ms: latencyPct(this.latenciesMs, 50),
      latencyP99Ms: latencyPct(this.latenciesMs, 99),
    };
  }

  reset(): void {
    this.allowsByUser = {};
    this.allowed = 0;
    this.denied = 0;
    this.latenciesMs = [];
    this.phaseAllows = {};
  }
}
