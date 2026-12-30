import { defineConfig, devices } from "@playwright/test";

function resolvePreviewPort(): number {
  const raw = process.env.PLAYWRIGHT_PORT;
  if (raw === undefined || raw.trim() === "") {
    return 4175;
  }

  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`Invalid PLAYWRIGHT_PORT "${raw}": must be an integer between 1 and 65535.`);
  }

  const port = Number(trimmed);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PLAYWRIGHT_PORT "${raw}": must be an integer between 1 and 65535.`);
  }

  return port;
}

const previewPort = resolvePreviewPort();
const previewUrl = `http://127.0.0.1:${previewPort}`;

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: previewUrl,
    trace: "on-first-retry",
  },
  webServer: {
    command: `pnpm preview --host 127.0.0.1 --port ${previewPort} --strictPort`,
    url: previewUrl,
    reuseExistingServer: false,
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
