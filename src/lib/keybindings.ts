import type { ControlLayout, KeyBindings } from "./types.ts";

const STORAGE_KEY = "bandroom:keyBindings";

export const DEFAULT_KEY_BINDINGS: KeyBindings = {
  melodic: ["a", "s", "d", "j", "k"],
  drums: ["space", "d", "f", "j", "k"],
};

export function cloneDefaultKeyBindings(): KeyBindings {
  return {
    melodic: [...DEFAULT_KEY_BINDINGS.melodic],
    drums: [...DEFAULT_KEY_BINDINGS.drums],
  };
}

export function normalizeKeyToken(rawKey: string, rawCode?: string): string {
  if (rawCode === "Space" || rawKey === " ") return "space";
  const trimmed = rawKey.trim().toLowerCase();
  if (trimmed === "spacebar" || trimmed === "space") return "space";
  return trimmed;
}

export function formatKeyLabel(token: string): string {
  if (token === "space") return "Space";
  if (token === "arrowleft") return "Left";
  if (token === "arrowright") return "Right";
  if (token === "arrowup") return "Up";
  if (token === "arrowdown") return "Down";
  if (token.length === 1) return token.toUpperCase();
  return token.charAt(0).toUpperCase() + token.slice(1);
}

/** Assign a key to one lane, swapping automatically if another lane already uses it. */
export function assignLaneKey(
  bindings: string[],
  lane: number,
  rawKey: string,
  rawCode?: string,
): string[] {
  const next = [...bindings];
  const token = normalizeKeyToken(rawKey, rawCode);
  if (!token || lane < 0 || lane >= next.length) return next;

  const existingIndex = next.indexOf(token);
  if (existingIndex === lane) return next;

  if (existingIndex !== -1) {
    next[existingIndex] = next[lane];
  }
  next[lane] = token;
  return next;
}

function isValidLaneArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length === 5 &&
    value.every((item) => typeof item === "string" && item.trim().length > 0) &&
    new Set(value.map((item) => normalizeKeyToken(item))).size === 5
  );
}

export function loadKeyBindings(): KeyBindings {
  if (typeof window === "undefined") return cloneDefaultKeyBindings();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return cloneDefaultKeyBindings();
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return cloneDefaultKeyBindings();
    const obj = parsed as Record<string, unknown>;
    return {
      melodic: isValidLaneArray(obj.melodic)
        ? obj.melodic.map((k) => normalizeKeyToken(k))
        : [...DEFAULT_KEY_BINDINGS.melodic],
      drums: isValidLaneArray(obj.drums)
        ? obj.drums.map((k) => normalizeKeyToken(k))
        : [...DEFAULT_KEY_BINDINGS.drums],
    };
  } catch {
    return cloneDefaultKeyBindings();
  }
}

export function saveKeyBindings(bindings: KeyBindings): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(bindings));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

export function resetKeyBindings(layout?: ControlLayout): KeyBindings {
  const current = loadKeyBindings();
  const next: KeyBindings = layout
    ? {
        ...current,
        [layout]: [...DEFAULT_KEY_BINDINGS[layout]],
      }
    : cloneDefaultKeyBindings();
  saveKeyBindings(next);
  return next;
}
