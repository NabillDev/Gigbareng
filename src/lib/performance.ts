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

/** Keep only real human players (exclude bots and bot takeovers), ranked by score then accuracy. */
export function filterRealPlayerResults(results: RoomResultRow[]): RoomResultRow[] {
  return results
    .filter((row) => row.role !== "bot" && !row.isBotTakeover && row.playerId !== null)
    .sort((a, b) => b.score - a.score || b.accuracy - a.accuracy);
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

  let totalPerfect = 0;
  let totalGood = 0;
  let totalMiss = 0;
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
      totalPerfect += 1;
    } else if (event.judgment === "good") {
      bucket.good += 1;
      totalGood += 1;
    } else {
      bucket.miss += 1;
      totalMiss += 1;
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
    avgDeltaMs: deltaCount > 0 ? Math.round(deltaSum / deltaCount) : null,
    earlyCount,
    onTimeCount,
    lateCount,
    bestBucket,
    weakTimingBucket,
    worstMissBucket,
  };
}
