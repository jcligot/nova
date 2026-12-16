import type { Page } from '@playwright/test';

/**
 * Keycloak login helper.
 *
 * The test code itself stays vendor-neutral — Annumica's OIDC contract is
 * portable to any conformant IdP. Only the **shape of the IdP login form**
 * is provider-specific. We isolate that here so the spec stays clean.
 */
export async function loginViaIdp(
  page: Page,
  username: string,
  password: string,
): Promise<void> {
  await page.waitForLoadState('domcontentloaded');
  const url = page.url();

  if (!(url.includes('/realms/') && url.includes('/protocol/openid-connect/auth'))) {
    throw new Error(`Unrecognised login URL (expected Keycloak): ${url}`);
  }

  await fillKeycloak(page, username, password);

  // A successful login redirects back to the SPA at "/".
  await page.waitForURL((u) => new URL(u).pathname === '/', { timeout: 30_000 });
}

async function fillKeycloak(page: Page, username: string, password: string): Promise<void> {
  await page.locator('#username').fill(username);
  await page.locator('#password').fill(password);
  await Promise.all([
    page.waitForURL(/.*/, { timeout: 30_000 }),
    page.locator('input[type="submit"], button[type="submit"]').first().click(),
  ]);
}
