import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ROLES } from '@annumica/shared';
import { AuthProvider, ProtectedRoute } from '@/auth';
import { ThemeProvider } from '@/contexts/theme-context';
import { BrandingProvider } from '@/contexts/branding-context';
import { Toaster } from '@/components/ui/toaster';
import { Layout } from '@/components/layout/layout';
import { routerBasename } from '@/lib/base-path';
import { DirectoryPage } from '@/pages/directory';
import { EntryDetailPage } from '@/pages/entry-detail';
import { EntryFormPage } from '@/pages/entry-form';
import { AdminCategoriesPage } from '@/pages/admin-categories';
import { AdminFieldsPage } from '@/pages/admin-fields';
import { AdminUsersPage } from '@/pages/admin-users';
import { AdminBrandingPage } from '@/pages/admin-branding';
import { AdminImportPage } from '@/pages/admin-import';
import { AdminDuplicatesPage } from '@/pages/admin-duplicates';
import { ForbiddenPage } from '@/pages/forbidden';

/**
 * Client TanStack Query, instancié hors du composant : le recréer à chaque
 * rendu viderait le cache et relancerait toutes les requêtes en vol.
 *
 * `retry: 1` plutôt que le défaut (3) — les erreurs de l'API Annumica sont
 * majoritairement des 4xx métier (mapping invalide, fichier expiré) qu'il est
 * inutile de rejouer, et un import lancé ne doit jamais l'être deux fois.
 */
const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false },
    mutations: { retry: 0 },
  },
});

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <QueryClientProvider client={queryClient}>
        <BrandingProvider>
          {/*
            `basename` déduit du <base href> injecté au démarrage du
            conteneur (cf. @/lib/base-path). Vaut '/' à la racine, donc le
            comportement mono-instance est inchangé.
          */}
          <BrowserRouter basename={routerBasename}>
            <Routes>
              <Route path="/forbidden" element={<ForbiddenPage />} />

              <Route
                element={
                  <ProtectedRoute>
                    <Layout />
                  </ProtectedRoute>
                }
              >
                <Route path="/" element={<DirectoryPage />} />
                <Route path="/entries/:id" element={<EntryDetailPage />} />

                <Route
                  path="/entries/new"
                  element={
                    <ProtectedRoute requiredRoles={[ROLES.ADMIN, ROLES.EDITOR]}>
                      <EntryFormPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/entries/:id/edit"
                  element={
                    <ProtectedRoute requiredRoles={[ROLES.ADMIN, ROLES.EDITOR]}>
                      <EntryFormPage />
                    </ProtectedRoute>
                  }
                />

                <Route
                  path="/admin/categories"
                  element={
                    <ProtectedRoute requiredRoles={[ROLES.ADMIN]}>
                      <AdminCategoriesPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/admin/categories/:categoryId/fields"
                  element={
                    <ProtectedRoute requiredRoles={[ROLES.ADMIN]}>
                      <AdminFieldsPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/admin/users"
                  element={
                    <ProtectedRoute requiredRoles={[ROLES.ADMIN]}>
                      <AdminUsersPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/admin/branding"
                  element={
                    <ProtectedRoute requiredRoles={[ROLES.ADMIN]}>
                      <AdminBrandingPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/admin/duplicates"
                  element={
                    <ProtectedRoute requiredRoles={[ROLES.ADMIN, ROLES.EDITOR]}>
                      <AdminDuplicatesPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/admin/import"
                  element={
                    <ProtectedRoute requiredRoles={[ROLES.ADMIN, ROLES.IMPORT_DATA]}>
                      <AdminImportPage />
                    </ProtectedRoute>
                  }
                />
              </Route>
            </Routes>
          </BrowserRouter>
          <Toaster />
        </BrandingProvider>
        </QueryClientProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}
