#!/usr/bin/env python3
"""Separate an MP3 into 6 OGG Vorbis stems using Demucs htdemucs_6s."""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path
from typing import Iterable

MODEL_NAME = "htdemucs_6s"
STEM_NAMES = ("drums", "bass", "guitar", "piano", "vocals", "other")
SAMPLE_RATE = 44100


class SeparatorError(RuntimeError):
    """User-facing failure raised for missing tools, bad input, or Demucs errors."""


def find_binary(name: str) -> str:
    path = shutil.which(name)
    if path:
        return path
    fallback = Path.home() / ".gemini" / "antigravity" / "bin" / name
    if fallback.is_file() and os.access(fallback, os.X_OK):
        return str(fallback)
    raise SeparatorError(
        f"Missing required tool '{name}'. Install FFmpeg and ensure '{name}' is on PATH."
    )


def is_mp3_magic(header: bytes) -> bool:
    if len(header) < 3:
        return False
    if header[:3] == b"ID3":
        return True
    return header[0] == 0xFF and (header[1] & 0xE0) == 0xE0


def validate_input_mp3(input_path: Path) -> None:
    if not input_path.exists() or not input_path.is_file():
        raise SeparatorError(f"Input file not found: {input_path}")
    if input_path.suffix.lower() != ".mp3":
        raise SeparatorError(
            f"Unsupported format '{input_path.suffix or '(none)'}'. Only .mp3 files are accepted."
        )
    if input_path.stat().st_size == 0:
        raise SeparatorError(f"Input file is empty: {input_path}")
    with input_path.open("rb") as f:
        header = f.read(16)
    if not is_mp3_magic(header):
        raise SeparatorError("Input file does not have a valid MP3 header.")


def probe_duration_seconds(audio_path: Path, ffprobe_bin: str) -> float:
    proc = subprocess.run(
        [
            ffprobe_bin,
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            str(audio_path),
        ],
        capture_output=True,
        text=True,
    )
    if proc.returncode != 0:
        raise SeparatorError(
            f"Could not read audio duration for {audio_path.name}: {proc.stderr.strip()}"
        )
    try:
        duration = float(proc.stdout.strip())
    except ValueError as exc:
        raise SeparatorError(f"Invalid duration reported for {audio_path.name}.") from exc
    if duration <= 0:
        raise SeparatorError(f"Audio duration must be positive for {audio_path.name}.")
    return duration


def detect_device() -> str:
    """Prefer CUDA, then Apple Silicon MPS, otherwise CPU."""
    try:
        import torch  # type: ignore

        if torch.cuda.is_available():
            return "cuda"
        if getattr(torch.backends, "mps", None) and torch.backends.mps.is_available():
            return "mps"
    except ImportError:
        pass
    return "cpu"


def run_demucs(input_mp3: Path, temp_dir: Path, device: str) -> Path:
    try:
        import demucs  # type: ignore  # noqa: F401
    except ImportError as exc:
        raise SeparatorError(
            "Demucs is not installed. Create a Python 3.12 virtualenv and run: "
            "pip install -r stem-separator/requirements.txt"
        ) from exc

    cmd = [
        sys.executable,
        "-m",
        "demucs.separate",
        "-n",
        MODEL_NAME,
        "-d",
        device,
        "-o",
        str(temp_dir),
        str(input_mp3),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        detail = (proc.stderr or proc.stdout).strip().splitlines()[-8:]
        raise SeparatorError(
            "Demucs separation failed: " + (" | ".join(detail) if detail else "unknown error")
        )

    stem_dir = temp_dir / MODEL_NAME / input_mp3.stem
    if not stem_dir.is_dir():
        raise SeparatorError(f"Expected Demucs output directory was not created: {stem_dir}")
    return stem_dir


def encode_stems_to_ogg(
    source_stems: dict[str, Path],
    out_dir: Path,
    target_duration_s: float,
    ffmpeg_bin: str,
    ffprobe_bin: str,
) -> list[dict[str, str]]:
    """Convert all stems to OGG Vorbis with identical start time and duration."""
    out_dir.mkdir(parents=True, exist_ok=True)
    manifest_stems: list[dict[str, str]] = []
    duration_arg = f"{target_duration_s:.6f}"

    for stem_name in STEM_NAMES:
        src = source_stems.get(stem_name)
        if src is None or not src.is_file():
            raise SeparatorError(f"Missing expected stem '{stem_name}' in separator output.")
        dest_name = f"{stem_name}.ogg"
        dest_path = out_dir / dest_name
        proc = subprocess.run(
            [
                ffmpeg_bin,
                "-y",
                "-loglevel",
                "error",
                "-i",
                str(src),
                "-af",
                "apad",
                "-t",
                duration_arg,
                "-ar",
                str(SAMPLE_RATE),
                "-ac",
                "2",
                "-c:a",
                "libvorbis",
                "-q:a",
                "4",
                str(dest_path),
            ],
            capture_output=True,
            text=True,
        )
        if proc.returncode != 0:
            raise SeparatorError(
                f"FFmpeg failed encoding {dest_name}: {proc.stderr.strip()}"
            )
        encoded_dur = probe_duration_seconds(dest_path, ffprobe_bin)
        if abs(encoded_dur - target_duration_s) > 0.15:
            raise SeparatorError(
                f"Stem {dest_name} duration ({encoded_dur:.3f}s) drifted from "
                f"target ({target_duration_s:.3f}s)."
            )
        manifest_stems.append({"name": stem_name, "file": dest_name})

    return manifest_stems


def write_song_manifest(
    out_dir: Path,
    title: str,
    duration_s: float,
    stems: list[dict[str, str]],
) -> dict[str, object]:
    safe_title = re.sub(r"\s+", " ", title).strip() or "Untitled Song"
    manifest: dict[str, object] = {
        "title": safe_title,
        "duration": round(duration_s, 3),
        "model": MODEL_NAME,
        "stems": stems,
    }
    manifest_path = out_dir / "song.json"
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return manifest


def build_export_zip(song_dir: Path, zip_path: Path, stem_files: Iterable[str]) -> Path:
    zip_path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_STORED) as zf:
        manifest = song_dir / "song.json"
        if not manifest.is_file():
            raise SeparatorError("Cannot build ZIP: song.json is missing.")
        zf.write(manifest, arcname="song.json")
        for filename in stem_files:
            stem_path = song_dir / filename
            if not stem_path.is_file():
                raise SeparatorError(f"Cannot build ZIP: missing stem file {filename}.")
            zf.write(stem_path, arcname=filename)
    return zip_path


def separate_mp3(
    input_mp3: Path,
    out_dir: Path,
    title: str | None = None,
    on_stage: callable | None = None,
) -> dict[str, object]:
    validate_input_mp3(input_mp3)
    ffmpeg_bin = find_binary("ffmpeg")
    ffprobe_bin = find_binary("ffprobe")
    device = detect_device()

    if on_stage:
        on_stage(f"Running {MODEL_NAME} on {device.upper()}")

    with tempfile.TemporaryDirectory(prefix="demucs-") as tmp:
        demucs_out = run_demucs(input_mp3, Path(tmp), device)
        source_stems: dict[str, Path] = {}
        max_duration = 0.0
        for name in STEM_NAMES:
            wav_path = demucs_out / f"{name}.wav"
            if not wav_path.is_file():
                raise SeparatorError(f"Demucs did not output {wav_path.name}.")
            source_stems[name] = wav_path
            max_duration = max(max_duration, probe_duration_seconds(wav_path, ffprobe_bin))

        if on_stage:
            on_stage("Encoding stems to OGG Vorbis")

        stems = encode_stems_to_ogg(
            source_stems=source_stems,
            out_dir=out_dir,
            target_duration_s=max_duration,
            ffmpeg_bin=ffmpeg_bin,
            ffprobe_bin=ffprobe_bin,
        )

    song_title = title if title else input_mp3.stem.replace("_", " ").replace("-", " ")
    manifest = write_song_manifest(out_dir, song_title, max_duration, stems)
    return manifest


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Split an MP3 into 6 synchronized OGG Vorbis stems using Demucs htdemucs_6s."
    )
    parser.add_argument("input_mp3", type=Path, help="Path to the input .mp3 file")
    parser.add_argument("--out", required=True, type=Path, help="Output directory")
    parser.add_argument("--title", default=None, help="Optional song title for song.json")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    try:
        manifest = separate_mp3(
            args.input_mp3,
            args.out,
            title=args.title,
            on_stage=lambda msg: print(f"[separate] {msg}", flush=True),
        )
        print(
            f"[separate] Done: {manifest['title']} ({manifest['duration']}s) -> {args.out}",
            flush=True,
        )
        return 0
    except SeparatorError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
