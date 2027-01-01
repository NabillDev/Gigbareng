#!/usr/bin/env python3
"""Analyze separated audio stems to generate tempo-quantized BandRoom note charts."""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

import numpy as np

FFMPEG = "/Users/nabil/.gemini/antigravity/bin/ffmpeg"
SAMPLE_RATE = 22050
HOP = 256  # ~11.6 ms per frame
FRAME_SIZE = 1024
HOP_MS = (HOP / SAMPLE_RATE) * 1000.0


def decode_mono_pcm(path: Path) -> np.ndarray:
    proc = subprocess.run(
        [
            FFMPEG,
            "-loglevel",
            "error",
            "-i",
            str(path),
            "-ac",
            "1",
            "-ar",
            str(SAMPLE_RATE),
            "-f",
            "f32le",
            "-",
        ],
        capture_output=True,
        check=True,
    )
    return np.frombuffer(proc.stdout, dtype=np.float32)


def compute_band_energies(samples: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Return (rms, low, mid, high, dom_freq_hz) per hop frame."""
    window = np.hanning(FRAME_SIZE).astype(np.float32)
    n_fft = 4096  # Zero-pad for ~5.4 Hz pitch resolution on bass notes
    freqs = np.fft.rfftfreq(n_fft, d=1.0 / SAMPLE_RATE)
    low_mask = (freqs >= 40) & (freqs < 170)
    mid_mask = (freqs >= 170) & (freqs < 2400)
    high_mask = (freqs >= 3500) & (freqs < 10000)
    pitch_mask = (freqs >= 55) & (freqs < 1600)

    n_frames = max(1, (len(samples) - FRAME_SIZE) // HOP)
    rms = np.zeros(n_frames, dtype=np.float32)
    low = np.zeros(n_frames, dtype=np.float32)
    mid = np.zeros(n_frames, dtype=np.float32)
    high = np.zeros(n_frames, dtype=np.float32)
    dom_freq = np.zeros(n_frames, dtype=np.float32)

    for i in range(n_frames):
        start = i * HOP
        frame = samples[start : start + FRAME_SIZE]
        rms[i] = float(np.sqrt(np.mean(frame * frame) + 1e-12))
        spec = np.abs(np.fft.rfft(frame * window, n=n_fft))
        low[i] = float(np.mean(spec[low_mask]))
        mid[i] = float(np.mean(spec[mid_mask]))
        high[i] = float(np.mean(spec[high_mask]))
        p_spec = spec[pitch_mask]
        if p_spec.size > 0 and float(np.max(p_spec)) > 0.0:
            peak_idx = int(np.argmax(p_spec))
            dom_freq[i] = float(freqs[pitch_mask][peak_idx])

    return rms, low, mid, high, dom_freq


def onset_curve(energy: np.ndarray) -> np.ndarray:
    # Log-compression prevents loud choruses from hiding quiet piano/guitar intros
    compressed = np.log1p(energy * 20.0)
    diff = np.diff(compressed, prepend=compressed[0])
    pos = np.maximum(0.0, diff)
    scale = float(np.percentile(pos, 99.5))
    if scale > 1e-6:
        pos = np.clip(pos / scale, 0.0, 1.5)
    return pos


def detect_bpm_and_phase(onset: np.ndarray) -> tuple[float, float]:
    """Estimate BPM (68..150) and first beat phase in ms via autocorrelation + comb fit."""
    # Downsample slightly for fast autocorrelation
    env = onset - float(np.mean(onset))
    corr = np.correlate(env, env, mode="full")[len(env) - 1 :]

    min_lag = int(round((60000.0 / 150.0) / HOP_MS))
    max_lag = int(round((60000.0 / 68.0) / HOP_MS))
    region = corr[min_lag : max_lag + 1]
    best_lag = min_lag + int(np.argmax(region))

    # Parabolic refinement around peak lag
    if 0 < best_lag - min_lag < len(region) - 1:
        y0, y1, y2 = corr[best_lag - 1], corr[best_lag], corr[best_lag + 1]
        denom = y0 - 2.0 * y1 + y2
        if abs(denom) > 1e-9:
            delta = 0.5 * (y0 - y2) / denom
            best_lag_f = best_lag + float(np.clip(delta, -0.5, 0.5))
        else:
            best_lag_f = float(best_lag)
    else:
        best_lag_f = float(best_lag)

    bpm = 60000.0 / (best_lag_f * HOP_MS)
    beat_frames = best_lag_f

    # Find best beat phase offset (0..beat_frames) maximizing onset energy on beat positions
    best_phase = 0.0
    best_score = -1.0
    n = len(onset)
    for step in range(int(round(beat_frames * 2))):
        phase = step / 2.0
        idxs = np.round(np.arange(phase, n, beat_frames)).astype(int)
        idxs = idxs[idxs < n]
        score = float(np.sum(onset[idxs]))
        if score > best_score:
            best_score = score
            best_phase = phase

    phase_ms = best_phase * HOP_MS
    return bpm, phase_ms


def pick_peaks(
    curve: np.ndarray,
    rms: np.ndarray,
    threshold: float,
    min_distance_frames: int,
    rms_floor: float,
) -> list[int]:
    peaks: list[int] = []
    n = len(curve)
    last = -min_distance_frames
    for i in range(1, n - 1):
        val = float(curve[i])
        if val < threshold or float(rms[i]) < rms_floor:
            continue
        if val >= float(curve[i - 1]) and val >= float(curve[i + 1]):
            if i - last >= min_distance_frames:
                peaks.append(i)
                last = i
            elif peaks and val > float(curve[peaks[-1]]):
                peaks[-1] = i
                last = i
    return peaks


def quantize_ms(time_ms: float, grid_ms: float, phase_ms: float) -> int:
    rel = (time_ms - phase_ms) / grid_ms
    q = round(rel) * grid_ms + phase_ms
    return max(0, int(round(q)))


def measure_hold_ms(
    rms: np.ndarray,
    start_frame: int,
    max_end_ms: float,
    sustain_ratio: float = 0.42,
    min_hold_ms: int = 380,
) -> int:
    peak_rms = float(np.max(rms[start_frame : min(len(rms), start_frame + 5)]))
    if peak_rms <= 1e-5:
        return 0
    thresh = peak_rms * sustain_ratio
    end_frame = start_frame
    limit_frame = min(len(rms) - 1, int(max_end_ms / HOP_MS))
    for f in range(start_frame + 1, limit_frame):
        if float(rms[f]) < thresh:
            break
        end_frame = f
    dur_ms = int(round((end_frame - start_frame) * HOP_MS))
    if dur_ms < min_hold_ms:
        return 0
    return min(2600, dur_ms - 60)


def map_freqs_to_lanes(freqs_hz: list[float]) -> list[int]:
    if not freqs_hz:
        return []
    # Quantile-based buckets spread real melodies/basslines across all 5 lanes evenly
    arr = np.array([np.log2(max(40.0, f)) for f in freqs_hz], dtype=np.float64)
    q_edges = np.quantile(arr, [0.2, 0.4, 0.6, 0.8])
    return [int(np.searchsorted(q_edges, val, side="right")) for val in arr]


def dedup_and_clip(notes: list[dict[str, int]], duration_ms: int) -> list[dict[str, int]]:
    notes.sort(key=lambda n: (n["timeMs"], n["lane"]))
    seen: set[tuple[int, int]] = set()
    out: list[dict[str, int]] = []
    for n in notes:
        t = n["timeMs"]
        if t < 200 or t > duration_ms - 200:
            continue
        key = (t, n["lane"])
        if key in seen:
            continue
        seen.add(key)
        dur = min(n["durationMs"], max(0, duration_ms - 150 - t))
        out.append({"timeMs": t, "lane": n["lane"], "durationMs": dur})
    return out


def clamp_melodic_holds(
    notes: list[dict[str, int]],
    min_gap_ms: int = 140,
    min_hold_ms: int = 220,
) -> list[dict[str, int]]:
    """Trim sustain bars so no hold overlaps or crowds the next note head."""
    out: list[dict[str, int]] = []
    for i, note in enumerate(notes):
        dur = note["durationMs"]
        if dur > 0 and i + 1 < len(notes):
            max_dur = notes[i + 1]["timeMs"] - note["timeMs"] - min_gap_ms
            dur = min(dur, max_dur)
        if dur < min_hold_ms:
            dur = 0
        out.append({"timeMs": note["timeMs"], "lane": note["lane"], "durationMs": dur})
    return out


def build_drum_chart(samples: np.ndarray, bpm: float, phase_ms: float, duration_ms: int) -> list[dict[str, int]]:
    rms, low, mid, high, _ = compute_band_energies(samples)
    low_on = onset_curve(low)
    mid_on = onset_curve(mid)
    high_on = onset_curve(high)

    beat_ms = 60000.0 / bpm
    # Quantize to 8th notes so transients from separate drum bands lock cleanly onto the groove
    grid_ms = beat_ms / 2.0
    min_dist_kick = max(6, int((beat_ms * 0.42) / HOP_MS))
    min_dist_snare = max(6, int((beat_ms * 0.45) / HOP_MS))
    min_dist_hat = max(5, int((beat_ms * 0.40) / HOP_MS))
    rms_floor = float(np.percentile(rms, 60)) * 0.35

    kicks = pick_peaks(low_on, rms, threshold=0.26, min_distance_frames=min_dist_kick, rms_floor=rms_floor)
    snares = pick_peaks(mid_on, rms, threshold=0.28, min_distance_frames=min_dist_snare, rms_floor=rms_floor)
    hats = pick_peaks(high_on, rms, threshold=0.22, min_distance_frames=min_dist_hat, rms_floor=rms_floor)

    notes: list[dict[str, int]] = []
    for f in kicks:
        notes.append({"timeMs": quantize_ms(f * HOP_MS, grid_ms, phase_ms), "lane": 0, "durationMs": 0})
    for f in snares:
        # Only label genuine low-mid fills as tom; keep crisp backbeats on snare
        is_tom = float(low[f]) > float(mid[f]) * 1.45 and float(mid[f]) > float(high[f]) * 2.5
        notes.append({"timeMs": quantize_ms(f * HOP_MS, grid_ms, phase_ms), "lane": 3 if is_tom else 1, "durationMs": 0})
    high_p92 = float(np.percentile(high, 92))
    for f in hats:
        t_ms = quantize_ms(f * HOP_MS, grid_ms, phase_ms)
        # Crash cymbal only on loud high-energy peaks close to a beat
        beat_dist = abs(((t_ms - phase_ms) / beat_ms) - round((t_ms - phase_ms) / beat_ms))
        lane = 4 if float(high[f]) >= high_p92 and beat_dist < 0.12 else 2
        notes.append({"timeMs": t_ms, "lane": lane, "durationMs": 0})

    # Keep at most 1 kick + 1 pad per timestamp (allow kick+snare, kick+hat, crash)
    cleaned = dedup_and_clip(notes, duration_ms)
    by_time: dict[int, list[dict[str, int]]] = {}
    for n in cleaned:
        by_time.setdefault(n["timeMs"], []).append(n)
    final: list[dict[str, int]] = []
    for t_ms in sorted(by_time):
        group = by_time[t_ms]
        k = [n for n in group if n["lane"] == 0]
        pads = [n for n in group if n["lane"] != 0]
        if k:
            final.append(k[0])
        if pads:
            # Prefer crash > tom > snare > hi-hat when overlapping on exact same 16th
            prio = {4: 0, 3: 1, 1: 2, 2: 3}
            pads.sort(key=lambda n: prio[n["lane"]])
            final.append(pads[0])
    return final


def build_melodic_chart(
    samples: np.ndarray,
    bpm: float,
    phase_ms: float,
    duration_ms: int,
    grid_div: int,
    threshold: float,
    min_gap_beats: float,
    sustain_ratio: float,
    allow_holds: bool = True,
) -> list[dict[str, int]]:
    rms, low, mid, high, dom_freq = compute_band_energies(samples)
    combined = 0.45 * low + 0.45 * mid + 0.10 * high
    on = onset_curve(combined)
    beat_ms = 60000.0 / bpm
    grid_ms = beat_ms / grid_div
    min_dist = max(6, int((beat_ms * min_gap_beats) / HOP_MS))
    rms_floor = max(0.008, float(np.percentile(rms, 55)) * 0.40)

    peaks = pick_peaks(on, rms, threshold=threshold, min_distance_frames=min_dist, rms_floor=rms_floor)
    if not peaks:
        return []

    raw_freqs = [float(dom_freq[f]) if float(dom_freq[f]) > 0 else 220.0 for f in peaks]
    lanes = map_freqs_to_lanes(raw_freqs)

    notes: list[dict[str, int]] = []
    for idx, f in enumerate(peaks):
        t_ms = quantize_ms(f * HOP_MS, grid_ms, phase_ms)
        next_ms = (
            quantize_ms(peaks[idx + 1] * HOP_MS, grid_ms, phase_ms)
            if idx + 1 < len(peaks)
            else duration_ms
        )
        hold_ms = 0
        if allow_holds and next_ms - t_ms >= 420:
            hold_ms = measure_hold_ms(rms, f, next_ms - 80, sustain_ratio=sustain_ratio)
        notes.append({"timeMs": t_ms, "lane": lanes[idx], "durationMs": hold_ms})

    # Keep one note per quantized timestamp for clean single-lane keyboard sight-reading
    by_time: dict[int, dict[str, int]] = {}
    for n in dedup_and_clip(notes, duration_ms):
        if n["timeMs"] not in by_time:
            by_time[n["timeMs"]] = n
    return clamp_melodic_holds([by_time[t] for t in sorted(by_time)])


def is_stem_audible(samples: np.ndarray) -> bool:
    """Return False when a separated stem is effectively silent (e.g. absent piano)."""
    if samples.size == 0:
        return False
    p95 = float(np.percentile(np.abs(samples), 95))
    win = SAMPLE_RATE // 2
    n_win = len(samples) // win
    if n_win == 0:
        return p95 >= 0.008
    active = sum(
        1
        for i in range(n_win)
        if float(np.sqrt(np.mean(samples[i * win : (i + 1) * win] ** 2))) > 0.01
    )
    return p95 >= 0.008 and active >= max(2, int(n_win * 0.02))


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate tempo-quantized charts from stems.")
    parser.add_argument("song_dir", type=Path, help="Path to storage/songs/<song_id>")
    parser.add_argument("--bpm", type=float, default=None, help="Optional BPM override when autocorrelation locks onto a harmonic")
    args = parser.parse_args()

    song_dir = args.song_dir.resolve()
    meta_path = song_dir / "song.json"
    if not meta_path.is_file():
        print(f"Missing song.json at {meta_path}", file=sys.stderr)
        return 1

    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    duration_ms = int(meta["durationMs"])
    stems_dir = song_dir / "stems"
    charts_dir = song_dir / "charts"
    charts_dir.mkdir(parents=True, exist_ok=True)
    stem_files: dict[str, str] = dict(meta.get("stemFiles", {}))

    # Detect BPM & beat phase from drums stem
    drums_pcm = decode_mono_pcm(stems_dir / stem_files["drums"])
    _, d_low, d_mid, d_high, _ = compute_band_energies(drums_pcm)
    drum_onset = onset_curve(0.5 * d_low + 0.35 * d_mid + 0.15 * d_high)
    if args.bpm is not None and args.bpm > 0:
        bpm = float(args.bpm)
        beat_frames = (60000.0 / bpm) / HOP_MS
        best_phase = 0.0
        best_score = -1.0
        for step in range(int(round(beat_frames * 2))):
            phase = step / 2.0
            idxs = np.round(np.arange(phase, len(drum_onset), beat_frames)).astype(int)
            idxs = idxs[idxs < len(drum_onset)]
            score = float(np.mean(drum_onset[idxs]))
            if score > best_score:
                best_score = score
                best_phase = phase
        phase_ms = best_phase * HOP_MS
    else:
        bpm, phase_ms = detect_bpm_and_phase(drum_onset)
    print(f"Detected tempo: {bpm:.2f} BPM | beat phase: {phase_ms:.1f} ms | duration: {duration_ms} ms")

    charts: dict[str, list[dict[str, int]]] = {}
    if is_stem_audible(drums_pcm):
        charts["drums"] = build_drum_chart(drums_pcm, bpm, phase_ms, duration_ms)
    else:
        print("skipping drums: stem is silent / not present")

    part_specs: list[tuple[str, int, float, float, float]] = [
        ("bass", 2, 0.24, 0.5, 0.48),
        ("keys", 2, 0.20, 0.5, 0.45),
        ("lead", 2, 0.22, 0.5, 0.42),
        ("rhythm", 2, 0.20, 0.5, 0.45),
    ]
    for part, grid_div, threshold, min_gap_beats, sustain_ratio in part_specs:
        fname = stem_files.get(part)
        if not fname:
            continue
        stem_path = stems_dir / fname
        if not stem_path.is_file():
            continue
        pcm = decode_mono_pcm(stem_path)
        if not is_stem_audible(pcm):
            print(f"skipping {part}: stem is silent / not present")
            continue
        notes = build_melodic_chart(
            pcm, bpm, phase_ms, duration_ms,
            grid_div=grid_div, threshold=threshold,
            min_gap_beats=min_gap_beats, sustain_ratio=sustain_ratio,
        )
        if notes:
            charts[part] = notes
        else:
            print(f"skipping {part}: no audible notes detected")

    part_order = ["drums", "bass", "rhythm", "keys", "lead"]
    active_parts = [p for p in part_order if p in charts]
    meta["parts"] = active_parts
    meta["stemFiles"] = {p: stem_files[p] for p in active_parts if p in stem_files}

    # Remove stale chart files for omitted parts so old silent charts are not left around
    for part in part_order:
        stale_chart = charts_dir / f"{part}.json"
        if part not in charts and stale_chart.exists():
            stale_chart.unlink()

    for part in active_parts:
        notes = charts[part]
        chart_path = charts_dir / f"{part}.json"
        # Save as Hard baseline so Stage 5's Easy/Normal/Hard selector thins cleanly
        chart_path.write_text(
            json.dumps({"difficulty": "Hard", "notes": notes}, indent=2),
            encoding="utf-8",
        )
        lane_counts = {i: sum(1 for n in notes if n["lane"] == i) for i in range(5)}
        holds = sum(1 for n in notes if n["durationMs"] > 0)
        print(f"wrote {part}.json: {len(notes)} notes ({holds} holds) lanes={lane_counts}")

    meta["bpm"] = round(bpm, 2)
    meta_path.write_text(json.dumps(meta, indent=2), encoding="utf-8")
    print(f"updated song.json parts={active_parts}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
