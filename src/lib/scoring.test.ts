import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyHoldTicks,
  applyJudgment,
  computeCalibrationOffsetMs,
  computeHoldTicksElapsed,
  createInitialScoreState,
  getMultiplier,
  GOOD_POINTS,
  GOOD_WINDOW_MS,
  HOLD_TICK_POINTS,
  judgeTimingDelta,
  MAX_MULTIPLIER,
  PERFECT_POINTS,
  PERFECT_WINDOW_MS,
} from "./scoring.ts";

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
