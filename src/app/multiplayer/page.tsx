"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Socket } from "socket.io-client";
import { MultiplayerTierModal } from "@/components/MultiplayerTierModal";
import { ResultsView } from "@/components/ResultsView";
import { TouchPads } from "@/components/TouchPads";
import { NoteHighwayController } from "@/game/highway";
import { BandAudioEngine } from "@/lib/audioEngine";
import {
  type ChartDifficulty,
  DIFFICULTIES,
  thinChartNotes,
} from "@/lib/difficulty";
import { loadAudioOffsetMs } from "@/lib/calibration";
import type { ClockEstimate } from "@/lib/clockSync";
import {
  cloneDefaultKeyBindings,
  formatKeyLabel,
  loadKeyBindings,
} from "@/lib/keybindings";
import {
  analyzePerformance,
  type JudgmentEvent,
  summarizeBreakdownForWire,
} from "@/lib/performance";
import { recordPersonalBest } from "@/lib/personalBest";
import {
  loadPlayerPreferences,
  type PlayerPreferences,
  savePlayerPreferences,
  SCROLL_SPEEDS,
} from "@/lib/preferences";
import type {
  LiveScorePayload,
  RoomActionResult,
  RoomPlayer,
  RoomState,
} from "@/lib/roomTypes";
import { createRealtimeSocket, runClockSync } from "@/lib/socketClient";
import {
  fetchSongCatalog,
  formatSongLoadStatus,
  getSongAssetBasePath,
  loadSongPackage,
  type SongLoadStatus,
} from "@/lib/songLoader";
import {
  getControlLayoutForPart,
  type HudSnapshot,
  type InstrumentPart,
  type KeyBindings,
  type LoadedSong,
  PART_LABELS,
  type SongMeta,
} from "@/lib/types";

const INITIAL_HUD: HudSnapshot = {
  status: "ready",
  score: 0,
  combo: 0,
  multiplier: 1,
  maxCombo: 0,
  perfect: 0,
  good: 0,
  miss: 0,
  accuracy: 0,
  lastJudgment: null,
  lastJudgmentDeltaMs: null,
  lastJudgmentSeq: 0,
  isPartMuted: false,
  songTimeMs: 0,
  durationMs: 0,
  progress: 0,
};

const DISCORD_WEBHOOK_STORAGE_KEY = "bandroom:discordWebhook";

function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export default function MultiplayerPage() {
  const socketRef = useRef<Socket | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioRef = useRef<BandAudioEngine | null>(null);
  const highwayRef = useRef<NoteHighwayController | null>(null);
  const loadedSongRef = useRef<LoadedSong | null>(null);
  const roomRef = useRef<RoomState | null>(null);
  const myIdRef = useRef<string | null>(null);
  const clockOffsetRef = useRef<number>(0);
  const lastLiveEmitMsRef = useRef<number>(0);
  const lastSentMutedRef = useRef<boolean>(false);
  const pendingStartRef = useRef<{ startAtServerMs: number; songId: string } | null>(null);
  const lastJudgmentLogRef = useRef<JudgmentEvent[]>([]);
  const prevPhaseRef = useRef<string | null>(null);
  const nicknameInputRef = useRef<HTMLInputElement | null>(null);

  const [connected, setConnected] = useState(false);
  const [myId, setMyId] = useState<string | null>(null);
  const [nickname, setNickname] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [invitedRoomCode, setInvitedRoomCode] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [room, setRoom] = useState<RoomState | null>(null);
  const [songCatalog, setSongCatalog] = useState<SongMeta[]>([]);
  const [clockEstimate, setClockEstimate] = useState<ClockEstimate | null>(null);
  const [loadingSong, setLoadingSong] = useState(false);
  const [loadProgress, setLoadProgress] = useState<SongLoadStatus>({
    phase: "metadata",
    loaded: 0,
    total: 5,
    bytesLoaded: 0,
  });
  const [loadedSongId, setLoadedSongId] = useState<string | null>(null);
  const [deviceOffsetMs, setDeviceOffsetMs] = useState(0);
  const [prefs, setPrefs] = useState<PlayerPreferences>({
    scrollSpeed: 1,
    masterVolume: 1,
    vocalsVolume: 1,
  });
  const prefsRef = useRef<PlayerPreferences>(prefs);
  prefsRef.current = prefs;
  const [keyBindings, setKeyBindings] = useState<KeyBindings>(() =>
    cloneDefaultKeyBindings(),
  );
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [serverWebhookConfigured, setServerWebhookConfigured] = useState<boolean | null>(
    null,
  );
  const [discordWebhook, setDiscordWebhook] = useState("");
  const [showDiscordPrompt, setShowDiscordPrompt] = useState(false);
  const [discordShareState, setDiscordShareState] = useState<
    "idle" | "sending" | "sent" | "error"
  >("idle");
  const [discordShareMsg, setDiscordShareMsg] = useState<string | null>(null);
  const [waitingResults, setWaitingResults] = useState(false);
  const [showTierModal, setShowTierModal] = useState(false);
  const [lastJudgmentLog, setLastJudgmentLog] = useState<JudgmentEvent[]>([]);

  const songCatalogRef = useRef<SongMeta[]>([]);
  roomRef.current = room;
  myIdRef.current = myId;
  songCatalogRef.current = songCatalog;

  useEffect(() => {
    let cancelled = false;
    fetchSongCatalog()
      .then((data) => {
        if (!cancelled) {
          setSongCatalog(data.songs.filter((s) => s.id !== "demo"));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const ensureAudio = useCallback(() => {
    if (!audioRef.current) {
      const audio = new BandAudioEngine();
      audio.setMasterVolume(prefsRef.current.masterVolume);
      audio.setVocalsVolume(prefsRef.current.vocalsVolume);
      audioRef.current = audio;
    }
    return audioRef.current;
  }, []);

  const syncTeammateMutes = useCallback((nextRoom: RoomState) => {
    const audio = audioRef.current;
    if (!audio || nextRoom.phase !== "playing") return;
    audio.setVocalsEnabled(nextRoom.vocalsEnabled);
    const meta = songCatalogRef.current.find((s) => s.id === nextRoom.songId) ?? loadedSongRef.current?.meta;
    if (!meta) return;
    for (const part of meta.parts) {
      const occupant = nextRoom.players.find((p) => p.part === part);
      if (occupant?.id === myIdRef.current) continue;
      if (!occupant) {
        audio.setPartMuted(part, !nextRoom.addBotsForMissingParts);
      } else if (occupant.isBot) {
        audio.setPartMuted(part, false);
      } else {
        audio.setPartMuted(part, occupant.isMuted);
      }
    }
  }, []);

  const startSynchronizedSong = useCallback(
    async (startAtServerMs: number, songId: string) => {
      const audio = ensureAudio();
      const currentRoom = roomRef.current;
      const loadedSong = loadedSongRef.current;
      const me = currentRoom?.players.find((p) => p.id === myIdRef.current);
      if (!currentRoom || !loadedSong || loadedSong.meta.id !== songId || !me?.part) {
        setErrorMsg("Song assets were not ready when the host started.");
        return;
      }

      const chart = loadedSong.charts[me.part];
      if (!chart) {
        setErrorMsg(`Missing chart for ${PART_LABELS[me.part]}.`);
        return;
      }

      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }

      const offset = loadAudioOffsetMs();
      const bindings = loadKeyBindings();
      setDeviceOffsetMs(offset);
      setKeyBindings(bindings);
      setWaitingResults(false);
      lastSentMutedRef.current = false;

      const controller = highwayRef.current;
      if (!controller) return;
      const layout = getControlLayoutForPart(me.part);
      controller.configure({
        part: me.part,
        layout,
        bindings: bindings[layout],
        notes: thinChartNotes(chart.notes, me.difficulty ?? "Normal"),
        durationMs: loadedSong.meta.durationMs,
        songOffsetMs: loadedSong.meta.offsetMs,
        deviceOffsetMs: offset,
        bpm: loadedSong.meta.bpm,
        scrollSpeed: prefsRef.current.scrollSpeed,
        status: "ready",
      });

      const mutedAtStart = new Set<InstrumentPart>();
      if (!currentRoom.addBotsForMissingParts) {
        for (const p of loadedSong.meta.parts) {
          if (!currentRoom.players.some((pl) => pl.part === p)) {
            mutedAtStart.add(p);
          }
        }
      }

      try {
        audio.setMasterVolume(prefsRef.current.masterVolume);
        audio.setVocalsVolume(prefsRef.current.vocalsVolume);
        const ctx = await audio.resume();
        const estimatedServerNowMs = performance.now() + clockOffsetRef.current;
        const deltaSec = (startAtServerMs - estimatedServerNowMs) / 1000;
        const scheduledAudioTimeSec =
          deltaSec >= 0 ? ctx.currentTime + deltaSec : ctx.currentTime + 0.05;
        const lateOffsetSec = deltaSec < 0 ? -deltaSec : 0;

        audio.startAllAt(
          scheduledAudioTimeSec,
          lateOffsetSec,
          mutedAtStart,
          currentRoom.vocalsEnabled,
        );
        controller.start();
      } catch (err) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : "Could not start synchronized audio playback.",
        );
      }
    },
    [ensureAudio],
  );

  // Connect Socket.IO client once, and prefill ?room=CODE invite links.
  useEffect(() => {
    setDeviceOffsetMs(loadAudioOffsetMs());
    setKeyBindings(loadKeyBindings());
    const savedPrefs = loadPlayerPreferences();
    setPrefs(savedPrefs);
    try {
      const savedHook = window.localStorage.getItem(DISCORD_WEBHOOK_STORAGE_KEY) ?? "";
      if (savedHook) setDiscordWebhook(savedHook);
    } catch {
      // Ignore storage restrictions
    }
    void fetch("/api/discord/share")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { serverWebhookConfigured?: boolean } | null) => {
        if (data && typeof data.serverWebhookConfigured === "boolean") {
          setServerWebhookConfigured(data.serverWebhookConfigured);
        }
      })
      .catch(() => {});

    const roomParam = new URLSearchParams(window.location.search).get("room");
    if (roomParam) {
      const cleaned = roomParam
        .replace(/[^a-zA-Z0-9]/g, "")
        .toUpperCase()
        .slice(0, 6);
      if (cleaned) {
        setJoinCode(cleaned);
        setInvitedRoomCode(cleaned);
        window.setTimeout(() => nicknameInputRef.current?.focus(), 0);
      }
    }

    const socket = createRealtimeSocket();
    socketRef.current = socket;

    socket.on("connect", () => {
      setConnected(true);
      setMyId(socket.id ?? null);
      setErrorMsg(null);
      void runClockSync(socket, 8).then((estimate) => {
        if (estimate) {
          clockOffsetRef.current = estimate.offsetMs;
          setClockEstimate(estimate);
        }
      });
    });

    socket.on("disconnect", () => {
      setConnected(false);
    });

    socket.on("connect_error", () => {
      setConnected(false);
      const missingExternalUrl =
        typeof window !== "undefined" &&
        window.location.protocol === "https:" &&
        !process.env.NEXT_PUBLIC_REALTIME_URL;
      setErrorMsg(
        missingExternalUrl
          ? "Cannot reach the realtime server. On Vercel, deploy server/index.ts separately and set NEXT_PUBLIC_REALTIME_URL (see VERCEL_DEPLOY.md)."
          : "Cannot reach the Gigbareng realtime server on port 4001. Run npm run dev:server (or npm run dev:all) locally.",
      );
    });

    socket.on("room:state", (nextRoom: RoomState) => {
      const prevPhase = prevPhaseRef.current;
      prevPhaseRef.current = nextRoom.phase;
      setRoom(nextRoom);
      syncTeammateMutes(nextRoom);
      if (nextRoom.phase === "results" && prevPhase !== "results") {
        setLastJudgmentLog(lastJudgmentLogRef.current);
        setShowTierModal(true);
        const myRow = nextRoom.results?.find(
          (r) =>
            r.role !== "bot" &&
            !r.isBotTakeover &&
            r.playerId &&
            r.playerId === myIdRef.current,
        );
        if (myRow) {
          recordPersonalBest(nextRoom.songId, myRow.part, myRow.score, myRow.accuracy);
        }
      } else if (nextRoom.phase !== "results") {
        setShowTierModal(false);
      }
      if (nextRoom.phase !== "playing") {
        setWaitingResults(false);
        audioRef.current?.stop();
        highwayRef.current?.stop("ready");
      }
      if (nextRoom.phase === "lobby") {
        lastJudgmentLogRef.current = [];
        setLastJudgmentLog([]);
      }
    });

    socket.on("game:player-progress", (updatedPlayer: RoomPlayer) => {
      setRoom((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          players: prev.players.map((p) =>
            p.id === updatedPlayer.id ? updatedPlayer : p,
          ),
        };
      });
      if (updatedPlayer.id !== myIdRef.current && updatedPlayer.part && !updatedPlayer.isBot) {
        audioRef.current?.setPartMuted(updatedPlayer.part, updatedPlayer.isMuted);
      }
    });

    socket.on(
      "game:start",
      (payload: { startAtServerMs: number; songId: string }) => {
        pendingStartRef.current = payload;
        if (highwayRef.current) {
          const next = pendingStartRef.current;
          pendingStartRef.current = null;
          void startSynchronizedSong(next.startAtServerMs, next.songId);
        }
      },
    );

    return () => {
      socket.disconnect();
      socketRef.current = null;
      highwayRef.current?.destroy();
      highwayRef.current = null;
      audioRef.current?.dispose();
      audioRef.current = null;
    };
  }, [startSynchronizedSong, syncTeammateMutes]);

  // Mount/unmount canvas highway when entering/leaving playing phase.
  useEffect(() => {
    if (room?.phase !== "playing" || !canvasRef.current) {
      return;
    }
    const audio = ensureAudio();
    const controller = new NoteHighwayController({
      canvas: canvasRef.current,
      audioEngine: audio,
      onHudUpdate: (snapshot) => {
        setHud(snapshot);
      },
      onLiveUpdate: (snapshot) => {
        const now = performance.now();
        const mutedChanged = snapshot.isPartMuted !== lastSentMutedRef.current;
        if (!mutedChanged && now - lastLiveEmitMsRef.current < 120) return;
        lastLiveEmitMsRef.current = now;
        lastSentMutedRef.current = snapshot.isPartMuted;
        const payload: LiveScorePayload = {
          score: snapshot.score,
          combo: snapshot.combo,
          multiplier: snapshot.multiplier,
          maxCombo: snapshot.maxCombo,
          perfect: snapshot.perfect,
          good: snapshot.good,
          miss: snapshot.miss,
          accuracy: snapshot.accuracy,
          isMuted: snapshot.isPartMuted,
        };
        socketRef.current?.emit("game:progress", payload);
      },
      onSongEnd: (snapshot) => {
        const log = highwayRef.current?.getJudgmentLog() ?? [];
        lastJudgmentLogRef.current = log;
        setLastJudgmentLog(log);
        setHud(snapshot);
        setWaitingResults(true);
        const durMs =
          loadedSongRef.current?.meta.durationMs || snapshot.durationMs || 1000;
        const breakdown =
          log.length > 0
            ? summarizeBreakdownForWire(analyzePerformance(log, durMs, 10))
            : undefined;
        const payload: LiveScorePayload = {
          score: snapshot.score,
          combo: snapshot.combo,
          multiplier: snapshot.multiplier,
          maxCombo: snapshot.maxCombo,
          perfect: snapshot.perfect,
          good: snapshot.good,
          miss: snapshot.miss,
          accuracy: snapshot.accuracy,
          isMuted: false,
          breakdown,
        };
        socketRef.current?.emit("game:finish", payload);
      },
    });
    highwayRef.current = controller;

    if (pendingStartRef.current) {
      const next = pendingStartRef.current;
      pendingStartRef.current = null;
      void startSynchronizedSong(next.startAtServerMs, next.songId);
    }

    return () => {
      controller.destroy();
      if (highwayRef.current === controller) {
        highwayRef.current = null;
      }
    };
  }, [room?.phase, ensureAudio, startSynchronizedSong]);

  // Default newly created rooms off the hidden demo loop onto the first real song.
  useEffect(() => {
    if (
      room &&
      room.phase === "lobby" &&
      room.hostId === myId &&
      room.songId === "demo" &&
      songCatalog.length > 0 &&
      socketRef.current?.connected
    ) {
      socketRef.current.emit("room:set-song", { songId: songCatalog[0].id });
    }
  }, [room, myId, songCatalog]);

  // Preload and decode stems whenever the room song changes.
  useEffect(() => {
    const songId = room?.songId;
    if (!songId || loadedSongId === songId) return;
    const basePath = getSongAssetBasePath(songId);

    let cancelled = false;
    async function loadAssets() {
      setLoadingSong(true);
      setErrorMsg(null);
      setLoadProgress({ phase: "metadata", loaded: 0, total: 5, bytesLoaded: 0 });
      socketRef.current?.emit("room:assets-loaded", { loaded: false });
      try {
        const pkg = await loadSongPackage(basePath);
        if (cancelled) return;
        const totalTracks =
          pkg.meta.parts.length +
          (pkg.meta.hasBacking ? 1 : 0) +
          (pkg.meta.hasVocals ? 1 : 0);
        setLoadProgress({
          phase: "downloading",
          loaded: 0,
          total: totalTracks,
          bytesLoaded: 0,
        });
        await ensureAudio().preloadSong(pkg.meta, basePath, (loaded, total, detail) => {
          if (!cancelled) {
            setLoadProgress(
              detail ?? { phase: "decoding", loaded, total, bytesLoaded: 0 },
            );
          }
        });
        if (cancelled) return;
        loadedSongRef.current = pkg;
        setLoadedSongId(pkg.meta.id);
        socketRef.current?.emit("room:assets-loaded", { loaded: true });
      } catch (err) {
        if (cancelled) return;
        setErrorMsg(
          err instanceof Error ? err.message : "Failed to decode song stems.",
        );
      } finally {
        if (!cancelled) setLoadingSong(false);
      }
    }
    void loadAssets();
    return () => {
      cancelled = true;
    };
  }, [room?.songId, loadedSongId, ensureAudio]);

  const emitAck = <T,>(
    event: string,
    payload: unknown,
    onSuccess?: (res: T) => void,
  ) => {
    setErrorMsg(null);
    const socket = socketRef.current;
    if (!socket || !socket.connected) {
      setErrorMsg("Not connected to the realtime server.");
      return;
    }
    socket.emit(event, payload, (res: RoomActionResult & T) => {
      if (res && !res.ok) {
        setErrorMsg(res.error ?? "Action failed.");
        return;
      }
      onSuccess?.(res);
    });
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    emitAck("room:create", { nickname });
  };

  const handleJoin = (e: React.FormEvent) => {
    e.preventDefault();
    emitAck("room:join", { code: joinCode, nickname });
  };

  const handleLeave = () => {
    audioRef.current?.stop();
    highwayRef.current?.stop("ready");
    socketRef.current?.emit("room:leave");
    lastJudgmentLogRef.current = [];
    prevPhaseRef.current = null;
    setLastJudgmentLog([]);
    setShowTierModal(false);
    setRoom(null);
    setErrorMsg(null);
    setWaitingResults(false);
    setDiscordShareState("idle");
    setDiscordShareMsg(null);
    setShowDiscordPrompt(false);
  };

  const updatePrefs = (patch: Partial<PlayerPreferences>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      savePlayerPreferences(next);
      audioRef.current?.setMasterVolume(next.masterVolume);
      audioRef.current?.setVocalsVolume(next.vocalsVolume);
      highwayRef.current?.setScrollSpeed(next.scrollSpeed);
      return next;
    });
  };

  const submitDiscordShare = async (explicitUrl?: string) => {
    if (!room) return;
    const hookToUse = (explicitUrl ?? discordWebhook).trim();
    if (!serverWebhookConfigured && !hookToUse) {
      setShowDiscordPrompt(true);
      setDiscordShareState("idle");
      setDiscordShareMsg(null);
      return;
    }
    setDiscordShareState("sending");
    setDiscordShareMsg(null);
    try {
      const res = await fetch("/api/discord/share", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roomCode: room.code,
          songTitle: currentSong?.title ?? room.songId,
          parts: currentSong?.parts ?? [],
          siteUrl: window.location.origin,
          webhookUrl: serverWebhookConfigured ? undefined : hookToUse,
        }),
      });
      const data = (await res.json().catch(() => null)) as
        | { ok?: boolean; error?: string }
        | null;
      if (!res.ok || !data?.ok) {
        setDiscordShareState("error");
        setDiscordShareMsg(data?.error ?? "Failed to post Discord invite.");
        if (!serverWebhookConfigured) setShowDiscordPrompt(true);
        return;
      }
      if (hookToUse) {
        try {
          window.localStorage.setItem(DISCORD_WEBHOOK_STORAGE_KEY, hookToUse);
        } catch {
          // Ignore storage restrictions
        }
      }
      setDiscordShareState("sent");
      setDiscordShareMsg("Posted room invite to Discord.");
      setShowDiscordPrompt(false);
    } catch {
      setDiscordShareState("error");
      setDiscordShareMsg("Network error posting Discord invite.");
    }
  };

  const handleCopyCode = async () => {
    if (!room) return;
    try {
      await navigator.clipboard.writeText(room.code);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1600);
    } catch {
      setCopiedCode(false);
    }
  };

  const handleCopyInviteLink = async () => {
    if (!room) return;
    const inviteUrl = `${window.location.origin}/multiplayer?room=${encodeURIComponent(room.code)}`;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopiedInvite(true);
      window.setTimeout(() => setCopiedInvite(false), 1600);
    } catch {
      setCopiedInvite(false);
    }
  };

  const handleResyncClock = async () => {
    const socket = socketRef.current;
    if (!socket || !socket.connected) return;
    const estimate = await runClockSync(socket, 8);
    if (estimate) {
      clockOffsetRef.current = estimate.offsetMs;
      setClockEstimate(estimate);
    }
  };

  const me = room?.players.find((p) => p.id === myId) ?? null;
  const isHost = Boolean(room && myId && room.hostId === myId);
  const currentSong = room
    ? (songCatalog.find((s) => s.id === room.songId) ??
        (loadedSongRef.current?.meta.id === room.songId
          ? loadedSongRef.current.meta
          : undefined))
    : undefined;
  const connectedPlayers = room?.players.filter((p) => p.connected) ?? [];

  let startBlockReason: string | null = null;
  if (room) {
    if (connectedPlayers.some((p) => !p.part)) {
      startBlockReason = "Every player needs to claim a part.";
    } else if (connectedPlayers.some((p) => !p.assetsLoaded)) {
      startBlockReason = "Waiting for all players to finish loading stems.";
    } else if (connectedPlayers.some((p) => !p.ready)) {
      startBlockReason = "Waiting for all players to mark Ready.";
    }
  }

  return (
    <div className="shell">
      <header className="topbar">
        <div className="topbar-inner">
          <Link href="/" className="brand">
            <span className="brand-mark" aria-hidden="true" />
            <span>Gigbareng</span>
          </Link>
          <nav className="nav" aria-label="Main navigation">
            <Link href="/" className="nav-link">
              Songs
            </Link>
            <Link href="/multiplayer" className="nav-link" aria-current="page">
              Multiplayer
            </Link>
            <Link href="/upload" className="nav-link">
              Upload
            </Link>
            <Link href="/controls" className="nav-link">
              Controls
            </Link>
            <Link href="/calibration" className="nav-link">
              Calibration
            </Link>
          </nav>
        </div>
      </header>

      {!room && (
        <main className="cal-main">
          <section className="cal-head">
            <h1>Multiplayer rooms</h1>
            <p>
              Create a room or join with a 6-character code. Up to 5 players pick
              unique instruments and play the same song in sync using local stems.
            </p>
          </section>

          <div className="mp-status-bar mono">
            <span>
              Server: {connected ? "Connected" : "Disconnected"}
            </span>
            <span>
              {clockEstimate
                ? `Clock RTT: ${clockEstimate.minRttMs} ms`
                : "Clock sync pending"}
            </span>
          </div>

          {errorMsg && (
            <div className="state-banner state-banner-error" role="alert">
              {errorMsg}
            </div>
          )}

          {invitedRoomCode && (
            <div className="state-banner" role="status">
              Invite link detected for room <strong className="mono">{invitedRoomCode}</strong>. Enter a nickname below and click Join Room.
            </div>
          )}

          <section className="cal-panel">
            <label htmlFor="mp-nickname" className="section-label">
              Nickname
            </label>
            <input
              ref={nicknameInputRef}
              id="mp-nickname"
              type="text"
              className="text-input"
              placeholder="Your band nickname"
              maxLength={20}
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
            />
          </section>

          <div className="mp-entry-grid">
            <form className="mp-entry-card" onSubmit={handleCreate}>
              <h2>Host a room</h2>
              <p className="part-note">
                Creates a new 6-character room code where you pick the song and
                start playback.
              </p>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={!connected || !nickname.trim()}
              >
                Create Room
              </button>
            </form>

            <form className="mp-entry-card" onSubmit={handleJoin}>
              <h2>Join a room</h2>
              <label htmlFor="mp-code" className="section-label">
                6-character room code
              </label>
              <input
                id="mp-code"
                type="text"
                className="text-input mono"
                placeholder="ABC123"
                maxLength={6}
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
              />
              <button
                type="submit"
                className="btn btn-secondary"
                disabled={!connected || !nickname.trim() || joinCode.trim().length !== 6}
              >
                Join Room
              </button>
            </form>
          </div>
        </main>
      )}

      {room && room.phase === "lobby" && (
        <main className="cal-main">
          <section className="mp-lobby-head">
            <div>
              <h1>Room {room.code}</h1>
              <p className="song-meta">
                {connectedPlayers.length} / 5 players connected
                {clockEstimate ? ` | Clock RTT ${clockEstimate.minRttMs} ms` : ""}
              </p>
            </div>
            <div className="cal-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void handleCopyCode()}
              >
                {copiedCode ? "Copied" : "Copy Code"}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void handleCopyInviteLink()}
              >
                {copiedInvite ? "Link Copied" : "Copy Invite Link"}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={discordShareState === "sending"}
                onClick={() => void submitDiscordShare()}
              >
                {discordShareState === "sending"
                  ? "Sharing..."
                  : discordShareState === "sent"
                    ? "Shared to Discord"
                    : "Share to Discord"}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void handleResyncClock()}
              >
                Sync Clock
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleLeave}
              >
                Leave Room
              </button>
            </div>
          </section>

          {discordShareMsg && (
            <div
              className={`state-banner ${
                discordShareState === "error" ? "state-banner-error" : ""
              }`}
              role={discordShareState === "error" ? "alert" : "status"}
              aria-live="polite"
            >
              {discordShareMsg}
            </div>
          )}

          {showDiscordPrompt && !serverWebhookConfigured && (
            <form
              className="cal-panel discord-share-box"
              onSubmit={(e) => {
                e.preventDefault();
                void submitDiscordShare(discordWebhook);
              }}
            >
              <div className="panel-head-row">
                <div>
                  <h2>Discord Webhook URL</h2>
                  <p className="part-note">
                    Paste a channel webhook once to post the room invite directly to Discord.
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-compact"
                  onClick={() => setShowDiscordPrompt(false)}
                >
                  Cancel
                </button>
              </div>
              <div className="discord-share-row">
                <input
                  type="url"
                  className="text-input"
                  placeholder="https://discord.com/api/webhooks/..."
                  value={discordWebhook}
                  onChange={(e) => setDiscordWebhook(e.target.value)}
                  aria-label="Discord Webhook URL"
                  required
                />
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={discordShareState === "sending" || !discordWebhook.trim()}
                >
                  {discordShareState === "sending" ? "Sending..." : "Post Invite"}
                </button>
              </div>
            </form>
          )}

          {errorMsg && (
            <div className="state-banner state-banner-error" role="alert">
              {errorMsg}
            </div>
          )}

          {loadingSong && (
            <div className="state-banner" role="status" aria-live="polite">
              {formatSongLoadStatus(loadProgress)}
            </div>
          )}

          <section className="cal-panel">
            <div className="panel-head-row">
              <div>
                <h2>Song & bots</h2>
                <p className="part-note">
                  {currentSong
                    ? `${currentSong.title} (${currentSong.artist})`
                    : room.songId}
                </p>
              </div>
              {isHost && (
                <select
                  aria-label="Select song"
                  className="text-input mp-song-select"
                  value={room.songId}
                  onChange={(e) =>
                    emitAck("room:set-song", { songId: e.target.value })
                  }
                >
                  {songCatalog.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <label className="toggle-row" htmlFor="add-bots-toggle">
              <input
                id="add-bots-toggle"
                type="checkbox"
                checked={room.addBotsForMissingParts}
                disabled={!isHost}
                onChange={(e) =>
                  emitAck("room:set-add-bots", { enabled: e.target.checked })
                }
              />
              <span>Add bots for missing parts</span>
            </label>

            {currentSong?.hasVocals && (
              <label className="toggle-row" htmlFor="include-vocals-toggle">
                <input
                  id="include-vocals-toggle"
                  type="checkbox"
                  checked={room.vocalsEnabled}
                  disabled={!isHost}
                  onChange={(e) =>
                    emitAck("room:set-vocals", { enabled: e.target.checked })
                  }
                />
                <span>Include vocals</span>
              </label>
            )}
          </section>

          <section className="cal-panel">
            <h2>Pick your part</h2>
            <div className="mp-part-grid">
              {(currentSong?.parts ?? []).map((part) => {
                const owner = room.players.find(
                  (p) => p.connected && p.part === part,
                );
                const isMine = owner?.id === myId;
                const takenByOther = Boolean(owner && !isMine);
                return (
                  <button
                    key={part}
                    type="button"
                    className={`part-btn mp-part-card ${isMine ? "mp-part-mine" : ""}`}
                    aria-pressed={isMine}
                    disabled={takenByOther}
                    onClick={() =>
                      emitAck("room:claim-part", { part: isMine ? null : part })
                    }
                  >
                    <span className="mp-part-title">{PART_LABELS[part]}</span>
                    <span className="mp-part-owner mono">
                      {isMine
                        ? "YOU"
                        : owner
                          ? owner.nickname
                          : room.addBotsForMissingParts
                            ? "BOT"
                            : "OPEN"}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="cal-panel">
            <h2>Your difficulty</h2>
            <div className="diff-row" role="group" aria-label="Your difficulty">
              {DIFFICULTIES.map((diff: ChartDifficulty) => (
                <button
                  key={diff}
                  type="button"
                  className="part-btn diff-btn"
                  aria-pressed={(me?.difficulty ?? "Normal") === diff}
                  onClick={() => emitAck("room:set-difficulty", { difficulty: diff })}
                >
                  {diff}
                </button>
              ))}
            </div>
          </section>

          <section className="cal-panel">
            <h2>Playback &amp; sound</h2>
            <div className="prefs-grid">
              <div>
                <span className="section-label" id="mp-lobby-speed-label">
                  Scroll speed
                </span>
                <div className="speed-row" role="group" aria-labelledby="mp-lobby-speed-label">
                  {SCROLL_SPEEDS.map((spd) => (
                    <button
                      key={spd}
                      type="button"
                      className="part-btn diff-btn"
                      aria-pressed={prefs.scrollSpeed === spd}
                      onClick={() => updatePrefs({ scrollSpeed: spd })}
                    >
                      {spd}x
                    </button>
                  ))}
                </div>
              </div>
              <div className="vol-grid">
                <label className="vol-row">
                  <span className="section-label">
                    Master <span className="mono tabular">{Math.round(prefs.masterVolume * 100)}%</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={Math.round(prefs.masterVolume * 100)}
                    onChange={(e) =>
                      updatePrefs({ masterVolume: Number(e.target.value) / 100 })
                    }
                  />
                </label>
                {currentSong?.hasVocals && (
                  <label className="vol-row">
                    <span className="section-label">
                      Vocals <span className="mono tabular">{Math.round(prefs.vocalsVolume * 100)}%</span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={Math.round(prefs.vocalsVolume * 100)}
                      onChange={(e) =>
                        updatePrefs({ vocalsVolume: Number(e.target.value) / 100 })
                      }
                    />
                  </label>
                )}
              </div>
            </div>
          </section>

          <section className="cal-panel">
            <h2>Players</h2>
            <div className="bind-list">
              {connectedPlayers.map((p) => (
                <div key={p.id} className="bind-row">
                  <span className="stem-name">
                    <strong>{p.nickname}</strong>
                    {p.id === room.hostId && (
                      <span className="stem-role mono">HOST</span>
                    )}
                    {p.id === myId && (
                      <span className="stem-role stem-role-you mono">YOU</span>
                    )}
                    <span className="song-meta">
                      {p.part ? PART_LABELS[p.part] : "No part"} | {p.difficulty}
                    </span>
                  </span>
                  <span className="mp-player-flags mono">
                    <span className={p.assetsLoaded ? "stem-state-live" : ""}>
                      {p.assetsLoaded ? "LOADED" : "LOADING"}
                    </span>
                    <span className={p.ready ? "stem-state-live" : ""}>
                      {p.ready ? "READY" : "WAITING"}
                    </span>
                  </span>
                </div>
              ))}
            </div>
          </section>

          <div className="cal-actions">
            <button
              type="button"
              className={`btn ${me?.ready ? "btn-secondary" : "btn-primary"}`}
              disabled={!me?.part}
              onClick={() => emitAck("room:set-ready", { ready: !me?.ready })}
            >
              {me?.ready ? "Cancel Ready" : "Ready"}
            </button>

            {isHost && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={Boolean(startBlockReason)}
                onClick={() => emitAck("room:start", undefined)}
              >
                Start Song
              </button>
            )}

            {isHost && startBlockReason && (
              <span className="song-meta">{startBlockReason}</span>
            )}
          </div>
        </main>
      )}

      {room && room.phase === "playing" && (
        <main className="stage-main">
          <aside className="console-col" aria-label="Live band status">
            <div className="song-head">
              <h1>{currentSong?.title ?? room.songId}</h1>
              <p className="song-meta mono">Room {room.code}</p>
            </div>

            <section className="hud-strip" aria-label="Your score">
              <div className="hud-primary">
                <span className="hud-label">Your score</span>
                <span className="hud-score tabular">
                  {hud.score.toLocaleString()}
                </span>
              </div>
              <div>
                <span className="hud-label">Combo</span>
                <span className="hud-value tabular">{hud.combo}</span>
              </div>
              <div>
                <span className="hud-label">Multiplier</span>
                <span className="hud-value tabular">x{hud.multiplier}</span>
              </div>
              <div className="hud-primary hud-counts tabular">
                <span>
                  Perfect <strong>{hud.perfect}</strong>
                </span>
                <span>
                  Good <strong>{hud.good}</strong>
                </span>
                <span>
                  Miss <strong>{hud.miss}</strong>
                </span>
              </div>
            </section>

            <section aria-label="Teammates">
              <span className="section-label">Band live scores</span>
              <div className="stem-list">
                {(currentSong?.parts ?? []).map((part) => {
                  const occupant = room.players.find((p) => p.part === part);
                  const isMine = occupant?.id === myId;
                  const muted = isMine
                    ? hud.isPartMuted
                    : occupant
                      ? occupant.isBot
                        ? false
                        : occupant.isMuted
                      : !room.addBotsForMissingParts;
                  const label = occupant
                    ? occupant.isBot
                      ? `${occupant.nickname} (BOT)`
                      : occupant.nickname
                    : room.addBotsForMissingParts
                      ? "BOT"
                      : "EMPTY";
                  return (
                    <div
                      key={part}
                      className={`stem-row mp-live-row ${
                        isMine ? "stem-row-active" : ""
                      } ${muted ? "stem-row-muted" : ""}`}
                    >
                      <div className="mp-live-top">
                        <span className="stem-name">
                          <strong>{PART_LABELS[part]}</strong>
                          <span className="song-meta">{label}</span>
                        </span>
                        <span
                          className={`stem-state mono ${
                            muted
                              ? "stem-state-muted"
                              : "stem-state-live"
                          }`}
                        >
                          {muted ? "MUTED" : "LIVE"}
                        </span>
                      </div>
                      {occupant && !occupant.isBot && (
                        <div className="mp-live-stats mono tabular">
                          <span>{(isMine ? hud.score : occupant.score).toLocaleString()}</span>
                          <span>C{isMine ? hud.combo : occupant.combo}</span>
                          <span>M{isMine ? hud.miss : occupant.miss}</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>

            <div className="prefs-grid">
              <div>
                <span className="section-label" id="mp-live-speed-label">
                  Scroll speed
                </span>
                <div className="speed-row" role="group" aria-labelledby="mp-live-speed-label">
                  {SCROLL_SPEEDS.map((spd) => (
                    <button
                      key={spd}
                      type="button"
                      className="part-btn diff-btn"
                      aria-pressed={prefs.scrollSpeed === spd}
                      onClick={() => updatePrefs({ scrollSpeed: spd })}
                    >
                      {spd}x
                    </button>
                  ))}
                </div>
              </div>
              <div className="vol-grid">
                <label className="vol-row">
                  <span className="section-label">
                    Master <span className="mono tabular">{Math.round(prefs.masterVolume * 100)}%</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={Math.round(prefs.masterVolume * 100)}
                    onChange={(e) =>
                      updatePrefs({ masterVolume: Number(e.target.value) / 100 })
                    }
                  />
                </label>
                {currentSong?.hasVocals && (
                  <label className="vol-row">
                    <span className="section-label">
                      Vocals <span className="mono tabular">{Math.round(prefs.vocalsVolume * 100)}%</span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={Math.round(prefs.vocalsVolume * 100)}
                      onChange={(e) =>
                        updatePrefs({ vocalsVolume: Number(e.target.value) / 100 })
                      }
                    />
                  </label>
                )}
              </div>
            </div>

            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleLeave}
            >
              Leave Room
            </button>

            {currentSong?.hasVocals && isHost && (
              <button
                type="button"
                className="btn btn-secondary btn-compact"
                aria-pressed={room.vocalsEnabled}
                onClick={() =>
                  emitAck("room:set-vocals", { enabled: !room.vocalsEnabled })
                }
              >
                {room.vocalsEnabled ? "Vocals: On" : "Vocals: Off"}
              </button>
            )}
          </aside>

          <section className="highway-col" aria-label="Note highway">
            <div className="progress-row mono tabular">
              <span>{formatClock(hud.songTimeMs)}</span>
              <div
                className="progress-track"
                role="progressbar"
                aria-label="Song progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(hud.progress * 100)}
              >
                <div
                  className="progress-fill"
                  style={{
                    width: `${Math.min(100, Math.max(0, hud.progress * 100))}%`,
                  }}
                />
              </div>
              <span>{formatClock(currentSong?.durationMs ?? 0)}</span>
            </div>

            <div className="canvas-frame">
              <canvas
                ref={canvasRef}
                className="highway-canvas"
                aria-label="Multiplayer note highway"
              />
              {waitingResults && (
                <div className="results-overlay">
                  <div className="state-banner" role="status" aria-live="polite">
                    Waiting for teammates to finish...
                  </div>
                </div>
              )}
            </div>
            {me?.part && (
              <TouchPads
                layout={getControlLayoutForPart(me.part)}
                bindings={keyBindings[getControlLayoutForPart(me.part)]}
                disabled={waitingResults}
                onPressLane={(lane) => highwayRef.current?.pressLane(lane)}
                onReleaseLane={(lane) => highwayRef.current?.releaseLane(lane)}
              />
            )}
          </section>
        </main>
      )}

      {room && room.phase === "results" && room.results && (
        <main className="cal-main">
          <div className="tier-reopen-bar">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setShowTierModal(true)}
            >
              View Tier &amp; Breakdown
            </button>
          </div>
          <ResultsView
            songTitle={currentSong?.title ?? room.songId}
            results={room.results.map((r) => ({
              ...r,
              role: r.playerId === myId ? "you" : r.role,
              nickname:
                r.playerId === myId ? `${r.nickname} (YOU)` : r.nickname,
            }))}
            hidePrimary={!isHost}
            primaryLabel="Back to Lobby"
            secondaryLabel="Leave Room"
            footnote="Final scores are broadcast from the room server so all players see identical results."
            onPlayAgain={() => emitAck("room:return-lobby", undefined)}
            onChangePart={handleLeave}
          />
          <MultiplayerTierModal
            open={showTierModal}
            songTitle={currentSong?.title ?? room.songId}
            durationMs={currentSong?.durationMs ?? hud.durationMs}
            myId={myId}
            results={room.results}
            judgmentLog={lastJudgmentLog}
            isHost={isHost}
            onClose={() => setShowTierModal(false)}
            onBackToLobby={() => emitAck("room:return-lobby", undefined)}
          />
        </main>
      )}
    </div>
  );
}
