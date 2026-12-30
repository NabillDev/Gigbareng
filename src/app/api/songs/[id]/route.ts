import { NextResponse } from "next/server";
import { isUploadRequestAuthorized } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getSongMetaById } from "@/lib/songRepo";
import { isEphemeralServerless, songStorage } from "@/lib/storage";

export const runtime = "nodejs";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const song = await getSongMetaById(id);
  if (!song) {
    return NextResponse.json({ error: "Song not found." }, { status: 404 });
  }
  return NextResponse.json(song);
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (isEphemeralServerless()) {
    return NextResponse.json(
      {
        error:
          "Saving metadata to local SQLite is disabled on Vercel serverless hosting.",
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

  const { id } = await context.params;
  if (id === "demo") {
    return NextResponse.json(
      { error: "Demo song metadata cannot be edited." },
      { status: 400 },
    );
  }

  const existing = await prisma.song.findUnique({ where: { id } });
  if (!existing) {
    return NextResponse.json({ error: "Song not found." }, { status: 404 });
  }

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const data: { offsetMs?: number; durationMs?: number } = {};
  if (typeof body.offsetMs === "number" && Number.isFinite(body.offsetMs)) {
    data.offsetMs = Math.max(-5000, Math.min(5000, Math.round(body.offsetMs)));
  }
  if (
    typeof body.durationMs === "number" &&
    Number.isFinite(body.durationMs) &&
    body.durationMs > 0
  ) {
    data.durationMs = Math.min(1800000, Math.round(body.durationMs));
  }

  const updated = await prisma.song.update({ where: { id }, data });
  const meta = await getSongMetaById(updated.id);
  if (meta) {
    await songStorage.saveSongFile(
      id,
      "song.json",
      Buffer.from(JSON.stringify(meta, null, 2)),
    );
  }
  return NextResponse.json({ ok: true, song: meta });
}
