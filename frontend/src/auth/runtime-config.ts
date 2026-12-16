import type { AnnumicaRuntimeConfig } from '../env';

const REQUIRED_KEYS: ReadonlyArray<keyof AnnumicaRuntimeConfig> = [
  'oidcAuthority',
  'oidcClientId',
  'oidcRedirectUri',
  'oidcPostLogoutUri',
  'oidcScopes',
  'apiBaseUrl',
  'claimRoles',
];

function bail(message: string): never {
  // Boot-time fatal error. We deliberately use `console.error` here (and
  // not the application logger) because it MUST surface in the browser
  // console even if React has not had a chance to render an error boundary.
  // eslint-disable-next-line no-console
  console.error(`[annumica] runtime configuration error: ${message}`);
  throw new Error(`Annumica runtime configuration error: ${message}`);
}

function loadRuntimeConfig(): AnnumicaRuntimeConfig {
  const raw = typeof window !== 'undefined' ? window.__ANNUMICA_CONFIG__ : undefined;
  if (!raw) {
    bail(
      '`window.__ANNUMICA_CONFIG__` is undefined. Did `public/config.js` fail ' +
        'to load? Check that `<script src="/config.js"></script>` is present in ' +
        'index.html and that the file is reachable.',
    );
  }

  const missing = REQUIRED_KEYS.filter(
    (key) => typeof raw[key] !== 'string' || raw[key].length === 0,
  );
  if (missing.length > 0) {
    bail(`missing or empty keys in window.__ANNUMICA_CONFIG__: ${missing.join(', ')}`);
  }

  // Validate URL-shaped fields up-front so we fail fast with a clear message.
  for (const key of ['oidcAuthority', 'oidcRedirectUri', 'oidcPostLogoutUri'] as const) {
    try {
      // Ces trois champs doivent être des URL ABSOLUES. `new URL(x)` à un seul
      // argument lève sur un chemin relatif — la validation n'est donc pas
      // permissive, contrairement à ce que ce commentaire affirmait avant.
      //
      // C'est voulu : un IdP OIDC exige des redirect_uri absolues, et une
      // valeur relative qui passerait ici échouerait plus tard côté Keycloak,
      // avec un message bien plus difficile à relier à sa cause.
      //
      // `public/config.js` les construit avec `window.location.origin`, donc
      // elles sont absolues par construction, sous-chemin d'instance compris.
      // eslint-disable-next-line no-new
      new URL(raw[key]);
    } catch {
      bail(`window.__ANNUMICA_CONFIG__.${key} is not a valid URL: "${raw[key]}"`);
    }
  }

  return {
    oidcAuthority: raw.oidcAuthority,
    oidcClientId: raw.oidcClientId,
    oidcRedirectUri: raw.oidcRedirectUri,
    oidcPostLogoutUri: raw.oidcPostLogoutUri,
    oidcScopes: raw.oidcScopes,
    apiBaseUrl: raw.apiBaseUrl,
    claimRoles: raw.claimRoles,
  };
}

/**
 * Validated, frozen view of the runtime configuration. Importing this
 * module performs the validation exactly once. Any module that reads OIDC
 * settings at runtime MUST go through this object — there is no other
 * supported source of truth on the frontend.
 */
export const runtimeConfig: Readonly<AnnumicaRuntimeConfig> = Object.freeze(loadRuntimeConfig());
