import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

export interface SongStorage {
  saveSongFile(songId: string, relativePath: string, data: Uint8Array): Promise<void>;
  readSongFile(songId: string, relativePath: string): Promise<Buffer>;
  songFileExists(songId: string, relativePath: string): Promise<boolean>;
  deleteSong(songId: string): Promise<void>;
}

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;
const SAFE_REL_SEGMENT_RE = /^[a-zA-Z0-9._-]+$/;

export function isEphemeralServerless(): boolean {
  return process.env.VERCEL === "1" && !process.env.SONG_STORAGE_DIR;
}

export function getStorageRoot(): string {
  return process.env.SONG_STORAGE_DIR
    ? path.resolve(process.env.SONG_STORAGE_DIR)
    : path.join(process.cwd(), "storage", "songs");
}

function resolveSafePath(root: string, songId: string, relativePath: string): string {
  if (!SAFE_ID_RE.test(songId)) {
    throw new Error("Invalid song ID.");
  }
  const segments = relativePath.split("/").filter(Boolean);
  if (segments.length === 0) {
    throw new Error("Invalid file path.");
  }
  for (const seg of segments) {
    if (seg === "." || seg === ".." || !SAFE_REL_SEGMENT_RE.test(seg)) {
      throw new Error("Unsafe file path rejected.");
    }
  }
  const songDir = path.resolve(root, songId);
  const fullPath = path.resolve(songDir, ...segments);
  const rootPrefix = `${path.resolve(root)}${path.sep}`;
  if (!fullPath.startsWith(rootPrefix)) {
    throw new Error("Path escapes storage root.");
  }
  return fullPath;
}

export class LocalDiskStorage implements SongStorage {
  private root: string;

  constructor(root = getStorageRoot()) {
    this.root = path.resolve(root);
  }

  async saveSongFile(songId: string, relativePath: string, data: Uint8Array): Promise<void> {
    const target = resolveSafePath(this.root, songId, relativePath);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, data);
  }

  async readSongFile(songId: string, relativePath: string): Promise<Buffer> {
    const target = resolveSafePath(this.root, songId, relativePath);
    return readFile(target);
  }

  async songFileExists(songId: string, relativePath: string): Promise<boolean> {
    try {
      const target = resolveSafePath(this.root, songId, relativePath);
      const info = await stat(target);
      return info.isFile();
    } catch {
      return false;
    }
  }

  async deleteSong(songId: string): Promise<void> {
    if (!SAFE_ID_RE.test(songId)) {
      throw new Error("Invalid song ID.");
    }
    const songDir = path.resolve(this.root, songId);
    const rootPrefix = `${this.root}${path.sep}`;
    if (!songDir.startsWith(rootPrefix)) {
      throw new Error("Path escapes storage root.");
    }
    await rm(songDir, { recursive: true, force: true });
  }
}

export const songStorage: SongStorage = new LocalDiskStorage();
