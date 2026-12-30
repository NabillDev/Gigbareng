import { NextResponse } from "next/server";
import { isUploadRequestAuthorized } from "@/lib/auth";
import { isEphemeralServerless, songStorage } from "@/lib/storage";
import { ALL_PARTS, type ChartNote, type InstrumentPart } from "@/lib/types";

export const runtime = "nodejs";

const VALID_PARTS = new Set<string>(ALL_PARTS);

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string; part: string }> },
) {
  const { id, part } = await context.params;
  if (!VALID_PARTS.has(part)) {
    return NextResponse.json({ error: "Invalid instrument part." }, { status: 400 });
  }
  try {
    const raw = await songStorage.readSongFile(id, `charts/${part}.json`);
    return new NextResponse(new Uint8Array(raw), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return NextResponse.json({ error: "Chart not found." }, { status: 404 });
  }
}

export async function PUT(
  req: Request,
  context: { params: Promise<{ id: string; part: string }> },
) {
  if (isEphemeralServerless()) {
    return NextResponse.json(
      {
        error:
          "Saving charts to local disk is disabled on Vercel serverless hosting.",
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

  const { id, part } = await context.params;
  if (id === "demo") {
    return NextResponse.json(
      { error: "Demo song charts cannot be overwritten." },
      { status: 400 },
    );
  }
  if (!VALID_PARTS.has(part)) {
    return NextResponse.json({ error: "Invalid instrument part." }, { status: 400 });
  }

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || !Array.isArray(body.notes)) {
    return NextResponse.json({ error: "Chart must include a notes array." }, { status: 400 });
  }

  const cleanedNotes: ChartNote[] = [];
  for (const item of body.notes) {
    if (!item || typeof item !== "object") continue;
    const n = item as Record<string, unknown>;
    if (
      typeof n.timeMs !== "number" ||
      typeof n.lane !== "number" ||
      typeof n.durationMs !== "number" ||
      !Number.isFinite(n.timeMs) ||
      !Number.isFinite(n.lane) ||
      !Number.isFinite(n.durationMs)
    ) {
      continue;
    }
    const lane = Math.round(n.lane);
    if (lane < 0 || lane > 4) continue;
    cleanedNotes.push({
      timeMs: Math.max(0, Math.round(n.timeMs)),
      lane,
      durationMs: part === "drums" ? 0 : Math.max(0, Math.min(8000, Math.round(n.durationMs))),
    });
  }
  cleanedNotes.sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane);

  const difficulty =
    typeof body.difficulty === "string" && body.difficulty.trim()
      ? body.difficulty.trim().slice(0, 20)
      : "Normal";

  const chart = { difficulty, notes: cleanedNotes };
  await songStorage.saveSongFile(
    id,
    `charts/${part as InstrumentPart}.json`,
    Buffer.from(JSON.stringify(chart, null, 2)),
  );

  return NextResponse.json({ ok: true, part, noteCount: cleanedNotes.length });
}
