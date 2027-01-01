import type { ChartNote, InstrumentPart, Judgment, PartResult, ScoreState } from "./types.ts";

export const PERFECT_WINDOW_MS = 45;
export const GOOD_WINDOW_MS = 100;
export const EARLY_MISS_WINDOW_MS = 180;

export const PERFECT_POINTS = 100;
export const GOOD_POINTS = 60;
export const HOLD_TICK_MS = 100;
export const HOLD_TICK_POINTS = 10;
export const MAX_MULTIPLIER = 4;

export const LANE_COUNT = 5;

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

/** Weight Perfect as 1.0 and Good as 0.6 to match the 100/60 point rule. */
export function calculateAccuracy(perfect: number, good: number, miss: number): number {
  const total = perfect + good + miss;
  if (total <= 0) return 0;
  return Math.round(((perfect + good * 0.6) / total) * 1000) / 10;
}

/** Deterministic 100% Perfect bot score for unclaimed band parts. */
export function simulateBotResult(
  part: InstrumentPart,
  notes: ChartNote[],
): PartResult {
  const sorted = [...notes].sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane);
  let state = createInitialScoreState();
  for (const note of sorted) {
    state = applyJudgment(state, "perfect");
    if (part !== "drums" && note.durationMs > 0) {
      state = applyHoldTicks(state, Math.floor(note.durationMs / HOLD_TICK_MS));
    }
  }
  return {
    part,
    role: "bot",
    ...state,
    accuracy: calculateAccuracy(state.perfect, state.good, state.miss),
    totalNotes: sorted.length,
  };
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

export const BREAK_MIN_GAP_MS = 3000;

export interface InstrumentBreak {
  startMs: number;
  endMs: number;
  isIntro: boolean;
}

/** Find silent rests of at least minGapMs before the first note or between notes. */
export function buildInstrumentBreaks(
  notes: ChartNote[],
  minGapMs: number = BREAK_MIN_GAP_MS,
): InstrumentBreak[] {
  if (notes.length === 0) return [];
  const sorted = [...notes].sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane);
  const breaks: InstrumentBreak[] = [];

  if (sorted[0].timeMs >= minGapMs) {
    breaks.push({ startMs: 0, endMs: sorted[0].timeMs, isIntro: true });
  }

  let latestEndMs = sorted[0].timeMs + Math.max(0, sorted[0].durationMs);
  for (let i = 1; i < sorted.length; i += 1) {
    const note = sorted[i];
    if (note.timeMs - latestEndMs >= minGapMs) {
      breaks.push({ startMs: latestEndMs, endMs: note.timeMs, isIntro: false });
    }
    const endMs = note.timeMs + Math.max(0, note.durationMs);
    if (endMs > latestEndMs) {
      latestEndMs = endMs;
    }
  }
  return breaks;
}

export function getActiveBreak(
  breaks: InstrumentBreak[],
  songTimeMs: number,
): InstrumentBreak | null {
  if (songTimeMs < 0) return null;
  for (const brk of breaks) {
    if (songTimeMs >= brk.startMs && songTimeMs < brk.endMs) {
      return brk;
    }
    if (brk.startMs > songTimeMs) break;
  }
  return null;
}
