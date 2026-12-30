import { io, type Socket } from "socket.io-client";
import { type ClockEstimate, type ClockSample, estimateClockOffset } from "./clockSync.ts";

export function getRealtimeServerUrl(): string {
  if (process.env.NEXT_PUBLIC_REALTIME_URL) {
    return process.env.NEXT_PUBLIC_REALTIME_URL;
  }
  if (typeof window !== "undefined") {
    // Behind HTTPS reverse proxy (e.g. Caddy), route WebSockets via same origin.
    if (window.location.protocol === "https:") {
      return window.location.origin;
    }
    return `http://${window.location.hostname}:4001`;
  }
  return "http://localhost:4001";
}

export function createRealtimeSocket(): Socket {
  return io(getRealtimeServerUrl(), {
    transports: ["websocket", "polling"],
    autoConnect: true,
    reconnection: true,
    reconnectionAttempts: 5,
  });
}

function sendPing(socket: Socket): Promise<ClockSample> {
  return new Promise((resolve, reject) => {
    const t0Ms = performance.now();
    const timer = window.setTimeout(() => {
      reject(new Error("Clock sync ping timed out."));
    }, 2000);
    socket.emit(
      "sync:ping",
      { t0Ms },
      (reply: { t0Ms: number; serverNowMs: number }) => {
        window.clearTimeout(timer);
        const t1Ms = performance.now();
        resolve({
          t0Ms,
          t1Ms,
          serverNowMs: reply.serverNowMs,
        });
      },
    );
  });
}

export async function runClockSync(
  socket: Socket,
  sampleCount = 8,
): Promise<ClockEstimate | null> {
  const samples: ClockSample[] = [];
  for (let i = 0; i < sampleCount; i += 1) {
    try {
      const sample = await sendPing(socket);
      samples.push(sample);
    } catch {
      // Skip timed-out sample and continue collecting the rest.
    }
    if (i < sampleCount - 1) {
      await new Promise((r) => window.setTimeout(r, 80));
    }
  }
  return estimateClockOffset(samples);
}
