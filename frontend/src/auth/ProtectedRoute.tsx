import { useEffect, type ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { useAnnumicaUser } from './useAnnumicaUser';

interface ProtectedRouteProps {
  /**
   * Roles required to render the children. OR-logic: the user is granted
   * access if they hold AT LEAST ONE of the listed roles.
   */
  requiredRoles?: string[];
  /** Optional fallback rendered while the user is unauthenticated. */
  unauthenticatedFallback?: ReactNode;
  children: ReactNode;
}

/**
 * Route guard that:
 *   - Triggers a sign-in redirect when the user is not authenticated.
 *   - Renders `<Navigate to="/forbidden" />` when authentication succeeds
 *     but the user lacks every required role.
 *   - Otherwise renders the children unchanged.
 *
 * The component does NOT block initial page render with a loading screen
 * for the authenticated case; rendering happens as soon as the token is
 * available.
 */
export function ProtectedRoute({
  requiredRoles,
  unauthenticatedFallback,
  children,
}: ProtectedRouteProps) {
  const { isAuthenticated, isLoading, login, hasRole } = useAnnumicaUser();

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      // Fire-and-forget: react-oidc-context handles its own state
      // transitions; failures show up via the `error` field of the hook.
      void login();
    }
  }, [isAuthenticated, isLoading, login]);

  if (isLoading) {
    return (
      <div className="flex h-screen items-center justify-center">
        <div className="text-muted-foreground">Chargement...</div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <>{unauthenticatedFallback ?? null}</>;
  }

  if (requiredRoles && requiredRoles.length > 0) {
    const granted = requiredRoles.some((role) => hasRole(role));
    if (!granted) {
      return <Navigate to="/forbidden" replace />;
    }
  }

  return <>{children}</>;
}
