import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildDiscordComponentsV2Payload,
  DISCORD_IS_COMPONENTS_V2_FLAG,
} from "./discordComponents.ts";

test("buildDiscordComponentsV2Payload emits valid IS_COMPONENTS_V2 structure without legacy fields", () => {
  const payload = buildDiscordComponentsV2Payload({
    siteUrl: "https://gigbareng.vercel.app/",
    songTitle: "Don't Look Back In Anger",
    roomCode: "zz3ehc",
    parts: ["Drums", "Bass", "Rhythm", "Keys", "Lead"],
  });

  assert.equal(payload.flags, 32768);
  assert.equal(payload.flags, DISCORD_IS_COMPONENTS_V2_FLAG);
  assert.equal("content" in payload, false);
  assert.equal("embeds" in payload, false);
  assert.equal(payload.components.length, 1);

  const container = payload.components[0];
  assert.equal(container.type, 17);
  assert.equal(container.accent_color, 0xe85d2a);

  const text = container.components[0] as { type: number; content: string };
  assert.equal(text.type, 10);
  assert.match(text.content, /Don't Look Back In Anger/);
  assert.match(text.content, /ZZ3EHC/);

  const gallery = container.components[2] as {
    type: number;
    items: Array<{ media: { url: string } }>;
  };
  assert.equal(gallery.type, 12);
  assert.equal(
    gallery.items[0].media.url,
    "https://gigbareng.vercel.app/opengraph-image",
  );

  const actionRow = container.components[3] as {
    type: number;
    components: Array<{ type: number; style: number; url: string }>;
  };
  assert.equal(actionRow.type, 1);
  assert.equal(actionRow.components.length, 2);
  assert.equal(actionRow.components[0].url, "https://gigbareng.vercel.app/multiplayer");
  assert.equal(actionRow.components[1].url, "https://gigbareng.vercel.app/");
});
