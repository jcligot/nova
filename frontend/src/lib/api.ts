import { apiFetch, apiFetchBlob } from '@/auth';
import type {
  ImportUploadResponse, ImportPreviewRequest, ImportPreviewResponse,
  ImportExecuteRequest, ImportJob, ImportProgress, ImportReport,
  FieldDefinition, EntryWithValues, PaginatedResponse,
  CreateFieldDefinition, SearchParams,
  Category, CreateCategory, UpdateCategory, CategoryWithFields,
  EntryContact, User, Country, DuplicateScanResult,
  Branding, LogoMimeType, ProtectionLevel,
  AdminUserSummary, AdminUserListResponse, AdminUserListQuery,
  CreateAdminUserInput, UpdateAdminUserInput, SetPasswordInput,
  UserCategoryPermissions, SetUserCategoryPermissionsInput,
} from '@annumica/shared';

// Categories API
export const categoriesApi = {
  list: () => apiFetch<Category[]>('/categories'),
  get: (id: number) => apiFetch<CategoryWithFields>(`/categories/${id}`),
  create: (data: CreateCategory) =>
    apiFetch<Category>('/categories', { method: 'POST', body: JSON.stringify(data) }),
  update: (id: number, data: UpdateCategory) =>
    apiFetch<Category>(`/categories/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  delete: (id: number) =>
    apiFetch<void>(`/categories/${id}`, { method: 'DELETE' }),

  /**
   * Exports d'une catégorie. `apiFetchBlob` et non un lien direct : le
   * téléchargement doit porter le jeton OIDC, qu'une navigation du navigateur
   * n'enverrait pas (401). Réservés aux rôles admin / editor côté serveur.
   */
  exportCsv: (id: number) => apiFetchBlob(`/categories/${id}/export.csv`),
  exportPdf: (id: number) => apiFetchBlob(`/categories/${id}/export.pdf`),
};

// Fields API
export const fieldsApi = {
  list: (categoryId?: number) =>
    apiFetch<FieldDefinition[]>(categoryId ? `/fields?categoryId=${categoryId}` : '/fields'),
  create: (data: CreateFieldDefinition) =>
    apiFetch<FieldDefinition>('/fields', { method: 'POST', body: JSON.stringify(data) }),
  update: (id: number, data: Partial<Omit<CreateFieldDefinition, 'categoryId'>>) =>
    apiFetch<FieldDefinition>(`/fields/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  delete: (id: number) =>
    apiFetch<void>(`/fields/${id}`, { method: 'DELETE' }),
  reorder: (fieldIds: number[]) =>
    apiFetch<FieldDefinition[]>('/fields/reorder', { method: 'PUT', body: JSON.stringify({ fieldIds }) }),
};

// Entries API
export const entriesApi = {
  list: (params?: SearchParams & { categoryId?: number }) => {
    const searchParams = new URLSearchParams();
    if (params?.page) searchParams.set('page', String(params.page));
    if (params?.pageSize) searchParams.set('pageSize', String(params.pageSize));
    if (params?.search) searchParams.set('search', params.search);
    if (params?.sortBy) searchParams.set('sortBy', params.sortBy);
    if (params?.sortOrder) searchParams.set('sortOrder', params.sortOrder);
    if (params?.categoryId) searchParams.set('categoryId', String(params.categoryId));
    if (params?.filters) {
      for (const [key, value] of Object.entries(params.filters)) {
        searchParams.set(`filter_${key}`, value);
      }
    }
    return apiFetch<PaginatedResponse<EntryWithValues>>(`/entries?${searchParams.toString()}`);
  },
  get: (id: number) => apiFetch<EntryWithValues>(`/entries/${id}`),
  create: (categoryId: number, values: Record<number, string>, contacts?: EntryContact[]) =>
    apiFetch<EntryWithValues>('/entries', {
      method: 'POST',
      body: JSON.stringify({ categoryId, values, contacts }),
    }),
  update: (id: number, values: Record<number, string>, contacts?: EntryContact[]) =>
    apiFetch<EntryWithValues>(`/entries/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ values, contacts }),
    }),
  delete: (id: number) =>
    apiFetch<void>(`/entries/${id}`, { method: 'DELETE' }),
};

/**
 * Rapport de doublons. Un seul appel, volontairement sans cache TanStack
 * Query : le scan est declenche a la demande par l'operateur et son resultat
 * vieillit des la premiere suppression qu'il provoque.
 */
export const duplicatesApi = {
  scan: (categoryId: number, threshold?: number) => {
    const params = new URLSearchParams({ categoryId: String(categoryId) });
    if (threshold !== undefined) params.set('threshold', String(threshold));
    return apiFetch<DuplicateScanResult>(`/duplicates?${params.toString()}`);
  },
};

// Users API.
//   - `me()` is fully portable (derived from the JWT).
//   - The other endpoints proxy the Keycloak Admin API through the backend
//     `kcAdmin` service. They are intentionally Keycloak-coupled — see the
//     header comment in `backend/src/services/keycloak-admin.ts`.
export const usersApi = {
  me: () => apiFetch<User>('/users/me'),

  list: (params: AdminUserListQuery = {}) => {
    const qs = new URLSearchParams();
    if (params.search) qs.set('search', params.search);
    if (params.first !== undefined) qs.set('first', String(params.first));
    if (params.max !== undefined) qs.set('max', String(params.max));
    // Filtre actif/désactivé appliqué côté serveur : c'est ce qui garantit
    // que `total` compte exactement les lignes renvoyées.
    if (params.enabled !== undefined) qs.set('enabled', String(params.enabled));
    const path = qs.toString() ? `/users?${qs}` : '/users';
    return apiFetch<AdminUserListResponse>(path);
  },

  get: (id: string) => apiFetch<AdminUserSummary>(`/users/${encodeURIComponent(id)}`),

  /** Périmètre de catégories accordé à un compte `annumica-user`. */
  getCategories: (id: string) =>
    apiFetch<UserCategoryPermissions>(`/users/${encodeURIComponent(id)}/categories`),

  setCategories: (id: string, data: SetUserCategoryPermissionsInput) =>
    apiFetch<UserCategoryPermissions>(`/users/${encodeURIComponent(id)}/categories`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  create: (data: CreateAdminUserInput) =>
    apiFetch<AdminUserSummary>('/users', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  update: (id: string, data: UpdateAdminUserInput) =>
    apiFetch<AdminUserSummary>(`/users/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  delete: (id: string) =>
    apiFetch<void>(`/users/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  setPassword: (id: string, data: SetPasswordInput) =>
    apiFetch<void>(`/users/${encodeURIComponent(id)}/password`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  listGroups: () => apiFetch<{ groups: string[] }>('/users/groups').then((r) => r.groups),
};

// Countries API
export const countriesApi = {
  list: (search?: string) => {
    const params = search ? `?search=${encodeURIComponent(search)}` : '';
    return apiFetch<Country[]>(`/countries${params}`);
  },
};

// Imports API — assistant d'import CSV / Excel.
//
// Le flux suit les quatre étapes de l'assistant : `upload` dépose le fichier,
// `preview` valide un mapping sans rien écrire, `execute` crée le job, puis
// `progress` est interrogé en boucle jusqu'au statut terminal. Toutes les
// routes exigent le rôle IMPORT_DATA (ou ADMIN) côté serveur.
export const importsApi = {
  upload: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    // Pas de `Content-Type` explicite : le navigateur doit poser lui-même la
    // frontière multipart (voir `apiFetch`).
    return apiFetch<ImportUploadResponse>('/imports/upload', { method: 'POST', body: form });
  },

  preview: (request: ImportPreviewRequest) =>
    apiFetch<ImportPreviewResponse>('/imports/preview', {
      method: 'POST',
      body: JSON.stringify(request),
    }),

  execute: (request: ImportExecuteRequest) =>
    apiFetch<ImportJob>('/imports/execute', {
      method: 'POST',
      body: JSON.stringify(request),
    }),

  progress: (jobId: string) => apiFetch<ImportProgress>(`/imports/${jobId}`),

  report: (jobId: string) => apiFetch<ImportReport>(`/imports/${jobId}/report`),

  /** Rapport d'erreurs CSV. Passe par `apiFetchBlob` : le téléchargement est authentifié. */
  errorCsv: (jobId: string) => apiFetchBlob(`/imports/${jobId}/report.csv`),

  cancel: (jobId: string) =>
    apiFetch<{ message: string }>(`/imports/${jobId}`, { method: 'DELETE' }),

  list: (categoryId?: number) =>
    apiFetch<ImportJob[]>(categoryId ? `/imports?categoryId=${categoryId}` : '/imports'),

  /** Supprime les entrées créées par un import (ADMIN uniquement). */
  rollback: (jobId: string) =>
    apiFetch<{ deleted: number }>(`/imports/${jobId}/entries`, { method: 'DELETE' }),
};

// Branding API — display name and logo of the Annumica instance.
// GET is public; the mutating operations require ROLES.ADMIN server-side.
export const brandingApi = {
  get: () => apiFetch<Branding>('/branding'),
  updateName: (displayName: string) =>
    apiFetch<Branding>('/branding', {
      method: 'PUT',
      body: JSON.stringify({ displayName }),
    }),
  /**
   * Enregistre le seul niveau de protection. Le backend n'écrit que les
   * champs fournis : le nom d'affichage n'est pas touché.
   */
  updateProtectionLevel: (protectionLevel: ProtectionLevel) =>
    apiFetch<Branding>('/branding', {
      method: 'PUT',
      body: JSON.stringify({ protectionLevel }),
    }),
  uploadLogo: (data: string, mimeType: LogoMimeType) =>
    apiFetch<Branding>('/branding/logo', {
      method: 'POST',
      body: JSON.stringify({ data, mimeType }),
    }),
  deleteLogo: () => apiFetch<Branding>('/branding/logo', { method: 'DELETE' }),
};
