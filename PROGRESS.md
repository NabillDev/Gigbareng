# BandRoom Progress

## Stage 1: Playable solo core — Committed (`43158b3`)
- Next.js 15 + React 19 + TypeScript app, self-hosted fonts, demo song package (`/public/songs/demo`), Web Audio multi-stem engine, Canvas 5-lane highway, scoring, and calibration screen.

## Stage 2: Bots and results — Committed (`e57dfd9`)
- Regenerated demo drums with tom fills and cymbal crashes (`198` notes), enabled all 5 parts, `BOT` unclaimed stems, `ResultsView`, drum lane layout (`Space` kick bar + 4 pad columns), and `/controls` key rebinding with automatic swap.

## Stage 3: Multiplayer rooms — Committed (`9eb6df2`)
- Separate Node.js + Socket.IO server (`server/index.ts`, port `4001`), room state machine (`server/roomManager.ts`), NTP ping clock sync, shared start timestamp, live teammate score/miss mute, disconnect bot takeover, and canonical server-broadcast final results.

## Stage 4: Song upload and charts — Implemented (pending manual upload-to-play check & approval)

**Date:** 2026-12-30

### Completed
- Added Prisma 6 + SQLite (`prisma/schema.prisma`, `src/lib/db.ts`, `storage/bandroom.db`) for song metadata (`Song` model).
- Built `LocalDiskStorage` behind the `SongStorage` interface (`src/lib/storage.ts`) with strict path-traversal rejection so audio can later move to object storage.
- Built upload validation (`src/lib/uploadValidation.ts`): server-side UUID IDs, extension + magic-byte checks for OGG (`OggS`), MP3 (`ID3` / MPEG sync), MIDI (`MThd`), and ZIP (`PK`), size caps (25 MB stem, 2 MB MIDI, 80 MB ZIP), safe ZIP entry path checks, and exclusive `guitar` -> `lead` or `rhythm` enforcement (never both).
- Built MIDI chart converter & density thinner (`src/lib/midiMapper.ts`) using `@tonejs/midi` (ESM/CJS safe unwrap for both Node 24 tests and Next.js webpack), relative 5-lane melodic pitch mapping with hold durations, General MIDI drum mapping, and Easy/Normal/Hard density thinning.
- Built API routes:
  - `GET /api/songs` (demo + SQLite songs)
  - `POST /api/songs/upload` (direct stems or stem-separator ZIP + optional MIDI)
  - `GET /api/songs/[id]` & `PATCH /api/songs/[id]` (offsetMs updates)
  - `GET /api/songs/[id]/stems/[file]` (safe allowlisted audio serving)
  - `GET /api/songs/[id]/charts/[part]` & `PUT /api/songs/[id]/charts/[part]` (Tap Recorder save)
- Updated `src/lib/songLoader.ts`, `src/lib/audioEngine.ts` (uses `meta.stemFiles` so both `.ogg` and `.mp3` work seamlessly), and `src/app/page.tsx` (song selector dropdown + `?song=<id>` query param so uploaded songs play immediately with zero code edits).
- Built `src/app/upload/page.tsx` (Stems / ZIP tabs, client-side ZIP `guitar` detector with exclusive Lead/Rhythm radio buttons, per-part audio + MIDI pickers, uploaded song library with Play & Record chart links).
- Built `src/app/upload/[id]/record/page.tsx` (Tap Recorder playing uploaded stems on `AudioContext.currentTime`, recording key presses and melodic holds, adjusting `offsetMs`, and saving chart + offset to disk/SQLite).
- Added `Upload` to the shared top nav across all pages, plus CSS fixes for active tab hover contrast (`aria-selected="true"`) and compact song `<select>` vertical alignment.

### Automated Verification
- `npm test`: **16/16 passed** (`scoring.test.ts` + `room.test.ts` + new `stage4.test.ts` covering magic bytes, zip-slip rejection, exclusive guitar rule, storage traversal rejection, MIDI pitch/drum/hold mapping, and Easy/Normal/Hard thinning).
- `npm run typecheck`: passed.
- `npm run build`: passed (10 static/dynamic routes compiled cleanly).
- `impeccable detect`: `[]` (no findings).
- Live API smoke test against `http://localhost:3100`:
  - Rejected missing `guitarAssignment` on ZIP containing `guitar.ogg` (HTTP 400).
  - Rejected spoofed `.ogg` magic bytes (HTTP 400).
  - Uploaded real ZIP (`drums.ogg`, `bass.ogg`, `guitar.ogg` assigned to `rhythm`) + real `@tonejs/midi` chart -> HTTP 200, listed in `GET /api/songs`, served audio (`audio/ogg`) and 3-note MIDI chart, saved Tap Recorder chart (`PUT`) and `offsetMs: 25` (`PATCH`).
- Browser QA on `http://localhost:3100`:
  - Verified `/upload` tabs, song list (`Smoke Test Jam` + `Rehearsal Loop (Demo)`), Tap Recorder (`/upload/<id>/record` with `+25 ms`, `Drums` switching pads to `Space D F J K`), and Solo Play (`/?song=<id>`) loading and playing the uploaded song (`Rhythm` MIDI hold note visible) with zero console errors and zero 404s across 44 requests.
  - Cleaned up temporary `Smoke Test Jam` row and storage files afterwards.

### Manual Checks Remaining Before Stage 5 Approval ("Done when")
- Upload one real song (OGG or MP3 stems, or a real ZIP from your stem separator tool) on `/upload`.
- If it has a `guitar` stem, verify assigning it to `lead` or `rhythm` works as expected.
- Record at least one part in the Tap Recorder, tune `offsetMs`, save, and play the song from start to finish on `/?song=<id>` without editing any code.

### Deferred to Stage 5
- Per-player difficulty select (`Easy`, `Normal`, `Hard`).
- Shared upload password protection and hiding the public song listing.
- Production VPS deployment behind HTTPS with WebSocket support.
