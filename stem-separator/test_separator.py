#!/usr/bin/env python3
"""Unit and real-FFmpeg integration tests for stem-separator."""

from __future__ import annotations

import json
import math
import struct
import subprocess
import tempfile
import unittest
import wave
import zipfile
from pathlib import Path

from separate import (
    STEM_NAMES,
    SeparatorError,
    build_export_zip,
    encode_stems_to_ogg,
    find_binary,
    is_mp3_magic,
    probe_duration_seconds,
    validate_input_mp3,
    write_song_manifest,
)
from server import JobManager


def make_wav(path: Path, duration_s: float, freq: float = 440.0, sample_rate: int = 44100) -> None:
    count = int(duration_s * sample_rate)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        frames = bytearray()
        for i in range(count):
            v = int(math.sin(2.0 * math.pi * freq * (i / sample_rate)) * 12000)
            frames += struct.pack("<h", v)
        wf.writeframes(frames)


class StemSeparatorTests(unittest.TestCase):
    def test_validate_input_mp3_errors(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            with self.assertRaises(SeparatorError):
                validate_input_mp3(root / "missing.mp3")

            wav = root / "song.wav"
            wav.write_bytes(b"RIFF\x00\x00\x00\x00WAVE")
            with self.assertRaises(SeparatorError):
                validate_input_mp3(wav)

            fake_mp3 = root / "fake.mp3"
            fake_mp3.write_bytes(b"\x89PNG\r\n\x1a\n")
            with self.assertRaises(SeparatorError):
                validate_input_mp3(fake_mp3)

            self.assertTrue(is_mp3_magic(b"ID3\x03\x00"))
            self.assertTrue(is_mp3_magic(b"\xff\xfb\x90\x64"))
            self.assertFalse(is_mp3_magic(b"OggS"))

    def test_encode_manifest_and_zip_with_real_ffmpeg(self) -> None:
        ffmpeg = find_binary("ffmpeg")
        ffprobe = find_binary("ffprobe")
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            src_dir = root / "wavs"
            out_dir = root / "out"
            src_dir.mkdir()
            source_stems: dict[str, Path] = {}
            for idx, name in enumerate(STEM_NAMES):
                # Deliberately make one stem shorter to verify apad matches target duration.
                dur = 1.2 if name == "piano" else 1.5
                wav = src_dir / f"{name}.wav"
                make_wav(wav, dur, freq=220.0 + idx * 55.0)
                source_stems[name] = wav

            stems = encode_stems_to_ogg(source_stems, out_dir, 1.5, ffmpeg, ffprobe)
            self.assertEqual(len(stems), 6)
            for item in stems:
                ogg = out_dir / item["file"]
                self.assertTrue(ogg.is_file())
                dur = probe_duration_seconds(ogg, ffprobe)
                self.assertAlmostEqual(dur, 1.5, delta=0.1)

            manifest = write_song_manifest(out_dir, "Test  Track", 1.5, stems)
            self.assertEqual(manifest["title"], "Test Track")
            self.assertEqual(manifest["model"], "htdemucs_6s")
            loaded = json.loads((out_dir / "song.json").read_text(encoding="utf-8"))
            self.assertEqual(len(loaded["stems"]), 6)

            zip_path = build_export_zip(
                out_dir, root / "export.zip", [item["file"] for item in stems]
            )
            with zipfile.ZipFile(zip_path, "r") as zf:
                names = set(zf.namelist())
                self.assertIn("song.json", names)
                for name in STEM_NAMES:
                    self.assertIn(f"{name}.ogg", names)

    def test_job_manager_validation_and_safe_paths(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            mgr = JobManager(Path(tmp))
            with self.assertRaises(SeparatorError):
                mgr.create_job("Bad", b"not-mp3", "../../evil.mp3")
            with self.assertRaises(SeparatorError):
                mgr.create_job("WrongExt", b"ID3\x03\x00\x00", "track.wav")
            self.assertIsNone(mgr.get_job("../escape"))
            self.assertIsNone(mgr.get_stem_path("0123456789abcdef", "../secret.ogg"))

    def test_cli_reports_clean_error_on_missing_file(self) -> None:
        proc = subprocess.run(
            ["python3", "separate.py", "does-not-exist.mp3", "--out", "/tmp/x"],
            cwd=Path(__file__).resolve().parent,
            capture_output=True,
            text=True,
        )
        self.assertEqual(proc.returncode, 1)
        self.assertIn("Input file not found", proc.stderr)


if __name__ == "__main__":
    unittest.main()
