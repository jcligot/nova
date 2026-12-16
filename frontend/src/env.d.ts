/**
 * Ambient type for the runtime configuration object injected by
 * `public/config.js` before the React bundle starts. The shape MUST stay
 * in sync with `src/auth/runtime-config.ts`, which is the only consumer
 * that reads `window.__ANNUMICA_CONFIG__` directly.
 */
export interface AnnumicaRuntimeConfig {
  oidcAuthority: string;
  oidcClientId: string;
  oidcRedirectUri: string;
  oidcPostLogoutUri: string;
  oidcScopes: string;
  apiBaseUrl: string;
  claimRoles: string;
}

declare global {
  interface Window {
    __ANNUMICA_CONFIG__?: AnnumicaRuntimeConfig;
  }
}

export {};
