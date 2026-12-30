# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

delegated by PRD: TypeScript everywhere, Next.js + React for menus and screens, HTML Canvas for the note highway outside React's render cycle, Web Audio API for playback and timing (later stages add Node.js + Socket.IO, Prisma + SQLite, and local disk storage behind an interface).

## Users

Friends playing a song together as a band on desktop browsers using keyboards. Solo play is supported for practice and Stage 1 verification.

## Product Purpose

BandRoom is a browser rhythm game where each player takes one instrument stem (`drums`, `lead`, `rhythm`, `bass`, or `keys`) and plays along with synchronized stems. Success in Stage 1 means a full demo song plays smoothly at 60 fps with no audible drift between stems, accurate hit judging and hold notes, miss muting, and working per-device audio calibration.

## Positioning

Unlike single-track solo rhythm games, every instrument has its own separate audio stem decoded client-side before play. Missing a note mutes only that player's instrument until the next hit, so timing accuracy directly affects how the band sounds.

## Operating Context

Desktop browser with keyboard (`A S D J K` for lead, rhythm, bass, keys). Users may wear wired or wireless headphones, making per-device audio offset calibration essential.

## Capabilities and Constraints

- Confirmed from `band-game-prd.md` (inferred without an extra interview round to proceed directly with Stage 1).
- Stage 1 scope: load hardcoded `/public/songs/demo`, start all stems on the same scheduled `AudioContext.currentTime`, HTML Canvas note highway for one chosen melodic instrument, hit judging (Perfect ±45 ms / 100 pts, Good ±100 ms / 60 pts, else Miss), hold notes, combo multiplier up to x4 (reset on Miss), mute part stem on Miss until next hit, and calibration screen saving audio offset per device.
- Out of scope for Stage 1: bots/results screen/drum layout/key rebinding (Stage 2), multiplayer rooms (Stage 3), song upload/MIDI/tap recorder (Stage 4), difficulty select/password/deploy (Stage 5).
- Out of scope for v1: mobile/touch, MIDI or guitar controllers, voice chat, public song sharing, accounts, full visual chart editor.

## Evidence on Hand

- `band-game-prd.md` defines product rules, song package schema, scoring, and stage gates.
- Demo song assets under `public/songs/demo` will be synthesized locally as real OGG Vorbis stems and matching JSON charts (no real commercial tracks or fabricated claims).

## Product Principles

- Audio clock (`AudioContext.currentTime`) is the single source of truth for timing.
- Keep the note highway crisp, high-contrast, and outside React's render loop so 60 fps timing stays steady.
- Clear visual feedback for hit judgments, combo, hold sustain, and muted-stem state without clutter or distraction.
- Honest states everywhere: explicit loading progress, empty/missing song errors, and audio playback failure recovery.

## Accessibility & Inclusion

- High-contrast text and interactive borders (WCAG AA 4.5:1 text, 3:1 UI).
- Full keyboard reachability, visible focus rings, proper labels, and `prefers-reduced-motion` support on non-essential UI animations.
