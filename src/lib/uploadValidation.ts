import { randomUUID } from "node:crypto";
import path from "node:path";
import type { InstrumentPart } from "./types.ts";

export const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
export const MAX_MIDI_BYTES = 2 * 1024 * 1024;
export const MAX_ZIP_BYTES = 80 * 1024 * 1024;

export type AudioFormat = "ogg" | "mp3";

export function generateServerSongId(): string {
  return randomUUID().replace(/-/g, "").slice(0, 16);
}

export function detectAudioFormat(filename: string, data: Uint8Array): AudioFormat | null {
  const ext = path.extname(filename).toLowerCase();
  if (data.length < 4) return null;

  const isOggMagic =
    data[0] === 0x4f && data[1] === 0x67 && data[2] === 0x67 && data[3] === 0x53; // OggS
  const isId3Magic =
    data[0] === 0x49 && data[1] === 0x44 && data[2] === 0x33; // ID3
  const isMpegFrameMagic =
    data[0] === 0xff && (data[1] & 0xe0) === 0xe0;

  if (ext === ".ogg" && isOggMagic) return "ogg";
  if (ext === ".mp3" && (isId3Magic || isMpegFrameMagic)) return "mp3";
  return null;
}

export function isValidMidiBuffer(filename: string, data: Uint8Array): boolean {
  const ext = path.extname(filename).toLowerCase();
  if (ext !== ".mid" && ext !== ".midi") return false;
  if (data.length < 4) return false;
  // Standard MIDI header magic: "MThd"
  return data[0] === 0x4d && data[1] === 0x54 && data[2] === 0x68 && data[3] === 0x64;
}

export function isValidZipBuffer(filename: string, data: Uint8Array): boolean {
  if (path.extname(filename).toLowerCase() !== ".zip") return false;
  if (data.length < 4) return false;
  // PK local file header or empty archive signature
  return (
    data[0] === 0x50 &&
    data[1] === 0x4b &&
    ((data[2] === 0x03 && data[3] === 0x04) || (data[2] === 0x05 && data[3] === 0x06))
  );
}

export function isSafeZipEntryPath(entryPath: string): boolean {
  if (!entryPath || entryPath.startsWith("/") || entryPath.includes("\\")) {
    return false;
  }
  const segments = entryPath.split("/");
  return segments.every((seg) => seg !== ".." && seg !== ".");
}

export function validateGuitarAssignment(
  value: string | null | undefined,
): "lead" | "rhythm" | null {
  if (value === "lead" || value === "rhythm") return value;
  return null;
}

export function buildStemFilename(part: InstrumentPart | "backing", format: AudioFormat): string {
  return `${part}.${format}`;
}

export function getAudioContentType(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  if (ext === ".mp3") return "audio/mpeg";
  return "audio/ogg";
}
