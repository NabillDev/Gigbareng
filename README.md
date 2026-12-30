# Gigbareng

Web band rhythm game where each player picks one instrument stem (`drums`, `bass`, `rhythm`, `keys`, or `lead`) and plays along in sync with Web Audio API stems.

## Run locally

```bash
npm install
npx prisma generate
npx prisma db push
npm run dev
```

For multiplayer rooms (optional in local dev):

```bash
npm run dev:server
```

## Deploy

- Vercel (Next.js app + demo song, plus separate realtime server for multiplayer): see [VERCEL_DEPLOY.md](VERCEL_DEPLOY.md)
- VPS with Docker Compose + Caddy (full stack including persistent uploads): see [DEPLOY.md](DEPLOY.md)
