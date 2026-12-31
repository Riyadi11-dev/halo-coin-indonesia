import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const PORT = process.env.PORT || "3000";
const LOCAL_URL = `http://localhost:${PORT}`;

function resolveCloudflared() {
  const home = process.env.USERPROFILE || process.env.HOME || "";
  const local = [process.env.CLOUDFLARED_BIN, path.join(home, "tools", "cloudflared.exe"), path.join(home, "tools", "cloudflared")]
    .filter(Boolean)
    .find((p) => fs.existsSync(p));
  return local || "cloudflared";
}

let stopping = false;

const server = spawn(process.execPath, ["server.js"], {
  cwd: ROOT,
  env: { ...process.env, NODE_ENV: "production", TRUST_PROXY_HOPS: process.env.TRUST_PROXY_HOPS || "1" },
  stdio: ["ignore", "inherit", "inherit"]
});

const tunnel = spawn(resolveCloudflared(), ["tunnel", "--no-autoupdate", "--url", LOCAL_URL], {
  cwd: ROOT,
  stdio: ["ignore", "pipe", "pipe"]
});

let publicUrl = null;

function scan(chunk) {
  const text = chunk.toString();
  process.stderr.write(text);
  if (!publicUrl) {
    const match = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
    if (match) {
      publicUrl = match[0];
      console.log(`\nPublik: ${publicUrl}\n`);
    }
  }
}

tunnel.stdout.on("data", scan);
tunnel.stderr.on("data", scan);

function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  server.kill();
  tunnel.kill();
  process.exit(code);
}

tunnel.on("error", (err) => {
  console.error(`Gagal menjalankan cloudflared: ${err.message}`);
  shutdown(1);
});
tunnel.on("exit", (code) => {
  if (!stopping) {
    console.error("Tunnel berhenti.");
    shutdown(code ?? 1);
  }
});
server.on("exit", (code) => {
  if (!stopping) shutdown(code ?? 1);
});

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
