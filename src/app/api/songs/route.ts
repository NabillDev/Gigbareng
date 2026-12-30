import { NextResponse } from "next/server";
import { isUploadRequestAuthorized } from "@/lib/auth";
import { DEMO_SONG_META, listAllSongs } from "@/lib/songRepo";

export async function GET(req: Request) {
  try {
    const auth = isUploadRequestAuthorized(req);
    // Keep uploaded songs private: only return the demo song unless unlocked.
    if (!auth.authorized) {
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
