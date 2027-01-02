import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const AUDIO_EXTENSIONS = new Set([".mp3", ".ogg", ".wav"]);
const CONTENT_TYPES = {
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
};

function parseArgs(argv) {
  const opts = {
    bucket: process.env.R2_BUCKET?.trim() ?? "",
    songFilter: "",
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      opts.dryRun = true;
    } else if (arg === "--bucket" && argv[i + 1]) {
      opts.bucket = argv[i + 1].trim();
      i += 1;
    } else if (arg === "--song" && argv[i + 1]) {
      opts.songFilter = argv[i + 1].trim();
      i += 1;
    }
  }
  return opts;
}

const { bucket, songFilter, dryRun } = parseArgs(process.argv.slice(2));
if (!bucket) {
  console.error(
    "Missing R2 bucket name. Run with: R2_BUCKET=gigbareng-stems npm run sync:r2",
  );
  process.exit(1);
}

const songsDir = path.resolve(process.cwd(), "storage", "songs");
if (!fs.existsSync(songsDir)) {
  console.error(`No storage directory found at ${songsDir}`);
  process.exit(1);
}

const entries = fs.readdirSync(songsDir, { withFileTypes: true });
let uploaded = 0;

for (const entry of entries) {
  if (!entry.isDirectory()) continue;
  const songId = entry.name;
  if (songFilter && songId !== songFilter) continue;

  const stemsDir = path.join(songsDir, songId, "stems");
  if (!fs.existsSync(stemsDir)) continue;

  const files = fs.readdirSync(stemsDir).sort();
  for (const file of files) {
    const ext = path.extname(file).toLowerCase();
    if (file.startsWith(".") || !AUDIO_EXTENSIONS.has(ext)) continue;

    const localPath = path.join(stemsDir, file);
    const objectKey = `songs/${songId}/stems/${file}`;
    const contentType = CONTENT_TYPES[ext] ?? "application/octet-stream";

    if (dryRun) {
      console.log(`[dry-run] ${bucket}/${objectKey} <- ${localPath} (${contentType})`);
      uploaded += 1;
      continue;
    }

    console.log(`Uploading ${objectKey}...`);
    execFileSync(
      "npx",
      [
        "wrangler",
        "r2",
        "object",
        "put",
        `${bucket}/${objectKey}`,
        "--file",
        localPath,
        "--content-type",
        contentType,
        "--cache-control",
        "public, max-age=31536000, immutable",
        "--remote",
      ],
      { stdio: "inherit" },
    );
    uploaded += 1;
  }
}

console.log(
  dryRun
    ? `Dry run finished: ${uploaded} stem file(s) ready for R2.`
    : `Uploaded ${uploaded} stem file(s) to R2 bucket ${bucket}.`,
);
