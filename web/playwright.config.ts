import { defineConfig, devices } from "@playwright/test";

/**
 * E2E + accessibility. Two targets:
 *   - default: a local production server (`pnpm build && pnpm start -p 3100`), no chain writes;
 *   - E2E_BASE_URL=https://<deployment> for the Sepolia run (the @sepolia specs need a live deploy and funded sponsor).
 * PW_CHROMIUM_PATH lets CI or a sandbox use a pre-installed Chromium.
 */
const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3100";
const launchOptions = process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {};

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["json", { outputFile: "e2e-results.json" }]],
  use: { baseURL, trace: "off", launchOptions },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], launchOptions } },
    { name: "mobile", use: { ...devices["Pixel 7"], launchOptions } },
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : { command: "pnpm start -p 3100", url: baseURL, reuseExistingServer: true, timeout: 60_000 },
});
