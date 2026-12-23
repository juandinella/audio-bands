import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/browser',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    headless: true,
  },
  projects: [
    {
      name: 'chromium',
      use: {
        browserName: 'chromium',
        permissions: ['microphone'],
        launchOptions: {
          args: ['--autoplay-policy=document-user-activation-required', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
        },
      },
    },
    // The fake microphone, permission revocation via CDP and autoplay flag are Chromium-specific.
    { name: 'firefox', use: { browserName: 'firefox' }, grepInvert: /@chromium/ },
    { name: 'webkit', use: { browserName: 'webkit' }, grepInvert: /@chromium/ },
  ],
  webServer: {
    command: 'npm run test:browser:serve',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: !process.env.CI,
  },
});
