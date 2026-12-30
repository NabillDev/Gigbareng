"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { NoteHighwayController } from "@/game/highway";
import { BandAudioEngine } from "@/lib/audioEngine";
import { loadAudioOffsetMs } from "@/lib/calibration";
import { loadSongPackage } from "@/lib/songLoader";
import {
  type GameStatus,
  type HudSnapshot,
  type LoadedSong,
  MELODIC_PARTS,
  type MelodicPart,
  PART_LABELS,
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
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioRef = useRef<BandAudioEngine | null>(null);
  const highwayRef = useRef<NoteHighwayController | null>(null);

  const [song, setSong] = useState<LoadedSong | null>(null);
  const [selectedPart, setSelectedPart] = useState<MelodicPart>("lead");
  const [status, setStatus] = useState<GameStatus>("loading");
  const [loadProgress, setLoadProgress] = useState({ loaded: 0, total: 5 });
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [deviceOffsetMs, setDeviceOffsetMs] = useState(0);
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [reloadNonce, setReloadNonce] = useState(0);

  const syncHighwayChart = useCallback(
    (loadedSong: LoadedSong, part: MelodicPart, offsetMs: number, nextStatus: GameStatus) => {
      const controller = highwayRef.current;
      if (!controller) return;
      const chart = loadedSong.charts[part];
      if (!chart) {
        setErrorMsg(`Missing chart for ${PART_LABELS[part]}.`);
        setStatus("error");
        return;
      }
      controller.configure({
        part,
        notes: chart.notes,
        durationMs: loadedSong.meta.durationMs,
        songOffsetMs: loadedSong.meta.offsetMs,
        deviceOffsetMs: offsetMs,
        status: nextStatus,
      });
    },
    [],
  );

  // Initialize audio engine and canvas highway controller once.
  useEffect(() => {
    const savedOffset = loadAudioOffsetMs();
    setDeviceOffsetMs(savedOffset);

    const audio = new BandAudioEngine();
    audioRef.current = audio;

    if (canvasRef.current) {
      const controller = new NoteHighwayController({
        canvas: canvasRef.current,
        audioEngine: audio,
        onHudUpdate: (snapshot) => {
          setHud(snapshot);
        },
        onSongEnd: (snapshot) => {
          setHud(snapshot);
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

  // Load demo song metadata, charts, and audio stems.
  useEffect(() => {
    let cancelled = false;
    async function load() {
      const audio = audioRef.current;
      if (!audio) return;
      setStatus("loading");
      setErrorMsg(null);
      try {
        const loadedSong = await loadSongPackage("/songs/demo");
        if (cancelled) return;
        setLoadProgress({ loaded: 0, total: loadedSong.meta.parts.length });
        await audio.preloadSong(loadedSong.meta, "/songs/demo", (loaded, total) => {
          if (!cancelled) {
            setLoadProgress({ loaded, total });
          }
        });
        if (cancelled) return;
        const offset = loadAudioOffsetMs();
        setDeviceOffsetMs(offset);
        setSong(loadedSong);
        setStatus("ready");
        syncHighwayChart(loadedSong, selectedPart, offset, "ready");
      } catch (err) {
        if (cancelled) return;
        const message =
          err instanceof Error ? err.message : "Failed to load the demo song.";
        setErrorMsg(message);
        setStatus("error");
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
    // Intentionally reloads only on retry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadNonce]);

  const handleSelectPart = (part: MelodicPart) => {
    if (status === "playing" || !song) return;
    setSelectedPart(part);
    syncHighwayChart(song, part, deviceOffsetMs, "ready");
    setStatus("ready");
  };

  const handleStart = async () => {
    const audio = audioRef.current;
    const controller = highwayRef.current;
    if (!audio || !controller || !song) return;

    setErrorMsg(null);
    controller.stop("ready");
    const latestOffset = loadAudioOffsetMs();
    setDeviceOffsetMs(latestOffset);
    syncHighwayChart(song, selectedPart, latestOffset, "ready");

    try {
      await audio.startAll(0.35);
      controller.start();
      setStatus("playing");
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Audio playback could not start.";
      setErrorMsg(message);
      setStatus("error");
    }
  };

  const handleStop = () => {
    audioRef.current?.stop();
    if (song) {
      syncHighwayChart(song, selectedPart, deviceOffsetMs, "ready");
    } else {
      highwayRef.current?.stop("ready");
    }
    setStatus("ready");
  };

  const isPlaying = status === "playing";
  const isLoading = status === "loading";
  const isReady = status === "ready" || status === "ended";

  return (
    <div className="shell">
      <header className="topbar">
        <div className="topbar-inner">
          <Link href="/" className="brand">
            <span className="brand-mark" aria-hidden="true" />
            <span>BandRoom</span>
          </Link>
          <nav className="nav" aria-label="Main navigation">
            <Link href="/" className="nav-link" aria-current="page">
              Solo Play
            </Link>
            <Link href="/calibration" className="nav-link">
              Calibration
            </Link>
          </nav>
        </div>
      </header>

      <main className="stage-main">
        <aside className="console-col" aria-label="Song controls and score">
          <div className="song-head">
            <h1>{song ? song.meta.title : "Demo Song"}</h1>
            <p className="song-meta">
              {song ? song.meta.artist : "Loading package from /songs/demo"}
            </p>
          </div>

          {status === "loading" && (
            <div className="state-banner" role="status" aria-live="polite">
              Decoding stems ({loadProgress.loaded} of {loadProgress.total})
            </div>
          )}

          {status === "error" && (
            <div className="state-banner state-banner-error" role="alert">
              <p>{errorMsg ?? "Unable to load song assets."}</p>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setReloadNonce((n) => n + 1)}
              >
                Retry Loading
              </button>
            </div>
          )}

          <div>
            <span className="section-label" id="part-picker-label">
              Instrument part (keys A S D J K)
            </span>
            <div
              className="part-grid"
              role="group"
              aria-labelledby="part-picker-label"
            >
              {MELODIC_PARTS.map((part) => (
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
            <p className="part-note">
              Drums stem plays in sync; dedicated drum lane layout arrives in Stage 2.
            </p>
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

          <section aria-label="Stem mix status">
            <span className="section-label">Stems</span>
            <div className="stem-list">
              {(song?.meta.parts ?? ["drums", "bass", "rhythm", "keys", "lead"]).map(
                (part) => {
                  const isMine = part === selectedPart;
                  const muted = isMine && hud.isPartMuted && isPlaying;
                  return (
                    <div
                      key={part}
                      className={`stem-row ${isMine ? "stem-row-active" : ""} ${
                        muted ? "stem-row-muted" : ""
                      }`}
                    >
                      <span>
                        {PART_LABELS[part]}
                        {isMine ? " (You)" : ""}
                      </span>
                      <span
                        className={`stem-state mono ${
                          muted
                            ? "stem-state-muted"
                            : isPlaying
                              ? "stem-state-live"
                              : ""
                        }`}
                      >
                        {muted ? "MUTED" : isPlaying ? "LIVE" : "READY"}
                      </span>
                    </div>
                  );
                },
              )}
            </div>
          </section>

          <div className="offset-line">
            <span className="mono tabular">
              Offset: {deviceOffsetMs > 0 ? `+${deviceOffsetMs}` : deviceOffsetMs} ms
            </span>
            <Link href="/calibration" className="offset-link">
              Adjust offset
            </Link>
          </div>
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
                style={{ width: `${Math.min(100, Math.max(0, hud.progress * 100))}%` }}
              />
            </div>
            <span>{formatClock(song?.meta.durationMs ?? 0)}</span>
          </div>

          <div className="canvas-frame">
            <canvas
              ref={canvasRef}
              className="highway-canvas"
              aria-label="Five-lane rhythm note highway controlled by keys A, S, D, J, and K"
            />
          </div>
        </section>
      </main>
    </div>
  );
}
