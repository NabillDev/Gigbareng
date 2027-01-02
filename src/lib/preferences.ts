export const SCROLL_SPEEDS = [0.8, 1, 1.25, 1.5] as const;

export type ScrollSpeed = (typeof SCROLL_SPEEDS)[number];

export interface PlayerPreferences {
  scrollSpeed: ScrollSpeed;
  masterVolume: number;
  vocalsVolume: number;
}

const STORAGE_KEY = "bandroom:playerPrefs";

export const DEFAULT_PLAYER_PREFERENCES: PlayerPreferences = {
  scrollSpeed: 1,
  masterVolume: 0.85,
  vocalsVolume: 1,
};

export function clampVolume(value: number, fallback = 1): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(1, value));
}

export function normalizeScrollSpeed(value: unknown): ScrollSpeed {
  if (typeof value !== "number" || !Number.isFinite(value)) return 1;
  for (const speed of SCROLL_SPEEDS) {
    if (Math.abs(value - speed) < 0.01) return speed;
  }
  return 1;
}

export function computeLookaheadMs(scrollSpeed: number): number {
  const safe = Number.isFinite(scrollSpeed)
    ? Math.max(0.5, Math.min(2, scrollSpeed))
    : 1;
  return Math.round(1300 / safe);
}

export function loadPlayerPreferences(): PlayerPreferences {
  if (typeof window === "undefined") {
    return { ...DEFAULT_PLAYER_PREFERENCES };
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PLAYER_PREFERENCES };
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object") {
      return { ...DEFAULT_PLAYER_PREFERENCES };
    }
    return {
      scrollSpeed: normalizeScrollSpeed(parsed.scrollSpeed),
      masterVolume: clampVolume(
        typeof parsed.masterVolume === "number" ? parsed.masterVolume : NaN,
        DEFAULT_PLAYER_PREFERENCES.masterVolume,
      ),
      vocalsVolume: clampVolume(
        typeof parsed.vocalsVolume === "number" ? parsed.vocalsVolume : NaN,
        DEFAULT_PLAYER_PREFERENCES.vocalsVolume,
      ),
    };
  } catch {
    return { ...DEFAULT_PLAYER_PREFERENCES };
  }
}

export function savePlayerPreferences(prefs: PlayerPreferences): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}
