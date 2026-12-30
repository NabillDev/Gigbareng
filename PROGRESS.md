# BandRoom Progress

## Stage 1: Playable solo core — Implemented (pending manual check & approval)

**Date:** 2026-12-30

### Completed
- Scaffolded Next.js 15 + React 19 + TypeScript app with self-hosted `Archivo` and `Overpass Mono` variable fonts (`public/fonts/`).
- Added deterministic demo song generator (`scripts/generate-demo-song.py`) and generated `/public/songs/demo`:
  - `song.json` (48s, 120 BPM, 5 parts: `drums`, `bass`, `rhythm`, `keys`, `lead`)
  - 5 OGG Vorbis stems (`stems/*.ogg`), each verified at exactly `48.000000` seconds via `ffprobe`
  - 5 JSON charts (`charts/*.json`) including single notes and hold notes
- Built `src/lib/audioEngine.ts`: decodes all stems client-side, starts all `AudioBufferSourceNode`s on one shared `AudioContext.currentTime` timestamp, mutes/unmutes only the active part's `GainNode` on Miss/Hit with click-free ramping, and schedules metronome clicks for calibration. Optional `backing.ogg` is only fetched when `meta.hasBacking` is true.
- Built `src/game/highway.ts`: imperative HTML Canvas 5-lane (`A S D J K`) note highway running its own `requestAnimationFrame` loop outside React, driven strictly by `audioEngine.getSongTimeMs()`, with hold notes, hit bursts, judgment popups, and explicit stem-muted feedback.
- Built `src/lib/scoring.ts` & `src/lib/scoring.test.ts`: Perfect (±45 ms, 100 pts), Good (±100 ms, 60 pts), Miss, combo multiplier up to x4 (reset on Miss), hold ticks, and calibration offset averaging with outlier filtering.
- Built `src/app/page.tsx` (solo play screen) and `src/app/calibration/page.tsx` (tap-to-beat metronome + manual ±ms slider/buttons, saved per device in `localStorage`).
- Added `PRODUCT.md` capturing confirmed PRD scope and constraints.

### Automated Verification
- `npm test`: 5/5 passed
- `npm run typecheck`: passed
- `npm run build`: passed (production static build, `/` 8.17 kB, `/calibration` 3.98 kB)
- `ffprobe`: all 5 demo stems exactly `48.000000` s
- Contrast checker (`antislop-human`): verified primary text (16.32:1), secondary text (8.76:1 / 7.97:1), primary CTA (5.37:1 / 6.19:1), muted state (8.80:1 / 5.29:1), live indicator (7.44:1), and interactive borders (`#7b7065` on `#1e1b18`: 3.55:1)
- `impeccable detect`: `[]` (no findings)
- Browser QA on `http://localhost:3100`: zero console errors, zero 404s, verified part selection + hover contrast, playback start/progress/note rendering/miss muting/stop reset, calibration `+10 ms` save persistence to `/`, and reset to `0 ms`.

### Manual Checks Remaining Before Stage 2 Approval
- Play through the full 48-second demo song on a real keyboard across `lead`, `rhythm`, `bass`, and `keys` to confirm 60 fps feel, hold-note release behavior, and audible stem sync with zero drift.
- Test audio offset calibration on headphones (wired and Bluetooth if used) and verify saved offset feels locked to the beat.
- Verify OGG Vorbis decoding in every target desktop browser (especially Safari if needed).

### Deferred to Later Stages
- Stage 2: bot parts display, full results screen (score, accuracy, max combo per part), dedicated drum lane layout (`Space D F J K`), and key rebinding.
- Stage 3: multiplayer rooms, Socket.IO sync server, live teammate state, disconnect bot takeover.
- Stage 4: song upload, MIDI import, ZIP import, tap recorder.
- Stage 5: difficulty select, upload password, VPS HTTPS deploy.
