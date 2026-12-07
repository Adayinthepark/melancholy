import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/browser",
  use: { baseURL: "http://127.0.0.1:3418", headless: true },
  workers: 1,
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
  webServer: {
    command: `WORKSPACE_ACTOR_KEY=e2e-${Date.now()} MELANCHOLY_PORT=3418 WORKSPACE_KEY=test-workspace-key-at-least-32-characters-long MASTER_KEY=0000000000000000000000000000000000000000000000000000000000000000 DATA_DIR=.melancholy-test-data PI_MODE=mock tsx server/index.ts`,
    url: "http://127.0.0.1:3418/api/health",
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
