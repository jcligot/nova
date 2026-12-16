import type { JWTPayload } from 'jose';
/**
 * Vendor-neutral representation of an authenticated subject. Every IdP claim
 * has been resolved through the configurable claim mapping; downstream code
 * MUST NOT need to know which OIDC provider issued the token.
 */
export interface NormalizedUser {
    /** OIDC `sub` claim — stable, unique subject identifier. */
    sub: string;
    /** Human-readable login (defaults to `sub` when missing). */
    username: string;
    /** Email address; empty string when not advertised. */
    email: string;
    /** Display name; falls back to `username` when missing. */
    name: string;
    /** Flat array of role/group names. Empty array when claim missing or non-array. */
    roles: string[];
}
/**
 * Mapping describing which claims (top-level or dotted path) hold each piece
 * of normalised data. Loaded from configuration so a non-conformant IdP can
 * still be wired up via `OIDC_CLAIM_*` overrides.
 */
export interface ClaimMapping {
    username: string;
    email: string;
    name: string;
    roles: string;
}
/**
 * Resolves a possibly-dotted claim path against an arbitrary object.
 *
 * - Returns `undefined` for null/non-object inputs or missing segments.
 * - Does not throw on type mismatches.
 * - Supports the legacy Keycloak path `realm_access.roles` to keep operators
 *   unblocked if they cannot deploy a Group Membership mapper immediately.
 */
export declare function getNestedClaim(source: unknown, path: string): unknown;
/**
 * Extracts a `NormalizedUser` from a verified JWT payload using the provided
 * claim mapping. Pure function — no IO, no provider knowledge.
 */
export declare function extractUser(token: JWTPayload, mapping: ClaimMapping): NormalizedUser;
//# sourceMappingURL=claims.extractor.d.ts.map