import type { ReactNode } from 'react';
import { AuthProvider as OidcAuthProvider } from 'react-oidc-context';
import { userManager } from './user-manager';

interface AuthProviderProps {
  children: ReactNode;
}

/**
 * Top-level OIDC provider. Wraps `react-oidc-context`'s `AuthProvider`,
 * binding it to the application-wide `UserManager` singleton constructed
 * in `user-manager.ts`. After a successful authorization-code redirect,
 * we strip the `code`/`state` query params from the URL so they do not
 * stay in browser history.
 */
export function AuthProvider({ children }: AuthProviderProps) {
  return (
    <OidcAuthProvider
      userManager={userManager}
      onSigninCallback={() => {
        // Remove the OIDC response parameters from the URL bar after the
        // browser has handled the callback redirect.
        window.history.replaceState({}, document.title, window.location.pathname);
      }}
    >
      {children}
    </OidcAuthProvider>
  );
}
