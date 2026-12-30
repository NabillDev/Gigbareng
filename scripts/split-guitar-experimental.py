#!/usr/bin/env python3
"""
Experimental complementary cosine-crossover split of a single guitar stem
into rhythm (low-mid chord body) and lead (upper-mid/high presence & solo).

Because rhythm_gain(f) + lead_gain(f) == 1.0 with zero phase shift,
playing both stems together reconstructs the original guitar transparently.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import tempfile
import wave
from pathlib import Path

import numpy as np

FFMPEG = "/Users/nabil/.gemini/antigravity/bin/ffmpeg"
SAMPLE_RATE = 44100


def decode_stereo_f32(path: Path) -> np.ndarray:
    proc = subprocess.run(
        [
            FFMPEG,
            "-loglevel",
            "error",
            "-i",
            str(path),
            "-ac",
            "2",
            "-ar",
            str(SAMPLE_RATE),
            "-f",
            "f32le",
            "-",
        ],
        capture_output=True,
        check=True,
    )
    return np.frombuffer(proc.stdout, dtype=np.float32).reshape(-1, 2)


def encode_stereo_ogg(samples: np.ndarray, out_path: Path, target_duration_s: float) -> None:
    clipped = np.clip(samples, -0.99, 0.99)
    pcm16 = (clipped * 32767.0).astype("<i2")
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
        wav_path = Path(tmp.name)
    try:
        with wave.open(str(wav_path), "wb") as wf:
            wf.setnchannels(2)
            wf.setsampwidth(2)
            wf.setframerate(SAMPLE_RATE)
            wf.writeframes(pcm16.tobytes())
        subprocess.run(
            [
                FFMPEG,
                "-y",
                "-loglevel",
                "error",
                "-i",
                str(wav_path),
                "-t",
                f"{target_duration_s:.6f}",
                "-ar",
                str(SAMPLE_RATE),
                "-ac",
                "2",
                "-c:a",
                "libvorbis",
                "-q:a",
                "4",
                str(out_path),
            ],
            check=True,
        )
    finally:
        if wav_path.exists():
            wav_path.unlink()


def split_complementary(
    stereo: np.ndarray,
    low_hz: float = 650.0,
    high_hz: float = 1350.0,
) -> tuple[np.ndarray, np.ndarray]:
    """Split stereo audio with a smooth zero-phase cosine crossover."""
    n = stereo.shape[0]
    freqs = np.fft.rfftfreq(n, d=1.0 / SAMPLE_RATE)

    # Smooth cosine transition from 1 -> 0 across [low_hz, high_hz]
    rhythm_mask = np.ones_like(freqs, dtype=np.float32)
    trans = (freqs > low_hz) & (freqs < high_hz)
    t = (freqs[trans] - low_hz) / (high_hz - low_hz)
    rhythm_mask[trans] = 0.5 * (1.0 + np.cos(np.pi * t))
    rhythm_mask[freqs >= high_hz] = 0.0
    lead_mask = 1.0 - rhythm_mask

    rhythm = np.empty_like(stereo)
    lead = np.empty_like(stereo)
    for ch in range(2):
        spec = np.fft.rfft(stereo[:, ch].astype(np.float64))
        rhythm[:, ch] = np.fft.irfft(spec * rhythm_mask, n=n).astype(np.float32)
        lead[:, ch] = np.fft.irfft(spec * lead_mask, n=n).astype(np.float32)

    return rhythm, lead


def main() -> int:
    parser = argparse.ArgumentParser(description="Split a guitar stem into rhythm + lead.")
    parser.add_argument("source_guitar", type=Path, help="Original unsplit guitar.ogg")
    parser.add_argument("song_dir", type=Path, help="BandRoom storage/songs/<id> directory")
    parser.add_argument("--low", type=float, default=650.0, help="Crossover start Hz")
    parser.add_argument("--high", type=float, default=1350.0, help="Crossover end Hz")
    args = parser.parse_args()

    meta_path = args.song_dir / "song.json"
    if not meta_path.is_file() or not args.source_guitar.is_file():
        print("Missing source_guitar or song.json", file=sys.stderr)
        return 1

    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    duration_s = float(meta["durationMs"]) / 1000.0
    stems_dir = args.song_dir / "stems"

    print(f"Decoding {args.source_guitar.name}...")
    stereo = decode_stereo_f32(args.source_guitar)
    print(f"Applying zero-phase crossover ({args.low:.0f} Hz -> {args.high:.0f} Hz)...")
    rhythm, lead = split_complementary(stereo, low_hz=args.low, high_hz=args.high)

    # Sanity check transparent reconstruction
    recon_err = float(np.max(np.abs((rhythm + lead) - stereo)))
    r_rms = float(np.sqrt(np.mean(rhythm * rhythm)))
    l_rms = float(np.sqrt(np.mean(lead * lead)))
    print(f"Reconstruction max err: {recon_err:.6f} | rhythm_rms={r_rms:.4f} lead_rms={l_rms:.4f}")

    encode_stereo_ogg(rhythm, stems_dir / "rhythm.ogg", duration_s)
    encode_stereo_ogg(lead, stems_dir / "lead.ogg", duration_s)

    order = ["drums", "bass", "rhythm", "keys", "lead"]
    parts = [p for p in order if p in meta["parts"] or p in ("rhythm", "lead")]
    meta["parts"] = parts
    meta["stemFiles"]["rhythm"] = "rhythm.ogg"
    meta["stemFiles"]["lead"] = "lead.ogg"
    meta_path.write_text(json.dumps(meta, indent=2), encoding="utf-8")
    print(f"Updated {meta_path} with parts={parts}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
