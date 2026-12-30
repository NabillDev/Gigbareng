import assert from "node:assert/strict";
import { io, type Socket } from "socket.io-client";
import { estimateClockOffset } from "../src/lib/clockSync.ts";
import type { RoomActionResult, RoomPlayer, RoomState } from "../src/lib/roomTypes.ts";

const URL = process.env.REALTIME_URL ?? "http://localhost:4001";

function connectClient(): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = io(URL, { transports: ["websocket"] });
    socket.once("connect", () => resolve(socket));
    socket.once("connect_error", reject);
  });
}

function emitAck<T>(socket: Socket, event: string, payload?: unknown): Promise<T> {
  return new Promise((resolve) => {
    if (payload === undefined) {
      socket.emit(event, (res: T) => resolve(res));
    } else {
      socket.emit(event, payload, (res: T) => resolve(res));
    }
  });
}

function waitFor<T>(socket: Socket, event: string, predicate: (data: T) => boolean): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timed out waiting for ${event}`));
    }, 5000);
    const handler = (data: T) => {
      if (predicate(data)) {
        clearTimeout(timer);
        socket.off(event, handler);
        resolve(data);
      }
    };
    socket.on(event, handler);
  });
}

async function main() {
  const [c1, c2, c3] = await Promise.all([
    connectClient(),
    connectClient(),
    connectClient(),
  ]);

  try {
    // 1. Multi-sample clock sync on all 3 clients
    for (const [idx, c] of [c1, c2, c3].entries()) {
      const samples = [];
      for (let i = 0; i < 6; i += 1) {
        const t0Ms = performance.now();
        const reply = await emitAck<{ t0Ms: number; serverNowMs: number }>(
          c,
          "sync:ping",
          { t0Ms },
        );
        const t1Ms = performance.now();
        samples.push({ t0Ms, t1Ms, serverNowMs: reply.serverNowMs });
      }
      const est = estimateClockOffset(samples);
      assert.ok(est && est.minRttMs < 100, `client ${idx + 1} clock sync ok`);
      console.log(`client ${idx + 1} synced: minRtt=${est.minRttMs}ms`);
    }

    // 2. Create room + join 2 friends
    const created = await emitAck<RoomActionResult>(c1, "room:create", {
      nickname: "Alice",
    });
    assert.equal(created.ok, true);
    const code = created.room!.code;
    assert.equal(code.length, 6);

    assert.equal(
      (await emitAck<RoomActionResult>(c2, "room:join", { code, nickname: "Bob" })).ok,
      true,
    );
    assert.equal(
      (await emitAck<RoomActionResult>(c3, "room:join", { code, nickname: "Cara" })).ok,
      true,
    );

    // 3. Unique parts, assetsLoaded, ready
    assert.equal((await emitAck<RoomActionResult>(c1, "room:claim-part", { part: "lead" })).ok, true);
    assert.equal((await emitAck<RoomActionResult>(c2, "room:claim-part", { part: "lead" })).ok, false);
    assert.equal((await emitAck<RoomActionResult>(c2, "room:claim-part", { part: "drums" })).ok, true);
    assert.equal((await emitAck<RoomActionResult>(c3, "room:claim-part", { part: "bass" })).ok, true);

    for (const c of [c1, c2, c3]) {
      await emitAck(c, "room:assets-loaded", { loaded: true });
      await emitAck(c, "room:set-ready", { ready: true });
    }

    // 4. Shared start timestamp
    const s1P = waitFor<{ startAtServerMs: number }>(c1, "game:start", () => true);
    const s2P = waitFor<{ startAtServerMs: number }>(c2, "game:start", () => true);
    const s3P = waitFor<{ startAtServerMs: number }>(c3, "game:start", () => true);

    const started = await emitAck<RoomActionResult>(c1, "room:start");
    assert.equal(started.ok, true);

    const [s1, s2, s3] = await Promise.all([s1P, s2P, s3P]);
    assert.equal(s1.startAtServerMs, s2.startAtServerMs);
    assert.equal(s2.startAtServerMs, s3.startAtServerMs);
    console.log(`shared startAtServerMs verified: ${s1.startAtServerMs}`);

    // 5. Teammate miss mute broadcast
    const muteSeen = waitFor<RoomPlayer>(
      c1,
      "game:player-progress",
      (p) => p.part === "drums" && p.isMuted === true && p.miss === 1,
    );
    c2.emit("game:progress", {
      score: 100,
      combo: 0,
      multiplier: 1,
      maxCombo: 1,
      perfect: 1,
      good: 0,
      miss: 1,
      accuracy: 50,
      isMuted: true,
    });
    await muteSeen;
    console.log("teammate miss mute broadcast verified");

    // 6. Player 3 disconnects mid-song -> BOT takeover
    const takeoverSeen = waitFor<RoomState>(
      c1,
      "room:state",
      (r) => Boolean(r.players.find((p) => p.part === "bass" && p.isBot && !p.isMuted)),
    );
    c3.disconnect();
    await takeoverSeen;
    console.log("disconnect BOT takeover verified");

    // 7. Remaining humans finish -> identical canonical results
    const r1P = waitFor<RoomState>(c1, "room:state", (r) => r.phase === "results");
    const r2P = waitFor<RoomState>(c2, "room:state", (r) => r.phase === "results");

    c1.emit("game:finish", {
      score: 1200,
      combo: 8,
      multiplier: 1,
      maxCombo: 8,
      perfect: 10,
      good: 2,
      miss: 1,
      accuracy: 86.2,
      isMuted: false,
    });
    c2.emit("game:finish", {
      score: 900,
      combo: 5,
      multiplier: 1,
      maxCombo: 6,
      perfect: 9,
      good: 0,
      miss: 2,
      accuracy: 81.8,
      isMuted: false,
    });

    const [r1, r2] = await Promise.all([r1P, r2P]);
    assert.deepEqual(r1.results, r2.results);
    assert.equal(r1.results?.length, 5);
    console.log(
      "unanimous final results verified:",
      r1.results?.map((r) => `${r.part}:${r.nickname}=${r.score}`).join(", "),
    );
  } finally {
    c1.disconnect();
    c2.disconnect();
    c3.disconnect();
  }
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
