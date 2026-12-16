import { type JWTPayload } from 'jose';
/**
 * Verifies an access/ID token signature against the issuer's published JWKS,
 * enforcing RS256 only and validating both `iss` and `aud` claims.
 *
 * Throws on any verification failure (invalid signature, wrong issuer,
 * wrong audience, expired, wrong algorithm, …). Caller is expected to map
 * the thrown error to a 401 response.
 */
export declare function verifyToken(token: string): Promise<JWTPayload>;
/** Test-only helper: clears the verifier cache. */
export declare function __resetVerifierStateForTests(): void;
//# sourceMappingURL=jwt.verifier.d.ts.map