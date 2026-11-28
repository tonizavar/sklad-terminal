const { defineConfig } = require('@playwright/test');
const port = Number(process.env.PLAYWRIGHT_PORT || 4173);
const current = `http://127.0.0.1:${port}`;
const classic = `http://127.0.0.1:${port + 1}`;

module.exports = defineConfig({
  testDir: './tests',
  timeout: 30000,
  workers: 1,
  use: {
    headless: true,
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {},
  },
  projects: [
    { name: 'GTA', testMatch: 'gta.spec.cjs', use: { baseURL: current } },
    { name: 'Classic', testMatch: ['terminal.spec.cjs', 'audit-session.spec.cjs'], use: { baseURL: classic } },
  ],
  webServer: [
    { command: 'node tests/server.cjs', env: { PLAYWRIGHT_PORT: String(port) }, url: current + '/sklad-terminal/terminal/' },
    { command: 'node tests/server.cjs --classic', env: { PLAYWRIGHT_PORT: String(port + 1) }, url: classic },
  ],
});
