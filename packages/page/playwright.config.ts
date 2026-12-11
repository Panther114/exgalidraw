import { defineConfig, devices } from "@playwright/test";
import { resolve } from "node:path";

const baseURL = "http://127.0.0.1:4173/exgalidraw/";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  use: { baseURL, trace: "retain-on-failure" },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
  ],
  webServer: {
    cwd: resolve(import.meta.dirname, "../.."),
    command: "pnpm build && pnpm preview --host 127.0.0.1 --port 4173 --strictPort",
    url: baseURL,
    env: { EXGALIDRAW_BASE: "/exgalidraw/" },
    timeout: 120_000,
  },
});
