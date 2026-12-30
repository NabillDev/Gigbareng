"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { BandAudioEngine } from "@/lib/audioEngine";
import {
  clampOffsetMs,
  loadAudioOffsetMs,
  MAX_OFFSET_MS,
  MIN_OFFSET_MS,
  resetAudioOffsetMs,
  saveAudioOffsetMs,
} from "@/lib/calibration";
import { computeCalibrationOffsetMs } from "@/lib/scoring";

const BEAT_INTERVAL_SEC = 0.5; // 120 BPM metronome
const MAX_SAMPLES = 16;

export default function CalibrationPage() {
  const audioRef = useRef<BandAudioEngine | null>(null);
  const startSecRef = useRef<number>(0);
  const nextBeatIndexRef = useRef<number>(0);
  const rafRef = useRef<number | null>(null);
  const runningRef = useRef<boolean>(false);
  const tapBtnRef = useRef<HTMLButtonElement | null>(null);

  const [savedOffsetMs, setSavedOffsetMs] = useState(0);
  const [draftOffsetMs, setDraftOffsetMs] = useState(0);
  const [running, setRunning] = useState(false);
  const [activeBeat, setActiveBeat] = useState<number>(-1);
  const [samples, setSamples] = useState<number[]>([]);
  const [lastTapDeltaMs, setLastTapDeltaMs] = useState<number | null>(null);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const initial = loadAudioOffsetMs();
    setSavedOffsetMs(initial);
    setDraftOffsetMs(initial);
    audioRef.current = new BandAudioEngine();

    return () => {
      runningRef.current = false;
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
      audioRef.current?.dispose();
      audioRef.current = null;
    };
  }, []);

  const stopMetronome = useCallback(() => {
    runningRef.current = false;
    setRunning(false);
    setActiveBeat(-1);
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const tick = useCallback(() => {
    if (!runningRef.current || !audioRef.current) return;
    const nowSec = audioRef.current.getCurrentTimeSec();
    const startSec = startSecRef.current;

    // Schedule clicks slightly ahead on the Web Audio clock for jitter-free pulses.
    while (startSec + nextBeatIndexRef.current * BEAT_INTERVAL_SEC <= nowSec + 0.12) {
      const idx = nextBeatIndexRef.current;
      const beatTimeSec = startSec + idx * BEAT_INTERVAL_SEC;
      audioRef.current.playClick(beatTimeSec, idx % 4 === 0);
      nextBeatIndexRef.current += 1;
    }

    const elapsed = nowSec - startSec;
    if (elapsed >= 0) {
      setActiveBeat(Math.floor(elapsed / BEAT_INTERVAL_SEC) % 4);
    }

    rafRef.current = window.requestAnimationFrame(tick);
  }, []);

  const startMetronome = async () => {
    const audio = audioRef.current;
    if (!audio) return;
    setErrorMsg(null);
    setSaveMessage(null);
    try {
      const ctx = await audio.resume();
      startSecRef.current = ctx.currentTime + 0.15;
      nextBeatIndexRef.current = 0;
      setSamples([]);
      setLastTapDeltaMs(null);
      runningRef.current = true;
      setRunning(true);
      rafRef.current = window.requestAnimationFrame(tick);
      window.setTimeout(() => tapBtnRef.current?.focus(), 0);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Could not start the calibration audio.",
      );
    }
  };

  const recordTap = useCallback(() => {
    if (!runningRef.current || !audioRef.current) return;
    const nowSec = audioRef.current.getCurrentTimeSec();
    const elapsedSec = nowSec - startSecRef.current;
    if (elapsedSec < -0.1) return;

    const nearestBeat = Math.round(elapsedSec / BEAT_INTERVAL_SEC);
    const deltaMs = Math.round(
      (elapsedSec - nearestBeat * BEAT_INTERVAL_SEC) * 1000,
    );
    setLastTapDeltaMs(deltaMs);
    setSaveMessage(null);

    setSamples((prev) => {
      const next = [...prev.slice(-(MAX_SAMPLES - 1)), deltaMs];
      const avg = computeCalibrationOffsetMs(next);
      if (avg !== null) {
        setDraftOffsetMs(clampOffsetMs(avg));
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!runningRef.current || event.repeat) return;
      if (event.code === "Space" || event.key === "Enter") {
        const target = event.target as HTMLElement | null;
        if (target && target !== tapBtnRef.current) {
          if (target.tagName === "BUTTON" || target.tagName === "A" || target.tagName === "INPUT") {
            return;
          }
        }
        event.preventDefault();
        recordTap();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [recordTap]);

  const handleSave = () => {
    const persisted = saveAudioOffsetMs(draftOffsetMs);
    setSavedOffsetMs(persisted);
    setDraftOffsetMs(persisted);
    setSaveMessage(`Saved ${persisted > 0 ? `+${persisted}` : persisted} ms for this browser.`);
  };

  const handleReset = () => {
    resetAudioOffsetMs();
    setSavedOffsetMs(0);
    setDraftOffsetMs(0);
    setSamples([]);
    setLastTapDeltaMs(null);
    setSaveMessage("Reset saved offset to 0 ms.");
  };

  const formatOffset = (ms: number) => `${ms > 0 ? `+${ms}` : ms} ms`;

  return (
    <div className="shell">
      <header className="topbar">
        <div className="topbar-inner">
          <Link href="/" className="brand">
            <span className="brand-mark" aria-hidden="true" />
            <span>BandRoom</span>
          </Link>
          <nav className="nav" aria-label="Main navigation">
            <Link href="/" className="nav-link">
              Solo Play
            </Link>
            <Link href="/multiplayer" className="nav-link">
              Multiplayer
            </Link>
            <Link href="/upload" className="nav-link">
              Upload
            </Link>
            <Link href="/controls" className="nav-link">
              Controls
            </Link>
            <Link href="/calibration" className="nav-link" aria-current="page">
              Calibration
            </Link>
          </nav>
        </div>
      </header>

      <main className="cal-main">
        <section className="cal-head">
          <h1>Audio offset calibration</h1>
          <p>
            Match note timing to your headphones or speakers. Positive values delay
            note judging when audio arrives late (common on Bluetooth output).
            Your offset is stored locally in this browser.
          </p>
        </section>

        {errorMsg && (
          <div className="state-banner state-banner-error" role="alert">
            {errorMsg}
          </div>
        )}

        <section className="cal-panel" aria-labelledby="tap-test-heading">
          <h2 id="tap-test-heading">Tap to the metronome</h2>
          <div className="beat-strip" aria-hidden="true">
            {[0, 1, 2, 3].map((idx) => (
              <div
                key={idx}
                className={`beat-pad mono ${activeBeat === idx ? "beat-pad-active" : ""}`}
              >
                {idx + 1}
              </div>
            ))}
          </div>

          <div className="cal-actions">
            {!running ? (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void startMetronome()}
              >
                Start Metronome
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={stopMetronome}
              >
                Stop Metronome
              </button>
            )}
            <button
              ref={tapBtnRef}
              type="button"
              className="btn btn-secondary"
              disabled={!running}
              onClick={recordTap}
            >
              Tap Beat (Space)
            </button>
          </div>

          <div className="cal-readout mono tabular">
            <span>
              Taps recorded: <strong>{samples.length}</strong>
            </span>
            <span>
              Last tap:{" "}
              <strong>
                {lastTapDeltaMs === null ? "n/a" : formatOffset(lastTapDeltaMs)}
              </strong>
            </span>
            <span>
              Saved offset: <strong>{formatOffset(savedOffsetMs)}</strong>
            </span>
          </div>
        </section>

        <section className="cal-panel" aria-labelledby="manual-offset-heading">
          <h2 id="manual-offset-heading">Fine-tune offset</h2>
          <label htmlFor="offset-slider" className="section-label">
            Audio offset (milliseconds)
          </label>
          <div className="slider-row">
            <button
              type="button"
              className="btn btn-secondary mono"
              aria-label="Decrease offset by 5 milliseconds"
              onClick={() => {
                setSaveMessage(null);
                setDraftOffsetMs((v) => clampOffsetMs(v - 5));
              }}
            >
              -5
            </button>
            <input
              id="offset-slider"
              type="range"
              min={MIN_OFFSET_MS}
              max={MAX_OFFSET_MS}
              step={1}
              value={draftOffsetMs}
              onChange={(e) => {
                setSaveMessage(null);
                setDraftOffsetMs(clampOffsetMs(Number(e.target.value)));
              }}
            />
            <button
              type="button"
              className="btn btn-secondary mono"
              aria-label="Increase offset by 5 milliseconds"
              onClick={() => {
                setSaveMessage(null);
                setDraftOffsetMs((v) => clampOffsetMs(v + 5));
              }}
            >
              +5
            </button>
            <span className="offset-number mono tabular">
              {formatOffset(draftOffsetMs)}
            </span>
          </div>

          <p className="cal-hint">
            Formula: songTime = audioTime - song.offsetMs - deviceOffsetMs. Increase
            the offset if you feel you have to tap early to score Perfect.
          </p>

          <div className="cal-actions">
            <button type="button" className="btn btn-primary" onClick={handleSave}>
              Save Offset
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleReset}
            >
              Reset to 0 ms
            </button>
            <Link href="/" className="btn btn-secondary">
              Back to Solo Play
            </Link>
          </div>

          {saveMessage && (
            <div className="save-note" role="status" aria-live="polite">
              {saveMessage}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
