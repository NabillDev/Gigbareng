import { NextResponse } from "next/server";
import { listAllSongs } from "@/lib/songRepo";

export async function GET() {
  try {
    const songs = await listAllSongs();
    return NextResponse.json({ songs });
  } catch (err) {
    console.error("GET /api/songs failed:", err);
    return NextResponse.json(
      { error: "Could not load songs." },
      { status: 500 },
    );
  }
}
