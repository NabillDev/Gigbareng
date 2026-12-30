# Deploying BandRoom to a VPS (HTTPS + WebSockets)

This setup runs Next.js (`web`), the Socket.IO realtime server (`realtime`), and Caddy (`caddy`) behind automatic Let's Encrypt HTTPS with WebSocket proxying on `/socket.io/*`.

## Prerequisites
- A Linux VPS with Docker and Docker Compose installed.
- A DNS `A` record pointing your domain to the VPS IP address.
- Firewall allowing inbound TCP `80` and `443` (port `3000` and `4001` stay private inside Docker).

## Steps
1. Clone the repository on the VPS and copy the env template:
   ```bash
   cp .env.example .env
   ```
2. Edit `.env` and set:
   - `DOMAIN` to your real domain (for example `band.yourdomain.com`).
   - `UPLOAD_PASSWORD` to a strong shared password.
   - `SESSION_SECRET` to a random string (for example `openssl rand -hex 32`).
   - Leave `NEXT_PUBLIC_REALTIME_URL` empty so browsers connect to `https://<DOMAIN>/socket.io/*` through Caddy.
3. Start the stack:
   ```bash
   mkdir -p storage
   docker compose up -d --build
   ```
4. Verify:
   - `curl https://<DOMAIN>/health` returns `{"ok":true,"serverNowMs":...}`.
   - Open `https://<DOMAIN>` and confirm Solo Play loads.
   - Open `https://<DOMAIN>/multiplayer` and confirm `Server: Connected` with a live `Clock RTT`.
   - Open `https://<DOMAIN>/upload`, confirm it asks for `UPLOAD_PASSWORD`, and confirm `curl https://<DOMAIN>/api/songs` returns only the `demo` song when unauthenticated.

## Backups
All uploaded audio, charts, and the SQLite database live in `./storage` on the host. Back up that directory regularly.
