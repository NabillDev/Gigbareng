import * as midiModule from "@tonejs/midi";
import type { ChartData, ChartNote, InstrumentPart } from "./types.ts";

const MidiCtor =
  (midiModule as { Midi?: typeof midiModule.Midi }).Midi ??
  (midiModule as { default?: { Midi?: typeof midiModule.Midi } }).default?.Midi;

export type ChartDifficulty = "Easy" | "Normal" | "Hard";

const MIN_GAP_MS_BY_DIFFICULTY: Record<ChartDifficulty, number> = {
  Easy: 400,
  Normal: 180,
  Hard: 80,
};

const HOLD_THRESHOLD_MS = 350;
const MAX_HOLD_MS = 4000;

export function mapDrumMidiPitchToLane(midiNumber: number): number {
  if (midiNumber === 35 || midiNumber === 36) return 0; // Kick
  if ([37, 38, 39, 40].includes(midiNumber)) return 1; // Snare / clap / rim
  if ([42, 44, 46].includes(midiNumber)) return 2; // Hi-hat
  if ([41, 43, 45, 47, 48, 50].includes(midiNumber)) return 3; // Toms
  if ([49, 51, 52, 53, 55, 57, 59].includes(midiNumber)) return 4; // Cymbals
  return Math.abs(midiNumber) % 5;
}

function mapMelodicPitchesToLanes(pitches: number[]): Map<number, number> {
  const unique = [...new Set(pitches)].sort((a, b) => a - b);
  const mapping = new Map<number, number>();
  if (unique.length === 0) return mapping;
  if (unique.length === 1) {
    mapping.set(unique[0], 2);
    return mapping;
  }
  const min = unique[0];
  const span = unique[unique.length - 1] - min;
  for (const pitch of unique) {
    const ratio = span === 0 ? 0.5 : (pitch - min) / span;
    mapping.set(pitch, Math.min(4, Math.max(0, Math.floor(ratio * 4.999))));
  }
  return mapping;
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

export function convertMidiToChart(
  midiBytes: Uint8Array,
  part: InstrumentPart,
  difficulty: ChartDifficulty = "Normal",
): ChartData {
  if (!MidiCtor) {
    throw new Error("Could not load @tonejs/midi Midi constructor.");
  }
  const midi = new MidiCtor(midiBytes);
  const rawNotes = midi.tracks.flatMap((t) => t.notes);

  if (rawNotes.length === 0) {
    return { difficulty, notes: [] };
  }

  const isDrums = part === "drums";
  const melodicMap = isDrums
    ? null
    : mapMelodicPitchesToLanes(rawNotes.map((n) => n.midi));

  const mapped: ChartNote[] = rawNotes.map((n) => {
    const timeMs = Math.max(0, Math.round(n.time * 1000));
    const rawDurationMs = Math.round(n.duration * 1000);
    const durationMs =
      !isDrums && rawDurationMs >= HOLD_THRESHOLD_MS
        ? Math.min(MAX_HOLD_MS, rawDurationMs)
        : 0;
    const lane = isDrums
      ? mapDrumMidiPitchToLane(n.midi)
      : (melodicMap?.get(n.midi) ?? 2);
    return { timeMs, lane, durationMs };
  });

  return {
    difficulty,
    notes: thinChartNotes(mapped, difficulty),
  };
}
