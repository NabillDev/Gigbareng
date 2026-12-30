import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const UPLOAD_COOKIE_NAME = "bandroom_upload_session";
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

export function getConfiguredUploadPassword(): string | null {
  const value = process.env.UPLOAD_PASSWORD?.trim();
  return value ? value : null;
}

function sha256(input: string): Buffer {
  return createHash("sha256").update(input, "utf8").digest();
}

export function verifyPasswordConstantTime(
  candidate: string,
  expected: string,
): boolean {
  if (!candidate || !expected) return false;
  return timingSafeEqual(sha256(candidate), sha256(expected));
}

function getSigningSecret(password: string): Buffer {
  const extra = process.env.SESSION_SECRET ?? "";
  return sha256(`bandroom-session-v1:${password}:${extra}`);
}

export function createSessionToken(
  password: string,
  nowMs = Date.now(),
): string {
  const expiresAt = nowMs + SESSION_TTL_MS;
  const payload = `${expiresAt}`;
  const sig = createHmac("sha256", getSigningSecret(password))
    .update(payload, "utf8")
    .digest("hex");
  return `${payload}.${sig}`;
}

export function verifySessionToken(
  token: string | undefined | null,
  password: string,
  nowMs = Date.now(),
): boolean {
  if (!token || !password) return false;
  const dot = token.indexOf(".");
  if (dot <= 0) return false;
  const payload = token.slice(0, dot);
  const sigHex = token.slice(dot + 1);
  if (!/^\d+$/.test(payload) || !/^[0-9a-f]{64}$/.test(sigHex)) {
    return false;
  }
  const expiresAt = Number(payload);
  if (!Number.isFinite(expiresAt) || expiresAt < nowMs) {
    return false;
  }
  const expectedSig = createHmac("sha256", getSigningSecret(password))
    .update(payload, "utf8")
    .digest();
  const actualSig = Buffer.from(sigHex, "hex");
  if (expectedSig.length !== actualSig.length) return false;
  return timingSafeEqual(expectedSig, actualSig);
}

function readCookieValue(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

export function isUploadRequestAuthorized(req: Request): {
  configured: boolean;
  authorized: boolean;
} {
  const password = getConfiguredUploadPassword();
  if (!password) {
    return { configured: false, authorized: false };
  }

  const headerPassword = req.headers.get("x-upload-password");
  if (headerPassword && verifyPasswordConstantTime(headerPassword, password)) {
    return { configured: true, authorized: true };
  }

  const cookieToken = readCookieValue(
    req.headers.get("cookie"),
    UPLOAD_COOKIE_NAME,
  );
  if (verifySessionToken(cookieToken, password)) {
    return { configured: true, authorized: true };
  }

  return { configured: true, authorized: false };
}
