import { z } from 'zod';
/**
 * Strict Zod schema validating the OIDC configuration loaded at boot.
 *
 * No provider-specific knowledge: the contract is the same for any OIDC
 * conformant IdP. The discovery document at
 * `${issuerUrl}/.well-known/openid-configuration` MUST advertise a `jwks_uri`
 * and an RS256 capability.
 */
export declare const OidcConfigSchema: z.ZodObject<{
    /** Base URL of the OIDC issuer (no trailing slash needed). Discovery suffix is appended. */
    issuerUrl: z.ZodString;
    clientId: z.ZodString;
    clientSecret: z.ZodString;
    /**
     * Audience claim expected on incoming tokens. Optional in the env: when
     * absent it is replaced with `clientId` post-validation (see
     * `loadOidcConfigFromEnv` below).
     */
    audience: z.ZodOptional<z.ZodString>;
    /** Claim path (supports dotted notation) for the array of role/group names. */
    claimRoles: z.ZodDefault<z.ZodString>;
    /** Claim path (supports dotted notation) for the human-friendly username. */
    claimUsername: z.ZodDefault<z.ZodString>;
    /** Claim path (supports dotted notation) for the user's email address. */
    claimEmail: z.ZodDefault<z.ZodString>;
    /** Claim path (supports dotted notation) for the user's full display name. */
    claimName: z.ZodDefault<z.ZodString>;
    /**
     * Free-form provider tag, used for logs/diagnostics only. NEVER used to
     * branch business logic. Examples: "keycloak", "auth0", "azure-ad".
     */
    provider: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    issuerUrl: string;
    clientId: string;
    clientSecret: string;
    claimRoles: string;
    claimUsername: string;
    claimEmail: string;
    claimName: string;
    audience?: string | undefined;
    provider?: string | undefined;
}, {
    issuerUrl: string;
    clientId: string;
    clientSecret: string;
    audience?: string | undefined;
    claimRoles?: string | undefined;
    claimUsername?: string | undefined;
    claimEmail?: string | undefined;
    claimName?: string | undefined;
    provider?: string | undefined;
}>;
export type OidcConfigInput = z.infer<typeof OidcConfigSchema>;
/**
 * Resolved OIDC configuration: same shape as the parsed schema, but with
 * `audience` guaranteed to be a non-empty string (defaulted to clientId
 * post-validation).
 */
export type OidcConfig = OidcConfigInput & {
    audience: string;
};
/**
 * Loads and validates the OIDC configuration from a process environment.
 * Throws a descriptive Error when validation fails — caller is expected to
 * abort process startup.
 */
export declare function loadOidcConfigFromEnv(env?: NodeJS.ProcessEnv): OidcConfig;
//# sourceMappingURL=oidc.config.d.ts.map