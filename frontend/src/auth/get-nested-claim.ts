/**
 * Resolves a possibly-dotted claim path against an arbitrary object.
 *
 * Mirror of `backend/src/auth/claims.extractor.ts#getNestedClaim` so that
 * the front-end and back-end interpret the configurable `claimRoles`
 * setting identically. Keeping a duplicate (rather than importing through
 * the shared workspace) avoids leaking a Node-only dependency tree into
 * the browser bundle.
 */
export function getNestedClaim(source: unknown, path: string): unknown {
  if (source === null || typeof source !== 'object') return undefined;
  const segments = path.split('.');
  let current: unknown = source;
  for (const segment of segments) {
    if (current === null || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}
