/**
 * Public surface of the frontend OIDC module. UI code MUST import only
 * the symbols re-exported here — internal helpers (UserManager singleton,
 * runtime-config validation, claim helpers, …) are intentionally hidden.
 */
export { AuthProvider } from './AuthProvider';
export { ProtectedRoute } from './ProtectedRoute';
export { useAnnumicaUser, type NormalizedUser } from './useAnnumicaUser';
export { apiFetch, apiFetchBlob, ApiError } from './api-client';
