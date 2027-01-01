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

export function getRemoteSongOrigin(): string | null {
  const configured = process.env.NEXT_PUBLIC_REALTIME_URL?.trim();
  return configured ? configured.replace(/\/+$/, "") : null;
}

export function getSongAssetBasePath(songId: string): string {
  if (songId === "demo") return "/songs/demo";
  const remoteOrigin = getRemoteSongOrigin();
  if (remoteOrigin) {
    return `${remoteOrigin}/songs/${encodeURIComponent(songId)}`;
  }
  return `/api/songs/${encodeURIComponent(songId)}`;
}

export async function fetchSongCatalog(): Promise<{
  songs: SongMeta[];
  privateListingLocked: boolean;
  loadedRemoteSongs: boolean;
}> {
  const res = await fetch("/api/songs", { cache: "no-store" });
  if (!res.ok) {
    throw new Error(`Could not load songs (${res.status}).`);
  }
  const data = (await res.json()) as {
    songs?: SongMeta[];
    privateListingLocked?: boolean;
  };
  const merged: SongMeta[] = [];
  const seen = new Set<string>();
  for (const song of data.songs ?? []) {
    if (!seen.has(song.id)) {
      seen.add(song.id);
      merged.push(song);
    }
  }

  let loadedRemoteSongs = false;
  const remoteOrigin = getRemoteSongOrigin();
  if (remoteOrigin) {
    try {
      const remoteRes = await fetch(`${remoteOrigin}/songs`, { cache: "no-store" });
      if (remoteRes.ok) {
        const remoteData = (await remoteRes.json()) as { songs?: SongMeta[] };
        for (const song of remoteData.songs ?? []) {
          if (isSongMeta(song) && !seen.has(song.id)) {
            seen.add(song.id);
            merged.push(song);
            loadedRemoteSongs = true;
          }
        }
      }
    } catch {
      // Keep local/demo songs usable even when the remote tunnel is offline.
    }
  }

  return {
    songs: merged,
    privateListingLocked: Boolean(data.privateListingLocked) && !loadedRemoteSongs,
    loadedRemoteSongs,
  };
}

export async function loadSongPackage(basePath = "/songs/demo"): Promise<LoadedSong> {
  const isApi =
    basePath.startsWith("/api/songs/") || /^https?:\/\//.test(basePath);
  const metaUrl = isApi ? basePath : `${basePath}/song.json`;
  const metaRes = await fetch(metaUrl, { cache: "no-store" });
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
      const chartUrl = isApi
        ? `${basePath}/charts/${part}`
        : `${basePath}/charts/${part}.json`;
      const res = await fetch(chartUrl);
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
