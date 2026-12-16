/**
 * Public surface of the OIDC authentication module.
 *
 * Only the four symbols below are intentionally exposed; consumers MUST NOT
 * import internal helpers (claim extraction, verifier cache, configuration
 * schema, …) directly. This barrier keeps the rest of the application
 * decoupled from any OIDC implementation detail and from any provider name.
 */
export { initOidc } from './oidc.service.js';
export { authMiddleware } from './middleware.js';
export { requireRoles } from './rbac.js';
export type { NormalizedUser } from './claims.extractor.js';
//# sourceMappingURL=index.d.ts.map