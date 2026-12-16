import { defineConfig, devices } from '@playwright/test';

const FRONTEND_URL = process.env.E2E_FRONTEND_URL ?? 'http://localhost:3001';

/**
 * Annumica end-to-end tests.
 *
 * The `keycloak` project exercises `auth.spec.ts` against a local
 * Keycloak stack started by Docker Compose. The spec itself is
 * provider-agnostic — the application's OIDC contract stays portable
 * to any conformant IdP — but only Keycloak is shipped as a tested
 * profile.
 *
 *   npm test                   runs the suite
 *   npm run test:keycloak      same (kept for symmetry / future projects)
 */
export default defineConfig({
  testDir: './specs',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],

  use: {
    baseURL: FRONTEND_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    ignoreHTTPSErrors: true,
  },

  projects: [
    {
      name: 'keycloak',
      use: { ...devices['Desktop Chrome'] },
      metadata: { provider: 'keycloak' },
      testMatch: /auth\.spec\.ts/,
      globalSetup: './support/global-setup-keycloak.ts',
      globalTeardown: './support/global-teardown.ts',
    },
  ],
});
