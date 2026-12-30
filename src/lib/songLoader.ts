import type { ChartData, InstrumentPart, LoadedSong, SongMeta } from "./types.ts";

const VALID_PARTS = new Set<InstrumentPart>([
  "drums",
  "lead",
  "rhythm",
  "bass",
  "keys",
]);

function isSongMeta(value: unknown): value is SongMeta {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === "string" &&
    typeof v.title === "string" &&
    typeof v.artist === "string" &&
    typeof v.durationMs === "number" &&
    v.durationMs > 0 &&
    typeof v.offsetMs === "number" &&
    Array.isArray(v.parts) &&
    v.parts.length > 0 &&
    v.parts.every((p) => typeof p === "string" && VALID_PARTS.has(p as InstrumentPart))
  );
}

function isChartData(value: unknown): value is ChartData {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  if (typeof v.difficulty !== "string" || !Array.isArray(v.notes)) return false;
  return v.notes.every((n) => {
    if (!n || typeof n !== "object") return false;
    const note = n as Record<string, unknown>;
    return (
      typeof note.timeMs === "number" &&
      typeof note.lane === "number" &&
      typeof note.durationMs === "number"
    );
  });
}

export async function loadSongPackage(basePath = "/songs/demo"): Promise<LoadedSong> {
  const metaRes = await fetch(`${basePath}/song.json`);
  if (!metaRes.ok) {
    throw new Error(`Could not load song metadata (${metaRes.status}).`);
  }
  const metaJson: unknown = await metaRes.json();
  if (!isSongMeta(metaJson)) {
    throw new Error("Song metadata is invalid or incomplete.");
  }

  const charts: Partial<Record<InstrumentPart, ChartData>> = {};
  await Promise.all(
    metaJson.parts.map(async (part) => {
      const res = await fetch(`${basePath}/charts/${part}.json`);
      if (!res.ok) {
        throw new Error(`Could not load ${part} chart (${res.status}).`);
      }
      const chartJson: unknown = await res.json();
      if (!isChartData(chartJson)) {
        throw new Error(`Chart data for ${part} is invalid.`);
      }
      const sortedNotes = [...chartJson.notes].sort(
        (a, b) => a.timeMs - b.timeMs || a.lane - b.lane,
      );
      charts[part] = {
        difficulty: chartJson.difficulty,
        notes: sortedNotes,
      };
    }),
  );

  return { meta: metaJson, charts };
}
