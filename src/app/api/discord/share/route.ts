import { NextResponse } from "next/server";
import {
  buildDiscordComponentsV2Payload,
  isValidDiscordWebhookUrl,
} from "@/lib/discordComponents";
import { ALL_PARTS, PART_LABELS } from "@/lib/types";

export const runtime = "nodejs";

const VALID_PARTS = new Set<string>(ALL_PARTS);
const ROOM_CODE_RE = /^[A-Z0-9]{4,8}$/;
const WEBHOOK_TIMEOUT_MS = 10000;

export async function GET() {
  const configured = Boolean(process.env.DISCORD_WEBHOOK_URL?.trim());
  return NextResponse.json({ serverWebhookConfigured: configured });
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const serverWebhook = process.env.DISCORD_WEBHOOK_URL?.trim() ?? "";
  const clientWebhook =
    typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : "";
  const targetWebhook = serverWebhook || clientWebhook;

  if (!targetWebhook || !isValidDiscordWebhookUrl(targetWebhook)) {
    return NextResponse.json(
      {
        error:
          "Enter a valid Discord webhook URL (https://discord.com/api/webhooks/...).",
      },
      { status: 400 },
    );
  }

  const rawCode = typeof body.roomCode === "string" ? body.roomCode.trim().toUpperCase() : "";
  if (!ROOM_CODE_RE.test(rawCode)) {
    return NextResponse.json({ error: "Invalid room code." }, { status: 400 });
  }

  const songTitle =
    typeof body.songTitle === "string" && body.songTitle.trim()
      ? body.songTitle.trim().slice(0, 120)
      : "Multiplayer session";

  const parts: string[] = Array.isArray(body.parts)
    ? body.parts
        .filter((p): p is string => typeof p === "string" && VALID_PARTS.has(p))
        .map((p) => PART_LABELS[p as keyof typeof PART_LABELS])
    : [];

  let siteUrl =
    process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://gigbareng.dnxzia.com";
  if (typeof body.siteUrl === "string" && /^https?:\/\//i.test(body.siteUrl.trim())) {
    siteUrl = body.siteUrl.trim();
  }

  const payload = buildDiscordComponentsV2Payload({
    siteUrl,
    roomCode: rawCode,
    songTitle,
    parts,
  });

  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), WEBHOOK_TIMEOUT_MS);
  try {
    const res = await fetch(`${targetWebhook}?with_components=true`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return NextResponse.json(
        {
          error: `Discord webhook rejected request (${res.status})${
            detail ? `: ${detail.slice(0, 140)}` : ""
          }`,
        },
        { status: 502 },
      );
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg =
      err instanceof Error && err.name === "AbortError"
        ? "Discord webhook timed out."
        : "Could not reach Discord webhook.";
    return NextResponse.json({ error: msg }, { status: 502 });
  } finally {
    globalThis.clearTimeout(timer);
  }
}
