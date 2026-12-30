import type { Judgment, ScoreState } from "./types.ts";

export const PERFECT_WINDOW_MS = 45;
export const GOOD_WINDOW_MS = 100;
export const EARLY_MISS_WINDOW_MS = 180;

export const PERFECT_POINTS = 100;
export const GOOD_POINTS = 60;
export const HOLD_TICK_MS = 100;
export const HOLD_TICK_POINTS = 10;
export const MAX_MULTIPLIER = 4;

export const LANE_KEYS = ["a", "s", "d", "j", "k"] as const;
export const LANE_LABELS = ["A", "S", "D", "J", "K"] as const;
export const LANE_COUNT = LANE_KEYS.length;

export function createInitialScoreState(): ScoreState {
  return {
    score: 0,
    combo: 0,
    multiplier: 1,
    maxCombo: 0,
    perfect: 0,
    good: 0,
    miss: 0,
  };
}

export function getMultiplier(combo: number): number {
  if (combo >= 30) return MAX_MULTIPLIER;
  if (combo >= 20) return 3;
  if (combo >= 10) return 2;
  return 1;
}

export function judgeTimingDelta(deltaMs: number): Judgment {
  const absDelta = Math.abs(deltaMs);
  if (absDelta <= PERFECT_WINDOW_MS) return "perfect";
  if (absDelta <= GOOD_WINDOW_MS) return "good";
  return "miss";
}

export function applyJudgment(state: ScoreState, judgment: Judgment): ScoreState {
  if (judgment === "miss") {
    return {
      ...state,
      combo: 0,
      multiplier: 1,
      miss: state.miss + 1,
    };
  }

  const nextCombo = state.combo + 1;
  const nextMultiplier = getMultiplier(nextCombo);
  const basePoints = judgment === "perfect" ? PERFECT_POINTS : GOOD_POINTS;

  return {
    ...state,
    score: state.score + basePoints * nextMultiplier,
    combo: nextCombo,
    multiplier: nextMultiplier,
    maxCombo: Math.max(state.maxCombo, nextCombo),
    perfect: judgment === "perfect" ? state.perfect + 1 : state.perfect,
    good: judgment === "good" ? state.good + 1 : state.good,
  };
}

export function applyHoldTicks(state: ScoreState, tickCount: number): ScoreState {
  if (tickCount <= 0) return state;
  return {
    ...state,
    score: state.score + tickCount * HOLD_TICK_POINTS * state.multiplier,
  };
}

export function computeHoldTicksElapsed(
  noteStartMs: number,
  noteDurationMs: number,
  currentSongTimeMs: number,
): number {
  if (noteDurationMs <= 0) return 0;
  const clampedElapsed = Math.min(
    noteDurationMs,
    Math.max(0, currentSongTimeMs - noteStartMs),
  );
  return Math.floor(clampedElapsed / HOLD_TICK_MS);
}

/** Average valid tap deltas (ms) within +-350 ms to ignore stray clicks. */
export function computeCalibrationOffsetMs(samplesMs: number[]): number | null {
  const valid = samplesMs.filter(
    (s) => Number.isFinite(s) && Math.abs(s) <= 350,
  );
  if (valid.length === 0) return null;
  const sum = valid.reduce((acc, v) => acc + v, 0);
  return Math.round(sum / valid.length);
}
