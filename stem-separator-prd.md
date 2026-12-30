# PRD: Stem Separator (MP3 → instrument stems)

## Goal
A local tool that splits one song into instrument stems for a web-based band rhythm game. Run the stages below in order. Finish and test each stage before starting the next.

## Stack
- Python 3.12, maintained Demucs (`pip install -U demucs`, repo `adefossez/demucs`)
- FFmpeg for encoding
- FastAPI plus one plain HTML page
- Model: `htdemucs_6s` (drums, bass, guitar, piano, vocals, other)

## Known limits (do not try to hide them)
- Lead and rhythm guitar cannot be separated. Output a single `guitar` stem.
- The `piano` stem is weak and does not reliably capture synths.
- This tool does not generate note charts.

## Stage 1: CLI
Build `separate.py <input.mp3> --out <dir>`.
- Run Demucs with `htdemucs_6s`. Use the GPU if available, otherwise CPU.
- Convert each stem to OGG Vorbis. All stems must have identical length and start time.
- Write `song.json`: title, duration, model, list of stem files.
- Fail with a clear message on a missing file, unsupported format, or missing FFmpeg.
- Done when: playing all stems together sounds close to the original.

## Stage 2: Local web UI
- FastAPI server bound to `127.0.0.1` only.
- Upload MP3 (max 20 MB), process one job at a time, show job status.
- Generate server-side folder names. Never use the uploaded filename as a path.

## Stage 3: Stem preview and export
- Play all stems in sync with the Web Audio API, with mute and solo per stem.
- Download all stems plus `song.json` as a ZIP.

## Out of scope
Accounts, public hosting, chart editor, multiplayer.
