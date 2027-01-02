import assert from "node:assert/strict";
import { test } from "node:test";
import {
  analyzePerformance,
  expandWireBreakdown,
  filterRealPlayerResults,
  getTierForAccuracy,
  sanitizeWireBreakdown,
  summarizeBreakdownForWire,
} from "./performance.ts";
import {
  getSongBestEntry,
  mergePersonalBest,
  type PersonalBestMap,
} from "./personalBest.ts";
import {
  clampVolume,
  computeLookaheadMs,
  normalizeScrollSpeed,
} from "./preferences.ts";
import type { RoomResultRow } from "./roomTypes.ts";

test("getTierForAccuracy maps accuracy ranges cleanly to S/A/B/C/D", () => {
  assert.equal(getTierForAccuracy(98).tier, "S");
  assert.equal(getTierForAccuracy(95).tier, "S");
  assert.equal(getTierForAccuracy(90).tier, "A");
  assert.equal(getTierForAccuracy(80).tier, "B");
  assert.equal(getTierForAccuracy(65).tier, "C");
  assert.equal(getTierForAccuracy(40).tier, "D");
});

test("filterRealPlayerResults excludes bots and bot takeovers and sorts by score", () => {
  const rows: RoomResultRow[] = [
    {
      part: "drums",
      role: "bot",
      playerId: null,
      nickname: "BOT",
      score: 99999,
      combo: 100,
      multiplier: 4,
      maxCombo: 100,
      perfect: 100,
      good: 0,
      miss: 0,
      accuracy: 100,
      totalNotes: 100,
    },
    {
      part: "bass",
      role: "you",
      playerId: "p1",
      nickname: "Nabil",
      score: 5000,
      combo: 10,
      multiplier: 2,
      maxCombo: 20,
      perfect: 20,
      good: 4,
      miss: 1,
      accuracy: 89.6,
      totalNotes: 25,
    },
    {
      part: "lead",
      role: "you",
      playerId: "p2",
      nickname: "Raka",
      score: 7200,
      combo: 20,
      multiplier: 3,
      maxCombo: 30,
      perfect: 24,
      good: 1,
      miss: 0,
      accuracy: 98.4,
      totalNotes: 25,
    },
    {
      part: "rhythm",
      role: "bot",
      playerId: "p3",
      nickname: "DroppedPlayer",
      isBotTakeover: true,
      score: 8000,
      combo: 0,
      multiplier: 1,
      maxCombo: 10,
      perfect: 20,
      good: 0,
      miss: 0,
      accuracy: 100,
      totalNotes: 20,
    },
  ];
  const real = filterRealPlayerResults(rows);
  assert.deepEqual(
    real.map((r) => r.nickname),
    ["Raka", "Nabil"],
  );
});

test("analyzePerformance buckets events, computes timing bias, and picks best/weak/miss sections", () => {
  const summary = analyzePerformance(
    [
      { timeMs: 1000, judgment: "perfect", deltaMs: -5 },
      { timeMs: 2000, judgment: "perfect", deltaMs: 4 },
      { timeMs: 12000, judgment: "good", deltaMs: -60 },
      { timeMs: 13000, judgment: "good", deltaMs: -50 },
      { timeMs: 22000, judgment: "miss", deltaMs: null },
      { timeMs: 23000, judgment: "miss", deltaMs: null },
    ],
    30000,
    6,
  );

  assert.equal(summary.buckets.length, 6);
  assert.equal(summary.bestBucket?.index, 0);
  assert.equal(summary.weakTimingBucket?.index, 2);
  assert.equal(summary.worstMissBucket?.index, 4);
  assert.equal(summary.earlyCount, 2);
  assert.equal(summary.onTimeCount, 2);
  assert.equal(summary.lateCount, 0);
  assert.equal(summary.avgDeltaMs, -28);
  assert.equal(summary.tier, "D");

  const wire = summarizeBreakdownForWire(summary);
  assert.equal(sanitizeWireBreakdown({ buckets: [] }), undefined);
  assert.equal(sanitizeWireBreakdown({ ...wire })?.buckets.length, 6);

  const expanded = expandWireBreakdown(wire, 30000);
  assert.equal(expanded.bestBucket?.index, 0);
  assert.equal(expanded.worstMissBucket?.index, 4);
  assert.equal(expanded.avgDeltaMs, -28);
});

test("personalBest merges scores cleanly and picks best song entry", () => {
  let map: PersonalBestMap = {};
  const first = mergePersonalBest(map, "song1", "lead", 4200, 91.5, 1000);
  map = first.map;
  assert.equal(first.entry.tier, "A");

  // Lower score should not downgrade saved best.
  const lower = mergePersonalBest(map, "song1", "lead", 3000, 80, 2000);
  map = lower.map;
  assert.equal(lower.entry.score, 4200);

  // Higher score on another instrument updates that part and best song summary.
  const higher = mergePersonalBest(map, "song1", "drums", 6100, 96.2, 3000);
  map = higher.map;
  const best = getSongBestEntry(map, "song1");
  assert.equal(best?.part, "drums");
  assert.equal(best?.entry.tier, "S");
  assert.equal(getSongBestEntry(map, "missing"), null);
});

test("preferences clamp volumes and scale highway lookahead cleanly", () => {
  assert.equal(normalizeScrollSpeed(1.25), 1.25);
  assert.equal(normalizeScrollSpeed(99), 1);
  assert.equal(clampVolume(1.4), 1);
  assert.equal(clampVolume(-0.2), 0);
  assert.equal(computeLookaheadMs(1), 1300);
  assert.equal(computeLookaheadMs(1.25), 1040);
});
