import { defineConfig } from "@playwright/test";

const base = process.env.TEST_BASE_URL;
if (!base || !["127.0.0.1", "localhost"].includes(new URL(base).hostname))
  throw Error("e2e runs only against the local seeded stack: npm run test:e2e");

export default defineConfig({
  testDir: ".",
  testMatch: "**/*.e2e.mjs",
  outputDir: "test-results",
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["json", { outputFile: "test-results/results.json" }]],
  globalSetup: "./global-setup.mjs",
  use: {
    baseURL: base,
    launchOptions: { executablePath: process.env.CHROMIUM_PATH },
    storageState: "e2e/.auth/owner.json",
    actionTimeout: 10_000,
    navigationTimeout: 30_000,
  },
  projects: [
    { name: "1440", use: { browserName: "chromium", viewport: { width: 1440, height: 900 } } },
    {
      name: "390",
      use: {
        browserName: "chromium",
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
});
