#!/usr/bin/env python3
"""Generate deterministic demo song stems (OGG Vorbis) and matching charts."""

import json
import math
import os
import random
import struct
import subprocess
import tempfile
import wave

SAMPLE_RATE = 44100
BPM = 120
BEAT_MS = 60000 / BPM  # 500 ms per beat
TOTAL_BEATS = 96  # 48 seconds = 24 bars of 4/4
DURATION_MS = int(TOTAL_BEATS * BEAT_MS)
NUM_SAMPLES = int(SAMPLE_RATE * DURATION_MS / 1000)
FFMPEG = "/Users/nabil/.gemini/antigravity/bin/ffmpeg"
OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(__file__)), "public", "songs", "demo")

# Warm indie-rock progression in A minor / C major: Am - F - C - G (4 bars per cycle)
CHORDS = [
    [220.00, 261.63, 329.63],  # Am
    [174.61, 220.00, 261.63],  # F
    [130.81, 164.81, 196.00],  # C
    [196.00, 246.94, 293.66],  # G
]
BASS_ROOTS = [110.00, 87.31, 130.81, 98.00]
LEAD_SCALE = [220.00, 261.63, 293.66, 329.63, 392.00, 440.00, 523.25]


def clamp(v: float) -> float:
    return max(-0.98, min(0.98, v))


def add_tone(buf: list[float], start_s: float, dur_s: float, freq: float, amp: float, timbre: str):
    start_i = max(0, int(start_s * SAMPLE_RATE))
    end_i = min(NUM_SAMPLES, int((start_s + dur_s) * SAMPLE_RATE))
    if end_i <= start_i:
        return
    length = end_i - start_i
    attack = min(int(0.008 * SAMPLE_RATE), max(1, length // 6))
    release = min(int(0.04 * SAMPLE_RATE), max(1, length // 3))

    for idx in range(length):
        t = idx / SAMPLE_RATE
        phase = 2.0 * math.pi * freq * t
        if timbre == "bass":
            sample = 0.72 * math.sin(phase) + 0.22 * math.sin(2.0 * phase) + 0.06 * math.sin(3.0 * phase)
            env = math.exp(-3.2 * t)
        elif timbre == "keys":
            sample = 0.65 * math.sin(phase) + 0.25 * math.sin(2.0 * phase) * math.exp(-4.0 * t) + 0.1 * math.sin(3.0 * phase) * math.exp(-6.0 * t)
            env = math.exp(-1.4 * t)
        elif timbre == "rhythm":
            # Soft guitar-like pluck using limited harmonics
            sample = (
                0.50 * math.sin(phase)
                + 0.28 * math.sin(2.0 * phase)
                + 0.14 * math.sin(3.0 * phase)
                + 0.08 * math.sin(4.0 * phase)
            )
            env = math.exp(-6.0 * t)
        else:  # lead
            sample = (
                0.58 * math.sin(phase)
                + 0.26 * math.sin(2.0 * phase)
                + 0.16 * math.sin(3.0 * phase) * math.exp(-2.5 * t)
            )
            # Light vibrato on longer notes
            if dur_s > 0.45:
                vib = 0.004 * math.sin(2.0 * math.pi * 5.2 * t)
                sample = 0.60 * math.sin(phase * (1.0 + vib)) + 0.26 * math.sin(2.0 * phase) + 0.14 * math.sin(3.0 * phase)
            env = math.exp(-2.2 * t)

        if idx < attack:
            env *= idx / attack
        elif idx > length - release:
            env *= (length - idx) / release

        buf[start_i + idx] += sample * amp * env


def add_drum_kick(buf: list[float], start_s: float, amp: float):
    start_i = int(start_s * SAMPLE_RATE)
    length = int(0.18 * SAMPLE_RATE)
    phase = 0.0
    for idx in range(length):
        pos = start_i + idx
        if pos >= NUM_SAMPLES:
            break
        t = idx / SAMPLE_RATE
        freq = 145.0 * math.exp(-26.0 * t) + 48.0
        phase += 2.0 * math.pi * freq / SAMPLE_RATE
        env = math.exp(-16.0 * t)
        buf[pos] += math.sin(phase) * env * amp


def add_drum_snare(buf: list[float], start_s: float, amp: float, rng: random.Random):
    start_i = int(start_s * SAMPLE_RATE)
    length = int(0.14 * SAMPLE_RATE)
    for idx in range(length):
        pos = start_i + idx
        if pos >= NUM_SAMPLES:
            break
        t = idx / SAMPLE_RATE
        body = math.sin(2.0 * math.pi * 190.0 * t) * math.exp(-28.0 * t)
        noise = (rng.random() * 2.0 - 1.0) * math.exp(-22.0 * t)
        buf[pos] += (0.42 * body + 0.58 * noise) * amp


def add_drum_hat(buf: list[float], start_s: float, amp: float, rng: random.Random, decay: float = 55.0):
    start_i = int(start_s * SAMPLE_RATE)
    length = int(0.08 * SAMPLE_RATE)
    prev = 0.0
    for idx in range(length):
        pos = start_i + idx
        if pos >= NUM_SAMPLES:
            break
        t = idx / SAMPLE_RATE
        n = rng.random() * 2.0 - 1.0
        hp = n - prev  # crude high-pass for crisp hat
        prev = n
        buf[pos] += hp * math.exp(-decay * t) * amp


def add_drum_tom(buf: list[float], start_s: float, amp: float, base_freq: float = 135.0):
    start_i = int(start_s * SAMPLE_RATE)
    length = int(0.24 * SAMPLE_RATE)
    phase = 0.0
    for idx in range(length):
        pos = start_i + idx
        if pos >= NUM_SAMPLES:
            break
        t = idx / SAMPLE_RATE
        freq = base_freq * (1.0 + 0.45 * math.exp(-18.0 * t))
        phase += 2.0 * math.pi * freq / SAMPLE_RATE
        buf[pos] += math.sin(phase) * math.exp(-11.0 * t) * amp


def add_drum_cymbal(buf: list[float], start_s: float, amp: float, rng: random.Random):
    start_i = int(start_s * SAMPLE_RATE)
    length = int(0.55 * SAMPLE_RATE)
    prev = 0.0
    for idx in range(length):
        pos = start_i + idx
        if pos >= NUM_SAMPLES:
            break
        t = idx / SAMPLE_RATE
        n = rng.random() * 2.0 - 1.0
        hp = n - 0.85 * prev
        prev = n
        shimmer = 0.7 + 0.3 * math.sin(2.0 * math.pi * 620.0 * t)
        buf[pos] += hp * shimmer * math.exp(-5.2 * t) * amp


def write_ogg(samples: list[float], path: str):
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
        wav_path = tmp.name
    try:
        with wave.open(wav_path, "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(SAMPLE_RATE)
            frames = bytearray()
            for s in samples:
                frames += struct.pack("<h", int(clamp(s) * 32767.0))
            wf.writeframes(frames)

        subprocess.run(
            [
                FFMPEG,
                "-y",
                "-loglevel",
                "error",
                "-i",
                wav_path,
                "-c:a",
                "libvorbis",
                "-q:a",
                "4",
                path,
            ],
            check=True,
        )
    finally:
        if os.path.exists(wav_path):
            os.remove(wav_path)


def main():
    os.makedirs(os.path.join(OUT_DIR, "stems"), exist_ok=True)
    os.makedirs(os.path.join(OUT_DIR, "charts"), exist_ok=True)

    rng = random.Random(42)
    drums = [0.0] * NUM_SAMPLES
    bass = [0.0] * NUM_SAMPLES
    rhythm = [0.0] * NUM_SAMPLES
    keys = [0.0] * NUM_SAMPLES
    lead = [0.0] * NUM_SAMPLES

    charts: dict[str, list[dict[str, int]]] = {
        "drums": [],
        "bass": [],
        "rhythm": [],
        "keys": [],
        "lead": [],
    }

    # Build 24 bars (bars 0-1 count-in / intro, 2-21 main groove, 22-23 outro)
    for bar in range(24):
        chord_idx = bar % 4
        chord = CHORDS[chord_idx]
        root = BASS_ROOTS[chord_idx]
        bar_ms = bar * 4 * BEAT_MS

        # Drums: steady four-on-the-floor rock groove with tom fills and phrase crashes
        if bar in (2, 6, 10, 14, 18, 22):
            add_drum_cymbal(drums, bar_ms / 1000.0, 0.36, rng)
            charts["drums"].append({"timeMs": int(bar_ms), "lane": 4, "durationMs": 0})

        for step in range(8):
            t_ms = bar_ms + step * (BEAT_MS / 2)
            t_s = t_ms / 1000.0
            add_drum_hat(drums, t_s, 0.20 if step % 2 == 0 else 0.12, rng, decay=42.0 if step == 6 and bar % 2 == 1 else 65.0)
            if step in (0, 4) or (step == 5 and bar % 2 == 1):
                add_drum_kick(drums, t_s, 0.72)
                if bar >= 1:
                    charts["drums"].append({"timeMs": int(t_ms), "lane": 0, "durationMs": 0})
            if bar >= 3 and bar % 4 == 3 and step in (5, 7):
                add_drum_tom(drums, t_s, 0.50, 155.0 if step == 5 else 118.0)
                charts["drums"].append({"timeMs": int(t_ms), "lane": 3, "durationMs": 0})
            elif step in (2, 6):
                add_drum_snare(drums, t_s, 0.44, rng)
                if bar >= 1:
                    charts["drums"].append({"timeMs": int(t_ms), "lane": 1, "durationMs": 0})
            elif step in (1, 3, 5, 7) and bar >= 2:
                charts["drums"].append({"timeMs": int(t_ms), "lane": 2, "durationMs": 0})

        # Bass: root + fifth with a few held quarter/half notes
        bass_pattern = [(0, 1.5, 0, root), (2, 0.75, 1, root), (3, 0.9, 2, root * 1.5)]
        if bar % 4 == 3:
            bass_pattern = [(0, 1.5, 0, root), (2, 0.5, 2, root * 1.25), (3, 0.9, 4, root * 1.5)]
        for beat_off, dur_beats, lane, freq in bass_pattern:
            t_ms = bar_ms + beat_off * BEAT_MS
            dur_ms = int(dur_beats * BEAT_MS)
            add_tone(bass, t_ms / 1000.0, dur_ms / 1000.0, freq, 0.42, "bass")
            if bar >= 2 and bar < 23:
                charts["bass"].append({
                    "timeMs": int(t_ms),
                    "lane": lane,
                    "durationMs": dur_ms - 80 if dur_beats >= 1.5 else 0,
                })

        # Keys: sustained warm pads / chord hits starting bar 1
        if bar >= 1:
            key_lane = [0, 2, 4, 3][chord_idx]
            for beat_off, dur_beats in [(0, 2.0), (2, 1.8)]:
                t_ms = bar_ms + beat_off * BEAT_MS
                dur_ms = int(dur_beats * BEAT_MS)
                for n_i, freq in enumerate(chord):
                    add_tone(keys, t_ms / 1000.0, dur_ms / 1000.0, freq * (2.0 if n_i == 2 else 1.0), 0.14, "keys")
                if bar >= 2 and bar < 23:
                    lane = key_lane if beat_off == 0 else (key_lane + 1) % 5
                    charts["keys"].append({
                        "timeMs": int(t_ms),
                        "lane": lane,
                        "durationMs": dur_ms - 140 if dur_beats >= 1.8 else 0,
                    })

        # Rhythm guitar: crisp 8th-note strums starting bar 2
        if bar >= 2:
            strum_steps = [0, 1, 2, 3, 4, 6] if bar % 2 == 0 else [0, 2, 3, 4, 5, 6]
            for step in strum_steps:
                t_ms = bar_ms + step * (BEAT_MS / 2)
                dur_ms = int(0.32 * BEAT_MS) if step != 6 else int(0.85 * BEAT_MS)
                for f_i, freq in enumerate(chord):
                    add_tone(rhythm, t_ms / 1000.0 + f_i * 0.008, dur_ms / 1000.0, freq * 2.0, 0.13, "rhythm")
                if bar < 23 and step in (0, 2, 4, 6):
                    lane = (chord_idx + (step // 2)) % 5
                    charts["rhythm"].append({
                        "timeMs": int(t_ms),
                        "lane": lane,
                        "durationMs": 420 if step == 6 and bar % 2 == 1 else 0,
                    })

        # Lead melody: catchy call-and-response starting bar 2
        if bar >= 2 and bar < 23:
            if bar % 4 == 0:
                motif = [(0, 1.0, 0, 0), (1, 0.5, 2, 2), (1.5, 0.5, 3, 3), (2, 1.75, 4, 4)]
            elif bar % 4 == 1:
                motif = [(0, 0.5, 3, 3), (0.5, 0.5, 2, 2), (1, 1.0, 1, 1), (2, 0.5, 2, 2), (3, 0.9, 3, 3)]
            elif bar % 4 == 2:
                motif = [(0, 1.0, 4, 5), (1, 0.5, 3, 4), (2, 0.5, 2, 3), (2.5, 1.25, 1, 2)]
            else:
                motif = [(0, 0.75, 2, 4), (1, 0.75, 3, 5), (2, 1.8, 4, 6)]

            # Raise octave slightly in chorus bars (10-17)
            oct_mult = 2.0 if 10 <= bar < 18 else 1.0
            for beat_off, dur_beats, lane, note_idx in motif:
                t_ms = bar_ms + beat_off * BEAT_MS
                dur_ms = int(dur_beats * BEAT_MS)
                freq = LEAD_SCALE[note_idx] * oct_mult
                add_tone(lead, t_ms / 1000.0, dur_ms / 1000.0, freq, 0.24, "lead")
                # Keep hold notes strictly on longer notes (>= 600 ms)
                hold_ms = dur_ms - 100 if dur_beats >= 1.2 else 0
                charts["lead"].append({
                    "timeMs": int(t_ms),
                    "lane": lane,
                    "durationMs": hold_ms,
                })

    # Gentle fade-out on the last 1.5 seconds of every stem
    fade_samples = int(1.5 * SAMPLE_RATE)
    for buf in (drums, bass, rhythm, keys, lead):
        for i in range(fade_samples):
            pos = NUM_SAMPLES - fade_samples + i
            if 0 <= pos < NUM_SAMPLES:
                buf[pos] *= 1.0 - (i / fade_samples)

    stems = {
        "drums": drums,
        "bass": bass,
        "rhythm": rhythm,
        "keys": keys,
        "lead": lead,
    }
    for name, buf in stems.items():
        out_path = os.path.join(OUT_DIR, "stems", f"{name}.ogg")
        write_ogg(buf, out_path)
        size_kb = os.path.getsize(out_path) / 1024
        print(f"wrote {out_path} ({size_kb:.1f} KB)")

    for name, notes in charts.items():
        notes.sort(key=lambda n: (n["timeMs"], n["lane"]))
        chart_path = os.path.join(OUT_DIR, "charts", f"{name}.json")
        with open(chart_path, "w", encoding="utf-8") as f:
            json.dump({"difficulty": "Normal", "notes": notes}, f, indent=2)
        print(f"wrote {chart_path} ({len(notes)} notes)")

    song_meta = {
        "id": "demo",
        "title": "Rehearsal Loop (Demo)",
        "artist": "Synthesized Test Stems",
        "durationMs": DURATION_MS,
        "offsetMs": 0,
        "parts": ["drums", "bass", "rhythm", "keys", "lead"],
    }
    meta_path = os.path.join(OUT_DIR, "song.json")
    with open(meta_path, "w", encoding="utf-8") as f:
        json.dump(song_meta, f, indent=2)
    print(f"wrote {meta_path}")


if __name__ == "__main__":
    main()
