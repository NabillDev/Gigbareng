# BandRoom Progress

## Stage 1: Playable solo core — Committed (`43158b3`)
- Next.js 15 + React 19 + TypeScript app, self-hosted fonts, demo song package (`/public/songs/demo`), Web Audio multi-stem engine, Canvas 5-lane highway, scoring, and calibration screen.

## Stage 2: Bots and results — Committed (`e57dfd9`)
- Regenerated demo drums with tom fills and cymbal crashes (`198` notes), enabled all 5 parts, `BOT` unclaimed stems, `ResultsView`, drum lane layout (`Space` kick bar + 4 pad columns), and `/controls` key rebinding with automatic swap.

## Stage 3: Multiplayer rooms — Committed (`9eb6df2`)
- Separate Node.js + Socket.IO server (`server/index.ts`, port `4001`), room state machine (`server/roomManager.ts`), NTP ping clock sync, shared start timestamp, live teammate score/miss mute, disconnect bot takeover, and canonical server-broadcast final results.

## Stage 4: Song upload and charts — Committed (`03b6efd`)
- Prisma 6 + SQLite metadata, `LocalDiskStorage` behind `SongStorage` interface, magic-byte & zip-slip validation, exclusive `guitar` -> `lead`/`rhythm` rule, `@tonejs/midi` converter, upload UI (`/upload`), and Tap Recorder (`/upload/[id]/record`).

## Stage 5: Polish and deploy — Implemented (ready for VPS deployment)

**Date:** 2026-12-30

### Completed
- Extracted pure client-safe `src/lib/difficulty.ts` (`Easy` 400 ms, `Normal` 180 ms, `Hard` 80 ms gap thinning) and reused it across both server MIDI import and client playback so `@tonejs/midi` stays out of client bundles.
- Added per-player **Difficulty selector** (`Easy`, `Normal`, `Hard`, default `Normal`) to:
  - Solo Play (`src/app/page.tsx`)
  - Multiplayer Lobby (`src/app/multiplayer/page.tsx`, synced per player via `room:set-difficulty` and applied locally to each player's own highway chart)
- Updated `POST /api/songs/upload` to store uploaded MIDI charts at `Hard` (`80 ms`) baseline so thinning to `Normal` and `Easy` keeps full chart fidelity.
- Added shared upload password authentication (`src/lib/auth.ts`, `src/app/api/auth/upload/route.ts`):
  - Constant-time SHA-256 + `timingSafeEqual` password check.
  - `HttpOnly`, `SameSite=Lax` (and `Secure` over HTTPS) HMAC-signed 24h session cookie, plus `x-upload-password` header support for CLI scripts.
  - Fail-closed HTTP `503` when `UPLOAD_PASSWORD` is unset.
  - Protected `POST /api/songs/upload`, `PUT /api/songs/[id]/charts/[part]`, and `PATCH /api/songs/[id]` (HTTP `401` when locked).
  - Kept uploaded songs **unlisted publicly**: unauthenticated `GET /api/songs` returns only the `demo` song (`privateListingLocked: true`), while friends can still load a specific song by its unguessable ID (`/?song=<id>`).
  - Updated `/upload` with password unlock form + `Lock` button (and clear `401` hint on Tap Recorder save).
- Added VPS deployment configuration (HTTPS + WebSockets):
  - `Dockerfile` (Next.js production build + Prisma generate/db push)
  - `Dockerfile.server` (Node 24 Socket.IO realtime server)
  - `docker-compose.yml` (`web`, `realtime`, `caddy`, persistent `./storage` volume)
  - `Caddyfile` (automatic Let's Encrypt HTTPS + `/socket.io/*` & `/health` WebSocket proxy)
  - `.env.example` and `DEPLOY.md`
  - Updated `src/lib/socketClient.ts` to default to same-origin (`window.location.origin`) on `https://` deployments.

### Automated Verification
- `npm test`: **19/19 passed** (`scoring.test.ts` + `room.test.ts` + `stage4.test.ts` + new `auth.test.ts`).
- `npm run typecheck`: passed.
- `npm run build`: passed (`/` 3.37 kB, `/multiplayer` 18.8 kB, `/upload` 38.1 kB, `/upload/[id]/record` 5 kB, `/controls` 2.27 kB, `/calibration` 4.26 kB).
- `impeccable detect`: `[]` (no findings).
- Live auth/privacy smoke test on `http://localhost:3100`:
  - Unauthenticated `GET /api/songs` returned only `["demo"]` with `privateListingLocked: true`.
  - Unauthenticated `POST /api/songs/upload`, `PUT /api/songs/.../charts/lead`, and `PATCH /api/songs/...` returned HTTP `401`.
  - Wrong password returned HTTP `401`; correct password set `HttpOnly` cookie and unlocked `GET /api/songs`.
- Browser QA on `http://localhost:3100`:
  - `/` Difficulty buttons (`Easy`, `Normal`, `Hard`) toggle `aria-pressed` cleanly (`Normal` default).
  - `/multiplayer` Lobby `Your difficulty` selector updated player row to `Hard`.
  - `/upload` starts locked (zero private songs shown), rejects wrong password with `"Incorrect upload password."`, unlocks with valid password, and locks cleanly again with `Lock`. Zero unexpected console errors.

### Manual Checks Remaining (User / VPS)
- Deploy to your VPS using `DEPLOY.md`: point DNS `A` record, copy `.env.example` -> `.env` with a strong `UPLOAD_PASSWORD` and `DOMAIN`, run `docker compose up -d --build`.
- Verify HTTPS + WebSockets on your live domain (`curl https://<DOMAIN>/health`, play across 3 devices on different networks, check start sync within `100 ms`).
- Confirm `Easy`, `Normal`, and `Hard` feel noticeably distinct on your demo and uploaded songs.

## Companion Tool: Stem Separator (`stem-separator/`) — Implemented (pending Demucs/Python 3.12 install)

**Date:** 2026-12-30

### Completed
- `stem-separator/separate.py` (Stage 1 CLI): validates MP3 input (existence, extension, magic bytes), checks `ffmpeg`/`ffprobe`, auto-selects CUDA/MPS/CPU, runs Demucs `htdemucs_6s`, pads/encodes all 6 stems (`drums`, `bass`, `guitar`, `piano`, `vocals`, `other`) to identical-duration stereo OGG Vorbis via `ffmpeg`, verifies durations with `ffprobe`, writes `song.json`, and builds export ZIPs.
- `stem-separator/server.py` (Stage 2 & 3 local FastAPI server): bound strictly to `127.0.0.1:8000`, 20 MB MP3 upload limit, one active job at a time (HTTP `409` when busy), server-generated 16-hex job folders (never uses uploaded filename), allowlisted stem serving, and ZIP export endpoint.
- `stem-separator/static/index.html`: single plain HTML page matching BandRoom's warm studio-console palette with known-limit disclosure, upload/job status UI, Web Audio API synchronized 6-stem preview with per-stem Mute/Solo, and Download ZIP button.
- `stem-separator/requirements.txt`, `stem-separator/README.md`, and `stem-separator/test_separator.py`.

### Automated Verification
- `python3 -m py_compile separate.py server.py`: passed.
- `python3 -m unittest -v test_separator.py`: **4/4 passed** (including real `ffmpeg`/`ffprobe` 6-stem padding & OGG Vorbis encoding, `song.json`, ZIP archive, validation errors, safe job IDs, and CLI missing-file error).
- `impeccable detect stem-separator/static/index.html`: `[]` (no findings).

### Manual Checks Needed
- Installed natively on this Apple Silicon Mac inside `stem-separator/.venv` (Python 3.14.7 arm64, `torch 2.16.0` with `mps: True`, `torchaudio 2.11.1`, `demucs 4.1.0`, `numpy 2.6.0`, `fastapi 0.170.4`, `uvicorn 0.58.0`, `python-multipart 0.0.37`). Added `numpy>=2.0.0` to `requirements.txt` after verifying `demucs.separate` requires it.
- Run `separate.py` on a real MP3 (first run will download the `htdemucs_6s` model weights) and confirm all 6 stems together sound close to the original, then run `server.py`, preview Mute/Solo on `http://127.0.0.1:8000`, download the ZIP, and upload it into BandRoom `/upload`.

## Home Song Search, `/play` Route & `Esc` Pause Menu — Committed

**Date:** 2026-12-30

### Completed
- Replaced `/` with a dedicated **Home Song Search** page (`src/app/page.tsx`, `2.16 kB`): live search by title/artist/part (`/` shortcut to focus, `Esc` to clear), real duration/BPM/parts metadata, loading/empty/error states, and legacy `/?song=<id>` redirect to `/play?song=<id>`.
- Moved the Solo Play game to `/play` (`src/app/play/page.tsx`) and added a visible **`Menu (Esc)`** button, **`Change song`** link, and **`Escape`** Pause/Menu overlay (`Resume (Esc)`, `Restart Song`, `Back to Song Search`) backed by `AudioContext.suspend()` / `resume()` so pausing preserves exact stem sync.
- Updated `src/lib/songRepo.ts` to expose stored `bpm` in listings and `src/app/api/songs/route.ts` to support explicit `PUBLIC_SONG_LIST=true` opt-in in local `.env` (production remains private by default).
- Updated top nav labels across pages (`Solo Play` -> `Songs`) and play links in `/upload` and `/upload/[id]/record`.
- Imported **Aku Milikmu** (`Dewa 19`, `7dd18af0f0264f11`, `5:33`, `vocals.ogg` + `other.ogg` mixed into `backing.ogg`) into local SQLite + `storage/songs/` (gitignored) and generated tempo-synced charts at `68.00 BPM` (`drums: 799`, `bass: 238`, `keys: 151`, `lead: 422`).
- Verified: `npm test` **19/19 passed**, `typecheck` passed, clean `next build` (`12/12` pages), `impeccable detect: []`, and browser QA confirmed `/` search filtering/empty state, `/play?song=7dd18af0f0264f11` 5-second countdown, `Esc` Pause menu, and clean return to `/` with zero console errors and zero 404s across `45` requests.
