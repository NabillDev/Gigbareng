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

export function isChartDifficulty(value: unknown): value is ChartDifficulty {
  return value === "Easy" || value === "Normal" || value === "Hard";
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
  return out;
}
