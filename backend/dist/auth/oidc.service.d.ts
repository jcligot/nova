import * as oidcClient from 'openid-client';
import { type OidcConfig } from './oidc.config.js';
export interface DiscoveredOidc {
    /** Validated configuration loaded from the environment. */
    readonly config: OidcConfig;
    /** Server metadata returned by Discovery (jwks_uri, authorization_endpoint, ...). */
    readonly serverMetadata: oidcClient.ServerMetadata;
    /** openid-client v6 Configuration handle, kept for advanced flows if needed. */
    readonly client: oidcClient.Configuration;
}
/**
 * Performs OIDC Discovery against the configured issuer and caches the
 * resulting endpoints for the rest of the process lifetime.
 *
 * MUST be called once at application boot, BEFORE the HTTP listener starts.
 * Throws if the configuration is invalid or if Discovery fails — startup
 * should abort in that case.
 */
export declare function initOidc(): Promise<DiscoveredOidc>;
/**
 * Returns the cached discovery result. Throws if `initOidc` has not been
 * called or has not completed.
 */
export declare function getOidcConfig(): DiscoveredOidc;
/**
 * Test-only helper: clears the cached discovery state so a fresh `initOidc`
 * can be exercised. Not exported from the module's public surface.
 */
export declare function __resetOidcStateForTests(): void;
//# sourceMappingURL=oidc.service.d.ts.map