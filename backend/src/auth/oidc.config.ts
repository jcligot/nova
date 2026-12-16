import { z } from 'zod';

/**
 * Strict Zod schema validating the OIDC configuration loaded at boot.
 *
 * No provider-specific knowledge: the contract is the same for any OIDC
 * conformant IdP. The discovery document at
 * `${issuerUrl}/.well-known/openid-configuration` MUST advertise a `jwks_uri`
 * and an RS256 capability.
 */
export const OidcConfigSchema = z.object({
  /** Base URL of the OIDC issuer (no trailing slash needed). Discovery suffix is appended. */
  issuerUrl: z.string().url('OIDC_ISSUER_URL must be a valid URL'),
  clientId: z.string().min(1, 'OIDC_CLIENT_ID is required'),
  clientSecret: z.string().min(1, 'OIDC_CLIENT_SECRET is required'),
  /**
   * Audience claim expected on incoming tokens. Optional in the env: when
   * absent it is replaced with `clientId` post-validation (see
   * `loadOidcConfigFromEnv` below).
   */
  audience: z.string().min(1).optional(),
  /** Claim path (supports dotted notation) for the array of role/group names. */
  claimRoles: z.string().min(1).default('groups'),
  /** Claim path (supports dotted notation) for the human-friendly username. */
  claimUsername: z.string().min(1).default('preferred_username'),
  /** Claim path (supports dotted notation) for the user's email address. */
  claimEmail: z.string().min(1).default('email'),
  /** Claim path (supports dotted notation) for the user's full display name. */
  claimName: z.string().min(1).default('name'),
  /**
   * Free-form provider tag, used for logs/diagnostics only. NEVER used to
   * branch business logic. Examples: "keycloak", "auth0", "azure-ad".
   */
  provider: z.string().optional(),
});

export type OidcConfigInput = z.infer<typeof OidcConfigSchema>;

/**
 * Resolved OIDC configuration: same shape as the parsed schema, but with
 * `audience` guaranteed to be a non-empty string (defaulted to clientId
 * post-validation).
 */
export type OidcConfig = OidcConfigInput & { audience: string };

/**
 * Loads and validates the OIDC configuration from a process environment.
 * Throws a descriptive Error when validation fails — caller is expected to
 * abort process startup.
 */
export function loadOidcConfigFromEnv(env: NodeJS.ProcessEnv = process.env): OidcConfig {
  const raw: Record<string, string | undefined> = {
    issuerUrl: env.OIDC_ISSUER_URL,
    clientId: env.OIDC_CLIENT_ID,
    clientSecret: env.OIDC_CLIENT_SECRET,
    audience: env.OIDC_AUDIENCE,
    claimRoles: env.OIDC_CLAIM_ROLES,
    claimUsername: env.OIDC_CLAIM_USERNAME,
    claimEmail: env.OIDC_CLAIM_EMAIL,
    claimName: env.OIDC_CLAIM_NAME,
    provider: env.OIDC_PROVIDER,
  };

  // Strip undefined to let Zod defaults apply.
  const cleaned = Object.fromEntries(
    Object.entries(raw).filter(([, value]) => value !== undefined && value !== '')
  );

  const parsed = OidcConfigSchema.safeParse(cleaned);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid OIDC configuration: ${issues}`);
  }

  // Audience defaults to clientId when not provided.
  const { audience, ...rest } = parsed.data;
  return { ...rest, audience: audience ?? rest.clientId };
}
