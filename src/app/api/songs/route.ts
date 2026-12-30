import { NextResponse } from "next/server";
import { isUploadRequestAuthorized } from "@/lib/auth";
import { DEMO_SONG_META, listAllSongs } from "@/lib/songRepo";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const auth = isUploadRequestAuthorized(req);
    const allowPublicLibrary = process.env.PUBLIC_SONG_LIST === "true";
    // Keep uploaded songs private unless unlocked or explicitly enabled in local .env.
    if (!auth.authorized && !allowPublicLibrary) {
      return NextResponse.json({
        songs: [DEMO_SONG_META],
        privateListingLocked: true,
      });
    }
    const songs = await listAllSongs();
    return NextResponse.json({ songs, privateListingLocked: false });
  } catch (err) {
    console.error("GET /api/songs failed:", err);
    return NextResponse.json(
      { error: "Could not load songs." },
      { status: 500 },
    );
  }
}
