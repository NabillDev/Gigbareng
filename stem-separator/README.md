# Stem Separator (MP3 to BandRoom stems)

Local companion tool that separates an MP3 into 6 synchronized OGG Vorbis stems (`drums`, `bass`, `guitar`, `piano`, `vocals`, `other`) using Demucs `htdemucs_6s`.

## Known limits
- Lead and rhythm guitar cannot be separated. Demucs outputs one `guitar` stem (assign it to `lead` or `rhythm` in BandRoom's `/upload` page, never both).
- The `piano` stem is weak and does not reliably capture synths.
- This tool does not generate note charts (use MIDI files or BandRoom's Tap Recorder).

## Setup (Python 3.12 recommended)
```bash
cd stem-separator
python3.12 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```
Make sure `ffmpeg` and `ffprobe` are installed and available on `PATH`.

## Stage 1: CLI
```bash
python separate.py /path/to/song.mp3 --out ./output/my-song --title "My Song"
```
Outputs `drums.ogg`, `bass.ogg`, `guitar.ogg`, `piano.ogg`, `vocals.ogg`, `other.ogg` (all identical length and start time), plus `song.json`.

## Stage 2 & 3: Local Web UI (preview + ZIP export)
```bash
python server.py
```
Open `http://127.0.0.1:8000` (bound strictly to `127.0.0.1` for local use only).
- Upload an MP3 (max 20 MB). One separation job runs at a time in a server-generated folder under `jobs/`.
- Preview all stems in sync via Web Audio API with per-stem **Mute** and **Solo**.
- Click **Download ZIP** and upload it directly into BandRoom's `/upload` page (**Stem separator ZIP** mode).
