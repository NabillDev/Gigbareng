"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppHeader } from "@/components/AppHeader";
import { MultiplayerTierModal } from "@/components/MultiplayerTierModal";
import { ResultsView } from "@/components/ResultsView";
import { TouchPads } from "@/components/TouchPads";
import { NoteHighwayController } from "@/game/highway";
import { BandAudioEngine } from "@/lib/audioEngine";
import { loadAudioOffsetMs } from "@/lib/calibration";
import {
  type ChartDifficulty,
  DIFFICULTIES,
  thinChartNotes,
} from "@/lib/difficulty";
import {
  cloneDefaultKeyBindings,
  formatKeyLabel,
  loadKeyBindings,
} from "@/lib/keybindings";
import type { JudgmentEvent } from "@/lib/performance";
import { recordPersonalBest } from "@/lib/personalBest";
import {
  loadPlayerPreferences,
  type PlayerPreferences,
  savePlayerPreferences,
  SCROLL_SPEEDS,
} from "@/lib/preferences";
import { simulateBotResult } from "@/lib/scoring";
import {
  formatSongLoadStatus,
  getSongAssetBasePath,
  loadSongPackage,
  type SongLoadStatus,
} from "@/lib/songLoader";
import {
  type GameStatus,
  getControlLayoutForPart,
  type HudSnapshot,
  type InstrumentPart,
  type KeyBindings,
  type LoadedSong,
  PART_LABELS,
  type PartResult,
} from "@/lib/types";

const INITIAL_HUD: HudSnapshot = {
  status: "loading",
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

function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export default function PlayPage() {
  const router = useRouter();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const highwayColRef = useRef<HTMLElement | null>(null);
  const audioRef = useRef<BandAudioEngine | null>(null);
  const highwayRef = useRef<NoteHighwayController | null>(null);
  const songRef = useRef<LoadedSong | null>(null);
  const selectedPartRef = useRef<InstrumentPart>("lead");
  const difficultyRef = useRef<ChartDifficulty>("Normal");
  const statusRef = useRef<GameStatus>("loading");
  const pausedRef = useRef(false);
  const showTierModalRef = useRef(false);

  const [song, setSong] = useState<LoadedSong | null>(null);
  const [selectedSongId, setSelectedSongId] = useState<string | null>(null);
  const [selectedPart, setSelectedPart] = useState<InstrumentPart>("lead");
  const [difficulty, setDifficulty] = useState<ChartDifficulty>("Normal");
  const [vocalsEnabled, setVocalsEnabled] = useState(true);
  const [status, setStatus] = useState<GameStatus>("loading");
  const [menuOpen, setMenuOpen] = useState(false);
  const [loadProgress, setLoadProgress] = useState<SongLoadStatus>({
    phase: "metadata",
    loaded: 0,
    total: 5,
    bytesLoaded: 0,
  });
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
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
  const [results, setResults] = useState<PartResult[] | null>(null);
  const [lastJudgmentLog, setLastJudgmentLog] = useState<JudgmentEvent[]>([]);
  const [showTierModal, setShowTierModal] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  songRef.current = song;
  selectedPartRef.current = selectedPart;
  difficultyRef.current = difficulty;
  statusRef.current = status;
  pausedRef.current = menuOpen;
  showTierModalRef.current = showTierModal;

  const syncHighwayChart = useCallback(
    (
      loadedSong: LoadedSong,
      part: InstrumentPart,
      diff: ChartDifficulty,
      offsetMs: number,
      bindings: KeyBindings,
      nextStatus: GameStatus,
    ) => {
      const controller = highwayRef.current;
      if (!controller) return;
      const chart = loadedSong.charts[part];
      if (!chart) {
        setErrorMsg(`Missing chart for ${PART_LABELS[part]}.`);
        setStatus("error");
        return;
      }
      const layout = getControlLayoutForPart(part);
      controller.configure({
        part,
        layout,
        bindings: bindings[layout],
        notes: thinChartNotes(chart.notes, diff),
        durationMs: loadedSong.meta.durationMs,
        songOffsetMs: loadedSong.meta.offsetMs,
        deviceOffsetMs: offsetMs,
        bpm: loadedSong.meta.bpm,
        scrollSpeed: prefsRef.current.scrollSpeed,
        status: nextStatus,
      });
    },
    [],
  );

  // Initialize audio engine and canvas highway controller once.
  useEffect(() => {
    setDeviceOffsetMs(loadAudioOffsetMs());
    setKeyBindings(loadKeyBindings());
    const savedPrefs = loadPlayerPreferences();
    setPrefs(savedPrefs);
    const params = new URLSearchParams(window.location.search);
    setSelectedSongId(params.get("song") || "demo");
    const vocalsParam = params.get("vocals");
    if (vocalsParam === "0") {
      setVocalsEnabled(false);
    } else if (vocalsParam === "1") {
      setVocalsEnabled(true);
    }

    const audio = new BandAudioEngine();
    audio.setMasterVolume(savedPrefs.masterVolume);
    audio.setVocalsVolume(savedPrefs.vocalsVolume);
    audioRef.current = audio;

    if (canvasRef.current) {
      const controller = new NoteHighwayController({
        canvas: canvasRef.current,
        audioEngine: audio,
        onHudUpdate: (snapshot) => {
          setHud(snapshot);
        },
        onSongEnd: (snapshot) => {
          const log = highwayRef.current?.getJudgmentLog() ?? [];
          setLastJudgmentLog(log);
          setHud(snapshot);
          setMenuOpen(false);
          const currentSong = songRef.current;
          const activePart = selectedPartRef.current;
          if (currentSong) {
            recordPersonalBest(
              currentSong.meta.id,
              activePart,
              snapshot.score,
              snapshot.accuracy,
            );
            const bandResults: PartResult[] = currentSong.meta.parts.map((part) => {
              const notes = currentSong.charts[part]?.notes ?? [];
              if (part === activePart) {
                return {
                  part,
                  role: "you",
                  score: snapshot.score,
                  combo: snapshot.combo,
                  multiplier: snapshot.multiplier,
                  maxCombo: snapshot.maxCombo,
                  perfect: snapshot.perfect,
                  good: snapshot.good,
                  miss: snapshot.miss,
                  accuracy: snapshot.accuracy,
                  totalNotes: thinChartNotes(notes, difficultyRef.current).length,
                };
              }
              return simulateBotResult(part, notes);
            });
            setResults(bandResults);
            setShowTierModal(true);
          }
          setStatus("ended");
        },
      });
      highwayRef.current = controller;
    }

    return () => {
      highwayRef.current?.destroy();
      highwayRef.current = null;
      audio.dispose();
      audioRef.current = null;
    };
  }, []);

  // Load selected song metadata, charts, and audio stems.
  useEffect(() => {
    if (!selectedSongId) return;
    const songId = selectedSongId;
    let cancelled = false;
    async function load() {
      const audio = audioRef.current;
      if (!audio) return;
      setStatus("loading");
      setErrorMsg(null);
      setMenuOpen(false);
      setShowTierModal(false);
      setLastJudgmentLog([]);
      setLoadProgress({ phase: "metadata", loaded: 0, total: 5, bytesLoaded: 0 });
      const basePath = getSongAssetBasePath(songId);
      try {
        const loadedSong = await loadSongPackage(basePath);
        if (cancelled) return;
        const totalTracks =
          loadedSong.meta.parts.length +
          (loadedSong.meta.hasBacking ? 1 : 0) +
          (loadedSong.meta.hasVocals ? 1 : 0);
        setLoadProgress({
          phase: "downloading",
          loaded: 0,
          total: totalTracks,
          bytesLoaded: 0,
        });
        await audio.preloadSong(loadedSong.meta, basePath, (loaded, total, detail) => {
          if (!cancelled) {
            setLoadProgress(
              detail ?? { phase: "decoding", loaded, total, bytesLoaded: 0 },
            );
          }
        });
        if (cancelled) return;
        const offset = loadAudioOffsetMs();
        const savedBindings = loadKeyBindings();
        const nextPart = loadedSong.meta.parts.includes(selectedPartRef.current)
          ? selectedPartRef.current
          : loadedSong.meta.parts[0];
        setSelectedPart(nextPart);
        setDeviceOffsetMs(offset);
        setKeyBindings(savedBindings);
        setSong(loadedSong);
        setResults(null);
        setStatus("ready");
        syncHighwayChart(loadedSong, nextPart, difficultyRef.current, offset, savedBindings, "ready");
      } catch (err) {
        if (cancelled) return;
        const message =
          err instanceof Error ? err.message : "Failed to load the song.";
        setErrorMsg(message);
        setStatus("error");
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [selectedSongId, reloadNonce, syncHighwayChart]);

  const openMenu = useCallback(async () => {
    if (statusRef.current === "playing") {
      highwayRef.current?.pause();
      await audioRef.current?.pause();
    }
    setMenuOpen(true);
  }, []);

  const closeMenu = useCallback(async () => {
    setMenuOpen(false);
    if (statusRef.current === "playing") {
      await audioRef.current?.resumePlayback();
      highwayRef.current?.resume();
    }
  }, []);

  const goHome = useCallback(() => {
    audioRef.current?.stop();
    highwayRef.current?.stop("ready");
    setMenuOpen(false);
    router.push("/");
  }, [router]);

  // Escape opens/closes the Pause & Home menu (when the Tier modal isn't open).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (showTierModalRef.current) return;
      event.preventDefault();
      if (pausedRef.current) {
        void closeMenu();
      } else {
        void openMenu();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [openMenu, closeMenu]);

  const handleSelectPart = (part: InstrumentPart) => {
    if (status === "playing" || !song) return;
    setSelectedPart(part);
    setResults(null);
    setShowTierModal(false);
    setLastJudgmentLog([]);
    syncHighwayChart(song, part, difficulty, deviceOffsetMs, keyBindings, "ready");
    setStatus("ready");
  };

  const handleSelectDifficulty = (diff: ChartDifficulty) => {
    if (status === "playing" || !song) return;
    setDifficulty(diff);
    setResults(null);
    setShowTierModal(false);
    setLastJudgmentLog([]);
    syncHighwayChart(song, selectedPart, diff, deviceOffsetMs, keyBindings, "ready");
    setStatus("ready");
  };

  const handleStart = async () => {
    const audio = audioRef.current;
    const controller = highwayRef.current;
    if (!audio || !controller || !song) return;

    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }

    setErrorMsg(null);
    setResults(null);
    setShowTierModal(false);
    setLastJudgmentLog([]);
    setMenuOpen(false);
    controller.stop("ready");
    const latestOffset = loadAudioOffsetMs();
    const latestBindings = loadKeyBindings();
    setDeviceOffsetMs(latestOffset);
    setKeyBindings(latestBindings);
    syncHighwayChart(song, selectedPart, difficulty, latestOffset, latestBindings, "ready");

    try {
      await audio.startAll(5.0, undefined, vocalsEnabled);
      controller.start();
      setStatus("playing");
      if (window.matchMedia("(max-width: 820px)").matches) {
        const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        highwayColRef.current?.scrollIntoView({
          behavior: reduced ? "auto" : "smooth",
          block: "start",
        });
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Audio playback could not start.";
      setErrorMsg(message);
      setStatus("error");
    }
  };

  const handleStop = () => {
    audioRef.current?.stop();
    setMenuOpen(false);
    setResults(null);
    setShowTierModal(false);
    setLastJudgmentLog([]);
    if (song) {
      syncHighwayChart(song, selectedPart, difficulty, deviceOffsetMs, keyBindings, "ready");
    } else {
      highwayRef.current?.stop("ready");
    }
    setStatus("ready");
  };

  const handleToggleVocals = () => {
    const next = !vocalsEnabled;
    setVocalsEnabled(next);
    audioRef.current?.setVocalsEnabled(next);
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

  const isPlaying = status === "playing";
  const isLoading = status === "loading";
  const isReady = status === "ready" || status === "ended";
  const activeLayout = getControlLayoutForPart(selectedPart);
  const activeKeysLabel = keyBindings[activeLayout].map(formatKeyLabel).join(" ");

  return (
    <div className="shell">
      <AppHeader />

      <main className="stage-main">
        <aside className="console-col" aria-label="Song controls and score">
          <div className="song-head">
            <div className="play-head-top">
              <button
                type="button"
                className="btn btn-secondary btn-compact"
                onClick={() => void openMenu()}
              >
                Menu (Esc)
              </button>
              <Link href="/" className="offset-link play-home-link">
                Change song
              </Link>
            </div>
            <h1>{song ? song.meta.title : "Loading song"}</h1>
            <p className="song-meta">
              {song ? song.meta.artist : "Loading package..."}
            </p>
          </div>

          {status === "loading" && (
            <div className="state-banner" role="status" aria-live="polite">
              {formatSongLoadStatus(loadProgress)}
            </div>
          )}

          {status === "error" && (
            <div className="state-banner state-banner-error" role="alert">
              <p>{errorMsg ?? "Unable to load song assets."}</p>
              <div className="cal-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setReloadNonce((n) => n + 1)}
                >
                  Retry Loading
                </button>
                <Link href="/" className="btn btn-secondary">
                  Back to Search
                </Link>
              </div>
            </div>
          )}

          <div>
            <span className="section-label" id="part-picker-label">
              Instrument part (keys {activeKeysLabel})
            </span>
            <div
              className="part-grid"
              role="group"
              aria-labelledby="part-picker-label"
            >
              {(song?.meta.parts ?? []).map((part) => (
                <button
                  key={part}
                  type="button"
                  className="part-btn"
                  aria-pressed={selectedPart === part}
                  disabled={isPlaying || isLoading || !song}
                  onClick={() => handleSelectPart(part)}
                >
                  {PART_LABELS[part]}
                </button>
              ))}
            </div>
          </div>

          <div>
            <span className="section-label" id="difficulty-label">
              Difficulty
            </span>
            <div className="diff-row" role="group" aria-labelledby="difficulty-label">
              {DIFFICULTIES.map((diff) => (
                <button
                  key={diff}
                  type="button"
                  className="part-btn diff-btn"
                  aria-pressed={difficulty === diff}
                  disabled={isPlaying || isLoading || !song}
                  onClick={() => handleSelectDifficulty(diff)}
                >
                  {diff}
                </button>
              ))}
            </div>
          </div>

          {song?.meta.hasVocals && (
            <button
              type="button"
              className="btn btn-secondary btn-compact"
              aria-pressed={vocalsEnabled}
              onClick={handleToggleVocals}
            >
              {vocalsEnabled ? "Vocals: On" : "Vocals: Off"}
            </button>
          )}

          <div className="prefs-grid">
            <div>
              <span className="section-label" id="speed-label">
                Scroll speed
              </span>
              <div className="speed-row" role="group" aria-labelledby="speed-label">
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
              {song?.meta.hasVocals && (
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

          <div className="transport">
            <button
              type="button"
              className="btn btn-primary"
              disabled={!isReady}
              onClick={() => void handleStart()}
            >
              {status === "ended" ? "Play Again" : "Start Song"}
            </button>
            <div className="transport-row">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={!isPlaying}
                onClick={handleStop}
              >
                Stop
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={!isPlaying}
                onClick={() => void handleStart()}
              >
                Restart
              </button>
            </div>
          </div>

          <section className="hud-strip" aria-label="Live score">
            <div className="hud-primary">
              <span className="hud-label">Score</span>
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

          <section aria-label="Band stems">
            <span className="section-label">Band</span>
            <div className="stem-list">
              {(song?.meta.parts ?? []).map((part) => {
                const isMine = part === selectedPart;
                const muted = isMine && hud.isPartMuted && isPlaying;
                return (
                  <div
                    key={part}
                    className={`stem-row ${isMine ? "stem-row-active" : ""} ${
                      muted ? "stem-row-muted" : ""
                    }`}
                  >
                    <span className="stem-name">
                      {PART_LABELS[part]}{" "}
                      <span
                        className={`stem-role mono ${
                          isMine ? "stem-role-you" : ""
                        }`}
                      >
                        {isMine ? "YOU" : "BOT"}
                      </span>
                    </span>
                    <span
                      className={`stem-state mono ${
                        muted
                          ? "stem-state-muted"
                          : isPlaying
                            ? menuOpen
                              ? ""
                              : "stem-state-live"
                            : ""
                      }`}
                    >
                      {muted
                        ? "MUTED"
                        : isPlaying
                          ? menuOpen
                            ? "PAUSED"
                            : "LIVE"
                          : "READY"}
                    </span>
                  </div>
                );
              })}
            </div>
          </section>

          <div className="offset-line">
            <span className="mono tabular">
              Offset: {deviceOffsetMs > 0 ? `+${deviceOffsetMs}` : deviceOffsetMs} ms
            </span>
            <span className="offset-links">
              <Link href="/controls" className="offset-link">
                Keys
              </Link>
              <Link href="/calibration" className="offset-link">
                Calibrate
              </Link>
            </span>
          </div>
        </aside>

        <section
          ref={highwayColRef}
          className="highway-col"
          aria-label="Note highway"
        >
          <div className="mobile-live-bar" aria-label="Compact score controls">
            <div className="mobile-live-metrics mono tabular">
              <span>
                <strong>{hud.score.toLocaleString()}</strong> pts
              </span>
              <span>C{hud.combo}</span>
              <span>x{hud.multiplier}</span>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-compact"
              onClick={() => void openMenu()}
            >
              Menu
            </button>
          </div>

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
                style={{ width: `${Math.min(100, Math.max(0, hud.progress * 100))}%` }}
              />
            </div>
            <span>{formatClock(song?.meta.durationMs ?? 0)}</span>
          </div>

          <div className="canvas-frame">
            <canvas
              ref={canvasRef}
              className="highway-canvas"
              aria-label={`${PART_LABELS[selectedPart]} note highway controlled by keys ${activeKeysLabel}`}
            />

            {menuOpen && (
              <div
                className="pause-overlay"
                role="dialog"
                aria-modal="true"
                aria-labelledby="pause-heading"
              >
                <div className="pause-card">
                  <h2 id="pause-heading">
                    {isPlaying ? "Paused" : "Song menu"}
                  </h2>
                  <p className="song-meta">
                    {song ? `${song.meta.title} (${song.meta.artist})` : "Gigbareng"}
                  </p>
                  <div className="pause-actions">
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => void closeMenu()}
                    >
                      {isPlaying ? "Resume (Esc)" : "Close Menu (Esc)"}
                    </button>
                    {isPlaying && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => void handleStart()}
                      >
                        Restart Song
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={goHome}
                    >
                      Back to Song Search
                    </button>
                  </div>
                </div>
              </div>
            )}

            {status === "ended" && results && song && !menuOpen && (
              <div className="results-overlay">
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
                  songTitle={song.meta.title}
                  results={results}
                  secondaryLabel="Back to Song Search"
                  onPlayAgain={() => void handleStart()}
                  onChangePart={goHome}
                />
              </div>
            )}
          </div>
          <TouchPads
            layout={activeLayout}
            bindings={keyBindings[activeLayout]}
            disabled={!isPlaying || menuOpen}
            onPressLane={(lane) => highwayRef.current?.pressLane(lane)}
            onReleaseLane={(lane) => highwayRef.current?.releaseLane(lane)}
          />
          {status === "ended" && results && song && (
            <MultiplayerTierModal
              open={showTierModal}
              mode="solo"
              songTitle={song.meta.title}
              durationMs={song.meta.durationMs}
              results={[]}
              soloSummary={results.find((r) => r.role === "you") ?? null}
              judgmentLog={lastJudgmentLog}
              onClose={() => setShowTierModal(false)}
              onPlayAgain={() => void handleStart()}
            />
          )}
        </section>
      </main>
    </div>
  );
}
