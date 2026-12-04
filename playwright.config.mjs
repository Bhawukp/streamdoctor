import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  retries: 0,
  reporter: [["list"]],
  use: { baseURL: "http://localhost:3123", viewport: { width: 1440, height: 900 }, trace: "retain-on-failure" },
  webServer: { command: "npx next start -p 3123", url: "http://localhost:3123", reuseExistingServer: true, timeout: 60_000 },
});
