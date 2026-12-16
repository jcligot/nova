import {
  InMemoryWebStorage,
  UserManager,
  WebStorageStateStore,
  type UserManagerSettings,
} from 'oidc-client-ts';
import { runtimeConfig } from './runtime-config';

/**
 * Constructs the OIDC `UserManager` once for the application lifetime.
 *
 * Storage strategy — there are TWO different stores and they are
 * intentionally configured differently:
 *
 *  - `userStore` (tokens: access / ID / refresh) → kept in volatile memory
 *    via `InMemoryWebStorage`. Wiped on hard reload, never persisted to
 *    disk, never visible in `localStorage` / `sessionStorage` from a
 *    DevTools console. This is the right place to be paranoid about XSS.
 *
 *  - `stateStore` (pre-authorization state: PKCE `code_verifier`, `nonce`,
 *    `state`) → kept in `window.sessionStorage`. This data MUST survive
 *    the full-page redirect to the IdP and back; volatile in-memory
 *    storage cannot work here. `sessionStorage` is wiped when the tab
 *    closes, isolated per-origin, and standard practice for SPAs (cf.
 *    `oidc-client-ts` documentation). The values stored are short-lived
 *    secrets used exactly once during the authorization code exchange.
 *
 * Security posture:
 *  - PKCE S256 is enforced by `oidc-client-ts` for `response_type: 'code'`.
 *  - `loadUserInfo: true` cross-checks the issuer's `userinfo` endpoint.
 *  - `automaticSilentRenew: true` rotates the access token before expiry,
 *    using the refresh token if the IdP issued one (preferred) and falling
 *    back to a hidden iframe SSO check otherwise.
 */
const settings: UserManagerSettings = {
  authority: runtimeConfig.oidcAuthority,
  client_id: runtimeConfig.oidcClientId,
  redirect_uri: runtimeConfig.oidcRedirectUri,
  post_logout_redirect_uri: runtimeConfig.oidcPostLogoutUri,
  scope: runtimeConfig.oidcScopes,
  response_type: 'code',
  userStore: new WebStorageStateStore({ store: new InMemoryWebStorage() }),
  stateStore: new WebStorageStateStore({ store: window.sessionStorage }),
  automaticSilentRenew: true,
  loadUserInfo: true,
  // We do not poll the IdP iframe to detect remote logouts: it leaks the
  // SSO session cookie shape and is incompatible with privacy-protecting
  // browser defaults.
  monitorSession: false,
};

export const userManager = new UserManager(settings);
