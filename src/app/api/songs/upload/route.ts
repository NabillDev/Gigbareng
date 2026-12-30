import JSZip from "jszip";
import path from "node:path";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { isUploadRequestAuthorized } from "@/lib/auth";
import { convertMidiToChart } from "@/lib/midiMapper";
import { isEphemeralServerless, songStorage } from "@/lib/storage";
import { ALL_PARTS, type ChartData, type InstrumentPart } from "@/lib/types";
import {
  buildStemFilename,
  detectAudioFormat,
  generateServerSongId,
  isSafeZipEntryPath,
  isValidMidiBuffer,
  isValidZipBuffer,
  MAX_AUDIO_BYTES,
  MAX_MIDI_BYTES,
  MAX_ZIP_BYTES,
  validateGuitarAssignment,
} from "@/lib/uploadValidation";

export const runtime = "nodejs";

async function readFileBytes(file: File, maxBytes: number, label: string): Promise<Uint8Array> {
  if (file.size === 0) {
    throw new Error(`${label} is empty.`);
  }
  if (file.size > maxBytes) {
    const mb = Math.round(maxBytes / (1024 * 1024));
    throw new Error(`${label} exceeds the ${mb} MB limit.`);
  }
  return new Uint8Array(await file.arrayBuffer());
}

function resolveStemNameFromZipEntry(entryPath: string): string | null {
  const base = path.posix.basename(entryPath).toLowerCase();
  const ext = path.posix.extname(base);
  if (ext !== ".ogg" && ext !== ".mp3") return null;
  return base.slice(0, -ext.length);
}

export async function POST(req: Request) {
  if (isEphemeralServerless()) {
    return NextResponse.json(
      {
        error:
          "Local disk uploads are disabled on Vercel serverless hosting. Configure external storage + Postgres, or run on a VPS with Docker Compose.",
      },
      { status: 501 },
    );
  }

  const auth = isUploadRequestAuthorized(req);
  if (!auth.configured) {
    return NextResponse.json(
      { error: "UPLOAD_PASSWORD is not configured on the server." },
      { status: 503 },
    );
  }
  if (!auth.authorized) {
    return NextResponse.json(
      { error: "Unlock uploads with the shared password first." },
      { status: 401 },
    );
  }

  let createdSongId: string | null = null;
  try {
    const form = await req.formData();
    const mode = String(form.get("mode") ?? "stems");
    const title = String(form.get("title") ?? "").trim().slice(0, 80);
    const artist = String(form.get("artist") ?? "").trim().slice(0, 80) || "Unknown artist";
    const rawDurationMs = Number(form.get("durationMs") ?? 0);
    const rawOffsetMs = Number(form.get("offsetMs") ?? 0);
    const guitarAssignment = validateGuitarAssignment(
      form.get("guitarAssignment")?.toString(),
    );

    if (!title) {
      return NextResponse.json({ error: "Song title is required." }, { status: 400 });
    }

    const offsetMs = Number.isFinite(rawOffsetMs)
      ? Math.max(-5000, Math.min(5000, Math.round(rawOffsetMs)))
      : 0;
    let durationMs = Number.isFinite(rawDurationMs) && rawDurationMs > 0
      ? Math.min(1800000, Math.round(rawDurationMs))
      : 60000;

    const songId = generateServerSongId();
    const stemFiles: Partial<Record<InstrumentPart, string>> = {};
    const stemPayloads = new Map<string, Uint8Array>();
    let backingFile: string | null = null;
    let source: "upload" | "zip" = "upload";

    if (mode === "zip") {
      source = "zip";
      const zipField = form.get("zip");
      if (!(zipField instanceof File)) {
        return NextResponse.json({ error: "Upload a ZIP file from the stem separator tool." }, { status: 400 });
      }
      const zipBytes = await readFileBytes(zipField, MAX_ZIP_BYTES, "ZIP archive");
      if (!isValidZipBuffer(zipField.name, zipBytes)) {
        return NextResponse.json({ error: "Uploaded file is not a valid ZIP archive." }, { status: 400 });
      }

      const zip = await JSZip.loadAsync(zipBytes);
      let hasGuitarStem = false;
      const candidateEntries: Array<{ stemKey: string; filename: string; entry: JSZip.JSZipObject }> = [];

      for (const [entryPath, entry] of Object.entries(zip.files)) {
        if (!isSafeZipEntryPath(entryPath)) {
          return NextResponse.json(
            { error: "ZIP contains an unsafe file path." },
            { status: 400 },
          );
        }
        if (entry.dir) continue;
        const base = path.posix.basename(entryPath).toLowerCase();

        if (base === "song.json") {
          try {
            const rawJson = await entry.async("string");
            const meta = JSON.parse(rawJson) as Record<string, unknown>;
            if (typeof meta.duration === "number" && meta.duration > 0) {
              durationMs = Math.round(meta.duration * 1000);
            } else if (typeof meta.durationMs === "number" && meta.durationMs > 0) {
              durationMs = Math.round(meta.durationMs);
            }
          } catch {
            // Ignore malformed companion song.json and use client/default duration.
          }
          continue;
        }

        const stemKey = resolveStemNameFromZipEntry(entryPath);
        if (!stemKey) continue;
        if (stemKey === "guitar") hasGuitarStem = true;
        candidateEntries.push({ stemKey, filename: base, entry });
      }

      if (hasGuitarStem && !guitarAssignment) {
        return NextResponse.json(
          { error: "This ZIP contains a single guitar stem. Assign it to either lead or rhythm." },
          { status: 400 },
        );
      }

      for (const item of candidateEntries) {
        const bytes = await item.entry.async("uint8array");
        if (bytes.length > MAX_AUDIO_BYTES) {
          return NextResponse.json(
            { error: `Stem ${item.filename} exceeds the 25 MB limit.` },
            { status: 400 },
          );
        }
        const fmt = detectAudioFormat(item.filename, bytes);
        if (!fmt) {
          return NextResponse.json(
            { error: `Stem ${item.filename} is not a valid OGG or MP3 file.` },
            { status: 400 },
          );
        }

        let mappedPart: InstrumentPart | "backing" | null = null;
        if (item.stemKey === "drums") mappedPart = "drums";
        else if (item.stemKey === "bass") mappedPart = "bass";
        else if (item.stemKey === "keys" || item.stemKey === "piano") mappedPart = "keys";
        else if (item.stemKey === "lead") mappedPart = "lead";
        else if (item.stemKey === "rhythm") mappedPart = "rhythm";
        else if (item.stemKey === "guitar") mappedPart = guitarAssignment;
        else if (item.stemKey === "backing" && !backingFile) mappedPart = "backing";
        else if ((item.stemKey === "vocals" || item.stemKey === "other") && !backingFile) {
          mappedPart = "backing";
        }

        if (!mappedPart) continue;
        const storedName = buildStemFilename(mappedPart, fmt);
        if (mappedPart === "backing") {
          backingFile = storedName;
          stemPayloads.set(storedName, bytes);
        } else {
          if (stemFiles[mappedPart]) {
            return NextResponse.json(
              { error: `Duplicate stem assigned to ${mappedPart}.` },
              { status: 400 },
            );
          }
          stemFiles[mappedPart] = storedName;
          stemPayloads.set(storedName, bytes);
        }
      }
    } else {
      // Direct stems upload mode
      const guitarField = form.get("stem_guitar");
      if (guitarField instanceof File && guitarField.size > 0) {
        if (!guitarAssignment) {
          return NextResponse.json(
            { error: "Assign the guitar stem to either lead or rhythm." },
            { status: 400 },
          );
        }
        const bytes = await readFileBytes(guitarField, MAX_AUDIO_BYTES, "Guitar stem");
        const fmt = detectAudioFormat(guitarField.name, bytes);
        if (!fmt) {
          return NextResponse.json(
            { error: "Guitar stem must be a valid OGG or MP3 file." },
            { status: 400 },
          );
        }
        const storedName = buildStemFilename(guitarAssignment, fmt);
        stemFiles[guitarAssignment] = storedName;
        stemPayloads.set(storedName, bytes);
      }

      for (const part of ALL_PARTS) {
        const field = form.get(`stem_${part}`);
        if (!(field instanceof File) || field.size === 0) continue;
        if (stemFiles[part]) {
          return NextResponse.json(
            { error: `Cannot assign both a guitar stem and a separate ${part} stem.` },
            { status: 400 },
          );
        }
        const bytes = await readFileBytes(field, MAX_AUDIO_BYTES, `${part} stem`);
        const fmt = detectAudioFormat(field.name, bytes);
        if (!fmt) {
          return NextResponse.json(
            { error: `${part} stem must be a valid OGG or MP3 file.` },
            { status: 400 },
          );
        }
        const storedName = buildStemFilename(part, fmt);
        stemFiles[part] = storedName;
        stemPayloads.set(storedName, bytes);
      }

      const backingField = form.get("stem_backing");
      if (backingField instanceof File && backingField.size > 0) {
        const bytes = await readFileBytes(backingField, MAX_AUDIO_BYTES, "Backing stem");
        const fmt = detectAudioFormat(backingField.name, bytes);
        if (!fmt) {
          return NextResponse.json(
            { error: "Backing stem must be a valid OGG or MP3 file." },
            { status: 400 },
          );
        }
        backingFile = buildStemFilename("backing", fmt);
        stemPayloads.set(backingFile, bytes);
      }
    }

    const parts = ALL_PARTS.filter((p) => Boolean(stemFiles[p]));
    if (parts.length === 0) {
      return NextResponse.json(
        { error: "Include at least one valid instrument stem (OGG or MP3)." },
        { status: 400 },
      );
    }

    // Parse optional MIDI files into charts before persisting to disk.
    const charts = new Map<InstrumentPart, ChartData>();
    for (const part of parts) {
      const midiField = form.get(`midi_${part}`);
      if (midiField instanceof File && midiField.size > 0) {
        const midiBytes = await readFileBytes(midiField, MAX_MIDI_BYTES, `${part} MIDI`);
        if (!isValidMidiBuffer(midiField.name, midiBytes)) {
          return NextResponse.json(
            { error: `${part} MIDI file is invalid (must be a .mid/.midi file).` },
            { status: 400 },
          );
        }
        try {
          charts.set(part, convertMidiToChart(midiBytes, part, "Hard"));
        } catch {
          return NextResponse.json(
            { error: `Could not parse MIDI file for ${part}.` },
            { status: 400 },
          );
        }
      } else {
        charts.set(part, { difficulty: "Normal", notes: [] });
      }
    }

    // Persist validated files via the SongStorage abstraction.
    createdSongId = songId;
    for (const [filename, bytes] of stemPayloads.entries()) {
      await songStorage.saveSongFile(songId, `stems/${filename}`, bytes);
    }
    for (const [part, chart] of charts.entries()) {
      await songStorage.saveSongFile(
        songId,
        `charts/${part}.json`,
        Buffer.from(JSON.stringify(chart, null, 2)),
      );
    }

    const songMeta = {
      id: songId,
      title,
      artist,
      durationMs,
      offsetMs,
      parts,
      stemFiles,
      backingFile: backingFile ?? undefined,
      hasBacking: Boolean(backingFile),
      source,
    };

    await songStorage.saveSongFile(
      songId,
      "song.json",
      Buffer.from(JSON.stringify(songMeta, null, 2)),
    );

    await prisma.song.create({
      data: {
        id: songId,
        title,
        artist,
        durationMs,
        offsetMs,
        partsJson: JSON.stringify(parts),
        stemFiles: JSON.stringify(stemFiles),
        backingFile,
        hasBacking: Boolean(backingFile),
        source,
      },
    });

    const missingChartParts = parts.filter((p) => (charts.get(p)?.notes.length ?? 0) === 0);

    return NextResponse.json({
      ok: true,
      song: songMeta,
      chartCounts: Object.fromEntries(
        parts.map((p) => [p, charts.get(p)?.notes.length ?? 0]),
      ),
      missingChartParts,
    });
  } catch (err) {
    if (createdSongId) {
      await songStorage.deleteSong(createdSongId).catch(() => {});
    }
    const message = err instanceof Error ? err.message : "Upload failed.";
    console.error("POST /api/songs/upload failed:", err);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
