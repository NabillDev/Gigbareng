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
- Replace SQLite in `prisma/schema.prisma` with Postgres (e.g. Neon or Supabase) if you also want persistent metadata uploads.

## Step 3: Fast stem downloads via Cloudflare R2 CDN (optional)

Downloading stems straight through a home tunnel can feel slow when friends join from other networks. You can mirror the `.mp3` stems in `storage/songs/` to a public Cloudflare R2 bucket while keeping song metadata and multiplayer sockets on your realtime server:

1. Create a public bucket in Cloudflare R2 (for example `gigbareng-stems`) and enable public `r2.dev` access or attach a custom subdomain like `https://stems.gigbareng.dnxzia.com`.
2. Allow `GET` and `HEAD` from your web origin (`https://gigbareng.dnxzia.com` and `http://localhost:3000`) in the bucket's CORS policy.
3. Authenticate Wrangler once (`npx wrangler login`) and sync local stems from `storage/songs/`:
   ```bash
   R2_BUCKET=gigbareng-stems npm run sync:r2
   ```
   Pass `--dry-run` first if you want to preview the files before uploading.
4. Set `NEXT_PUBLIC_STEM_CDN_URL=https://stems.gigbareng.dnxzia.com` in Vercel **Environment Variables** and redeploy. If an object is missing on R2, Gigbareng automatically falls back to your realtime server.

## Step 4: One-click Discord room invites (optional)

Players can invite friends straight to a Discord channel from the Multiplayer lobby using **Share to Discord** (Components V2).

- Either paste a channel webhook URL in the lobby UI (saved in browser `localStorage`), or
- Set `DISCORD_WEBHOOK_URL=https://discord.com/api/webhooks/...` in Vercel **Environment Variables** so anyone hosting a room can share with one click without pasting a webhook.
