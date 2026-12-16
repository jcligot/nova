/// <reference types="vite/client" />

// Annumica intentionally does NOT expose OIDC configuration through Vite's
// `import.meta.env` — the configuration is loaded at runtime from
// `window.__ANNUMICA_CONFIG__` (see `src/env.d.ts` and
// `src/auth/runtime-config.ts`). This keeps the bundle identical across
// deployments and avoids the need to rebuild when switching IdP.
