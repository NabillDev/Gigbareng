# BandRoom Progress

## Stage 1: Playable solo core — Committed (`43158b3`)

**Date:** 2026-12-30

- Scaffolded Next.js 15 + React 19 + TypeScript app with self-hosted `Archivo` and `Overpass Mono` variable fonts (`public/fonts/`).
- Built demo song generator (`scripts/generate-demo-song.py`) and generated `/public/songs/demo` (48s, 120 BPM, 5 OGG Vorbis stems + 5 JSON charts).
- Built Web Audio engine (`src/lib/audioEngine.ts`), Canvas 5-lane highway (`src/game/highway.ts`), scoring (`src/lib/scoring.ts`), calibration (`src/lib/calibration.ts`, `src/app/calibration/page.tsx`), and solo play screen (`src/app/page.tsx`).
- Verified: 5/5 tests, typecheck, build, `ffprobe` stem durations (`48.000000` s each), contrast checks, `impeccable detect`, and browser QA.

## Stage 2: Bots and results — Implemented (pending manual check & approval)

**Date:** 2026-12-30

### Completed
- Regenerated demo `drums.ogg` and `charts/drums.json` (`198` notes) with synthesized tom fills (lane 3, `12` hits) and cymbal crashes (lane 4, `6` hits) so all 5 drum lanes are audible and playable.
- Enabled all 5 instruments (`Drums`, `Bass`, `Rhythm`, `Keys`, `Lead`) on Solo Play; unclaimed parts play their audio stem normally and show `BOT` in the Band strip while your part shows `YOU`.
- Updated `src/lib/scoring.ts` with `calculateAccuracy()` (Perfect `1.0`, Good `0.6`) and `simulateBotResult()` (reuses `applyJudgment` + `applyHoldTicks` for exact scoring parity).
- Built `src/components/ResultsView.tsx`: displayed when the song finishes with band total, per-part `Score`, `Accuracy`, `Max combo`, `P / G / M`, and `YOU` / `BOT` role badges, plus `Play Again` and `Back to Song Setup`.
- Updated `src/game/highway.ts` with dedicated **drum lane layout** (4 pad columns for Snare, Hi-hat, Tom, Cymbal + full-width kick bar rendered behind pad gems so simultaneous kick + snare hits stay legible) and support for rebound keys (`event.code` / `Space` normalized cleanly).
- Built `src/lib/keybindings.ts` and `src/app/controls/page.tsx`: per-layout (`melodic` and `drums`) key rebinding persisted to `localStorage`, automatic swap on key conflict, `Escape` to cancel, and per-layout / all-defaults reset.
- Blurred focused buttons on `Start Song` so `Space` triggers drum kick instead of re-clicking a button.
- Added `Controls` link to the shared top nav across `/`, `/controls`, and `/calibration`.

### Automated Verification
- `npm test`: **8/8 passed** (added accuracy, bot simulation with/without holds, key conflict swap, and `formatKeyLabel` tests).
- `npm run typecheck`: passed.
- `npm run build`: passed (`/` 10.1 kB, `/controls` 2.24 kB, `/calibration` 4.1 kB).
- Contrast check (`antislop-human`): verified `BOT` badge (`7.97:1`), `YOU` badge (`5.37:1`), and selected-hover (`14.13:1`).
- `impeccable detect`: `[]` (no findings).
- Browser QA on `http://localhost:3100`: 0 console errors, 0 failed network requests (`47` requests, zero 404s); verified all 5 parts, `YOU`/`BOT` tags, Drums 4-column + full-width `Kick: Space` canvas, `/controls` rebind + automatic conflict swap + live sync back to `/` + `Reset All Defaults`, full 48s song playback into `ResultsView` (`Band total 103,380`, all 5 parts), and `Play Again` reset.

### Manual Checks Remaining Before Stage 3 Approval
- Play through the full 48-second song on **Drums** with real keyboard (`Space D F J K`) to confirm kick bar visibility, simultaneous kick + snare feel, tom/cymbal audio alignment, and zero drift.
- Rebind keys in `/controls` (including swapping `Space` or another lane key) and play a song to confirm rebound keys feel instant and never scroll the page or misfire.
- Play a melodic part (`Lead` / `Bass` / `Keys` / `Rhythm`) to the end and verify your real accuracy, hold ticks, combo, and comparison against `BOT` rows on the Results screen.
- Check viewport fit on your desktop screen (at short `818px` heights the bottom `Kick: Space` bar sits slightly below the fold).

### Deferred to Later Stages
- Stage 3: multiplayer rooms (6-char code, max 5 players, lobby, asset-load barrier, ping clock sync, live teammate scores/mute, disconnect bot takeover).
- Stage 4: song upload, MIDI import, ZIP import, tap recorder.
- Stage 5: difficulty select, upload password, VPS HTTPS deploy.
