import { execFileSync, spawn } from "node:child_process";

const port = String(process.env.REALTIME_PORT ?? process.env.PORT ?? "4001");
const tunnelName = process.env.CLOUDFLARE_TUNNEL ?? "gigbareng-socket";
const clientOrigin =
  process.env.CLIENT_ORIGIN ?? "https://gigbareng.dnxzia.com,http://localhost:3000";

function clearStalePort(targetPort) {
  if (process.platform === "win32") return;
  try {
    const pids = execFileSync("lsof", ["-tiTCP:" + targetPort, "-sTCP:LISTEN"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    })
      .split(/\s+/)
      .map((p) => p.trim())
      .filter(Boolean);
    for (const pid of pids) {
      if (Number(pid) && Number(pid) !== process.pid) {
        process.kill(Number(pid), "SIGTERM");
      }
    }
    if (pids.length > 0) {
      console.log(`Cleared stale listener on port ${targetPort} (PID ${pids.join(", ")}).`);
    }
  } catch {
    // Port is already free.
  }
}

clearStalePort(port);

console.log(`Starting Gigbareng online host:`);
console.log(`  Realtime server : http://localhost:${port}`);
console.log(`  Cloudflare tunnel: ${tunnelName} -> https://socket.dnxzia.com`);
console.log(`  Allowed origins : ${clientOrigin}`);

const serverProc = spawn("node", ["server/index.ts"], {
  stdio: "inherit",
  env: {
    ...process.env,
    REALTIME_PORT: port,
    CLIENT_ORIGIN: clientOrigin,
  },
  shell: process.platform === "win32",
});

const tunnelProc = spawn("cloudflared", ["tunnel", "run", tunnelName], {
  stdio: "inherit",
  shell: process.platform === "win32",
});

tunnelProc.on("error", (err) => {
  if (err && err.code === "ENOENT") {
    console.error(
      "cloudflared was not found on PATH. Install it (or run ~/.local/bin/cloudflared) and retry.",
    );
  } else {
    console.error("Failed to start cloudflared:", err);
  }
  shutdown(1);
});

let closing = false;
function shutdown(code = 0) {
  if (closing) return;
  closing = true;
  if (!serverProc.killed) serverProc.kill("SIGTERM");
  if (!tunnelProc.killed) tunnelProc.kill("SIGTERM");
  process.exit(code);
}

serverProc.on("exit", (code) => {
  if (!closing) shutdown(code ?? 0);
});
tunnelProc.on("exit", (code) => {
  if (!closing) shutdown(code ?? 0);
});

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
