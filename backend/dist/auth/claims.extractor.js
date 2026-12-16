/**
 * Resolves a possibly-dotted claim path against an arbitrary object.
 *
 * - Returns `undefined` for null/non-object inputs or missing segments.
 * - Does not throw on type mismatches.
 * - Supports the legacy Keycloak path `realm_access.roles` to keep operators
 *   unblocked if they cannot deploy a Group Membership mapper immediately.
 */
export function getNestedClaim(source, path) {
    if (source === null || typeof source !== 'object')
        return undefined;
    const segments = path.split('.');
    let current = source;
    for (const segment of segments) {
        if (current === null || typeof current !== 'object')
            return undefined;
        current = current[segment];
    }
    return current;
}
function asString(value) {
    return typeof value === 'string' ? value : '';
}
/**
 * Extracts a `NormalizedUser` from a verified JWT payload using the provided
 * claim mapping. Pure function — no IO, no provider knowledge.
 */
export function extractUser(token, mapping) {
    const sub = asString(token.sub);
    const username = asString(getNestedClaim(token, mapping.username)) || sub;
    const email = asString(getNestedClaim(token, mapping.email));
    const name = asString(getNestedClaim(token, mapping.name)) || username;
    const rawRoles = getNestedClaim(token, mapping.roles);
    const roles = Array.isArray(rawRoles)
        ? rawRoles.filter((entry) => typeof entry === 'string')
        : [];
    return { sub, username, email, name, roles };
}
//# sourceMappingURL=claims.extractor.js.map