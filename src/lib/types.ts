export type InstrumentPart = "drums" | "lead" | "rhythm" | "bass" | "keys";

// Dedicated drum layout (Space D F J K) lands in Stage 2.
export type MelodicPart = Exclude<InstrumentPart, "drums">;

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
  parts: InstrumentPart[];
  hasBacking?: boolean;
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

export const MELODIC_PARTS: readonly MelodicPart[] = [
  "lead",
  "rhythm",
  "bass",
  "keys",
] as const;

export const PART_LABELS: Record<InstrumentPart, string> = {
  drums: "Drums",
  bass: "Bass",
  rhythm: "Rhythm",
  keys: "Keys",
  lead: "Lead",
};
