import { useCallback, useMemo } from 'react';
import { useAuth as useOidc } from 'react-oidc-context';
import { runtimeConfig } from './runtime-config';
import { getNestedClaim } from './get-nested-claim';

/**
 * Vendor-neutral view of the authenticated user, mirroring the
 * `NormalizedUser` interface produced by the backend `claims.extractor`.
 */
export interface NormalizedUser {
  sub: string;
  username: string;
  email: string;
  name: string;
  roles: string[];
}

interface UseAnnumicaUserResult {
  user: NormalizedUser | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  /** True only when `react-oidc-context` reports an authentication error. */
  error: Error | null;
  login: () => Promise<void> | void;
  logout: () => Promise<void> | void;
  hasRole: (role: string) => boolean;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function buildNormalizedUser(profile: Record<string, unknown> | undefined): NormalizedUser | null {
  if (!profile) return null;
  const sub = asString(profile.sub);
  const username = asString(profile.preferred_username) || sub;
  const email = asString(profile.email);
  const name = asString(profile.name) || username;

  const rawRoles = getNestedClaim(profile, runtimeConfig.claimRoles);
  const roles = Array.isArray(rawRoles)
    ? rawRoles.filter((entry): entry is string => typeof entry === 'string')
    : [];

  return { sub, username, email, name, roles };
}

/**
 * Primary authentication hook. Returns a stable, vendor-neutral shape so
 * UI code never needs to know whether the IdP is Keycloak or
 * anything else.
 */
export function useAnnumicaUser(): UseAnnumicaUserResult {
  const oidc = useOidc();

  const user = useMemo<NormalizedUser | null>(() => {
    const profile = oidc.user?.profile as Record<string, unknown> | undefined;
    // TEMPORARY DEBUG: drop this log once the display claims are confirmed.
    // eslint-disable-next-line no-console
    if (profile) console.log('[annumica] OIDC profile claims:', profile);
    return buildNormalizedUser(profile);
  }, [oidc.user]);

  const login = useCallback(() => oidc.signinRedirect(), [oidc]);
  const logout = useCallback(() => {
    // Clear local state first so the UI flips immediately even if the IdP
    // end_session call is slow or blocked.
    return oidc.signoutRedirect();
  }, [oidc]);

  const hasRole = useCallback(
    (role: string) => Boolean(user && user.roles.includes(role)),
    [user],
  );

  return {
    user,
    isAuthenticated: oidc.isAuthenticated,
    isLoading: oidc.isLoading,
    error: oidc.error ?? null,
    login,
    logout,
    hasRole,
  };
}
