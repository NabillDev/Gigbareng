export type InstrumentPart = "drums" | "lead" | "rhythm" | "bass" | "keys";

export type ControlLayout = "melodic" | "drums";

export type KeyBindings = {
  melodic: string[];
  drums: string[];
};

export interface ChartNote {
  timeMs: number;
  lane: number;
  durationMs: number;
}

export interface ChartData {
  difficulty: string;
  notes: ChartNote[];
}

export interface SongMeta {
  id: string;
  title: string;
  artist: string;
  durationMs: number;
  offsetMs: number;
  bpm?: number;
  parts: InstrumentPart[];
  hasBacking?: boolean;
  stemFiles?: Partial<Record<InstrumentPart, string>>;
  backingFile?: string;
  hasVocals?: boolean;
  vocalsFile?: string;
  source?: "demo" | "upload" | "zip";
}

export interface LoadedSong {
  meta: SongMeta;
  charts: Partial<Record<InstrumentPart, ChartData>>;
}

export type Judgment = "perfect" | "good" | "miss";

export type GameStatus =
  | "idle"
  | "loading"
  | "ready"
  | "playing"
  | "ended"
  | "error";

export interface HudSnapshot {
  status: GameStatus;
  score: number;
  combo: number;
  multiplier: number;
  maxCombo: number;
  perfect: number;
  good: number;
  miss: number;
  accuracy: number;
  lastJudgment: Judgment | null;
  lastJudgmentDeltaMs: number | null;
  lastJudgmentSeq: number;
  isPartMuted: boolean;
  songTimeMs: number;
  durationMs: number;
  progress: number;
}

export interface ScoreState {
  score: number;
  combo: number;
  multiplier: number;
  maxCombo: number;
  perfect: number;
  good: number;
  miss: number;
}

export interface PartResult extends ScoreState {
  part: InstrumentPart;
  role: "you" | "bot";
  accuracy: number;
  totalNotes: number;
}

export const ALL_PARTS: readonly InstrumentPart[] = [
  "drums",
  "bass",
  "rhythm",
  "keys",
  "lead",
] as const;

export const PART_LABELS: Record<InstrumentPart, string> = {
  drums: "Drums",
  bass: "Bass",
  rhythm: "Rhythm",
  keys: "Keys",
  lead: "Lead",
};

export const DRUM_LANE_NAMES = ["Kick", "Snare", "Hi-hat", "Tom", "Cymbal"] as const;

export function getControlLayoutForPart(part: InstrumentPart): ControlLayout {
  return part === "drums" ? "drums" : "melodic";
}
