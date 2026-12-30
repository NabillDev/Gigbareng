# Deploy Gigbareng on Vercel

Gigbareng consists of two parts:
1. **Next.js web app** (`src/app/`): song search, Solo Play, Controls, Calibration, Upload UI, and Multiplayer client UI.
2. **Socket.IO realtime server** (`server/index.ts`): manages multiplayer rooms and synchronized starts.

## What works immediately on Vercel

After pushing this repo to GitHub and importing it into Vercel (no extra database required):
- **Home song search** (`/`) with the bundled demo song (`public/songs/demo/`)
- **Solo Play** (`/play?song=demo`) with 5-second countdown, pause/home menu (`Esc`), and Vocals toggle (for songs that have a vocal stem)
- **Controls** (`/controls`) and **Calibration** (`/calibration`) saved in browser `localStorage`

`vercel.json` runs `npx prisma generate && npm run build` so the Next.js build succeeds without a local SQLite database. When `VERCEL=1` and `SONG_STORAGE_DIR` is not set:
- `GET /api/songs` safely returns the demo song instead of returning HTTP 500.
- Write routes (`POST /api/songs/upload`, `PATCH /api/songs/[id]`, `PUT /api/songs/[id]/charts/[part]`) return HTTP `501` with a clear message instead of failing on a read-only filesystem.
- `/upload` displays a read-only hosting notice with a direct link to play the demo song.

Local songs inside `storage/songs/` and `storage/bandroom.db` are gitignored, so personal stems (such as Oasis or Dewa 19) are not pushed to GitHub or deployed to Vercel.

## Step 1: Deploy the Next.js app to Vercel

1. Push your commits to GitHub.
2. In Vercel, click **Add New Project** and import the repository.
3. Keep the default Framework Preset (**Next.js**). Vercel reads `vercel.json` automatically.
4. Click **Deploy**.

## Step 2: Enable Multiplayer (separate realtime server)

Vercel Serverless Functions do not support persistent WebSocket servers. Host `server/index.ts` separately using the included `Dockerfile.server` on Railway, Render, Fly.io, or a VPS.

1. Deploy this repo using `Dockerfile.server`.
2. Set these environment variables on the realtime host:
   - `REALTIME_PORT=4001` (or `PORT`, if injected automatically by your host)
   - `CLIENT_ORIGIN=https://<your-app>.vercel.app`
3. Back in Vercel **Project Settings -> Environment Variables**, add:
   - `NEXT_PUBLIC_REALTIME_URL=https://<your-realtime-host>`
4. Redeploy the Vercel project so the client picks up `NEXT_PUBLIC_REALTIME_URL`.

## Optional: Persistent custom uploads on Vercel

Vercel's filesystem is ephemeral and cannot persist SQLite (`storage/bandroom.db`) or uploaded audio files (`storage/songs/`). You have two options if you want persistent uploads:
- **Fastest option**: deploy the full stack (Next.js, Socket.IO, SQLite, local stems) on a single VPS using `docker-compose.yml` and `Caddyfile`. See `DEPLOY.md`.
- **Serverless option**: replace SQLite in `prisma/schema.prisma` with Postgres (e.g. Neon or Supabase) and implement the `SongStorage` interface in `src/lib/storage.ts` with object storage (e.g. Vercel Blob or Cloudflare R2).
