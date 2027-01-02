import { type ChartDifficulty, isChartDifficulty } from "../src/lib/difficulty.ts";
import {
  type CompactPerformanceBreakdown,
  sanitizeWireBreakdown,
} from "../src/lib/performance.ts";
import { getSongEntry } from "../src/lib/songs.ts";
import {
  applyHoldTicks,
  applyJudgment,
  calculateAccuracy,
  HOLD_TICK_MS,
  simulateBotResult,
} from "../src/lib/scoring.ts";
import type {
  LiveScorePayload,
  RoomActionResult,
  RoomPlayer,
  RoomResultRow,
  RoomState,
} from "../src/lib/roomTypes.ts";
import type { ChartNote, InstrumentPart } from "../src/lib/types.ts";

const ROOM_CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const MAX_PLAYERS = 5;
const START_LEAD_MS = 5000;

export type ChartLookup = (
  songId: string,
  part: InstrumentPart,
) => ChartNote[];

export type SongPartsLookup = (songId: string) => InstrumentPart[] | null;

interface InternalPlayer extends RoomPlayer {
  disconnectedAtSongMs: number | null;
  wasBotTakeover: boolean;
  breakdown?: CompactPerformanceBreakdown;
}

interface InternalRoom {
  code: string;
  hostId: string;
  songId: string;
  addBotsForMissingParts: boolean;
  vocalsEnabled: boolean;
  phase: "lobby" | "playing" | "results";
  startAtServerMs: number | null;
  players: InternalPlayer[];
  results: RoomResultRow[] | null;
}

function cleanNickname(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").slice(0, 20);
}

function normalizeCode(raw: string): string {
  return raw.trim().toUpperCase();
}

function createPlayer(id: string, nickname: string): InternalPlayer {
  return {
    id,
    nickname,
    part: null,
    difficulty: "Normal",
    ready: false,
    assetsLoaded: false,
    connected: true,
    isBot: false,
    score: 0,
    combo: 0,
    multiplier: 1,
    maxCombo: 0,
    perfect: 0,
    good: 0,
    miss: 0,
    accuracy: 0,
    isMuted: false,
    finished: false,
    disconnectedAtSongMs: null,
    wasBotTakeover: false,
  };
}

function resetPlayerScores(player: InternalPlayer): void {
  player.score = 0;
  player.combo = 0;
  player.multiplier = 1;
  player.maxCombo = 0;
  player.perfect = 0;
  player.good = 0;
  player.miss = 0;
  player.accuracy = 0;
  player.isMuted = false;
  player.finished = false;
  player.disconnectedAtSongMs = null;
  player.wasBotTakeover = false;
  player.breakdown = undefined;
}

export class RoomManager {
  private rooms = new Map<string, InternalRoom>();
  private socketToRoom = new Map<string, string>();
  private getChartNotes: ChartLookup;
  private getSongParts: SongPartsLookup;
  private randomFn: () => number;

  constructor(
    getChartNotes: ChartLookup,
    randomFn: () => number = Math.random,
    getSongParts: SongPartsLookup = (songId) => getSongEntry(songId)?.parts ?? null,
  ) {
    this.getChartNotes = getChartNotes;
    this.randomFn = randomFn;
    this.getSongParts = getSongParts;
  }

  private generateCode(): string {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      let code = "";
      for (let i = 0; i < 6; i += 1) {
        const idx = Math.floor(this.randomFn() * ROOM_CODE_CHARS.length);
        code += ROOM_CODE_CHARS[idx];
      }
      if (!this.rooms.has(code)) return code;
    }
    throw new Error("Could not allocate a unique room code.");
  }

  private toPublic(room: InternalRoom): RoomState {
    return {
      code: room.code,
      hostId: room.hostId,
      songId: room.songId,
      addBotsForMissingParts: room.addBotsForMissingParts,
      vocalsEnabled: room.vocalsEnabled,
      phase: room.phase,
      startAtServerMs: room.startAtServerMs,
      players: room.players.map((p) => ({
        id: p.id,
        nickname: p.nickname,
        part: p.part,
        difficulty: p.difficulty,
        ready: p.ready,
        assetsLoaded: p.assetsLoaded,
        connected: p.connected,
        isBot: p.isBot,
        score: p.score,
        combo: p.combo,
        multiplier: p.multiplier,
        maxCombo: p.maxCombo,
        perfect: p.perfect,
        good: p.good,
        miss: p.miss,
        accuracy: p.accuracy,
        isMuted: p.isMuted,
        finished: p.finished,
      })),
      results: room.results ? room.results.map((r) => ({ ...r })) : null,
    };
  }

  getRoomCodeForSocket(socketId: string): string | null {
    return this.socketToRoom.get(socketId) ?? null;
  }

  getRoom(code: string): RoomState | null {
    const room = this.rooms.get(normalizeCode(code));
    return room ? this.toPublic(room) : null;
  }

  createRoom(socketId: string, rawNickname: string): RoomActionResult {
    const nickname = cleanNickname(rawNickname);
    if (!nickname) {
      return { ok: false, error: "Enter a nickname before creating a room." };
    }
    this.leaveRoom(socketId);
    const code = this.generateCode();
    const room: InternalRoom = {
      code,
      hostId: socketId,
      songId: "demo",
      addBotsForMissingParts: true,
      vocalsEnabled: true,
      phase: "lobby",
      startAtServerMs: null,
      players: [createPlayer(socketId, nickname)],
      results: null,
    };
    this.rooms.set(code, room);
    this.socketToRoom.set(socketId, code);
    return { ok: true, room: this.toPublic(room) };
  }

  joinRoom(
    socketId: string,
    rawCode: string,
    rawNickname: string,
  ): RoomActionResult {
    const code = normalizeCode(rawCode);
    const nickname = cleanNickname(rawNickname);
    if (!nickname) {
      return { ok: false, error: "Enter a nickname before joining." };
    }
    if (code.length !== 6) {
      return { ok: false, error: "Room code must be 6 characters." };
    }
    const room = this.rooms.get(code);
    if (!room) {
      return { ok: false, error: `Room ${code} was not found.` };
    }
    if (room.phase !== "lobby") {
      return { ok: false, error: "That room is already playing a song." };
    }
    const activeCount = room.players.filter((p) => p.connected).length;
    if (activeCount >= MAX_PLAYERS) {
      return { ok: false, error: "That room is full (max 5 players)." };
    }
    const nameTaken = room.players.some(
      (p) => p.connected && p.nickname.toLowerCase() === nickname.toLowerCase(),
    );
    if (nameTaken) {
      return { ok: false, error: "That nickname is already used in this room." };
    }

    this.leaveRoom(socketId);
    room.players.push(createPlayer(socketId, nickname));
    this.socketToRoom.set(socketId, code);
    return { ok: true, room: this.toPublic(room) };
  }

  setSong(socketId: string, songId: string): RoomActionResult {
    const room = this.findRoomBySocket(socketId);
    if (!room) return { ok: false, error: "Room not found." };
    if (room.hostId !== socketId) {
      return { ok: false, error: "Only the host can pick the song." };
    }
    if (room.phase !== "lobby") {
      return { ok: false, error: "Cannot change song while playing." };
    }
    const parts = this.getSongParts(songId);
    if (!parts) {
      return { ok: false, error: "Unknown song selected." };
    }
    if (room.songId !== songId) {
      room.songId = songId;
      for (const p of room.players) {
        p.assetsLoaded = false;
        p.ready = false;
        if (p.part && !parts.includes(p.part)) {
          p.part = null;
        }
      }
    }
    return { ok: true, room: this.toPublic(room) };
  }

  claimPart(
    socketId: string,
    part: InstrumentPart | null,
  ): RoomActionResult {
    const room = this.findRoomBySocket(socketId);
    if (!room) return { ok: false, error: "Room not found." };
    if (room.phase !== "lobby") {
      return { ok: false, error: "Cannot switch parts after the song starts." };
    }
    const player = room.players.find((p) => p.id === socketId);
    if (!player) return { ok: false, error: "Player not in room." };

    if (part !== null) {
      const parts = this.getSongParts(room.songId);
      if (!parts || !parts.includes(part)) {
        return { ok: false, error: "That part is not available on this song." };
      }
      const claimedByOther = room.players.some(
        (p) => p.id !== socketId && p.connected && p.part === part,
      );
      if (claimedByOther) {
        return { ok: false, error: `Part ${part} is already claimed.` };
      }
    }

    if (player.part !== part) {
      player.part = part;
      player.ready = false;
    }
    return { ok: true, room: this.toPublic(room) };
  }

  setDifficulty(socketId: string, difficulty: ChartDifficulty): RoomActionResult {
    const room = this.findRoomBySocket(socketId);
    if (!room) return { ok: false, error: "Room not found." };
    if (room.phase !== "lobby") {
      return { ok: false, error: "Cannot change difficulty after the song starts." };
    }
    if (!isChartDifficulty(difficulty)) {
      return { ok: false, error: "Invalid difficulty." };
    }
    const player = room.players.find((p) => p.id === socketId);
    if (!player) return { ok: false, error: "Player not in room." };
    player.difficulty = difficulty;
    return { ok: true, room: this.toPublic(room) };
  }

  setReady(socketId: string, ready: boolean): RoomActionResult {
    const room = this.findRoomBySocket(socketId);
    if (!room) return { ok: false, error: "Room not found." };
    if (room.phase !== "lobby") {
      return { ok: false, error: "Song has already started." };
    }
    const player = room.players.find((p) => p.id === socketId);
    if (!player) return { ok: false, error: "Player not in room." };
    if (ready && !player.part) {
      return { ok: false, error: "Claim an instrument part before readying up." };
    }
    player.ready = ready;
    return { ok: true, room: this.toPublic(room) };
  }

  setAddBots(socketId: string, enabled: boolean): RoomActionResult {
    const room = this.findRoomBySocket(socketId);
    if (!room) return { ok: false, error: "Room not found." };
    if (room.hostId !== socketId) {
      return { ok: false, error: "Only the host can change bot settings." };
    }
    if (room.phase !== "lobby") {
      return { ok: false, error: "Cannot change bot settings during a song." };
    }
    room.addBotsForMissingParts = enabled;
    return { ok: true, room: this.toPublic(room) };
  }

  setVocalsEnabled(socketId: string, enabled: boolean): RoomActionResult {
    const room = this.findRoomBySocket(socketId);
    if (!room) return { ok: false, error: "Room not found." };
    if (room.hostId !== socketId) {
      return { ok: false, error: "Only the host can toggle vocals." };
    }
    room.vocalsEnabled = enabled;
    return { ok: true, room: this.toPublic(room) };
  }

  setAssetsLoaded(socketId: string, loaded: boolean): RoomActionResult {
    const room = this.findRoomBySocket(socketId);
    if (!room) return { ok: false, error: "Room not found." };
    const player = room.players.find((p) => p.id === socketId);
    if (!player) return { ok: false, error: "Player not in room." };
    player.assetsLoaded = loaded;
    return { ok: true, room: this.toPublic(room) };
  }

  startGame(socketId: string, nowServerMs = Date.now()): RoomActionResult {
    const room = this.findRoomBySocket(socketId);
    if (!room) return { ok: false, error: "Room not found." };
    if (room.hostId !== socketId) {
      return { ok: false, error: "Only the host can start the song." };
    }
    if (room.phase !== "lobby") {
      return { ok: false, error: "Song is already in progress." };
    }

    const connected = room.players.filter((p) => p.connected);
    if (connected.length === 0) {
      return { ok: false, error: "No players in room." };
    }
    if (connected.some((p) => p.part === null)) {
      return { ok: false, error: "Every player must claim a part first." };
    }
    if (connected.some((p) => !p.assetsLoaded)) {
      return { ok: false, error: "Waiting for all players to finish loading stems." };
    }
    if (connected.some((p) => !p.ready)) {
      return { ok: false, error: "Waiting for all players to mark Ready." };
    }

    room.phase = "playing";
    room.startAtServerMs = nowServerMs + START_LEAD_MS;
    room.results = null;
    for (const p of connected) {
      resetPlayerScores(p);
      p.isBot = false;
    }
    return { ok: true, room: this.toPublic(room) };
  }

  updatePlayerProgress(
    socketId: string,
    payload: LiveScorePayload,
  ): { room: RoomState; player: RoomPlayer } | null {
    const room = this.findRoomBySocket(socketId);
    if (!room || room.phase !== "playing") return null;
    const player = room.players.find((p) => p.id === socketId);
    if (!player || !player.connected || player.isBot) return null;

    player.score = Math.max(0, Math.round(payload.score));
    player.combo = Math.max(0, Math.round(payload.combo));
    player.multiplier = Math.min(4, Math.max(1, Math.round(payload.multiplier)));
    player.maxCombo = Math.max(0, Math.round(payload.maxCombo));
    player.perfect = Math.max(0, Math.round(payload.perfect));
    player.good = Math.max(0, Math.round(payload.good));
    player.miss = Math.max(0, Math.round(payload.miss));
    player.accuracy = Math.min(100, Math.max(0, payload.accuracy));
    player.isMuted = Boolean(payload.isMuted);

    return {
      room: this.toPublic(room),
      player: this.toPublic(room).players.find((p) => p.id === socketId)!,
    };
  }

  finishPlayer(
    socketId: string,
    payload: LiveScorePayload,
  ): { room: RoomState; allFinished: boolean } | null {
    const room = this.findRoomBySocket(socketId);
    if (!room || room.phase !== "playing") return null;
    const player = room.players.find((p) => p.id === socketId);
    if (!player) return null;

    if (player.connected && !player.isBot) {
      player.score = Math.max(0, Math.round(payload.score));
      player.combo = Math.max(0, Math.round(payload.combo));
      player.multiplier = Math.min(4, Math.max(1, Math.round(payload.multiplier)));
      player.maxCombo = Math.max(0, Math.round(payload.maxCombo));
      player.perfect = Math.max(0, Math.round(payload.perfect));
      player.good = Math.max(0, Math.round(payload.good));
      player.miss = Math.max(0, Math.round(payload.miss));
      player.accuracy = calculateAccuracy(
        player.perfect,
        player.good,
        player.miss,
      );
      player.isMuted = false;
      player.breakdown = sanitizeWireBreakdown(payload.breakdown);
    }
    player.finished = true;

    const allHumansDone = room.players
      .filter((p) => p.connected && !p.isBot)
      .every((p) => p.finished);

    if (allHumansDone) {
      room.results = this.buildCanonicalResults(room);
      room.phase = "results";
    }
    return { room: this.toPublic(room), allFinished: allHumansDone };
  }

  returnToLobby(socketId: string): RoomActionResult {
    const room = this.findRoomBySocket(socketId);
    if (!room) return { ok: false, error: "Room not found." };
    if (room.hostId !== socketId) {
      return { ok: false, error: "Only the host can return the room to lobby." };
    }
    room.phase = "lobby";
    room.startAtServerMs = null;
    room.results = null;
    room.players = room.players.filter((p) => p.connected);
    for (const p of room.players) {
      resetPlayerScores(p);
      p.ready = false;
      p.isBot = false;
    }
    return { ok: true, room: this.toPublic(room) };
  }

  leaveRoom(
    socketId: string,
    nowServerMs = Date.now(),
  ): { roomCode: string; room: RoomState | null; allFinished?: boolean } | null {
    const code = this.socketToRoom.get(socketId);
    if (!code) return null;
    this.socketToRoom.delete(socketId);

    const room = this.rooms.get(code);
    if (!room) return null;
    const player = room.players.find((p) => p.id === socketId);
    if (!player) return null;

    let allFinished = false;

    if (room.phase === "lobby") {
      room.players = room.players.filter((p) => p.id !== socketId);
    } else if (room.phase === "playing") {
      player.connected = false;
      player.isBot = true;
      player.isMuted = false;
      player.finished = true;
      player.wasBotTakeover = true;
      player.disconnectedAtSongMs =
        room.startAtServerMs === null ? 0 : Math.max(0, nowServerMs - room.startAtServerMs);

      const remainingHumans = room.players.filter((p) => p.connected && !p.isBot);
      if (remainingHumans.length > 0 && remainingHumans.every((p) => p.finished)) {
        room.results = this.buildCanonicalResults(room);
        room.phase = "results";
        allFinished = true;
      }
    } else {
      player.connected = false;
    }

    const connected = room.players.filter((p) => p.connected);
    if (connected.length === 0) {
      this.rooms.delete(code);
      return { roomCode: code, room: null };
    }

    if (!connected.some((p) => p.id === room.hostId)) {
      room.hostId = connected[0].id;
    }

    return { roomCode: code, room: this.toPublic(room), allFinished };
  }

  private buildCanonicalResults(room: InternalRoom): RoomResultRow[] {
    const parts = this.getSongParts(room.songId);
    if (!parts) return [];

    const rows: RoomResultRow[] = [];
    for (const part of parts) {
      const notes = this.getChartNotes(room.songId, part);
      const occupant = room.players.find((p) => p.part === part);

      if (occupant && !occupant.wasBotTakeover) {
        rows.push({
          part,
          role: "you",
          playerId: occupant.id,
          nickname: occupant.nickname,
          score: occupant.score,
          combo: occupant.combo,
          multiplier: occupant.multiplier,
          maxCombo: occupant.maxCombo,
          perfect: occupant.perfect,
          good: occupant.good,
          miss: occupant.miss,
          accuracy: calculateAccuracy(
            occupant.perfect,
            occupant.good,
            occupant.miss,
          ),
          totalNotes: notes.length,
          breakdown: occupant.breakdown,
        });
      } else if (occupant && occupant.wasBotTakeover) {
        // Keep the player's played score and let a bot finish remaining notes so all clients agree.
        const cutoffMs = occupant.disconnectedAtSongMs ?? 0;
        let state = {
          score: occupant.score,
          combo: occupant.combo,
          multiplier: occupant.multiplier,
          maxCombo: occupant.maxCombo,
          perfect: occupant.perfect,
          good: occupant.good,
          miss: occupant.miss,
        };
        const remaining = notes
          .filter((n) => n.timeMs >= cutoffMs)
          .sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane);
        for (const note of remaining) {
          state = applyJudgment(state, "perfect");
          if (part !== "drums" && note.durationMs > 0) {
            state = applyHoldTicks(
              state,
              Math.floor(note.durationMs / HOLD_TICK_MS),
            );
          }
        }
        rows.push({
          part,
          role: "bot",
          playerId: occupant.id,
          nickname: `${occupant.nickname} (BOT)`,
          isBotTakeover: true,
          ...state,
          accuracy: calculateAccuracy(state.perfect, state.good, state.miss),
          totalNotes: notes.length,
        });
      } else if (room.addBotsForMissingParts) {
        const bot = simulateBotResult(part, notes);
        rows.push({
          ...bot,
          playerId: null,
          nickname: "BOT",
        });
      }
    }

    return rows;
  }

  private findRoomBySocket(socketId: string): InternalRoom | null {
    const code = this.socketToRoom.get(socketId);
    if (!code) return null;
    return this.rooms.get(code) ?? null;
  }
}
