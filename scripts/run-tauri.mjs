import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tauriCliBin = path.resolve(repoRoot, "node_modules/@tauri-apps/cli/tauri.js");

function prependCargoBinToPath(env) {
  const cargoHome = env.CARGO_HOME || path.join(os.homedir(), ".cargo");
  const cargoBinDir = path.join(cargoHome, "bin");
  if (!existsSync(cargoBinDir)) return;

  const pathKey = Object.keys(env).find((key) => key.toLowerCase() === "path") ?? "PATH";
  const currentPath = env[pathKey] ?? "";
  const entries = currentPath ? currentPath.split(path.delimiter) : [];
  const normalizeEntry = (entry) => (process.platform === "win32" ? entry.toLowerCase() : entry);
  const targetNormalized = normalizeEntry(path.resolve(cargoBinDir));
  const alreadyPresent = entries.some((entry) => entry && normalizeEntry(path.resolve(entry)) === targetNormalized);

  if (!alreadyPresent) {
    env[pathKey] = currentPath ? `${cargoBinDir}${path.delimiter}${currentPath}` : cargoBinDir;
  }
}

function splitFeatureList(value) {
  return value
    .split(/[,\s]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function hasDevtoolsFeature(tauriArgs) {
  for (let index = 0; index < tauriArgs.length; index += 1) {
    const arg = tauriArgs[index];
    if (arg === "--features" || arg === "-f") {
      const next = tauriArgs[index + 1];
      if (next && splitFeatureList(next).includes("devtools")) {
        return true;
      }
      index += 1;
    } else if (arg.startsWith("--features=")) {
      if (splitFeatureList(arg.slice("--features=".length)).includes("devtools")) {
        return true;
      }
    } else if (arg.startsWith("-f=")) {
      if (splitFeatureList(arg.slice("-f=".length)).includes("devtools")) {
        return true;
      }
    }
  }
  return false;
}

function injectDevtoolsFeature(args) {
  const separatorIndex = args.indexOf("--");
  const tauriArgs = separatorIndex === -1 ? args : args.slice(0, separatorIndex);
  if (hasDevtoolsFeature(tauriArgs)) return args;

  const updated = [...args];
  if (separatorIndex === -1) {
    updated.push("--features", "devtools");
  } else {
    updated.splice(separatorIndex, 0, "--features", "devtools");
  }
  return updated;
}

function run() {
  if (!existsSync(tauriCliBin)) {
    console.error(`Local @tauri-apps/cli binary not found at ${tauriCliBin}. Run "pnpm install" first.`);
    process.exit(1);
  }

  const env = { ...process.env };
  prependCargoBinToPath(env);

  let args = process.argv.slice(2);
  if (args[0] === "dev") {
    const autoDevtools = env.DE_KOI_TAURI_AUTO_DEVTOOLS === "1" || env.MARINARA_TAURI_AUTO_DEVTOOLS === "1";

    if (autoDevtools) {
      env.DE_KOI_TAURI_AUTO_DEVTOOLS = "1";
      args = injectDevtoolsFeature(args);

      if (process.platform === "win32") {
        const existingArgs = env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS ?? "";
        if (!/--remote-debugging-port(?:=|\s|$)/i.test(existingArgs)) {
          env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = existingArgs
            ? `${existingArgs} --remote-debugging-port=9222`
            : "--remote-debugging-port=9222";
        }
        console.log("[run-tauri] WebView2 remote debugging enabled on port 9222.");
      }
    }

    if (process.platform === "linux") {
      console.log("[run-tauri] Linux WebKitGTK: right-click inside the window and choose Inspect for Web Inspector.");
    } else if (process.platform === "darwin") {
      console.log("[run-tauri] macOS: attach Safari Web Inspector from Safari's Develop menu.");
    }
  }

  const result = spawnSync(process.execPath, [tauriCliBin, ...args], {
    env,
    shell: false,
    stdio: "inherit",
  });

  if (result.error) {
    console.error(`Failed to launch Tauri CLI: ${result.error.message}`);
    process.exit(1);
  }

  if (result.signal) {
    process.kill(process.pid, result.signal);
  }

  process.exit(result.status ?? 1);
}

run();
