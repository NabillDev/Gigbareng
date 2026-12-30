# BandRoom Progress

## Stage 1: Playable solo core — Committed (`43158b3`)

**Date:** 2026-12-30

- Next.js 15 + React 19 + TypeScript app, self-hosted `Archivo` and `Overpass Mono` fonts, 48s 120 BPM demo package (`/public/songs/demo`), Web Audio multi-stem engine, Canvas 5-lane highway, scoring, and calibration screen.

## Stage 2: Bots and results — Committed (`e57dfd9`)

**Date:** 2026-12-30

- Regenerated demo drums with tom fills and cymbal crashes (`198` notes), enabled all 5 parts, `BOT` unclaimed stems, `ResultsView`, drum lane layout (`Space` kick bar + 4 pad columns), and `/controls` key rebinding with automatic swap.

## Stage 3: Multiplayer rooms — Implemented (pending manual 3-device check & approval)

**Date:** 2026-12-30

### Completed
- Added `socket.io` and `socket.io-client` with separate Node.js + TypeScript realtime server (`server/index.ts`, port `4001`, `/health` endpoint, `npm run dev:server`).
- Built pure room state machine (`server/roomManager.ts`):
  - 6-character room codes, up to 5 players, unique nicknames.
  - Host song picker, unique instrument claim per player, ready check, `"Add bots for missing parts"` toggle.
  - Asset-load barrier (`room:assets-loaded`) before the host can start.
  - Shared `startAtServerMs` scheduled `3500 ms` ahead.
  - Live progress/miss-mute relay to teammates; mid-song disconnect converts the player's part to `BOT`, unmutes their stem locally, and finishes remaining notes deterministically.
  - Host handoff on disconnect and canonical server-broadcast final `results` array so every client displays identical scores.
- Built NTP-style ping clock sync (`src/lib/clockSync.ts`, `src/lib/socketClient.ts`): 8 monotonic `performance.now()` samples, keeping the lowest-RTT half to estimate server offset.
- Updated `src/lib/audioEngine.ts` with `startAllAt(scheduledAudioTimeSec, initialOffsetSec, initiallyMutedParts)` so every client locks all stems onto `AudioContext.currentTime` (seeking forward cleanly if a start message arrives late).
- Updated `src/game/highway.ts` with optional `onLiveUpdate`, pre-start countdown overlay driven strictly by negative `songTimeMs`, and fixed a latent negative-radius `ctx.arc()` crash when hit bursts were rendered after `stop("ready")` or song end.
- Built `src/app/multiplayer/page.tsx`: Create/Join room, Lobby (code copy, clock resync, song picker, bot toggle, 5-column part grid, player `LOADED`/`READY` status), live playing view (teammate score/combo/miss + local mute on teammate miss), and canonical `ResultsView`.
- Updated `src/components/ResultsView.tsx` to display player nicknames and server-sourced footnotes, and added `Multiplayer` to the shared top nav across all pages.
- Fixed Lobby CSS polish: scoped solo odd-last-child rule away from the 5-column lobby part grid, sized song `<select>` cleanly (`44px`), and improved disabled primary button contrast.
- Added `src/lib/room.test.ts` (clock sync + room lifecycle unit tests) and `scripts/test-multiplayer.ts` (3-client Socket.IO integration test).

### Automated Verification
- `npm test`: **13/13 passed** (`scoring.test.ts` + `room.test.ts`).
- `npm run typecheck`: passed.
- `npm run build`: passed (`/` 2.97 kB, `/multiplayer` 18.7 kB, `/controls` 2.25 kB, `/calibration` 4.18 kB).
- `impeccable detect`: `[]` (no findings).
- 3-client Socket.IO integration test (`node scripts/test-multiplayer.ts` against live `server/index.ts`):
  - All 3 clients synced (`minRtt=0.1-0.2ms`).
  - Identical `startAtServerMs` delivered to all 3 (`1798616774125`).
  - Live miss mute broadcast (`drums` `isMuted: true`) received by teammates.
  - Mid-song disconnect converted `bass` to `BOT` with `isMuted: false`.
  - Remaining clients received identical canonical final results (`drums:Bob=900`, `bass:Cara (BOT)=23340`, `rhythm:BOT=29260`, `keys:BOT=19410`, `lead:Alice=1200`).
- Browser QA on `http://localhost:3100/multiplayer`:
  - Connected to `4001` with live `Clock RTT` (`0.6-0.7 ms`), zero 404s or failed requests (`29` requests).
  - Lobby 5-column part grid aligned on one row, clean `44px` song select, legible disabled `Ready` / `Start Song` buttons, `Add bots` toggle switches `BOT`/`OPEN`, `LOADING` -> `LOADED` -> `READY` gate works.
  - Full 48s song playback finished with **zero console errors** (no `IndexSizeError`), miss muting fired on `Lead`, canonical Results displayed (`Band total 145,510`), and `Leave Room` returned cleanly to Create/Join.

### Manual Checks Remaining Before Stage 4 Approval ("Done when")
- Run both servers (`npm run dev:server` and `npm run dev` or `npm run start`) and test with **3 real devices on different networks** (or LAN + cellular hotspot via tunnel/VPS):
  - Verify all 3 start audibly within **100 ms** of each other.
  - Verify a teammate's miss actually mutes **only their stem** on your speakers until their next hit.
  - Verify disconnecting one device mid-song switches their label to `BOT`, unmutes their stem locally, and leaves all remaining devices showing identical final scores on the Results screen.
- Test Safari/Chrome/Firefox together if friends use mixed browsers.

### Deferred to Later Stages
- Stage 4: song upload (OGG/MP3), MIDI import (`@tonejs/midi`), ZIP import, tap recorder, guitar -> lead/rhythm assignment, server-side file validation & naming.
- Stage 5: difficulty select (Easy, Normal, Hard), shared upload password, VPS HTTPS + WebSocket deploy.
