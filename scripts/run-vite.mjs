import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const viteBin = path.resolve(repoRoot, "node_modules/vite/bin/vite.js");
const args = process.argv.slice(2);

function isSupportedNodeVersion(version) {
  const [majorRaw, minorRaw] = String(version).replace(/^v/, "").split(".");
  const major = Number(majorRaw);
  const minor = Number(minorRaw);
  if (!Number.isFinite(major) || !Number.isFinite(minor)) return false;
  if (major > 22) return true;
  if (major === 22) return minor >= 12;
  if (major === 20) return minor >= 19;
  return false;
}

function findCompatibleNodeBinary() {
  if (isSupportedNodeVersion(process.versions.node)) {
    return process.execPath;
  }

  const candidates = [
    process.env.DE_KOI_NODE,
    process.env.MARINARA_NODE,
    "/opt/homebrew/opt/node@24/bin/node",
    "/opt/homebrew/opt/node@22/bin/node",
    "/usr/local/opt/node@24/bin/node",
    "/usr/local/opt/node@22/bin/node",
    "/opt/homebrew/bin/node",
    "/usr/local/bin/node",
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    const probe = spawnSync(candidate, ["-p", "process.versions.node"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    if (probe.status === 0 && isSupportedNodeVersion(probe.stdout.trim())) {
      return candidate;
    }
  }

  return null;
}

function run() {
  if (!existsSync(viteBin)) {
    console.error(`Local Vite binary not found at ${viteBin}. Run "pnpm install" first.`);
    process.exit(1);
  }

  const nodeBinary = findCompatibleNodeBinary();
  const result = nodeBinary
    ? spawnSync(nodeBinary, [viteBin, ...args], {
        stdio: "inherit",
      })
    : spawnSync(process.platform === "win32" ? "npx.cmd" : "npx", ["-y", "node@22", viteBin, ...args], {
        stdio: "inherit",
        shell: process.platform === "win32",
      });

  if (result.error) {
    console.error(`Failed to launch Vite: ${result.error.message}`);
    process.exit(1);
  }

  if (result.signal) {
    process.kill(process.pid, result.signal);
  }

  process.exit(result.status ?? 1);
}

run();
