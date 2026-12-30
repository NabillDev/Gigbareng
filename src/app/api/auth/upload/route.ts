import { NextResponse } from "next/server";
import {
  createSessionToken,
  getConfiguredUploadPassword,
  isUploadRequestAuthorized,
  UPLOAD_COOKIE_NAME,
  verifyPasswordConstantTime,
} from "@/lib/auth";
import { isEphemeralServerless } from "@/lib/storage";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const status = isUploadRequestAuthorized(req);
  return NextResponse.json({
    configured: status.configured,
    authenticated: status.authorized,
    serverlessReadOnly: isEphemeralServerless(),
  });
}

export async function POST(req: Request) {
  const expected = getConfiguredUploadPassword();
  if (!expected) {
    return NextResponse.json(
      { error: "UPLOAD_PASSWORD is not configured on the server." },
      { status: 503 },
    );
  }

  const body = (await req.json().catch(() => null)) as { password?: unknown } | null;
  const candidate = typeof body?.password === "string" ? body.password : "";
  if (!verifyPasswordConstantTime(candidate, expected)) {
    return NextResponse.json(
      { error: "Incorrect upload password." },
      { status: 401 },
    );
  }

  const token = createSessionToken(expected);
  const res = NextResponse.json({ ok: true, authenticated: true });
  const isSecure =
    req.headers.get("x-forwarded-proto") === "https" ||
    req.url.startsWith("https://");

  res.cookies.set(UPLOAD_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecure,
    path: "/",
    maxAge: 24 * 60 * 60,
  });
  return res;
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true, authenticated: false });
  res.cookies.set(UPLOAD_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return res;
}
