import { createRemoteJWKSet, jwtVerify } from 'jose';
import { getOidcConfig } from './oidc.service.js';
/**
 * Cached verifier built lazily from the discovered OIDC metadata. Re-built
 * automatically if the underlying jwks_uri ever changes (e.g. after a hot
 * re-discovery in tests).
 */
let verifier = null;
function getOrBuildVerifier() {
    const { config, serverMetadata } = getOidcConfig();
    const jwksUri = serverMetadata.jwks_uri;
    if (!jwksUri) {
        throw new Error('OIDC discovery did not return a jwks_uri');
    }
    if (!verifier || verifier.jwksUri !== jwksUri) {
        verifier = {
            jwksUri,
            jwks: createRemoteJWKSet(new URL(jwksUri), {
                cooldownDuration: 30_000,
                cacheMaxAge: 600_000,
            }),
            issuer: config.issuerUrl,
            audience: config.audience,
        };
    }
    return verifier;
}
/**
 * Verifies an access/ID token signature against the issuer's published JWKS,
 * enforcing RS256 only and validating both `iss` and `aud` claims.
 *
 * Throws on any verification failure (invalid signature, wrong issuer,
 * wrong audience, expired, wrong algorithm, …). Caller is expected to map
 * the thrown error to a 401 response.
 */
export async function verifyToken(token) {
    const v = getOrBuildVerifier();
    const { payload } = await jwtVerify(token, v.jwks, {
        issuer: v.issuer,
        audience: v.audience,
        algorithms: ['RS256'],
    });
    return payload;
}
/** Test-only helper: clears the verifier cache. */
export function __resetVerifierStateForTests() {
    verifier = null;
}
//# sourceMappingURL=jwt.verifier.js.map