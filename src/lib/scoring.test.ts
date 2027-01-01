import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyHoldTicks,
  applyJudgment,
  buildInstrumentBreaks,
  calculateAccuracy,
  computeCalibrationOffsetMs,
  computeHoldTicksElapsed,
  createInitialScoreState,
  getActiveBreak,
  getMultiplier,
  GOOD_POINTS,
  GOOD_WINDOW_MS,
  HOLD_TICK_POINTS,
  judgeTimingDelta,
  MAX_MULTIPLIER,
  PERFECT_POINTS,
  PERFECT_WINDOW_MS,
  simulateBotResult,
} from "./scoring.ts";
import { clampOverlappingHolds } from "./difficulty.ts";
import { assignLaneKey, formatKeyLabel } from "./keybindings.ts";

test("judgeTimingDelta respects +-45ms Perfect and +-100ms Good boundaries", () => {
  assert.equal(judgeTimingDelta(0), "perfect");
  assert.equal(judgeTimingDelta(PERFECT_WINDOW_MS), "perfect");
  assert.equal(judgeTimingDelta(-PERFECT_WINDOW_MS), "perfect");
  assert.equal(judgeTimingDelta(PERFECT_WINDOW_MS + 1), "good");
  assert.equal(judgeTimingDelta(-GOOD_WINDOW_MS), "good");
  assert.equal(judgeTimingDelta(GOOD_WINDOW_MS), "good");
  assert.equal(judgeTimingDelta(GOOD_WINDOW_MS + 1), "miss");
  assert.equal(judgeTimingDelta(-(GOOD_WINDOW_MS + 1)), "miss");
});

test("multiplier ramps up to x4 and resets to x1 on miss", () => {
  assert.equal(getMultiplier(0), 1);
  assert.equal(getMultiplier(9), 1);
  assert.equal(getMultiplier(10), 2);
  assert.equal(getMultiplier(19), 2);
  assert.equal(getMultiplier(20), 3);
  assert.equal(getMultiplier(29), 3);
  assert.equal(getMultiplier(30), MAX_MULTIPLIER);
  assert.equal(getMultiplier(120), MAX_MULTIPLIER);

  let state = createInitialScoreState();
  for (let i = 0; i < 30; i += 1) {
    state = applyJudgment(state, "perfect");
  }
  assert.equal(state.combo, 30);
  assert.equal(state.maxCombo, 30);
  assert.equal(state.multiplier, 4);

  state = applyJudgment(state, "good");
  assert.equal(state.combo, 31);
  assert.equal(state.good, 1);
  assert.equal(state.multiplier, 4);

  const missed = applyJudgment(state, "miss");
  assert.equal(missed.combo, 0);
  assert.equal(missed.multiplier, 1);
  assert.equal(missed.maxCombo, 31);
  assert.equal(missed.miss, 1);
});

test("applyJudgment awards exact points with active combo multiplier", () => {
  let state = createInitialScoreState();
  state = applyJudgment(state, "perfect");
  assert.equal(state.score, PERFECT_POINTS);
  state = applyJudgment(state, "good");
  assert.equal(state.score, PERFECT_POINTS + GOOD_POINTS);
});

test("hold tick calculation clamps to note duration and multiplies score", () => {
  assert.equal(computeHoldTicksElapsed(1000, 0, 1500), 0);
  assert.equal(computeHoldTicksElapsed(1000, 500, 950), 0);
  assert.equal(computeHoldTicksElapsed(1000, 500, 1250), 2);
  assert.equal(computeHoldTicksElapsed(1000, 500, 2000), 5);

  let state = createInitialScoreState();
  for (let i = 0; i < 10; i += 1) {
    state = applyJudgment(state, "perfect");
  }
  const before = state.score;
  state = applyHoldTicks(state, 3);
  assert.equal(state.score, before + 3 * HOLD_TICK_POINTS * 2);
});

test("computeCalibrationOffsetMs averages valid samples and ignores outliers", () => {
  assert.equal(computeCalibrationOffsetMs([]), null);
  assert.equal(computeCalibrationOffsetMs([420, -500]), null);
  assert.equal(computeCalibrationOffsetMs([20, 40, 30, 800]), 30);
  assert.equal(computeCalibrationOffsetMs([-15, -25, -20]), -20);
});

test("calculateAccuracy weights Perfect 1.0 and Good 0.6", () => {
  assert.equal(calculateAccuracy(0, 0, 0), 0);
  assert.equal(calculateAccuracy(10, 0, 0), 100);
  assert.equal(calculateAccuracy(5, 5, 0), 80);
  assert.equal(calculateAccuracy(1, 0, 2), 33.3);
});

test("simulateBotResult computes deterministic 100% Perfect score with holds on melodic only", () => {
  const notes = [
    { timeMs: 1000, lane: 0, durationMs: 0 },
    { timeMs: 1500, lane: 1, durationMs: 500 },
  ];
  const leadBot = simulateBotResult("lead", notes);
  assert.equal(leadBot.role, "bot");
  assert.equal(leadBot.accuracy, 100);
  assert.equal(leadBot.perfect, 2);
  assert.equal(leadBot.miss, 0);
  assert.equal(leadBot.score, PERFECT_POINTS * 2 + 5 * HOLD_TICK_POINTS);

  const drumBot = simulateBotResult("drums", notes);
  assert.equal(drumBot.score, PERFECT_POINTS * 2);
});

test("assignLaneKey swaps conflicting keys and formats Space cleanly", () => {
  const initial = ["space", "d", "f", "j", "k"];
  const swapped = assignLaneKey(initial, 1, " ", "Space");
  assert.deepEqual(swapped, ["d", "space", "f", "j", "k"]);
  assert.equal(formatKeyLabel("space"), "Space");
  assert.equal(formatKeyLabel("a"), "A");
  assert.equal(formatKeyLabel("arrowleft"), "Left");

  const updated = assignLaneKey(initial, 4, "L");
  assert.deepEqual(updated, ["space", "d", "f", "j", "l"]);
});

test("clampOverlappingHolds prevents hold tails from overlapping the next note", () => {
  const raw = [
    { timeMs: 1000, lane: 1, durationMs: 900 }, // would end at 1900 past 1500
    { timeMs: 1500, lane: 1, durationMs: 300 }, // leaves only 160ms before 1800 -> drops to tap
    { timeMs: 1800, lane: 2, durationMs: 800 }, // last note stays untouched
  ];
  const fixed = clampOverlappingHolds(raw);
  assert.equal(fixed[0].durationMs, 360);
  assert.equal(fixed[1].durationMs, 0);
  assert.equal(fixed[2].durationMs, 800);
});

test("buildInstrumentBreaks and getActiveBreak detect intro and mid-song rests", () => {
  const notes = [
    { timeMs: 5000, lane: 0, durationMs: 1000 },
    { timeMs: 7000, lane: 1, durationMs: 0 }, // only 1000ms gap -> no break
    { timeMs: 12000, lane: 2, durationMs: 0 }, // 5000ms gap -> break 7000..12000
  ];
  const breaks = buildInstrumentBreaks(notes, 3000);
  assert.deepEqual(breaks, [
    { startMs: 0, endMs: 5000, isIntro: true },
    { startMs: 7000, endMs: 12000, isIntro: false },
  ]);
  assert.equal(getActiveBreak(breaks, -1000), null);
  assert.equal(getActiveBreak(breaks, 2000)?.isIntro, true);
  assert.equal(getActiveBreak(breaks, 5000), null);
  assert.equal(getActiveBreak(breaks, 8500)?.endMs, 12000);
  assert.equal(getActiveBreak(breaks, 12000), null);
});
