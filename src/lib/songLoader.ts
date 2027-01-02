import type { ChartData, InstrumentPart, LoadedSong, SongMeta } from "./types.ts";

export type SongLoadPhase = "metadata" | "downloading" | "decoding";

export interface SongLoadStatus {
  phase: SongLoadPhase;
  loaded: number;
  total: number;
  bytesLoaded: number;
}

const META_TIMEOUT_MS = 15000;
const REMOTE_CATALOG_TIMEOUT_MS = 10000;

const VALID_PARTS = new Set<InstrumentPart>([
  "drums",
  "lead",
  "rhythm",
  "bass",
  "keys",
]);

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error(
        "Request timed out while loading song data. Check that the song server is online.",
      );
    }
    throw err;
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export function formatSongLoadStatus(progress: SongLoadStatus): string {
  if (progress.phase === "metadata") {
    return "Loading song metadata & charts...";
  }
  if (progress.phase === "downloading") {
    const mb = (progress.bytesLoaded / (1024 * 1024)).toFixed(1);
    return `Downloading stems (${progress.loaded} of ${progress.total} · ${mb} MB)`;
  }
  return `Decoding stems (${progress.loaded} of ${progress.total})`;
}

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

export function getStemCdnOrigin(): string | null {
  const configured = process.env.NEXT_PUBLIC_STEM_CDN_URL?.trim();
  return configured ? configured.replace(/\/+$/, "") : null;
}

export function getStemDownloadUrls(
  songId: string,
  basePath: string,
  file: string,
): string[] {
  const primary = `${basePath}/stems/${file}`;
  if (songId === "demo") return [primary];
  const cdnOrigin = getStemCdnOrigin();
  if (!cdnOrigin) return [primary];
  const cdnUrl = `${cdnOrigin}/songs/${encodeURIComponent(songId)}/stems/${encodeURIComponent(file)}`;
  return cdnUrl === primary ? [primary] : [cdnUrl, primary];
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
  remoteConfigured: boolean;
  remoteReachable: boolean;
}> {
  const res = await fetchWithTimeout("/api/songs", { cache: "no-store" }, META_TIMEOUT_MS);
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
  let remoteReachable = false;
  const remoteOrigin = getRemoteSongOrigin();
  if (remoteOrigin) {
    try {
      const remoteRes = await fetchWithTimeout(
        `${remoteOrigin}/songs`,
        { cache: "no-store" },
        REMOTE_CATALOG_TIMEOUT_MS,
      );
      if (remoteRes.ok) {
        remoteReachable = true;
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
    remoteConfigured: Boolean(remoteOrigin),
    remoteReachable,
  };
}

export async function loadSongPackage(basePath = "/songs/demo"): Promise<LoadedSong> {
  const isApi =
    basePath.startsWith("/api/songs/") || /^https?:\/\//.test(basePath);
  const metaUrl = isApi ? basePath : `${basePath}/song.json`;
  const metaRes = await fetchWithTimeout(metaUrl, { cache: "no-store" }, META_TIMEOUT_MS);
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
      const res = await fetchWithTimeout(chartUrl, { cache: "no-store" }, META_TIMEOUT_MS);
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
