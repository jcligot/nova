import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { brandingApi } from '@/lib/api';
import { runtimeConfig } from '@/auth/runtime-config';
import { DEFAULT_PROTECTION_LEVEL, type Branding, type ProtectionLevel } from '@annumica/shared';

interface BrandingContextValue {
  /** Display name shown in the sidebar and page title. */
  displayName: string;
  /**
   * Fully-resolved logo URL (apiBaseUrl prepended), ready to drop in
   * `<img src>`. Null when no logo has been uploaded yet.
   */
  logoUrl: string | null;
  /**
   * Niveau de protection affiché en bandeau. Vaut la valeur par défaut tant
   * que le premier GET n'a pas abouti — jamais `undefined`, pour que le
   * bandeau n'ait pas à gérer un état « pas encore chargé » qui clignoterait.
   */
  protectionLevel: ProtectionLevel;
  /** True until the first GET /api/branding settles. */
  isLoading: boolean;
  /** Replace the local cache with the given Branding (used after a mutation). */
  setBranding: (branding: Branding) => void;
  /**
   * Met à jour le seul niveau de protection, sans toucher au reste.
   *
   * Indispensable pour une mise à jour optimiste : `logoUrl` est exposé
   * RÉSOLU par ce contexte (apiBaseUrl préfixé) alors que `setBranding`
   * attend la forme BRUTE renvoyée par l'API. Reconstruire un objet
   * `Branding` à partir des valeurs exposées re-préfixerait l'URL du logo et
   * la casserait.
   */
  setProtectionLevel: (level: ProtectionLevel) => void;
  /** Force a fresh re-fetch from the backend. */
  refresh: () => Promise<void>;
}

const DEFAULTS: Branding = {
  displayName: 'Annumica',
  logoUrl: null,
  protectionLevel: DEFAULT_PROTECTION_LEVEL,
};

const BrandingContext = createContext<BrandingContextValue>({
  ...DEFAULTS,
  isLoading: true,
  setBranding: () => undefined,
  setProtectionLevel: () => undefined,
  refresh: async () => undefined,
});

/**
 * Builds the absolute URL the browser can request for the current logo.
 * The backend returns a path relative to the API root (e.g.
 * `/branding/logo?v=12345`); we prepend the runtime `apiBaseUrl` so the
 * same shape works whether the API is colocated or on a different origin.
 */
function resolveLogoUrl(raw: string | null): string | null {
  if (!raw) return null;
  // Already absolute → leave it alone.
  if (/^https?:\/\//i.test(raw)) return raw;
  return `${runtimeConfig.apiBaseUrl}${raw.startsWith('/') ? raw : `/${raw}`}`;
}

export function BrandingProvider({ children }: { children: ReactNode }) {
  const [branding, setBrandingState] = useState<Branding>(DEFAULTS);
  const [isLoading, setIsLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const fresh = await brandingApi.get();
      setBrandingState(fresh);
    } catch {
      // Keep current value (defaults on first load). The branding endpoint
      // is non-critical: a fetch failure should NOT prevent the rest of
      // the app from rendering.
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <BrandingContext.Provider
      value={{
        displayName: branding.displayName,
        logoUrl: resolveLogoUrl(branding.logoUrl),
        protectionLevel: branding.protectionLevel,
        isLoading,
        setBranding: setBrandingState,
        setProtectionLevel: (level) =>
          setBrandingState((prev) => ({ ...prev, protectionLevel: level })),
        refresh,
      }}
    >
      {children}
    </BrandingContext.Provider>
  );
}

export function useBranding(): BrandingContextValue {
  return useContext(BrandingContext);
}
