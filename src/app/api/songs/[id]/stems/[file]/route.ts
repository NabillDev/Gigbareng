import { NextResponse } from "next/server";
import { songStorage } from "@/lib/storage";
import { getAudioContentType } from "@/lib/uploadValidation";

const SAFE_STEM_FILE_RE = /^(drums|bass|rhythm|keys|lead|backing|vocals)\.(ogg|mp3)$/;

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string; file: string }> },
) {
  const { id, file } = await context.params;
  if (!SAFE_STEM_FILE_RE.test(file)) {
    return NextResponse.json({ error: "Invalid stem filename." }, { status: 400 });
  }
  try {
    const data = await songStorage.readSongFile(id, `stems/${file}`);
    return new NextResponse(new Uint8Array(data), {
      status: 200,
      headers: {
        "Content-Type": getAudioContentType(file),
        "Content-Length": String(data.length),
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch {
    return NextResponse.json({ error: "Stem not found." }, { status: 404 });
  }
}
