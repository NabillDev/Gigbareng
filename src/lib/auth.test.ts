import assert from "node:assert/strict";
import { test } from "node:test";
import { RoomManager } from "../../server/roomManager.ts";
import {
  createSessionToken,
  verifyPasswordConstantTime,
  verifySessionToken,
} from "./auth.ts";

test("verifyPasswordConstantTime accepts exact match and rejects mismatches", () => {
  assert.equal(verifyPasswordConstantTime("band-secret", "band-secret"), true);
  assert.equal(verifyPasswordConstantTime("band-secre", "band-secret"), false);
  assert.equal(verifyPasswordConstantTime("", "band-secret"), false);
  assert.equal(verifyPasswordConstantTime("anything", ""), false);
});

test("session tokens verify when valid and reject tampering or expiry", () => {
  const now = 1_700_000_000_000;
  const token = createSessionToken("my-secret", now);
  assert.equal(verifySessionToken(token, "my-secret", now + 1000), true);
  assert.equal(verifySessionToken(token, "wrong-secret", now + 1000), false);
  assert.equal(verifySessionToken(`${token}a`, "my-secret", now + 1000), false);
  assert.equal(
    verifySessionToken(token, "my-secret", now + 25 * 60 * 60 * 1000),
    false,
  );
  assert.equal(verifySessionToken("bad.token", "my-secret", now), false);
});

test("RoomManager stores per-player difficulty and vocals toggle", () => {
  const rm = new RoomManager(() => []);
  const code = rm.createRoom("p1", "Alice").room!.code;
  rm.joinRoom("p2", code, "Bob");
  assert.equal(rm.setDifficulty("p1", "Easy").ok, true);
  assert.equal(rm.setDifficulty("p2", "Hard").ok, true);
  assert.equal(rm.setVocalsEnabled("p2", false).ok, false); // host only
  assert.equal(rm.setVocalsEnabled("p1", false).ok, true);
  const room = rm.getRoom(code)!;
  assert.equal(room.players.find((p) => p.id === "p1")?.difficulty, "Easy");
  assert.equal(room.players.find((p) => p.id === "p2")?.difficulty, "Hard");
  assert.equal(room.vocalsEnabled, false);
});
