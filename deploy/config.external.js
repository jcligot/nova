/* eslint-disable */
/**
 * Annumica — runtime configuration for an EXTERNAL OIDC provider.
 *
 * Usage:
 *   cp deploy/config.external.js frontend/public/config.js
 *   # edit the values below to match your IdP
 *   docker compose up           # NO --profile flag
 *
 * Replace each placeholder. The two URLs (oidcRedirectUri,
 * oidcPostLogoutUri) MUST be registered as redirect URIs on the IdP-side
 * client, or the IdP will reject the authorization request.
 *
 * For non-default claim shapes, override `claimRoles` with a dotted path
 * — e.g. `"realm_access.roles"` for legacy Keycloak deployments without
 * a Group Membership mapper.
 */
window.__ANNUMICA_CONFIG__ = {
  oidcAuthority: 'https://idp.example.com/realms/annumica',
  oidcClientId: 'annumica-frontend',
  // Use the public origin of the deployed frontend, e.g.
  // 'https://annumica.example.com/'.
  oidcRedirectUri: window.location.origin + '/',
  oidcPostLogoutUri: window.location.origin + '/',
  oidcScopes: 'openid profile email groups',
  // Use a fully qualified URL when the API is on a different origin —
  // e.g. 'https://api.annumica.example.com/api'.
  apiBaseUrl: '/api',
  claimRoles: 'groups',
};
