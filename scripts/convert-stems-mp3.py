#!/usr/bin/env python3
"""Convert local song stems from OGG Vorbis to Safari/iOS-compatible compact MP3 stems."""

from __future__ import annotations

import argparse
import json
import sqlite3
import subprocess
import sys
from pathlib import Path

FFMPEG = "/Users/nabil/.gemini/antigravity/bin/ffmpeg"
FFPROBE = "/Users/nabil/.gemini/antigravity/bin/ffprobe"
STORAGE_SONGS = Path("storage/songs")
DB_PATH = Path("storage/bandroom.db")

MONO_STEMS = {"bass", "backing"}


def probe_duration(path: Path) -> float:
    out = subprocess.check_output(
        [
            FFPROBE,
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            str(path),
        ],
        text=True,
    ).strip()
    return float(out)


def encode_mp3(src: Path, dst: Path, duration_s: float, mono: bool) -> None:
    channels = "1" if mono else "2"
    bitrate = "64k" if mono else "96k"
    subprocess.run(
        [
            FFMPEG,
            "-y",
            "-loglevel",
            "error",
            "-i",
            str(src),
            "-t",
            f"{duration_s:.6f}",
            "-ar",
            "44100",
            "-ac",
            channels,
            "-c:a",
            "libmp3lame",
            "-b:a",
            bitrate,
            str(dst),
        ],
        check=True,
    )


def convert_song(song_dir: Path) -> tuple[int, int]:
    meta_path = song_dir / "song.json"
    stems_dir = song_dir / "stems"
    if not meta_path.is_file() or not stems_dir.is_dir():
        raise FileNotFoundError(f"Missing song.json or stems/ in {song_dir}")

    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    duration_s = float(meta["durationMs"]) / 1000.0
    stem_files: dict[str, str] = dict(meta.get("stemFiles", {}))

    targets: list[tuple[str, str, Path]] = []
    for part in meta.get("parts", []):
        fname = stem_files.get(part) or f"{part}.ogg"
        targets.append(("part:" + part, part, stems_dir / fname))
    if meta.get("hasBacking") and meta.get("backingFile"):
        targets.append(("backing", "backing", stems_dir / meta["backingFile"]))
    if meta.get("hasVocals") and meta.get("vocalsFile"):
        targets.append(("vocals", "vocals", stems_dir / meta["vocalsFile"]))

    before_bytes = sum(p.stat().st_size for _, _, p in targets if p.exists())
    after_bytes = 0
    old_to_remove: list[Path] = []
    durations: list[float] = []

    for kind, key, src in targets:
        if not src.exists():
            print(f"  warning: missing stem {src}", file=sys.stderr)
            continue
        dst = stems_dir / f"{src.stem}.mp3"
        if src != dst:
            encode_mp3(src, dst, duration_s, mono=(key in MONO_STEMS))
            old_to_remove.append(src)
        elif src.suffix.lower() == ".mp3":
            pass

        after_bytes += dst.stat().st_size
        durations.append(probe_duration(dst))

        if kind.startswith("part:"):
            stem_files[key] = dst.name
        elif kind == "backing":
            meta["backingFile"] = dst.name
        elif kind == "vocals":
            meta["vocalsFile"] = dst.name

    if durations:
        drift_ms = (max(durations) - min(durations)) * 1000.0
        if drift_ms > 50.0:
            raise RuntimeError(
                f"{meta['title']}: stem duration drift {drift_ms:.1f} ms exceeds 50 ms!"
            )

    for old_path in old_to_remove:
        if old_path.exists():
            old_path.unlink()

    meta["stemFiles"] = stem_files
    meta_path.write_text(json.dumps(meta, indent=2), encoding="utf-8")

    if DB_PATH.is_file():
        con = sqlite3.connect(DB_PATH)
        con.execute(
            "UPDATE Song SET stemFiles = ?, backingFile = ? WHERE id = ?",
            (json.dumps(stem_files), meta.get("backingFile"), meta["id"]),
        )
        con.commit()
        con.close()

    before_mb = before_bytes / (1024 * 1024)
    after_mb = after_bytes / (1024 * 1024)
    mean_dur = sum(durations) / len(durations) if durations else 0.0
    print(
        f"{meta['title']} ({meta['id']}): {before_mb:.1f} MB -> {after_mb:.1f} MB "
        f"(saved {before_mb - after_mb:.1f} MB) | {len(durations)} MP3 stems @ {mean_dur:.3f}s"
    )
    return before_bytes, after_bytes


def main() -> int:
    parser = argparse.ArgumentParser(description="Convert OGG stems in storage/songs to compact MP3.")
    parser.add_argument("song_dirs", nargs="*", type=Path, help="Specific storage/songs/<id> folders")
    parser.add_argument("--all", action="store_true", help="Convert every song folder in storage/songs")
    args = parser.parse_args()

    dirs: list[Path] = []
    if args.all and STORAGE_SONGS.is_dir():
        dirs = sorted(p for p in STORAGE_SONGS.iterdir() if (p / "song.json").is_file())
    elif args.song_dirs:
        dirs = [p.resolve() for p in args.song_dirs]
    else:
        parser.print_help()
        return 1

    total_before = 0
    total_after = 0
    for d in dirs:
        b, a = convert_song(d)
        total_before += b
        total_after += a

    print(
        f"\nTotal across {len(dirs)} songs: {total_before / (1024 * 1024):.1f} MB -> "
        f"{total_after / (1024 * 1024):.1f} MB"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
