import * as oidcClient from 'openid-client';
import { logger } from '../lib/logger.js';
import { loadOidcConfigFromEnv, type OidcConfig } from './oidc.config.js';

export interface DiscoveredOidc {
  /** Validated configuration loaded from the environment. */
  readonly config: OidcConfig;
  /** Server metadata returned by Discovery (jwks_uri, authorization_endpoint, ...). */
  readonly serverMetadata: oidcClient.ServerMetadata;
  /** openid-client v6 Configuration handle, kept for advanced flows if needed. */
  readonly client: oidcClient.Configuration;
}

let state: DiscoveredOidc | null = null;

/**
 * Performs OIDC Discovery against the configured issuer and caches the
 * resulting endpoints for the rest of the process lifetime.
 *
 * MUST be called once at application boot, BEFORE the HTTP listener starts.
 * Throws if the configuration is invalid or if Discovery fails — startup
 * should abort in that case.
 */
export async function initOidc(): Promise<DiscoveredOidc> {
  if (state) return state;

  const config = loadOidcConfigFromEnv();
  logger.info(
    { provider: config.provider ?? '<unspecified>', issuer: config.issuerUrl },
    'OIDC discovery starting',
  );

  const issuer = new URL(config.issuerUrl);

  // openid-client v6 refuses non-HTTPS issuers by default (security best
  // practice). For development against a LAN/loopback IdP, opt into the
  // documented escape hatch — gated to non-production explicitly so a
  // misconfiguration in prod fails loudly instead of silently weakening
  // the transport security guarantee.
  const isInsecureScheme = issuer.protocol !== 'https:';
  let discoveryOptions: oidcClient.DiscoveryRequestOptions | undefined;
  if (isInsecureScheme) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(
        `OIDC_ISSUER_URL uses ${issuer.protocol}// which is forbidden in production. ` +
          `Set NODE_ENV=development for local/LAN HTTP issuers, or front the IdP with TLS.`,
      );
    }
    logger.warn(
      { issuer: config.issuerUrl },
      'OIDC issuer is not HTTPS — enabling allowInsecureRequests (development only)',
    );
    discoveryOptions = { execute: [oidcClient.allowInsecureRequests] };
  }

  const client = await oidcClient.discovery(
    issuer,
    config.clientId,
    config.clientSecret,
    undefined,
    discoveryOptions,
  );
  const serverMetadata = client.serverMetadata();

  if (!serverMetadata.jwks_uri) {
    throw new Error(
      `OIDC issuer ${config.issuerUrl} did not advertise a jwks_uri in its discovery document`,
    );
  }

  if (
    Array.isArray(serverMetadata.id_token_signing_alg_values_supported) &&
    !serverMetadata.id_token_signing_alg_values_supported.includes('RS256')
  ) {
    throw new Error(
      `OIDC issuer ${config.issuerUrl} does not advertise RS256 in id_token_signing_alg_values_supported`,
    );
  }

  logger.info(
    {
      jwksUri: serverMetadata.jwks_uri,
      authorizationEndpoint: serverMetadata.authorization_endpoint,
      tokenEndpoint: serverMetadata.token_endpoint,
      userinfoEndpoint: serverMetadata.userinfo_endpoint,
      endSessionEndpoint: serverMetadata.end_session_endpoint,
    },
    'OIDC discovery complete',
  );

  state = { config, client, serverMetadata };
  return state;
}

/**
 * Returns the cached discovery result. Throws if `initOidc` has not been
 * called or has not completed.
 */
export function getOidcConfig(): DiscoveredOidc {
  if (!state) {
    throw new Error('OIDC service not initialized. Call initOidc() before use.');
  }
  return state;
}

/**
 * Test-only helper: clears the cached discovery state so a fresh `initOidc`
 * can be exercised. Not exported from the module's public surface.
 */
export function __resetOidcStateForTests(): void {
  state = null;
}
