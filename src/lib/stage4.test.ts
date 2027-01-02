import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import midiPkg from "@tonejs/midi";
import {
  convertMidiToChart,
  mapDrumMidiPitchToLane,
  thinChartNotes,
} from "./midiMapper.ts";
import {
  formatSongLoadStatus,
  getSongAssetBasePath,
  getStemDownloadUrls,
} from "./songLoader.ts";
import { LocalDiskStorage } from "./storage.ts";
import {
  detectAudioFormat,
  isSafeZipEntryPath,
  isValidMidiBuffer,
  isValidZipBuffer,
  validateGuitarAssignment,
} from "./uploadValidation.ts";

const { Midi } = midiPkg;

test("uploadValidation verifies magic bytes, extensions, and zip safety", () => {
  const oggBytes = Uint8Array.from([0x4f, 0x67, 0x67, 0x53, 0x00, 0x02]);
  const id3Mp3Bytes = Uint8Array.from([0x49, 0x44, 0x33, 0x03, 0x00]);
  const mpegMp3Bytes = Uint8Array.from([0xff, 0xfb, 0x90, 0x64]);
  const midiBytes = Uint8Array.from([0x4d, 0x54, 0x68, 0x64, 0x00, 0x00]);
  const zipBytes = Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
  const fakeBytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);

  assert.equal(detectAudioFormat("lead.ogg", oggBytes), "ogg");
  assert.equal(detectAudioFormat("lead.mp3", id3Mp3Bytes), "mp3");
  assert.equal(detectAudioFormat("lead.mp3", mpegMp3Bytes), "mp3");
  assert.equal(detectAudioFormat("lead.ogg", fakeBytes), null);
  assert.equal(detectAudioFormat("lead.mp3", oggBytes), null);

  assert.equal(isValidMidiBuffer("chart.mid", midiBytes), true);
  assert.equal(isValidMidiBuffer("chart.midi", midiBytes), true);
  assert.equal(isValidMidiBuffer("chart.mid", fakeBytes), false);

  assert.equal(isValidZipBuffer("stems.zip", zipBytes), true);
  assert.equal(isValidZipBuffer("stems.zip", fakeBytes), false);

  assert.equal(isSafeZipEntryPath("stems/drums.ogg"), true);
  assert.equal(isSafeZipEntryPath("../evil.ogg"), false);
  assert.equal(isSafeZipEntryPath("/etc/passwd"), false);
  assert.equal(isSafeZipEntryPath("a\\b.ogg"), false);

  assert.equal(validateGuitarAssignment("lead"), "lead");
  assert.equal(validateGuitarAssignment("rhythm"), "rhythm");
  assert.equal(validateGuitarAssignment("both"), null);
  assert.equal(validateGuitarAssignment(null), null);
});

test("LocalDiskStorage saves/reads safely and rejects path traversal", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "bandroom-storage-"));
  try {
    const store = new LocalDiskStorage(dir);
    await store.saveSongFile("song1", "stems/lead.ogg", Uint8Array.from([1, 2, 3]));
    assert.equal(await store.songFileExists("song1", "stems/lead.ogg"), true);
    const read = await store.readSongFile("song1", "stems/lead.ogg");
    assert.deepEqual([...read], [1, 2, 3]);

    await assert.rejects(() =>
      store.saveSongFile("../escape", "stems/lead.ogg", Uint8Array.from([1])),
    );
    await assert.rejects(() =>
      store.saveSongFile("song1", "../../evil.txt", Uint8Array.from([1])),
    );

    await store.deleteSong("song1");
    assert.equal(await store.songFileExists("song1", "stems/lead.ogg"), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("midiMapper maps melodic pitches, GM drums, holds, and thins per difficulty", () => {
  assert.equal(mapDrumMidiPitchToLane(36), 0); // kick
  assert.equal(mapDrumMidiPitchToLane(38), 1); // snare
  assert.equal(mapDrumMidiPitchToLane(42), 2); // hat
  assert.equal(mapDrumMidiPitchToLane(45), 3); // tom
  assert.equal(mapDrumMidiPitchToLane(49), 4); // crash

  const dense = [
    { timeMs: 1000, lane: 0, durationMs: 0 },
    { timeMs: 1090, lane: 1, durationMs: 0 },
    { timeMs: 1200, lane: 2, durationMs: 0 },
    { timeMs: 1450, lane: 3, durationMs: 0 },
  ];
  assert.equal(thinChartNotes(dense, "Hard").length, 4);
  assert.equal(thinChartNotes(dense, "Normal").length, 3);
  assert.equal(thinChartNotes(dense, "Easy").length, 2);

  const midi = new Midi();
  const track = midi.addTrack();
  track.addNote({ midi: 48, time: 0.5, duration: 0.6 }); // held low note
  track.addNote({ midi: 60, time: 1.5, duration: 0.2 }); // short mid note
  track.addNote({ midi: 72, time: 2.0, duration: 0.2 }); // short high note

  const chart = convertMidiToChart(midi.toArray(), "lead", "Normal");
  assert.equal(chart.notes.length, 3);
  assert.equal(chart.notes[0].lane, 0);
  assert.equal(chart.notes[0].durationMs, 600);
  assert.equal(chart.notes[2].lane, 4);
  assert.equal(chart.notes[2].durationMs, 0);
});

test("songLoader formats loading status and asset base paths cleanly", () => {
  assert.equal(
    formatSongLoadStatus({ phase: "metadata", loaded: 0, total: 5, bytesLoaded: 0 }),
    "Loading song metadata & charts...",
  );
  assert.equal(
    formatSongLoadStatus({
      phase: "downloading",
      loaded: 3,
      total: 6,
      bytesLoaded: 3 * 1024 * 1024,
    }),
    "Downloading stems (3 of 6 · 3.0 MB)",
  );
  assert.equal(
    formatSongLoadStatus({ phase: "decoding", loaded: 6, total: 6, bytesLoaded: 0 }),
    "Decoding stems (6 of 6)",
  );
  assert.equal(getSongAssetBasePath("demo"), "/songs/demo");

  const prevCdn = process.env.NEXT_PUBLIC_STEM_CDN_URL;
  try {
    delete process.env.NEXT_PUBLIC_STEM_CDN_URL;
    assert.deepEqual(
      getStemDownloadUrls("song1", "http://localhost:4001/songs/song1", "drums.mp3"),
      ["http://localhost:4001/songs/song1/stems/drums.mp3"],
    );

    process.env.NEXT_PUBLIC_STEM_CDN_URL = "https://stems.example.com/";
    assert.deepEqual(
      getStemDownloadUrls("song1", "http://localhost:4001/songs/song1", "drums.mp3"),
      [
        "https://stems.example.com/songs/song1/stems/drums.mp3",
        "http://localhost:4001/songs/song1/stems/drums.mp3",
      ],
    );
    assert.deepEqual(getStemDownloadUrls("demo", "/songs/demo", "drums.ogg"), [
      "/songs/demo/stems/drums.ogg",
    ]);
  } finally {
    if (prevCdn === undefined) delete process.env.NEXT_PUBLIC_STEM_CDN_URL;
    else process.env.NEXT_PUBLIC_STEM_CDN_URL = prevCdn;
  }
});
