"use client";

import JSZip from "jszip";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  ALL_PARTS,
  type InstrumentPart,
  PART_LABELS,
  type SongMeta,
} from "@/lib/types";

interface UploadResult {
  song: SongMeta;
  chartCounts: Partial<Record<InstrumentPart, number>>;
  missingChartParts: InstrumentPart[];
}

export default function UploadPage() {
  const [mode, setMode] = useState<"stems" | "zip">("stems");
  const [title, setTitle] = useState("");
  const [artist, setArtist] = useState("");
  const [guitarAssignment, setGuitarAssignment] = useState<"lead" | "rhythm">("lead");
  const [zipFile, setZipFile] = useState<File | null>(null);
  const [zipHasGuitar, setZipHasGuitar] = useState(false);
  const [zipStemsFound, setZipStemsFound] = useState<string[]>([]);
  const [stemFiles, setStemFiles] = useState<Partial<Record<InstrumentPart | "guitar" | "backing", File>>>({});
  const [midiFiles, setMidiFiles] = useState<Partial<Record<InstrumentPart, File>>>({});

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [uploadResult, setUploadResult] = useState<UploadResult | null>(null);
  const [songs, setSongs] = useState<SongMeta[]>([]);
  const [authChecked, setAuthChecked] = useState(false);
  const [authConfigured, setAuthConfigured] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [serverlessReadOnly, setServerlessReadOnly] = useState(false);
  const [passwordInput, setPasswordInput] = useState("");
  const [authBusy, setAuthBusy] = useState(false);

  const fetchSongs = useCallback(async () => {
    try {
      const res = await fetch("/api/songs");
      if (!res.ok) return;
      const data = (await res.json()) as { songs: SongMeta[] };
      setSongs(data.songs ?? []);
    } catch {
      // Non-fatal on library refresh.
    }
  }, []);

  const checkAuth = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/upload");
      if (!res.ok) return;
      const data = (await res.json()) as {
        configured: boolean;
        authenticated: boolean;
        serverlessReadOnly?: boolean;
      };
      setAuthConfigured(data.configured);
      setAuthenticated(data.authenticated);
      setServerlessReadOnly(Boolean(data.serverlessReadOnly));
      if (data.authenticated && !data.serverlessReadOnly) {
        await fetchSongs();
      } else {
        setSongs([]);
      }
    } finally {
      setAuthChecked(true);
    }
  }, [fetchSongs]);

  useEffect(() => {
    void checkAuth();
  }, [checkAuth]);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setAuthBusy(true);
    try {
      const res = await fetch("/api/auth/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: passwordInput }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setErrorMsg(data.error ?? "Incorrect upload password.");
        return;
      }
      setPasswordInput("");
      setAuthenticated(true);
      await fetchSongs();
    } catch {
      setErrorMsg("Could not verify password.");
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLock = async () => {
    await fetch("/api/auth/upload", { method: "DELETE" });
    setAuthenticated(false);
    setSongs([]);
    setUploadResult(null);
  };

  const handleZipChange = async (file: File | null) => {
    setZipFile(file);
    setZipHasGuitar(false);
    setZipStemsFound([]);
    setErrorMsg(null);
    if (!file) return;
    try {
      const zip = await JSZip.loadAsync(await file.arrayBuffer());
      const found: string[] = [];
      for (const [entryPath, entry] of Object.entries(zip.files)) {
        if (entry.dir) continue;
        const lower = entryPath.toLowerCase();
        if (lower.endsWith(".ogg") || lower.endsWith(".mp3")) {
          const base = lower.split("/").pop() ?? lower;
          const stem = base.replace(/\.(ogg|mp3)$/, "");
          found.push(stem);
        }
      }
      setZipStemsFound([...new Set(found)]);
      setZipHasGuitar(found.includes("guitar"));
      if (!title.trim()) {
        setTitle(file.name.replace(/\.zip$/i, "").replace(/[_-]+/g, " "));
      }
    } catch {
      setErrorMsg("Could not inspect ZIP archive. Check that it is a valid .zip file.");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setUploadResult(null);

    if (!title.trim()) {
      setErrorMsg("Enter a song title.");
      return;
    }

    const form = new FormData();
    form.set("mode", mode);
    form.set("title", title.trim());
    form.set("artist", artist.trim() || "Unknown artist");

    if (mode === "zip") {
      if (!zipFile) {
        setErrorMsg("Choose a ZIP archive from the stem separator tool.");
        return;
      }
      form.set("zip", zipFile);
      if (zipHasGuitar) {
        form.set("guitarAssignment", guitarAssignment);
      }
    } else {
      let stemCount = 0;
      for (const [key, file] of Object.entries(stemFiles)) {
        if (file) {
          form.set(`stem_${key}`, file);
          if (key !== "backing") stemCount += 1;
        }
      }
      if (stemCount === 0) {
        setErrorMsg("Select at least one instrument stem (OGG or MP3).");
        return;
      }
      if (stemFiles.guitar) {
        form.set("guitarAssignment", guitarAssignment);
      }
    }

    for (const [part, file] of Object.entries(midiFiles)) {
      if (file) form.set(`midi_${part}`, file);
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/songs/upload", {
        method: "POST",
        body: form,
      });
      const data = (await res.json()) as { error?: string } & Partial<UploadResult>;
      if (!res.ok || !data.song) {
        setErrorMsg(data.error ?? "Upload failed.");
        return;
      }
      setUploadResult({
        song: data.song,
        chartCounts: data.chartCounts ?? {},
        missingChartParts: data.missingChartParts ?? [],
      });
      await fetchSongs();
    } catch {
      setErrorMsg("Upload request failed. Check the server connection.");
    } finally {
      setSubmitting(false);
    }
  };

  const needsGuitarChoice =
    (mode === "zip" && zipHasGuitar) || (mode === "stems" && Boolean(stemFiles.guitar));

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
            <Link href="/upload" className="nav-link" aria-current="page">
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
          <h1>Upload song & charts</h1>
          <p>
            Upload separate OGG/MP3 stems or a ZIP from the stem separator tool.
            Add optional MIDI files to generate charts automatically (played at
            Easy, Normal, or Hard), or record charts afterward with the tap
            recorder.
          </p>
        </section>

        {errorMsg && (
          <div className="state-banner state-banner-error" role="alert">
            {errorMsg}
          </div>
        )}

        {!authChecked && (
          <div className="state-banner" role="status">
            Checking upload access...
          </div>
        )}

        {authChecked && serverlessReadOnly && (
          <section className="cal-panel" role="status">
            <h2>Uploads disabled on Vercel</h2>
            <p className="part-note">
              This deployment runs on read-only serverless hosting without
              persistent local disk or SQLite. You can still play the bundled
              demo song right away. To upload custom songs and save charts, run
              Gigbareng with Docker Compose on a VPS (see DEPLOY.md) or connect
              Postgres and object storage.
            </p>
            <div className="cal-actions">
              <Link href="/play?song=demo" className="btn btn-primary">
                Play Demo Song
              </Link>
              <Link href="/" className="btn btn-secondary">
                Back to Songs
              </Link>
            </div>
          </section>
        )}

        {authChecked && !serverlessReadOnly && !authenticated && (
          <form className="cal-panel" onSubmit={(e) => void handleUnlock(e)}>
            <h2>Unlock uploads</h2>
            <p className="part-note">
              {authConfigured
                ? "Enter the shared upload password to add songs, record charts, or view private uploads."
                : "UPLOAD_PASSWORD is not configured on this server. Set it in .env and restart the server."}
            </p>
            <div>
              <label htmlFor="upload-password" className="section-label">
                Upload password
              </label>
              <input
                id="upload-password"
                type="password"
                className="text-input"
                autoComplete="current-password"
                placeholder="Shared password"
                value={passwordInput}
                disabled={!authConfigured || authBusy}
                onChange={(e) => setPasswordInput(e.target.value)}
                required
              />
            </div>
            <div className="cal-actions">
              <button
                type="submit"
                className="btn btn-primary"
                disabled={!authConfigured || authBusy || !passwordInput}
              >
                {authBusy ? "Checking..." : "Unlock"}
              </button>
            </div>
          </form>
        )}

        {authChecked && !serverlessReadOnly && authenticated && (
          <>
            <div className="mp-status-bar mono">
              <span>Uploads unlocked (private song list visible)</span>
              <button
                type="button"
                className="offset-link lock-link-btn mono"
                onClick={() => void handleLock()}
              >
                Lock
              </button>
            </div>

        {uploadResult && (
          <div className="state-banner" role="status">
            <p>
              <strong>{uploadResult.song.title}</strong> uploaded with{" "}
              {uploadResult.song.parts.map((p) => PART_LABELS[p]).join(", ")}.
            </p>
            <div className="cal-actions">
              <Link
                href={`/play?song=${encodeURIComponent(uploadResult.song.id)}`}
                className="btn btn-primary"
              >
                Play Song
              </Link>
              <Link
                href={`/upload/${encodeURIComponent(uploadResult.song.id)}/record`}
                className="btn btn-secondary"
              >
                Open Tap Recorder
              </Link>
            </div>
            {uploadResult.missingChartParts.length > 0 && (
              <p className="part-note">
                No MIDI chart yet for:{" "}
                {uploadResult.missingChartParts
                  .map((p) => PART_LABELS[p])
                  .join(", ")}
                . Use the tap recorder to create them.
              </p>
            )}
          </div>
        )}

        <form className="cal-panel" onSubmit={(e) => void handleSubmit(e)}>
          <div className="mode-tabs" role="tablist" aria-label="Upload mode">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "stems"}
              className={`part-btn ${mode === "stems" ? "tab-active" : ""}`}
              onClick={() => setMode("stems")}
            >
              Individual stems
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "zip"}
              className={`part-btn ${mode === "zip" ? "tab-active" : ""}`}
              onClick={() => setMode("zip")}
            >
              Stem separator ZIP
            </button>
          </div>

          <div className="mp-entry-grid">
            <div>
              <label htmlFor="song-title" className="section-label">
                Song title
              </label>
              <input
                id="song-title"
                type="text"
                className="text-input"
                placeholder="Song title"
                maxLength={80}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
              />
            </div>
            <div>
              <label htmlFor="song-artist" className="section-label">
                Artist
              </label>
              <input
                id="song-artist"
                type="text"
                className="text-input"
                placeholder="Artist name"
                maxLength={80}
                value={artist}
                onChange={(e) => setArtist(e.target.value)}
              />
            </div>
          </div>

          {mode === "zip" ? (
            <div className="cal-panel">
              <label htmlFor="zip-input" className="section-label">
                Stem separator ZIP (max 80 MB)
              </label>
              <input
                id="zip-input"
                type="file"
                accept=".zip,application/zip"
                onChange={(e) => void handleZipChange(e.target.files?.[0] ?? null)}
              />
              {zipStemsFound.length > 0 && (
                <p className="part-note mono">
                  Stems detected: {zipStemsFound.join(", ")}
                </p>
              )}
            </div>
          ) : (
            <div className="cal-panel">
              <h2>Audio stems (OGG or MP3, max 25 MB each)</h2>
              <div className="bind-list">
                {ALL_PARTS.map((part) => (
                  <div key={part} className="upload-file-row">
                    <label htmlFor={`stem-${part}`} className="bind-name">
                      {PART_LABELS[part]}
                    </label>
                    <input
                      id={`stem-${part}`}
                      type="file"
                      accept=".ogg,.mp3,audio/ogg,audio/mpeg"
                      onChange={(e) =>
                        setStemFiles((prev) => ({
                          ...prev,
                          [part]: e.target.files?.[0] ?? undefined,
                        }))
                      }
                    />
                  </div>
                ))}
                <div className="upload-file-row">
                  <label htmlFor="stem-guitar" className="bind-name">
                    Single guitar stem (optional)
                  </label>
                  <input
                    id="stem-guitar"
                    type="file"
                    accept=".ogg,.mp3,audio/ogg,audio/mpeg"
                    onChange={(e) =>
                      setStemFiles((prev) => ({
                        ...prev,
                        guitar: e.target.files?.[0] ?? undefined,
                      }))
                    }
                  />
                </div>
                <div className="upload-file-row">
                  <label htmlFor="stem-backing" className="bind-name">
                    Backing track (optional)
                  </label>
                  <input
                    id="stem-backing"
                    type="file"
                    accept=".ogg,.mp3,audio/ogg,audio/mpeg"
                    onChange={(e) =>
                      setStemFiles((prev) => ({
                        ...prev,
                        backing: e.target.files?.[0] ?? undefined,
                      }))
                    }
                  />
                </div>
              </div>
            </div>
          )}

          {needsGuitarChoice && (
            <fieldset className="cal-panel guitar-fieldset">
              <legend className="section-label">
                Assign single guitar stem (choose one, never both)
              </legend>
              <div className="cal-actions">
                <label className="toggle-row">
                  <input
                    type="radio"
                    name="guitarAssignment"
                    value="lead"
                    checked={guitarAssignment === "lead"}
                    onChange={() => setGuitarAssignment("lead")}
                  />
                  <span>Lead</span>
                </label>
                <label className="toggle-row">
                  <input
                    type="radio"
                    name="guitarAssignment"
                    value="rhythm"
                    checked={guitarAssignment === "rhythm"}
                    onChange={() => setGuitarAssignment("rhythm")}
                  />
                  <span>Rhythm</span>
                </label>
              </div>
            </fieldset>
          )}

          <div className="cal-panel">
            <h2>Optional MIDI charts (.mid / .midi, max 2 MB)</h2>
            <p className="part-note">
              Leave blank for any part you want to chart manually with the tap
              recorder.
            </p>
            <div className="bind-list">
              {ALL_PARTS.map((part) => (
                <div key={part} className="upload-file-row">
                  <label htmlFor={`midi-${part}`} className="bind-name">
                    {PART_LABELS[part]} MIDI
                  </label>
                  <input
                    id={`midi-${part}`}
                    type="file"
                    accept=".mid,.midi,audio/midi"
                    onChange={(e) =>
                      setMidiFiles((prev) => ({
                        ...prev,
                        [part]: e.target.files?.[0] ?? undefined,
                      }))
                    }
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="cal-actions">
            <button
              type="submit"
              className="btn btn-primary"
              disabled={submitting}
            >
              {submitting ? "Uploading..." : "Upload Song"}
            </button>
          </div>
        </form>

        <section className="cal-panel" aria-labelledby="library-heading">
          <h2 id="library-heading">Private songs in this instance</h2>
          <div className="bind-list">
            {songs.map((s) => (
              <div key={s.id} className="bind-row">
                <span className="stem-name">
                  <strong>{s.title}</strong>
                  <span className="song-meta">{s.artist}</span>
                </span>
                <span className="offset-links">
                  <Link
                    href={`/play?song=${encodeURIComponent(s.id)}`}
                    className="offset-link"
                  >
                    Play
                  </Link>
                  {s.id !== "demo" && (
                    <Link
                      href={`/upload/${encodeURIComponent(s.id)}/record`}
                      className="offset-link"
                    >
                      Record chart
                    </Link>
                  )}
                </span>
              </div>
            ))}
          </div>
        </section>
          </>
        )}
      </main>
    </div>
  );
}
