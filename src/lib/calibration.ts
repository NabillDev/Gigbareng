const STORAGE_KEY = "bandroom:audioOffsetMs";
export const MIN_OFFSET_MS = -500;
export const MAX_OFFSET_MS = 500;

export function clampOffsetMs(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(MIN_OFFSET_MS, Math.min(MAX_OFFSET_MS, Math.round(value)));
}

export function loadAudioOffsetMs(): number {
  if (typeof window === "undefined") return 0;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) return 0;
    return clampOffsetMs(Number(raw));
  } catch {
    return 0;
  }
}

export function saveAudioOffsetMs(offsetMs: number): number {
  const clamped = clampOffsetMs(offsetMs);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_KEY, String(clamped));
    } catch {
      // Storage may be disabled in private browsing; keep in-memory value.
    }
  }
  return clamped;
}

export function resetAudioOffsetMs(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage removal errors.
  }
}
