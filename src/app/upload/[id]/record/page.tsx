"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { BandAudioEngine } from "@/lib/audioEngine";
import {
  cloneDefaultKeyBindings,
  formatKeyLabel,
  loadKeyBindings,
  normalizeKeyToken,
} from "@/lib/keybindings";
import { getSongAssetBasePath } from "@/lib/songLoader";
import {
  type ChartNote,
  getControlLayoutForPart,
  type InstrumentPart,
  type KeyBindings,
  PART_LABELS,
  type SongMeta,
} from "@/lib/types";

export default function TapRecorderPage() {
  const params = useParams<{ id: string }>();
  const songId = params?.id ?? "";

  const audioRef = useRef<BandAudioEngine | null>(null);
  const rafRef = useRef<number | null>(null);
  const activeDownRef = useRef<Map<number, number>>(new Map());
  const recordingRef = useRef(false);
  const selectedPartRef = useRef<InstrumentPart>("lead");
  const bindingsRef = useRef<KeyBindings>(cloneDefaultKeyBindings());

  const [song, setSong] = useState<SongMeta | null>(null);
  const [selectedPart, setSelectedPart] = useState<InstrumentPart>("lead");
  const [bindings, setBindings] = useState<KeyBindings>(() =>
    cloneDefaultKeyBindings(),
  );
  const [loading, setLoading] = useState(true);
  const [recording, setRecording] = useState(false);
  const [pressedLanes, setPressedLanes] = useState<number[]>([]);
  const [notes, setNotes] = useState<ChartNote[]>([]);
  const [offsetMs, setOffsetMs] = useState(0);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  selectedPartRef.current = selectedPart;
  bindingsRef.current = bindings;

  useEffect(() => {
    setBindings(loadKeyBindings());
    const audio = new BandAudioEngine();
    audioRef.current = audio;

    async function load() {
      if (!songId) return;
      setLoading(true);
      setErrorMsg(null);
      try {
        const metaRes = await fetch(`/api/songs/${encodeURIComponent(songId)}`);
        if (!metaRes.ok) {
          throw new Error("Song not found.");
        }
        const meta = (await metaRes.json()) as SongMeta;
        await audio.preloadSong(meta, getSongAssetBasePath(meta.id));
        setSong(meta);
        setOffsetMs(meta.offsetMs);
        if (meta.parts.length > 0) {
          setSelectedPart(meta.parts[0]);
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Could not load song.");
      } finally {
        setLoading(false);
      }
    }
    void load();

    return () => {
      recordingRef.current = false;
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
      audio.dispose();
      audioRef.current = null;
    };
  }, [songId]);

  const stopRecording = useCallback(() => {
    recordingRef.current = false;
    setRecording(false);
    setPressedLanes([]);
    activeDownRef.current.clear();
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    audioRef.current?.stop();
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!recordingRef.current || event.repeat || !audioRef.current) return;
      const layout = getControlLayoutForPart(selectedPartRef.current);
      const token = normalizeKeyToken(event.key, event.code);
      const lane = bindingsRef.current[layout].indexOf(token);
      if (lane === -1) return;

      event.preventDefault();
      const timeMs = Math.max(0, Math.round(audioRef.current.getSongTimeMs(0, 0)));
      if (!activeDownRef.current.has(lane)) {
        activeDownRef.current.set(lane, timeMs);
        setPressedLanes([...activeDownRef.current.keys()]);
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (!recordingRef.current || !audioRef.current) return;
      const layout = getControlLayoutForPart(selectedPartRef.current);
      const token = normalizeKeyToken(event.key, event.code);
      const lane = bindingsRef.current[layout].indexOf(token);
      if (lane === -1) return;

      const startMs = activeDownRef.current.get(lane);
      if (startMs === undefined) return;
      activeDownRef.current.delete(lane);
      setPressedLanes([...activeDownRef.current.keys()]);

      const endMs = Math.max(startMs, Math.round(audioRef.current.getSongTimeMs(0, 0)));
      const rawHold = endMs - startMs;
      const durationMs =
        selectedPartRef.current !== "drums" && rawHold >= 300
          ? Math.min(4000, rawHold)
          : 0;

      setNotes((prev) =>
        [...prev, { timeMs: startMs, lane, durationMs }].sort(
          (a, b) => a.timeMs - b.timeMs || a.lane - b.lane,
        ),
      );
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, []);

  const startRecording = async () => {
    const audio = audioRef.current;
    if (!audio || !song) return;
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    setErrorMsg(null);
    setStatusMsg(null);
    setNotes([]);
    setElapsedMs(0);

    try {
      await audio.startAll(0.2);
      recordingRef.current = true;
      setRecording(true);
      const tick = () => {
        if (!recordingRef.current || !audioRef.current) return;
        setElapsedMs(Math.max(0, audioRef.current.getSongTimeMs(0, 0)));
        if (audioRef.current.hasFinished()) {
          stopRecording();
          return;
        }
        rafRef.current = window.requestAnimationFrame(tick);
      };
      rafRef.current = window.requestAnimationFrame(tick);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not start playback.");
    }
  };

  const handleSave = async () => {
    if (!song) return;
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const chartRes = await fetch(
        `/api/songs/${encodeURIComponent(song.id)}/charts/${encodeURIComponent(selectedPart)}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ difficulty: "Normal", notes }),
        },
      );
      if (!chartRes.ok) {
        const err = (await chartRes.json().catch(() => ({}))) as { error?: string };
        throw new Error(
          chartRes.status === 401
            ? "Unlock uploads on the Upload page with the shared password before saving."
            : (err.error ?? "Failed to save chart."),
        );
      }
      const metaRes = await fetch(`/api/songs/${encodeURIComponent(song.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ offsetMs }),
      });
      if (!metaRes.ok) {
        const err = (await metaRes.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error ?? "Failed to save offsetMs.");
      }
      setStatusMsg(
        `Saved ${notes.length} notes for ${PART_LABELS[selectedPart]} and offset ${offsetMs} ms.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Save failed.");
    }
  };

  const layout = getControlLayoutForPart(selectedPart);
  const laneKeys = bindings[layout];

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
            <Link href="/multiplayer" className="nav-link">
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

      <main className="cal-main">
        <section className="cal-head">
          <h1>Tap chart recorder</h1>
          <p>
            {song
              ? `${song.title} (${song.artist}). Play the track and tap your lane keys to build a chart, then fine-tune offsetMs before saving.`
              : "Loading uploaded song..."}
          </p>
        </section>

        {errorMsg && (
          <div className="state-banner state-banner-error" role="alert">
            {errorMsg}
          </div>
        )}
        {statusMsg && (
          <div className="save-note" role="status" aria-live="polite">
            {statusMsg}
          </div>
        )}

        {!loading && song && (
          <>
            <section className="cal-panel">
              <span className="section-label">Part to record</span>
              <div className="mp-part-grid">
                {song.parts.map((part) => (
                  <button
                    key={part}
                    type="button"
                    className="part-btn"
                    aria-pressed={selectedPart === part}
                    disabled={recording}
                    onClick={() => {
                      setSelectedPart(part);
                      setNotes([]);
                      setStatusMsg(null);
                    }}
                  >
                    {PART_LABELS[part]}
                  </button>
                ))}
              </div>
            </section>

            <section className="cal-panel">
              <div className="recorder-keys" aria-label="Tap keys">
                {laneKeys.map((token, lane) => (
                  <div
                    key={`${layout}-${lane}`}
                    className={`beat-pad mono ${
                      pressedLanes.includes(lane) ? "beat-pad-active" : ""
                    }`}
                  >
                    {formatKeyLabel(token)}
                  </div>
                ))}
              </div>

              <div className="cal-actions">
                {!recording ? (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void startRecording()}
                  >
                    Start Recording
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={stopRecording}
                  >
                    Stop Recording
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={recording || notes.length === 0}
                  onClick={() => setNotes([])}
                >
                  Clear Notes
                </button>
              </div>

              <div className="cal-readout mono tabular">
                <span>
                  Elapsed: <strong>{(elapsedMs / 1000).toFixed(1)}s</strong>
                </span>
                <span>
                  Recorded notes: <strong>{notes.length}</strong>
                </span>
              </div>
            </section>

            <section className="cal-panel">
              <h2>Adjust song offsetMs</h2>
              <div className="slider-row">
                <button
                  type="button"
                  className="btn btn-secondary mono"
                  onClick={() => setOffsetMs((v) => Math.max(-5000, v - 5))}
                >
                  -5
                </button>
                <input
                  id="record-offset"
                  type="range"
                  min={-1000}
                  max={1000}
                  step={1}
                  aria-label="Song offset in milliseconds"
                  value={Math.max(-1000, Math.min(1000, offsetMs))}
                  onChange={(e) => setOffsetMs(Number(e.target.value))}
                />
                <button
                  type="button"
                  className="btn btn-secondary mono"
                  onClick={() => setOffsetMs((v) => Math.min(5000, v + 5))}
                >
                  +5
                </button>
                <span className="offset-number mono tabular">
                  {offsetMs > 0 ? `+${offsetMs}` : offsetMs} ms
                </span>
              </div>

              <div className="cal-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={recording}
                  onClick={() => void handleSave()}
                >
                  Save Chart & Offset
                </button>
                <Link
                  href={`/play?song=${encodeURIComponent(song.id)}`}
                  className="btn btn-secondary"
                >
                  Play Song
                </Link>
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
