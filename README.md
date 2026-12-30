# Gigbareng

**English** | [Bahasa Indonesia](README.id.md)

Gigbareng is a browser-based band rhythm game built with Next.js, Web Audio API, Prisma (SQLite), and Socket.IO. Up to five players each take one instrument stem (`drums`, `bass`, `rhythm`, `keys`, or `lead`) and play along to synchronized audio tracks. Solo play fills the rest of the band with bots that score deterministically alongside you.

## Features

- **Home song library (`/`)**: Search available songs and toggle vocals on or off before starting when a song includes a separate vocal stem.
- **Solo play (`/play`)**: Five-second countdown on the audio clock, `Esc` pause/home menu, per-song `Easy`, `Normal`, and `Hard` difficulty options, miss muting on your stem, and post-song band results.
- **Multiplayer rooms (`/multiplayer`)**: Six-character room codes, up to five players with unique instrument parts, optional bots for unclaimed parts, clock offset synchronization, and a host toggle for vocals.
- **Song upload and charting (`/upload`, `/upload/[id]/record`)**: Password-protected uploads for individual OGG/MP3 stems or ZIP exports from the local stem separator, optional MIDI-to-chart import, and an in-browser tap recorder.
- **Controls and calibration (`/controls`, `/calibration`)**: Remappable 5-lane keyboard bindings and per-device audio offset stored in browser `localStorage`.
- **Companion audio tools (`stem-separator/`, `scripts/`)**: Local Demucs `htdemucs_6s` stem separator with a FastAPI preview UI and Python helpers for demo generation, experimental guitar splitting, and tempo-quantized auto-charting.

## Controls and scoring

Default key bindings can be remapped at `/controls` (pressing a key already used by another lane swaps them automatically):

| Layout | Lane 1 | Lane 2 | Lane 3 | Lane 4 | Lane 5 |
| --- | --- | --- | --- | --- | --- |
| Melodic (`bass`, `rhythm`, `keys`, `lead`) | `A` | `S` | `D` | `J` | `K` |
| Drums (`Kick`, `Snare`, `Hi-hat`, `Tom`, `Cymbal`) | `Space` | `D` | `F` | `J` | `K` |

Timing windows and scoring rules live in [`src/lib/scoring.ts`](src/lib/scoring.ts):

- **Perfect**: within `+-45 ms` (`100` base points)
- **Good**: within `+-100 ms` (`60` base points)
- **Hold notes** (melodic parts only): `10` base points every `100 ms` while held
- **Combo multiplier**: `x2` at 10 combo, `x3` at 20, `x4` at 30 and above (resets to `x1` on a miss)

## Project layout

```text
src/
  app/
    page.tsx                  Home song search and vocals toggle
    play/page.tsx             Solo play highway, countdown, Esc menu
    multiplayer/page.tsx      Socket.IO lobby and synced gameplay
    upload/                   Password-gated upload UI and tap recorder
    controls/page.tsx         Key remapping (localStorage)
    calibration/page.tsx      Audio offset calibration (localStorage)
    api/                      Song listing, uploads, charts, stems, auth
  game/highway.ts             Canvas note highway renderer
  lib/                        Audio engine, scoring, clock sync, MIDI mapper, storage
server/
  index.ts                    Standalone Socket.IO realtime server (port 4001)
  roomManager.ts              Room lifecycle, part locks, bot handoff, results
prisma/schema.prisma          SQLite Song model
public/songs/demo/            Bundled 48-second synthesized demo loop
stem-separator/               Local FastAPI + Demucs htdemucs_6s web app
scripts/                      Demo generator, auto-charting, guitar split, MP test
```

## Local setup

### Prerequisites

- Node.js (the project uses `node --test` and runs `server/index.ts` directly with Node)
- Python 3.12+ and `ffmpeg` / `ffprobe` (only needed if you run `stem-separator/` or `scripts/*.py`)

### Run the web app

```bash
npm install
cp .env.example .env
npx prisma generate
npx prisma db push
npm run dev
```

Open `http://localhost:3000`. The bundled demo song (`public/songs/demo/`) works without uploading anything.

### Run the multiplayer server

Start the realtime server in a second terminal:

```bash
npm run dev:server
```

It listens on `REALTIME_PORT` (or `PORT`), defaulting to `4001`.

### Run the local stem separator (optional)

See [`stem-separator/README.md`](stem-separator/README.md) for setup details. In short:

```bash
cd stem-separator
python3.12 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python server.py
```

The preview UI binds strictly to `http://127.0.0.1:8000`. Exported ZIPs can be uploaded at `/upload` using **Stem separator ZIP** mode.

## Environment variables

Copied from [`.env.example`](.env.example):

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | SQLite path for Prisma (default `file:../storage/bandroom.db`) |
| `UPLOAD_PASSWORD` | Shared password required for `/upload`, chart saves, and private song listings |
| `SESSION_SECRET` | Optional extra secret for signing upload session cookies |
| `REALTIME_PORT` | Port for `server/index.ts` (falls back to `PORT`, then `4001`) |
| `NEXT_PUBLIC_REALTIME_URL` | Public URL of the Socket.IO server (leave empty on HTTPS Caddy proxy) |
| `CLIENT_ORIGIN` | Allowed CORS origin(s) for Socket.IO, comma-separated |
| `DOMAIN` | Domain used by Caddy for automatic HTTPS in Docker Compose |
| `PUBLIC_SONG_LIST` | Optional. Set to `true` to expose uploaded songs on `/` without unlocking `/upload` |
| `SONG_STORAGE_DIR` | Optional override for the local audio/chart storage directory (default `storage/songs`) |

## Scripts and checks

```bash
npm run typecheck   # TypeScript check (tsc --noEmit)
npm test            # Scoring, room manager, upload/storage/MIDI, and auth unit tests
npm run build       # Production Next.js build
npm run generate:demo  # Regenerate synthesized demo stems and charts
```

## Deployment

- **Vercel (Next.js frontend + demo song)**: [`VERCEL_DEPLOY.md`](VERCEL_DEPLOY.md) covers deploying the web app, why write routes return HTTP `501` on read-only serverless hosting, and how to connect an external Socket.IO server built from `Dockerfile.server`.
- **VPS with Docker Compose + Caddy (full stack)**: [`DEPLOY.md`](DEPLOY.md) covers running Next.js, Socket.IO, SQLite, persistent uploads, and automatic HTTPS on one server.

## Known limits

- **Vercel serverless hosting**: SQLite and local audio files cannot persist on Vercel, and Socket.IO cannot run inside serverless functions. Use a separate realtime host for multiplayer and either Docker Compose on a VPS or Postgres + object storage for persistent uploads.
- **Stem separation quality**: Demucs `htdemucs_6s` outputs a single `guitar` stem and cannot cleanly separate lead from rhythm guitar (assign it to `lead` or `rhythm` during upload, never both). Its `piano` stem is weak and misses many synths. The stem separator itself does not generate note charts.
- **Local media hygiene**: `storage/`, `stem-separator/jobs/`, and `.env` are gitignored so personal audio files and secrets stay off GitHub.
