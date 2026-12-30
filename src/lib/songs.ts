import type { InstrumentPart } from "./types.ts";

export interface SongCatalogEntry {
  id: string;
  title: string;
  artist: string;
  durationMs: number;
  basePath: string;
  parts: InstrumentPart[];
}

export const SONG_CATALOG: readonly SongCatalogEntry[] = [
  {
    id: "demo",
    title: "Rehearsal Loop (Demo)",
    artist: "Synthesized Test Stems",
    durationMs: 48000,
    basePath: "/songs/demo",
    parts: ["drums", "bass", "rhythm", "keys", "lead"],
  },
] as const;

export function getSongEntry(songId: string): SongCatalogEntry | undefined {
  return SONG_CATALOG.find((s) => s.id === songId);
}
