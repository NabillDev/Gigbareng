import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { Server } from "socket.io";
import type { LiveScorePayload } from "../src/lib/roomTypes.ts";
import { getSongEntry } from "../src/lib/songs.ts";
import type { ChartData, ChartNote, InstrumentPart, SongMeta } from "../src/lib/types.ts";
import { RoomManager } from "./roomManager.ts";

const PORT = Number(process.env.REALTIME_PORT ?? process.env.PORT ?? 4001);
const PUBLIC_DIR = path.join(process.cwd(), "public");
const STORAGE_DIR = process.env.SONG_STORAGE_DIR
  ? path.resolve(process.env.SONG_STORAGE_DIR)
  : path.join(process.cwd(), "storage", "songs");
const chartCache = new Map<string, ChartNote[]>();

function loadStoredSongMeta(songId: string): SongMeta | null {
  if (songId === "demo") return null;
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(songId)) return null;
  const metaPath = path.join(STORAGE_DIR, songId, "song.json");
  if (!existsSync(metaPath)) return null;
  try {
    return JSON.parse(readFileSync(metaPath, "utf-8")) as SongMeta;
  } catch {
    return null;
  }
}

function getSongParts(songId: string): InstrumentPart[] | null {
  const catalog = getSongEntry(songId);
  if (catalog) return catalog.parts;
  const stored = loadStoredSongMeta(songId);
  return stored ? stored.parts : null;
}

function loadChartNotes(songId: string, part: InstrumentPart): ChartNote[] {
  const key = `${songId}:${part}`;
  const cached = chartCache.get(key);
  if (cached) return cached;

  const entry = getSongEntry(songId);
  try {
    const chartPath = entry
      ? path.join(
          PUBLIC_DIR,
          entry.basePath.replace(/^\//, ""),
          "charts",
          `${part}.json`,
        )
      : path.join(STORAGE_DIR, songId, "charts", `${part}.json`);
    const parsed = JSON.parse(readFileSync(chartPath, "utf-8")) as ChartData;
    const notes = Array.isArray(parsed.notes) ? parsed.notes : [];
    chartCache.set(key, notes);
    return notes;
  } catch {
    return [];
  }
}

const roomManager = new RoomManager(loadChartNotes, Math.random, getSongParts);

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;
const SAFE_PART_RE = /^(drums|bass|rhythm|keys|lead)$/;
const SAFE_STEM_FILE_RE = /^(drums|bass|rhythm|keys|lead|backing|vocals)\.(ogg|mp3)$/;

const ALLOWED_ORIGINS = process.env.CLIENT_ORIGIN
  ? process.env.CLIENT_ORIGIN.split(",").map((s) => s.trim()).filter(Boolean)
  : null;

function applyCors(req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse): void {
  const origin = req.headers.origin;
  if (!ALLOWED_ORIGINS || ALLOWED_ORIGINS.length === 0) {
    res.setHeader("Access-Control-Allow-Origin", origin ?? "*");
    res.setHeader("Vary", "Origin");
  } else if (origin && ALLOWED_ORIGINS.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

function resolveSafeSongPath(songId: string, ...segments: string[]): string | null {
  if (!SAFE_ID_RE.test(songId)) return null;
  const target = path.resolve(STORAGE_DIR, songId, ...segments);
  const rootPrefix = `${path.resolve(STORAGE_DIR)}${path.sep}`;
  return target.startsWith(rootPrefix) ? target : null;
}

const httpServer = createServer((req, res) => {
  applyCors(req, res);
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  const pathname = new URL(req.url ?? "/", "http://localhost").pathname;

  if (pathname === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, serverNowMs: Date.now() }));
    return;
  }
  if (pathname === "/songs") {
    const storedSongs: SongMeta[] = [];
    if (existsSync(STORAGE_DIR)) {
      for (const dir of readdirSync(STORAGE_DIR)) {
        const meta = loadStoredSongMeta(dir);
        if (meta) storedSongs.push(meta);
      }
    }
    res.writeHead(200, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify({ songs: storedSongs }));
    return;
  }

  // Serve stored song metadata, charts, and stems over the tunnel for hosted frontends (e.g. Vercel).
  const metaMatch = pathname.match(/^\/songs\/([^/]+)$/);
  if (metaMatch) {
    const songId = decodeURIComponent(metaMatch[1]);
    const meta = loadStoredSongMeta(songId);
    if (!meta) {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Song not found." }));
      return;
    }
    res.writeHead(200, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify(meta));
    return;
  }

  const chartMatch = pathname.match(/^\/songs\/([^/]+)\/charts\/([^/]+)$/);
  if (chartMatch) {
    const songId = decodeURIComponent(chartMatch[1]);
    const part = decodeURIComponent(chartMatch[2]).replace(/\.json$/, "");
    if (!SAFE_PART_RE.test(part)) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Invalid instrument part." }));
      return;
    }
    const chartPath = resolveSafeSongPath(songId, "charts", `${part}.json`);
    if (!chartPath || !existsSync(chartPath)) {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Chart not found." }));
      return;
    }
    res.writeHead(200, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    createReadStream(chartPath).pipe(res);
    return;
  }

  const stemMatch = pathname.match(/^\/songs\/([^/]+)\/stems\/([^/]+)$/);
  if (stemMatch) {
    const songId = decodeURIComponent(stemMatch[1]);
    const file = decodeURIComponent(stemMatch[2]);
    if (!SAFE_STEM_FILE_RE.test(file)) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Invalid stem filename." }));
      return;
    }
    const stemPath = resolveSafeSongPath(songId, "stems", file);
    if (!stemPath || !existsSync(stemPath)) {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Stem not found." }));
      return;
    }
    const info = statSync(stemPath);
    const etag = `"${info.size}-${Math.floor(info.mtimeMs)}"`;
    if (req.headers["if-none-match"] === etag) {
      res.writeHead(304, {
        ETag: etag,
        "Cache-Control": "public, max-age=86400",
      });
      res.end();
      return;
    }
    res.writeHead(200, {
      "Content-Type": file.endsWith(".mp3") ? "audio/mpeg" : "audio/ogg",
      "Content-Length": String(info.size),
      ETag: etag,
      "Cache-Control": "public, max-age=86400",
    });
    createReadStream(stemPath).pipe(res);
    return;
  }

  res.writeHead(404);
  res.end("Not found");
});

const io = new Server(httpServer, {
  cors: {
    origin: process.env.CLIENT_ORIGIN ? process.env.CLIENT_ORIGIN.split(",") : true,
    methods: ["GET", "POST"],
  },
});

io.on("connection", (socket) => {
  socket.on("sync:ping", (payload: { t0Ms: number }, ack?: (reply: { t0Ms: number; serverNowMs: number }) => void) => {
    const reply = { t0Ms: payload?.t0Ms ?? 0, serverNowMs: Date.now() };
    if (ack) {
      ack(reply);
    } else {
      socket.emit("sync:pong", reply);
    }
  });

  socket.on(
    "room:create",
    (payload: { nickname: string }, ack?: (res: unknown) => void) => {
      const result = roomManager.createRoom(socket.id, payload?.nickname ?? "");
      if (result.ok && result.room) {
        void socket.join(result.room.code);
        io.to(result.room.code).emit("room:state", result.room);
      }
      ack?.(result);
    },
  );

  socket.on(
    "room:join",
    (
      payload: { code: string; nickname: string },
      ack?: (res: unknown) => void,
    ) => {
      const result = roomManager.joinRoom(
        socket.id,
        payload?.code ?? "",
        payload?.nickname ?? "",
      );
      if (result.ok && result.room) {
        void socket.join(result.room.code);
        io.to(result.room.code).emit("room:state", result.room);
      }
      ack?.(result);
    },
  );

  socket.on(
    "room:set-song",
    (payload: { songId: string }, ack?: (res: unknown) => void) => {
      const result = roomManager.setSong(socket.id, payload?.songId ?? "");
      if (result.ok && result.room) {
        io.to(result.room.code).emit("room:state", result.room);
      }
      ack?.(result);
    },
  );

  socket.on(
    "room:claim-part",
    (payload: { part: InstrumentPart | null }, ack?: (res: unknown) => void) => {
      const result = roomManager.claimPart(socket.id, payload?.part ?? null);
      if (result.ok && result.room) {
        io.to(result.room.code).emit("room:state", result.room);
      }
      ack?.(result);
    },
  );

  socket.on(
    "room:set-difficulty",
    (payload: { difficulty: "Easy" | "Normal" | "Hard" }, ack?: (res: unknown) => void) => {
      const result = roomManager.setDifficulty(socket.id, payload?.difficulty);
      if (result.ok && result.room) {
        io.to(result.room.code).emit("room:state", result.room);
      }
      ack?.(result);
    },
  );

  socket.on(
    "room:set-ready",
    (payload: { ready: boolean }, ack?: (res: unknown) => void) => {
      const result = roomManager.setReady(socket.id, Boolean(payload?.ready));
      if (result.ok && result.room) {
        io.to(result.room.code).emit("room:state", result.room);
      }
      ack?.(result);
    },
  );

  socket.on(
    "room:set-add-bots",
    (payload: { enabled: boolean }, ack?: (res: unknown) => void) => {
      const result = roomManager.setAddBots(socket.id, Boolean(payload?.enabled));
      if (result.ok && result.room) {
        io.to(result.room.code).emit("room:state", result.room);
      }
      ack?.(result);
    },
  );

  socket.on(
    "room:set-vocals",
    (payload: { enabled: boolean }, ack?: (res: unknown) => void) => {
      const result = roomManager.setVocalsEnabled(
        socket.id,
        Boolean(payload?.enabled),
      );
      if (result.ok && result.room) {
        io.to(result.room.code).emit("room:state", result.room);
      }
      ack?.(result);
    },
  );

  socket.on(
    "room:assets-loaded",
    (payload: { loaded: boolean }, ack?: (res: unknown) => void) => {
      const result = roomManager.setAssetsLoaded(
        socket.id,
        Boolean(payload?.loaded),
      );
      if (result.ok && result.room) {
        io.to(result.room.code).emit("room:state", result.room);
      }
      ack?.(result);
    },
  );

  socket.on("room:start", (ack?: (res: unknown) => void) => {
    const result = roomManager.startGame(socket.id, Date.now());
    if (result.ok && result.room) {
      io.to(result.room.code).emit("room:state", result.room);
      io.to(result.room.code).emit("game:start", {
        startAtServerMs: result.room.startAtServerMs,
        songId: result.room.songId,
      });
    }
    ack?.(result);
  });

  socket.on("game:progress", (payload: LiveScorePayload) => {
    const updated = roomManager.updatePlayerProgress(socket.id, payload);
    if (updated) {
      socket.to(updated.room.code).emit("game:player-progress", updated.player);
    }
  });

  socket.on("game:finish", (payload: LiveScorePayload) => {
    const finished = roomManager.finishPlayer(socket.id, payload);
    if (finished) {
      io.to(finished.room.code).emit("room:state", finished.room);
    }
  });

  socket.on("room:return-lobby", (ack?: (res: unknown) => void) => {
    const result = roomManager.returnToLobby(socket.id);
    if (result.ok && result.room) {
      io.to(result.room.code).emit("room:state", result.room);
    }
    ack?.(result);
  });

  socket.on("room:leave", () => {
    const code = roomManager.getRoomCodeForSocket(socket.id);
    const left = roomManager.leaveRoom(socket.id, Date.now());
    if (code) void socket.leave(code);
    if (left?.room) {
      io.to(left.roomCode).emit("room:state", left.room);
    }
  });

  socket.on("disconnect", () => {
    const left = roomManager.leaveRoom(socket.id, Date.now());
    if (left?.room) {
      io.to(left.roomCode).emit("room:state", left.room);
    }
  });
});

httpServer.listen(PORT, () => {
  console.log(`Gigbareng realtime server listening on http://localhost:${PORT}`);
});
