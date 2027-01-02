import { getTierForAccuracy, type PerformanceTier } from "./performance.ts";
import { ALL_PARTS, type InstrumentPart } from "./types.ts";

export interface PersonalBestEntry {
  score: number;
  accuracy: number;
  tier: PerformanceTier;
  updatedAt: number;
}

export type PersonalBestMap = Record<
  string,
  Partial<Record<InstrumentPart, PersonalBestEntry>>
>;

const STORAGE_KEY = "bandroom:personalBest";
const VALID_PARTS = new Set<string>(ALL_PARTS);
const VALID_TIERS = new Set<string>(["S", "A", "B", "C", "D"]);

export function mergePersonalBest(
  map: PersonalBestMap,
  songId: string,
  part: InstrumentPart,
  score: number,
  accuracy: number,
  nowMs = Date.now(),
): { map: PersonalBestMap; updated: boolean; entry: PersonalBestEntry } {
  const cleanScore = Math.max(0, Math.round(score));
  const cleanAcc = Math.round(Math.max(0, Math.min(100, accuracy)) * 10) / 10;
  const tier = getTierForAccuracy(cleanAcc).tier;
  const prev = map[songId]?.[part];

  const isBetter =
    !prev ||
    cleanScore > prev.score ||
    (cleanScore === prev.score && cleanAcc > prev.accuracy);

  if (!isBetter && prev) {
    return { map, updated: false, entry: prev };
  }

  const nextEntry: PersonalBestEntry = {
    score: cleanScore,
    accuracy: cleanAcc,
    tier,
    updatedAt: nowMs,
  };

  return {
    updated: true,
    entry: nextEntry,
    map: {
      ...map,
      [songId]: {
        ...(map[songId] ?? {}),
        [part]: nextEntry,
      },
    },
  };
}

export function loadPersonalBests(): PersonalBestMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object") return {};

    const clean: PersonalBestMap = {};
    for (const [songId, partsVal] of Object.entries(parsed)) {
      if (!partsVal || typeof partsVal !== "object") continue;
      const partMap: Partial<Record<InstrumentPart, PersonalBestEntry>> = {};
      for (const [part, entryVal] of Object.entries(
        partsVal as Record<string, unknown>,
      )) {
        if (!VALID_PARTS.has(part) || !entryVal || typeof entryVal !== "object") {
          continue;
        }
        const e = entryVal as Record<string, unknown>;
        if (
          typeof e.score !== "number" ||
          typeof e.accuracy !== "number" ||
          typeof e.tier !== "string" ||
          !VALID_TIERS.has(e.tier)
        ) {
          continue;
        }
        partMap[part as InstrumentPart] = {
          score: Math.max(0, Math.round(e.score)),
          accuracy: Math.max(0, Math.min(100, e.accuracy)),
          tier: e.tier as PerformanceTier,
          updatedAt: typeof e.updatedAt === "number" ? e.updatedAt : 0,
        };
      }
      if (Object.keys(partMap).length > 0) {
        clean[songId] = partMap;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function savePersonalBests(map: PersonalBestMap): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

export function recordPersonalBest(
  songId: string,
  part: InstrumentPart,
  score: number,
  accuracy: number,
): PersonalBestEntry {
  const current = loadPersonalBests();
  const merged = mergePersonalBest(current, songId, part, score, accuracy);
  if (merged.updated) {
    savePersonalBests(merged.map);
  }
  return merged.entry;
}

export function getSongBestEntry(
  map: PersonalBestMap,
  songId: string,
): { part: InstrumentPart; entry: PersonalBestEntry } | null {
  const parts = map[songId];
  if (!parts) return null;
  let best: { part: InstrumentPart; entry: PersonalBestEntry } | null = null;
  for (const part of ALL_PARTS) {
    const entry = parts[part];
    if (!entry) continue;
    if (
      !best ||
      entry.score > best.entry.score ||
      (entry.score === best.entry.score && entry.accuracy > best.entry.accuracy)
    ) {
      best = { part, entry };
    }
  }
  return best;
}
