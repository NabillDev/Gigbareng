import type { ChartDifficulty } from "./difficulty.ts";
import type { InstrumentPart, PartResult } from "./types.ts";

export type RoomPhase = "lobby" | "playing" | "results";

export interface RoomPlayer {
  id: string;
  nickname: string;
  part: InstrumentPart | null;
  difficulty: ChartDifficulty;
  ready: boolean;
  assetsLoaded: boolean;
  connected: boolean;
  isBot: boolean;
  score: number;
  combo: number;
  multiplier: number;
  maxCombo: number;
  perfect: number;
  good: number;
  miss: number;
  accuracy: number;
  isMuted: boolean;
  finished: boolean;
}

export interface RoomResultRow extends PartResult {
  playerId: string | null;
  nickname: string;
  isBotTakeover?: boolean;
}

export interface RoomState {
  code: string;
  hostId: string;
  songId: string;
  addBotsForMissingParts: boolean;
  vocalsEnabled: boolean;
  phase: RoomPhase;
  startAtServerMs: number | null;
  players: RoomPlayer[];
  results: RoomResultRow[] | null;
}

export interface LiveScorePayload {
  score: number;
  combo: number;
  multiplier: number;
  maxCombo: number;
  perfect: number;
  good: number;
  miss: number;
  accuracy: number;
  isMuted: boolean;
}

export interface RoomActionResult {
  ok: boolean;
  error?: string;
  room?: RoomState;
}
