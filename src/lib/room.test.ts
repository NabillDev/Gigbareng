import assert from "node:assert/strict";
import { test } from "node:test";
import { RoomManager } from "../../server/roomManager.ts";
import { estimateClockOffset } from "./clockSync.ts";

const DEMO_CHARTS = {
  drums: [
    { timeMs: 1000, lane: 0, durationMs: 0 },
    { timeMs: 2000, lane: 1, durationMs: 0 },
  ],
  bass: [{ timeMs: 1000, lane: 0, durationMs: 500 }],
  rhythm: [{ timeMs: 1000, lane: 2, durationMs: 0 }],
  keys: [{ timeMs: 1000, lane: 4, durationMs: 0 }],
  lead: [{ timeMs: 1000, lane: 0, durationMs: 0 }],
};

function makeManager() {
  return new RoomManager((_songId, part) => DEMO_CHARTS[part] ?? []);
}

test("estimateClockOffset rejects high-RTT spikes and computes median offset", () => {
  assert.equal(estimateClockOffset([]), null);
  const estimate = estimateClockOffset([
    { t0Ms: 100, t1Ms: 120, serverNowMs: 1110 }, // rtt 20, offset 1000
    { t0Ms: 200, t1Ms: 218, serverNowMs: 1207 }, // rtt 18, offset 998
    { t0Ms: 300, t1Ms: 600, serverNowMs: 1900 }, // rtt 300 (spike, ignored)
    { t0Ms: 400, t1Ms: 422, serverNowMs: 1413 }, // rtt 22, offset 1002
  ]);
  assert.ok(estimate);
  assert.equal(estimate.minRttMs, 18);
  assert.equal(estimate.offsetMs, 999);
});

test("RoomManager enforces 6-char codes, max 5 players, and unique parts", () => {
  const rm = makeManager();
  const created = rm.createRoom("p1", "Alice");
  assert.equal(created.ok, true);
  const code = created.room!.code;
  assert.equal(code.length, 6);

  for (let i = 2; i <= 5; i += 1) {
    assert.equal(rm.joinRoom(`p${i}`, code, `P${i}`).ok, true);
  }
  const sixth = rm.joinRoom("p6", code, "Overflow");
  assert.equal(sixth.ok, false);

  assert.equal(rm.claimPart("p1", "lead").ok, true);
  assert.equal(rm.claimPart("p2", "lead").ok, false);
  assert.equal(rm.claimPart("p2", "drums").ok, true);
});

test("RoomManager gates start on part, assetsLoaded, and ready", () => {
  const rm = makeManager();
  const code = rm.createRoom("h1", "Host").room!.code;
  rm.joinRoom("g1", code, "Guest");

  rm.claimPart("h1", "lead");
  rm.claimPart("g1", "bass");
  rm.setReady("h1", true);
  rm.setReady("g1", true);
  rm.setAssetsLoaded("h1", true);

  assert.equal(rm.startGame("h1", 5000).ok, false);
  rm.setAssetsLoaded("g1", true);
  assert.equal(rm.startGame("g1", 5000).ok, false); // host only

  const started = rm.startGame("h1", 5000);
  assert.equal(started.ok, true);
  assert.equal(started.room!.startAtServerMs, 10000);
  assert.equal(started.room!.phase, "playing");
});

test("RoomManager hands disconnected player to BOT and computes unanimous results", () => {
  const rm = makeManager();
  const code = rm.createRoom("h1", "Host").room!.code;
  rm.joinRoom("g1", code, "Guest");
  rm.joinRoom("g2", code, "Third");

  rm.claimPart("h1", "lead");
  rm.claimPart("g1", "drums");
  rm.claimPart("g2", "bass");
  for (const id of ["h1", "g1", "g2"]) {
    rm.setAssetsLoaded(id, true);
    rm.setReady(id, true);
  }
  rm.startGame("h1", 10000);

  // Guest hits note 1 (at 1000ms) then disconnects at 1500ms song elapsed.
  rm.updatePlayerProgress("g1", {
    score: 100,
    combo: 1,
    multiplier: 1,
    maxCombo: 1,
    perfect: 1,
    good: 0,
    miss: 0,
    accuracy: 100,
    isMuted: false,
  });
  const afterLeave = rm.leaveRoom("g1", 16500);
  assert.ok(afterLeave?.room);
  const g1 = afterLeave.room.players.find((p) => p.id === "g1")!;
  assert.equal(g1.isBot, true);
  assert.equal(g1.isMuted, false);

  rm.finishPlayer("h1", {
    score: 100,
    combo: 1,
    multiplier: 1,
    maxCombo: 1,
    perfect: 1,
    good: 0,
    miss: 0,
    accuracy: 100,
    isMuted: false,
  });
  const final = rm.finishPlayer("g2", {
    score: 150,
    combo: 1,
    multiplier: 1,
    maxCombo: 1,
    perfect: 1,
    good: 0,
    miss: 0,
    accuracy: 100,
    isMuted: false,
  });

  assert.equal(final?.allFinished, true);
  assert.equal(final?.room.phase, "results");
  assert.equal(final?.room.results?.length, 5); // 2 humans + 1 takeover + 2 bots
  const drumsRow = final?.room.results?.find((r) => r.part === "drums");
  assert.equal(drumsRow?.isBotTakeover, true);
  assert.equal(drumsRow?.score, 200); // 100 played + 100 bot-finished note at 2000ms
});

test("RoomManager reassigns host if host disconnects in lobby", () => {
  const rm = makeManager();
  const code = rm.createRoom("h1", "Host").room!.code;
  rm.joinRoom("g1", code, "Guest");
  const left = rm.leaveRoom("h1");
  assert.equal(left?.room?.hostId, "g1");
  assert.equal(left?.room?.players.length, 1);
});

test("RoomManager keeps sanitized breakdown for humans and omits it for bots", () => {
  const rm = makeManager();
  const code = rm.createRoom("h1", "Host").room!.code;
  rm.claimPart("h1", "lead");
  rm.setAssetsLoaded("h1", true);
  rm.setReady("h1", true);
  rm.startGame("h1", 10000);

  const final = rm.finishPlayer("h1", {
    score: 200,
    combo: 2,
    multiplier: 1,
    maxCombo: 2,
    perfect: 2,
    good: 0,
    miss: 0,
    accuracy: 100,
    isMuted: false,
    breakdown: {
      buckets: [
        { p: 2, g: 0, m: 0 },
        { p: 0, g: 0, m: 0 },
      ],
      avgDeltaMs: -4,
      earlyCount: 0,
      onTimeCount: 2,
      lateCount: 0,
    },
  });

  const hostRow = final?.room.results?.find((r) => r.playerId === "h1");
  const botRow = final?.room.results?.find((r) => r.role === "bot");
  assert.equal(hostRow?.breakdown?.buckets.length, 2);
  assert.equal(hostRow?.breakdown?.avgDeltaMs, -4);
  assert.equal(botRow?.breakdown, undefined);
});
