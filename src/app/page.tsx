"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  getSongBestEntry,
  loadPersonalBests,
  type PersonalBestMap,
} from "@/lib/personalBest";
import { fetchSongCatalog } from "@/lib/songLoader";
import { PART_LABELS, type SongMeta } from "@/lib/types";

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export default function HomePage() {
  const router = useRouter();
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [songs, setSongs] = useState<SongMeta[]>([]);
  const [vocalsBySong, setVocalsBySong] = useState<Record<string, boolean>>({});
  const [personalBests, setPersonalBests] = useState<PersonalBestMap>({});
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [privateLocked, setPrivateLocked] = useState(false);
  const [remoteOffline, setRemoteOffline] = useState(false);

  const fetchSongs = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await fetchSongCatalog();
      setSongs(data.songs.filter((s) => s.id !== "demo"));
      setPrivateLocked(data.privateListingLocked);
      setRemoteOffline(data.remoteConfigured && !data.remoteReachable);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to load song library.");
    } finally {
      setLoading(false);
    }
  }, []);

  // Preserve old /?song=<id> links by redirecting directly to /play?song=<id>.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const songParam = params.get("song");
    if (songParam) {
      router.replace(`/play?song=${encodeURIComponent(songParam)}`);
      return;
    }
    setPersonalBests(loadPersonalBests());
    void fetchSongs();
  }, [fetchSongs, router]);

  // Press "/" to focus the search box quickly.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT")
      ) {
        return;
      }
      event.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const filteredSongs = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return songs;
    return songs.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.artist.toLowerCase().includes(q) ||
        s.parts.some((p) => PART_LABELS[p].toLowerCase().includes(q)),
    );
  }, [songs, query]);

  return (
    <div className="shell">
      <header className="topbar">
        <div className="topbar-inner">
          <Link href="/" className="brand">
            <span className="brand-mark" aria-hidden="true" />
            <span>Gigbareng</span>
          </Link>
          <nav className="nav" aria-label="Main navigation">
            <Link href="/" className="nav-link" aria-current="page">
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

      <main className="home-main">
        <section className="home-head">
          <h1>Choose a song</h1>
          <p>
            Search by title, artist, or instrument. While playing, press{" "}
            <kbd className="kbd mono">Esc</kbd> anytime to pause or return here.
          </p>
        </section>

        <section className="home-search-bar" aria-label="Search songs">
          <label htmlFor="song-search-input" className="sr-only">
            Search songs by title, artist, or instrument
          </label>
          <input
            ref={searchInputRef}
            id="song-search-input"
            type="search"
            className="text-input search-input"
            placeholder="Search songs or artists (press /)"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && query) {
                setQuery("");
              }
            }}
          />
          {query && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                setQuery("");
                searchInputRef.current?.focus();
              }}
            >
              Clear
            </button>
          )}
        </section>

        <div className="home-meta-row mono tabular">
          <span>
            {loading
              ? "Loading library..."
              : `${filteredSongs.length} of ${songs.length} ${songs.length === 1 ? "song" : "songs"}`}
          </span>
          {privateLocked && (
            <Link href="/upload" className="offset-link">
              Unlock private uploads
            </Link>
          )}
        </div>

        {errorMsg && (
          <div className="state-banner state-banner-error" role="alert">
            <p>{errorMsg}</p>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void fetchSongs()}
            >
              Retry
            </button>
          </div>
        )}

        {!loading && !errorMsg && filteredSongs.length === 0 && (
          <div className="state-banner home-empty" role="status">
            <p>
              {query
                ? `No songs match "${query}".`
                : remoteOffline
                  ? "Song server is offline. Start npm run host:online on the host machine, then retry."
                  : "No songs found in this library yet."}
            </p>
            <div className="cal-actions">
              {query ? (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setQuery("")}
                >
                  Clear Search
                </button>
              ) : remoteOffline ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void fetchSongs()}
                >
                  Retry
                </button>
              ) : (
                <Link href="/upload" className="btn btn-primary">
                  Upload a Song
                </Link>
              )}
            </div>
          </div>
        )}

        {!loading && !errorMsg && filteredSongs.length > 0 && (
          <div className="song-catalog" role="list" aria-label="Available songs">
            {filteredSongs.map((song) => {
              const vocalsOn = vocalsBySong[song.id] ?? true;
              const best = getSongBestEntry(personalBests, song.id);
              const playHref = song.hasVocals
                ? `/play?song=${encodeURIComponent(song.id)}&vocals=${vocalsOn ? "1" : "0"}`
                : `/play?song=${encodeURIComponent(song.id)}`;
              return (
                <article key={song.id} className="song-card" role="listitem">
                  <div className="song-card-info">
                    <h2 className="song-card-title">{song.title}</h2>
                    <p className="song-card-artist">{song.artist}</p>
                    <div className="song-card-details mono tabular">
                      <span>{formatDuration(song.durationMs)}</span>
                      {song.bpm ? <span>{Math.round(song.bpm)} BPM</span> : null}
                      <span>{song.parts.map((p) => PART_LABELS[p]).join(" / ")}</span>
                    </div>
                    {best && (
                      <div
                        className="song-card-best mono tabular"
                        aria-label={`Personal best tier ${best.entry.tier}`}
                      >
                        <span className={`tier-badge tier-badge-sm tier-${best.entry.tier}`}>
                          {best.entry.tier}
                        </span>
                        <span>
                          Best: {best.entry.score.toLocaleString()} pts ({best.entry.accuracy.toFixed(1)}%) on {PART_LABELS[best.part]}
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="song-card-actions">
                    {song.hasVocals && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-compact"
                        aria-pressed={vocalsOn}
                        onClick={() =>
                          setVocalsBySong((prev) => ({
                            ...prev,
                            [song.id]: !vocalsOn,
                          }))
                        }
                      >
                        {vocalsOn ? "Vocals: On" : "Vocals: Off"}
                      </button>
                    )}
                    <Link href={playHref} className="btn btn-primary song-card-play">
                      Play
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
