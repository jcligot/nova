/* eslint-disable */
/**
 * Annumica — runtime configuration for the local Keycloak Compose profile.
 *
 * Usage:
 *   cp deploy/config.keycloak.js frontend/public/config.js
 *   docker compose --profile keycloak up
 *
 * The host port `8080` is the default exposed by the `keycloak` service
 * in `docker/docker-compose.yml`. The frontend (running in the browser)
 * speaks to Keycloak directly — Annumica never proxies authentication
 * traffic through its API.
 */
window.__ANNUMICA_CONFIG__ = {
  oidcAuthority: 'http://localhost:8080/realms/annumica',
  oidcClientId: 'annumica-frontend',
  oidcRedirectUri: window.location.origin + '/',
  oidcPostLogoutUri: window.location.origin + '/',
  oidcScopes: 'openid profile email groups',
  apiBaseUrl: '/api',
  claimRoles: 'groups',
};
