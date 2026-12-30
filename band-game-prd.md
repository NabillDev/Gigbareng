# PRD: Web Band Rhythm Game (working title: BandRoom)

## How to use this file
Give the AI coding tool the "Shared context" section plus ONE stage at a time. Do not start a stage until the previous one passes its "Done when" check.

---

## Shared context

### Product
A browser rhythm game where friends form a band and play one song together. Multiplayer first, solo supported. Desktop keyboard only for v1.

### Instruments
`drums`, `lead`, `rhythm`, `bass`, `keys`. Each song declares which parts it has. A part with no human player is played by a bot.

### Stack
- TypeScript everywhere
- Next.js + React for menus and lobby
- HTML Canvas for the note highway, outside React's render cycle
- Web Audio API for playback and timing
- Node.js + Socket.IO as a separate realtime server
- Prisma + SQLite for song metadata
- Local disk storage for audio, behind an interface so it can move to object storage

### Core rules
- The audio clock (`AudioContext.currentTime`) is the only source of truth for note timing. Never use `setTimeout` or frame counting.
- No audio is streamed between players. Every client downloads and decodes all stems before the song starts.
- The server owns room state and the start time. Clients judge their own hits and report results. This is a trusted friends-only game, so no anti-cheat in v1.

### Song package
```
song.json   { id, title, artist, durationMs, offsetMs, parts: [] }
stems/      one OGG per part, plus optional backing.ogg
charts/     one JSON per part
            { difficulty, notes: [{ timeMs, lane, durationMs }] }
```

### Controls (rebindable)
- Lead, rhythm, bass, keys: 5 lanes on `A S D J K`, hold notes supported
- Drums: kick `Space`, snare `D`, hi-hat `F`, tom `J`, cymbal `K`

### Scoring
- Perfect within ±45 ms (100 pts), Good within ±100 ms (60 pts), otherwise Miss
- Combo multiplier up to x4, reset on Miss

---

## Stage 1: Playable solo core
- Load one hardcoded song package from `/public/songs/demo`.
- Start all stems on the same scheduled audio time.
- Canvas note highway for one chosen instrument, with hit judging, hold notes, score and combo.
- On a Miss, mute that part's stem until the next successful hit.
- Calibration screen that saves an audio offset per device.

**Done when:** a full song is playable at 60 fps with no audible drift between stems.

## Stage 2: Bots and results
- Unclaimed parts play their stem normally and show as "BOT".
- Results screen: score, accuracy, max combo, per part.
- Add drum lane layout and key rebinding.

**Done when:** one player can finish a song with a full band.

## Stage 3: Multiplayer rooms
- Create or join a room with a 6-character code, up to 5 players, nickname only.
- Lobby: host picks the song, players claim one unique part, ready check, "Add bots for missing parts" toggle.
- Each client reports "assets loaded" before the host can start.
- Sync clocks with repeated ping samples, then send a start timestamp a few seconds ahead.
- Show teammates' live score, combo and misses. A teammate's miss mutes their stem locally.
- If a player disconnects, a bot takes over the part.

**Done when:** 3 devices on different networks start within 100 ms of each other and agree on the final scores.

## Stage 4: Song upload and charts
- Upload page: stems per part (OGG or MP3), title, artist.
- Accept a MIDI file per part (`@tonejs/midi`), map pitches to lanes, and thin dense sections per difficulty.
- Accept the ZIP from the stem separator tool.
- Tap recorder for parts without MIDI: play the stem, press lanes, save the chart, then adjust `offsetMs`.
- Separated audio has one `guitar` stem. Let the uploader assign it to `lead` or `rhythm`, never both.
- Validate file type and size, and generate server-side file names.

**Done when:** a new song goes from upload to playable without editing code.

## Stage 5: Polish and deploy
- Difficulty select per player (Easy, Normal, Hard).
- Protect uploads with a shared password. Songs are not publicly listed.
- Deploy to a VPS behind HTTPS with WebSocket support.

---

## Out of scope for v1
Mobile and touch, MIDI or guitar controllers, voice chat, public song sharing, accounts, full visual chart editor.
