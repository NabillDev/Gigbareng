import { readFileSync } from "node:fs";
import path from "node:path";
import { prisma } from "./db.ts";
import { getStorageRoot } from "./storage.ts";
import { ALL_PARTS, type InstrumentPart, type SongMeta } from "./types.ts";

export const DEMO_SONG_META: SongMeta = {
  id: "demo",
  title: "Rehearsal Loop (Demo)",
  artist: "Synthesized Test Stems",
  durationMs: 48000,
  offsetMs: 0,
  bpm: 120,
  parts: ["drums", "bass", "rhythm", "keys", "lead"],
  hasBacking: false,
  source: "demo",
};

const VALID_PARTS = new Set<string>(ALL_PARTS);

function readStoredBpm(songId: string): number | undefined {
  try {
    const metaPath = path.join(getStorageRoot(), songId, "song.json");
    const parsed = JSON.parse(readFileSync(metaPath, "utf-8")) as { bpm?: unknown };
    if (typeof parsed.bpm === "number" && Number.isFinite(parsed.bpm) && parsed.bpm > 0) {
      return parsed.bpm;
    }
  } catch {
    // Missing or unreadable sidecar song.json is fine.
  }
  return undefined;
}

function mapDbRowToMeta(row: {
  id: string;
  title: string;
  artist: string;
  durationMs: number;
  offsetMs: number;
  partsJson: string;
  stemFiles: string;
  backingFile: string | null;
  hasBacking: boolean;
  source: string;
}): SongMeta {
  let parts: InstrumentPart[] = [];
  try {
    const parsed = JSON.parse(row.partsJson);
    if (Array.isArray(parsed)) {
      parts = parsed.filter((p): p is InstrumentPart => VALID_PARTS.has(p));
    }
  } catch {
    parts = [];
  }

  let stemFiles: Partial<Record<InstrumentPart, string>> = {};
  try {
    const parsed = JSON.parse(row.stemFiles);
    if (parsed && typeof parsed === "object") {
      stemFiles = parsed as Partial<Record<InstrumentPart, string>>;
    }
  } catch {
    stemFiles = {};
  }

  return {
    id: row.id,
    title: row.title,
    artist: row.artist,
    durationMs: row.durationMs,
    offsetMs: row.offsetMs,
    bpm: readStoredBpm(row.id),
    parts,
    stemFiles,
    backingFile: row.backingFile ?? undefined,
    hasBacking: row.hasBacking,
    source:
      row.source === "zip"
        ? "zip"
        : row.source === "demo"
          ? "demo"
          : "upload",
  };
}

export async function listAllSongs(): Promise<SongMeta[]> {
  const rows = await prisma.song.findMany({
    orderBy: { createdAt: "desc" },
  });
  return [DEMO_SONG_META, ...rows.map(mapDbRowToMeta)];
}

export async function getSongMetaById(id: string): Promise<SongMeta | null> {
  if (id === "demo") return DEMO_SONG_META;
  const row = await prisma.song.findUnique({ where: { id } });
  return row ? mapDbRowToMeta(row) : null;
}
