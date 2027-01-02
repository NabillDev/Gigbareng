import { calculateAccuracy } from "./scoring.ts";
import type { RoomResultRow } from "./roomTypes.ts";
import type { Judgment } from "./types.ts";

export type PerformanceTier = "S" | "A" | "B" | "C" | "D";

export interface JudgmentEvent {
  timeMs: number;
  judgment: Judgment;
  deltaMs: number | null;
}

export interface TimelineBucket {
  index: number;
  startMs: number;
  endMs: number;
  perfect: number;
  good: number;
  miss: number;
  total: number;
  accuracy: number;
}

export interface PerformanceSummary {
  tier: PerformanceTier;
  tierLabel: string;
  buckets: TimelineBucket[];
  avgDeltaMs: number | null;
  earlyCount: number;
  onTimeCount: number;
  lateCount: number;
  bestBucket: TimelineBucket | null;
  weakTimingBucket: TimelineBucket | null;
  worstMissBucket: TimelineBucket | null;
}

export interface CompactBucket {
  p: number;
  g: number;
  m: number;
}

export interface CompactPerformanceBreakdown {
  buckets: CompactBucket[];
  avgDeltaMs: number | null;
  earlyCount: number;
  onTimeCount: number;
  lateCount: number;
}

export function getTierForAccuracy(accuracy: number): {
  tier: PerformanceTier;
  label: string;
} {
  if (accuracy >= 95) return { tier: "S", label: "Precision" };
  if (accuracy >= 88) return { tier: "A", label: "Locked in" };
  if (accuracy >= 78) return { tier: "B", label: "Solid" };
  if (accuracy >= 65) return { tier: "C", label: "Needs reps" };
  return { tier: "D", label: "Rough run" };
}

function finalizeBucketHighlights(
  buckets: TimelineBucket[],
  avgDeltaMs: number | null,
  earlyCount: number,
  onTimeCount: number,
  lateCount: number,
): PerformanceSummary {
  let totalPerfect = 0;
  let totalGood = 0;
  let totalMiss = 0;
  for (const b of buckets) {
    totalPerfect += b.perfect;
    totalGood += b.good;
    totalMiss += b.miss;
  }

  const playedBuckets = buckets.filter((b) => b.total > 0);
  const bestBucket = playedBuckets.length
    ? [...playedBuckets].sort(
        (a, b) => b.accuracy - a.accuracy || b.perfect - a.perfect || b.total - a.total,
      )[0]
    : null;

  const goodBuckets = playedBuckets.filter((b) => b.good > 0);
  const weakTimingBucket = goodBuckets.length
    ? [...goodBuckets].sort(
        (a, b) => b.good - a.good || a.accuracy - b.accuracy,
      )[0]
    : null;

  const missBuckets = playedBuckets.filter((b) => b.miss > 0);
  const worstMissBucket = missBuckets.length
    ? [...missBuckets].sort(
        (a, b) => b.miss - a.miss || a.accuracy - b.accuracy,
      )[0]
    : null;

  const overallAccuracy = calculateAccuracy(totalPerfect, totalGood, totalMiss);
  const { tier, label: tierLabel } = getTierForAccuracy(overallAccuracy);

  return {
    tier,
    tierLabel,
    buckets,
    avgDeltaMs,
    earlyCount,
    onTimeCount,
    lateCount,
    bestBucket,
    weakTimingBucket,
    worstMissBucket,
  };
}

/** Keep only real human players (exclude bots and bot takeovers), ranked by score then accuracy. */
export function filterRealPlayerResults(results: RoomResultRow[]): RoomResultRow[] {
  return results
    .filter((row) => row.role !== "bot" && !row.isBotTakeover && rHasPlayerId(row))
    .sort((a, b) => b.score - a.score || b.accuracy - a.accuracy);
}

function rHasPlayerId(row: RoomResultRow): boolean {
  return row.playerId !== null;
}

export function analyzePerformance(
  events: JudgmentEvent[],
  durationMs: number,
  bucketCount = 10,
): PerformanceSummary {
  const safeDurationMs = Math.max(1000, durationMs);
  const safeBuckets = Math.max(4, Math.min(12, Math.round(bucketCount)));
  const bucketWidthMs = safeDurationMs / safeBuckets;

  const buckets: TimelineBucket[] = Array.from({ length: safeBuckets }, (_, index) => ({
    index,
    startMs: Math.round(index * bucketWidthMs),
    endMs: Math.round((index + 1) * bucketWidthMs),
    perfect: 0,
    good: 0,
    miss: 0,
    total: 0,
    accuracy: 0,
  }));

  let deltaSum = 0;
  let deltaCount = 0;
  let earlyCount = 0;
  let onTimeCount = 0;
  let lateCount = 0;

  for (const event of events) {
    const idx = Math.max(
      0,
      Math.min(safeBuckets - 1, Math.floor(event.timeMs / bucketWidthMs)),
    );
    const bucket = buckets[idx];
    bucket.total += 1;
    if (event.judgment === "perfect") {
      bucket.perfect += 1;
    } else if (event.judgment === "good") {
      bucket.good += 1;
    } else {
      bucket.miss += 1;
    }

    if (event.judgment !== "miss" && event.deltaMs !== null && Number.isFinite(event.deltaMs)) {
      deltaSum += event.deltaMs;
      deltaCount += 1;
      if (event.deltaMs < -15) earlyCount += 1;
      else if (event.deltaMs > 15) lateCount += 1;
      else onTimeCount += 1;
    }
  }

  for (const bucket of buckets) {
    bucket.accuracy = calculateAccuracy(bucket.perfect, bucket.good, bucket.miss);
  }

  return finalizeBucketHighlights(
    buckets,
    deltaCount > 0 ? Math.round(deltaSum / deltaCount) : null,
    earlyCount,
    onTimeCount,
    lateCount,
  );
}

export function summarizeBreakdownForWire(
  summary: PerformanceSummary,
): CompactPerformanceBreakdown {
  return {
    buckets: summary.buckets.map((b) => ({ p: b.perfect, g: b.good, m: b.miss })),
    avgDeltaMs: summary.avgDeltaMs,
    earlyCount: summary.earlyCount,
    onTimeCount: summary.onTimeCount,
    lateCount: summary.lateCount,
  };
}

function clampInt(value: unknown, min: number, max: number): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.max(min, Math.min(max, Math.round(value)));
}

export function sanitizeWireBreakdown(
  raw: unknown,
): CompactPerformanceBreakdown | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.buckets) || obj.buckets.length === 0 || obj.buckets.length > 12) {
    return undefined;
  }
  const buckets: CompactBucket[] = [];
  for (const entry of obj.buckets) {
    if (!entry || typeof entry !== "object") return undefined;
    const b = entry as Record<string, unknown>;
    const p = clampInt(b.p, 0, 5000);
    const g = clampInt(b.g, 0, 5000);
    const m = clampInt(b.m, 0, 5000);
    if (p === null || g === null || m === null) return undefined;
    buckets.push({ p, g, m });
  }

  let avgDeltaMs: number | null = null;
  if (obj.avgDeltaMs !== null && obj.avgDeltaMs !== undefined) {
    const parsed = clampInt(obj.avgDeltaMs, -1000, 1000);
    if (parsed === null) return undefined;
    avgDeltaMs = parsed;
  }

  return {
    buckets,
    avgDeltaMs,
    earlyCount: clampInt(obj.earlyCount, 0, 10000) ?? 0,
    onTimeCount: clampInt(obj.onTimeCount, 0, 10000) ?? 0,
    lateCount: clampInt(obj.lateCount, 0, 10000) ?? 0,
  };
}

export function expandWireBreakdown(
  wire: CompactPerformanceBreakdown,
  durationMs: number,
): PerformanceSummary {
  const safeDurationMs = Math.max(1000, durationMs);
  const count = Math.max(1, wire.buckets.length);
  const widthMs = safeDurationMs / count;
  const buckets: TimelineBucket[] = wire.buckets.map((b, index) => {
    const total = b.p + b.g + b.m;
    return {
      index,
      startMs: Math.round(index * widthMs),
      endMs: Math.round((index + 1) * widthMs),
      perfect: b.p,
      good: b.g,
      miss: b.m,
      total,
      accuracy: calculateAccuracy(b.p, b.g, b.m),
    };
  });
  return finalizeBucketHighlights(
    buckets,
    wire.avgDeltaMs,
    wire.earlyCount,
    wire.onTimeCount,
    wire.lateCount,
  );
}
