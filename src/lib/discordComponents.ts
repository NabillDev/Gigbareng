/**
 * Discord Components V2 message payload builder.
 *
 * Note: HTML Open Graph <meta> tags power standard Discord link embeds.
 * Components V2 (flag 32768 / IS_COMPONENTS_V2) only works when sent via
 * Discord's Bot API or Webhook API (add `?with_components=true` on webhooks).
 */

export const DISCORD_IS_COMPONENTS_V2_FLAG = 1 << 15; // 32768

const GIGBARENG_ACCENT_COLOR = 0xe85d2a;
const DISCORD_WEBHOOK_RE =
  /^https:\/\/(?:ptb\.|canary\.)?(?:discord\.com|discordapp\.com)\/api\/webhooks\/\d{15,25}\/[A-Za-z0-9._-]{20,120}$/;

export function isValidDiscordWebhookUrl(url: string): boolean {
  return DISCORD_WEBHOOK_RE.test(url.trim());
}

export interface DiscordShareCardOptions {
  siteUrl: string;
  title?: string;
  description?: string;
  roomCode?: string;
  songTitle?: string;
  parts?: string[];
  imageUrl?: string;
}

export interface DiscordComponentsV2Payload {
  flags: number;
  components: Array<{
    type: 17;
    accent_color: number;
    components: Array<Record<string, unknown>>;
  }>;
}

export function buildDiscordComponentsV2Payload(
  options: DiscordShareCardOptions,
): DiscordComponentsV2Payload {
  const base = options.siteUrl.replace(/\/+$/, "");
  const title = options.title ?? "Gigbareng";
  const description =
    options.description ??
    "Browser band rhythm game with synchronized multi-stem playback for up to 5 players.";
  const imageUrl = options.imageUrl ?? `${base}/opengraph-image`;

  const headerLines = [`## ${title}`, description];
  if (options.songTitle) {
    headerLines.push(`**Song:** ${options.songTitle}`);
  }
  if (options.roomCode) {
    headerLines.push(`**Room Code:** \`${options.roomCode.toUpperCase()}\``);
  }
  if (options.parts && options.parts.length > 0) {
    headerLines.push(`**Parts:** ${options.parts.join(" · ")}`);
  }

  const containerChildren: Array<Record<string, unknown>> = [
    {
      type: 10, // Text Display
      content: headerLines.join("\n"),
    },
    {
      type: 14, // Separator
      divider: true,
      spacing: 1,
    },
    {
      type: 12, // Media Gallery
      items: [
        {
          media: { url: imageUrl },
          description: `${title} social preview`,
        },
      ],
    },
    {
      type: 1, // Action Row
      components: [
        {
          type: 2, // Button (Link)
          style: 5,
          label: options.roomCode ? "Join Multiplayer" : "Play Multiplayer",
          url: options.roomCode
            ? `${base}/multiplayer?room=${encodeURIComponent(options.roomCode.toUpperCase())}`
            : `${base}/multiplayer`,
        },
        {
          type: 2, // Button (Link)
          style: 5,
          label: "Browse Songs",
          url: `${base}/`,
        },
      ],
    },
  ];

  return {
    flags: DISCORD_IS_COMPONENTS_V2_FLAG,
    components: [
      {
        type: 17, // Container
        accent_color: GIGBARENG_ACCENT_COLOR,
        components: containerChildren,
      },
    ],
  };
}
