import type { ChartNote } from "./types.ts";

export type ChartDifficulty = "Easy" | "Normal" | "Hard";

export const DIFFICULTIES: readonly ChartDifficulty[] = [
  "Easy",
  "Normal",
  "Hard",
] as const;

const MIN_GAP_MS_BY_DIFFICULTY: Record<ChartDifficulty, number> = {
  Easy: 400,
  Normal: 180,
  Hard: 80,
};

export const HOLD_TAIL_GAP_MS = 140;
export const MIN_HOLD_DURATION_MS = 220;

export function isChartDifficulty(value: unknown): value is ChartDifficulty {
  return value === "Easy" || value === "Normal" || value === "Hard";
}

/** Trim hold tails so no sustain bar overlaps or touches the next note head. */
export function clampOverlappingHolds(
  notes: ChartNote[],
  minGapMs: number = HOLD_TAIL_GAP_MS,
  minHoldMs: number = MIN_HOLD_DURATION_MS,
): ChartNote[] {
  const sorted = [...notes].sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane);
  return sorted.map((note, idx) => {
    if (note.durationMs <= 0) return note;
    let nextTimeMs = Number.POSITIVE_INFINITY;
    for (let j = idx + 1; j < sorted.length; j += 1) {
      if (sorted[j].timeMs > note.timeMs) {
        nextTimeMs = sorted[j].timeMs;
        break;
      }
    }
    const maxDur = Number.isFinite(nextTimeMs)
      ? nextTimeMs - note.timeMs - minGapMs
      : note.durationMs;
    const clamped = Math.min(note.durationMs, maxDur);
    return {
      ...note,
      durationMs: clamped >= minHoldMs ? clamped : 0,
    };
  });
}

export function thinChartNotes(
  notes: ChartNote[],
  difficulty: ChartDifficulty,
): ChartNote[] {
  const sorted = [...notes].sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane);
  const minGapMs = MIN_GAP_MS_BY_DIFFICULTY[difficulty];
  const out: ChartNote[] = [];
  let lastTimeMs = -Infinity;

  for (const note of sorted) {
    if (note.timeMs - lastTimeMs < minGapMs) {
      continue;
    }
    out.push(note);
    lastTimeMs = note.timeMs;
  }
  return clampOverlappingHolds(out);
}
