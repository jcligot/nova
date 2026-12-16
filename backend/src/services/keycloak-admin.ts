/**
 * Keycloak Admin API client.
 *
 * IMPORTANT — portability contract.
 * This module is deliberately Keycloak-specific. The Admin API has no
 * OIDC-standard equivalent (each IdP exposes its own surface), so the
 * "user management from the UI" feature is provider-coupled by design.
 * Everything that talks to Keycloak in the backend MUST go through this
 * file: any future provider adapter (Auth0, Azure AD, Zitadel, …) only
 * has to re-implement these exported functions.
 *
 * The client authenticates with the existing `annumica-backend` client
 * via `grant_type=client_credentials`. The KC operator MUST grant the
 * `realm-management` service-account roles (`manage-users`, `view-users`,
 * `query-users`, `query-groups`) once on that client.
 */
import { getOidcConfig } from '../auth/oidc.service.js';
import { logger } from '../lib/logger.js';
import type { AdminUserSummary } from '@annumica/shared';

export class KeycloakAdminError extends Error {
  readonly status: number;
  readonly body: string | null;
  constructor(status: number, message: string, body: string | null = null) {
    super(message);
    this.name = 'KeycloakAdminError';
    this.status = status;
    this.body = body;
  }
}

// ---------------------------------------------------------------------------
// Token management — single client-credentials token cached in memory and
// refreshed 30 seconds before expiry. Concurrent callers share the same
// in-flight refresh.
// ---------------------------------------------------------------------------

interface CachedToken {
  accessToken: string;
  expiresAt: number;
}

let cachedToken: CachedToken | null = null;
let inFlightTokenPromise: Promise<string> | null = null;

async function fetchNewAdminToken(): Promise<string> {
  const { config, serverMetadata } = getOidcConfig();
  const tokenEndpoint = serverMetadata.token_endpoint;
  if (!tokenEndpoint) {
    throw new KeycloakAdminError(500, 'OIDC discovery did not return a token endpoint');
  }

  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: config.clientId,
    client_secret: config.clientSecret,
  });

  const res = await fetch(tokenEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  const text = await res.text();
  if (!res.ok) {
    throw new KeycloakAdminError(
      res.status,
      `Failed to obtain admin access token (${res.status})`,
      text,
    );
  }
  const payload = JSON.parse(text) as { access_token: string; expires_in: number };
  cachedToken = {
    accessToken: payload.access_token,
    // Refresh 30 s before expiry.
    expiresAt: Date.now() + Math.max(0, payload.expires_in - 30) * 1000,
  };
  return cachedToken.accessToken;
}

async function getAdminToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now()) {
    return cachedToken.accessToken;
  }
  if (!inFlightTokenPromise) {
    inFlightTokenPromise = fetchNewAdminToken().finally(() => {
      inFlightTokenPromise = null;
    });
  }
  return inFlightTokenPromise;
}

/** Test helper: clears cached token to force a refresh on next call. */
export function __resetKeycloakAdminCacheForTests(): void {
  cachedToken = null;
  inFlightTokenPromise = null;
  groupsCache = null;
  groupsCacheUntil = 0;
}

// ---------------------------------------------------------------------------
// Admin base URL — derived from the issuer URL.
//
// Le segment qui precede `/realms/` est CONSERVE : Keycloak peut etre servi
// sous un sous-chemin (reverse proxy, ancien layout `/auth`), et l'Admin API
// vit alors sous ce meme prefixe. Le deduire au lieu de le supposer vide
// evite d'envoyer les appels admin a la racine du domaine, ou ils tombent
// en 404 alors que la decouverte OIDC, elle, fonctionne.
//
//   http://kc:8080/realms/annumica        -> http://kc:8080/admin/realms/annumica
//   https://sso/auth/realms/annumica      -> https://sso/auth/admin/realms/annumica
//   https://sso/kc/realms/annumica        -> https://sso/kc/admin/realms/annumica
// ---------------------------------------------------------------------------

function deriveAdminBaseUrl(): { base: string; realm: string } {
  const { config } = getOidcConfig();
  const issuer = new URL(config.issuerUrl);

  // Accepte :
  //   /realms/<realm>
  //   /auth/realms/<realm>
  //   /<prefix>/realms/<realm>
  const match = issuer.pathname.match(/^(.*)\/realms\/([^/]+)\/?$/);
  if (!match) {
    throw new KeycloakAdminError(
      500,
      `Cannot derive Keycloak admin URL from issuer ${config.issuerUrl} — ` +
        `expected path */realms/<realm>`,
    );
  }

  const prefix = match[1];
  const realm = match[2];

  return { base: `${issuer.origin}${prefix}/admin/realms/${realm}`, realm };
}

// ---------------------------------------------------------------------------
// HTTP wrapper around the admin REST API.
// ---------------------------------------------------------------------------

interface AdminFetchOptions extends Omit<RequestInit, 'headers'> {
  query?: Record<string, string | number | boolean | undefined>;
  /** Set to true to skip JSON body parsing on 2xx. */
  noBody?: boolean;
  /** Set to true to return the raw Response (e.g. for Location headers). */
  rawResponse?: boolean;
}

async function adminRequest(path: string, options: AdminFetchOptions = {}): Promise<Response> {
  const { base } = deriveAdminBaseUrl();
  const token = await getAdminToken();

  const url = new URL(`${base}${path}`);
  if (options.query) {
    for (const [k, v] of Object.entries(options.query)) {
      if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    }
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
  };
  if (options.body !== undefined && options.body !== null) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(url, {
    method: options.method ?? 'GET',
    body: options.body as BodyInit | null | undefined,
    headers,
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    throw new KeycloakAdminError(
      res.status,
      summariseKeycloakError(res.status, errBody),
      errBody || null,
    );
  }
  return res;
}

async function adminFetch<T>(path: string, options: AdminFetchOptions = {}): Promise<T> {
  const res = await adminRequest(path, options);
  if (options.noBody || res.status === 204) return undefined as T;
  const text = await res.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

function summariseKeycloakError(status: number, body: string): string {
  if (!body) return `Keycloak admin API returned ${status}`;
  try {
    const parsed = JSON.parse(body) as { error?: string; errorMessage?: string; error_description?: string };
    return parsed.errorMessage ?? parsed.error_description ?? parsed.error ?? `Keycloak admin API returned ${status}`;
  } catch {
    return `Keycloak admin API returned ${status}`;
  }
}

// ---------------------------------------------------------------------------
// Groups — Annumica RBAC groups live under top-level Keycloak groups whose
// names start with `annumica-`. Group ID lookup is cached for a minute.
// ---------------------------------------------------------------------------

interface KcGroup {
  id: string;
  name: string;
  path: string;
}

let groupsCache: KcGroup[] | null = null;
let groupsCacheUntil = 0;

async function fetchAllGroups(): Promise<KcGroup[]> {
  if (groupsCache && groupsCacheUntil > Date.now()) return groupsCache;
  const flat = await adminFetch<KcGroup[]>('/groups', { query: { max: 200 } });
  groupsCache = flat;
  groupsCacheUntil = Date.now() + 60_000;
  return flat;
}

function invalidateGroupsCache(): void {
  groupsCache = null;
  groupsCacheUntil = 0;
}

/**
 * Groupes qu'Annumica administre.
 *
 * Source unique de verite : le formulaire n'affiche que ces groupes, donc le
 * backend ne doit RETIRER que ceux-la. Un compte peut appartenir a des groupes
 * Keycloak sans rapport (federation LDAP, autre application du realm) ; les
 * emporter parce qu'ils n'apparaissaient pas dans une case a cocher serait une
 * perte de donnees silencieuse.
 */
export function isManagedGroup(name: string): boolean {
  return name.startsWith('annumica-');
}

export async function listAvailableGroupNames(): Promise<string[]> {
  invalidateGroupsCache();
  const all = await fetchAllGroups();
  return all.map((g) => g.name).filter(isManagedGroup).sort();
}

async function resolveGroupIds(names: string[]): Promise<Map<string, string>> {
  if (names.length === 0) return new Map();
  const all = await fetchAllGroups();
  const byName = new Map(all.map((g) => [g.name, g.id]));
  const result = new Map<string, string>();
  for (const name of names) {
    const id = byName.get(name);
    if (id) result.set(name, id);
    else logger.warn({ name }, 'Keycloak group not found — skipping assignment');
  }
  return result;
}

// ---------------------------------------------------------------------------
// User domain types — internal Keycloak shape kept private; we always
// return AdminUserSummary to the routes layer.
// ---------------------------------------------------------------------------

interface KcUser {
  id: string;
  username: string;
  email?: string;
  firstName?: string;
  lastName?: string;
  enabled: boolean;
  emailVerified?: boolean;
  createdTimestamp?: number;
}

function toAdminSummary(u: KcUser, groups: string[]): AdminUserSummary {
  return {
    id: u.id,
    username: u.username,
    email: u.email ?? '',
    firstName: u.firstName ?? '',
    lastName: u.lastName ?? '',
    enabled: u.enabled,
    emailVerified: u.emailVerified ?? false,
    groups,
    createdTimestamp: u.createdTimestamp,
  };
}

async function fetchUserGroups(userId: string): Promise<string[]> {
  const list = await adminFetch<KcGroup[]>(`/users/${encodeURIComponent(userId)}/groups`);
  return list.map((g) => g.name);
}

// ---------------------------------------------------------------------------
// CRUD operations.
// ---------------------------------------------------------------------------

/**
 * Plafond du balayage complet. Au-dela, `total` retombe sur `/users/count` et
 * la pagination redevient approximative sur un filtre actif/desactive — un
 * realm de cette taille demanderait de toute facon une autre approche.
 */
const USER_SCAN_CAP = 1000;

export interface ListUsersOptions {
  search?: string;
  first?: number;
  max?: number;
  /** `true` = comptes actifs seulement, `false` = desactives seulement. */
  enabled?: boolean;
}

/**
 * Page d'utilisateurs + total EXACT de ce que cette page pagine.
 *
 * Le filtre actif/desactive est applique ici, en memoire, et surtout PAS via
 * le parametre `enabled` de Keycloak : le passer fait basculer l'Admin API sur
 * une autre requete qui inclut les comptes de service. Verifie sur Keycloak
 * 23.0.7 — `/users` renvoie 5 comptes, `/users?enabled=true` en renvoie 6, le
 * sixieme etant `service-account-annumica-backend`. Un filtre « Actifs »
 * ferait donc apparaitre un compte fantome dans l'ecran d'administration.
 *
 * On balaie donc la liste par defaut (qui, elle, exclut les comptes de
 * service), on filtre et on pagine en memoire. `total` compte alors
 * exactement les lignes paginees, ce que `/users/count` ne pouvait pas faire :
 * il ignore le filtre actif/desactive.
 */
export async function listUsers(opts: ListUsersOptions): Promise<{
  users: AdminUserSummary[];
  total: number;
}> {
  const all = await adminFetch<KcUser[]>('/users', {
    query: {
      search: opts.search,
      first: 0,
      max: USER_SCAN_CAP,
      briefRepresentation: false,
    },
  });

  const matching = opts.enabled === undefined ? all : all.filter((u) => u.enabled === opts.enabled);
  let total = matching.length;

  if (all.length >= USER_SCAN_CAP) {
    logger.warn(
      { cap: USER_SCAN_CAP },
      'User listing hit the scan cap - pagination may be truncated',
    );
    // Sans filtre, `/users/count` reste exact meme au-dela du plafond : on
    // prefere un total juste a un total tronque.
    if (opts.enabled === undefined) {
      const counted = await adminFetch<number>('/users/count', { query: { search: opts.search } });
      if (typeof counted === 'number') total = counted;
    }
  }

  const first = opts.first ?? 0;
  const page = matching.slice(first, first + (opts.max ?? 20));

  // Fetch each user's groups in parallel. The API does not return group
  // membership inline, so we accept the extra round-trip per row — mais
  // seulement pour les lignes reellement affichees.
  const detailed = await Promise.all(
    page.map(async (u) => toAdminSummary(u, await fetchUserGroups(u.id))),
  );

  return { users: detailed, total };
}

export async function getUser(id: string): Promise<AdminUserSummary> {
  const [u, groups] = await Promise.all([
    adminFetch<KcUser>(`/users/${encodeURIComponent(id)}`),
    fetchUserGroups(id),
  ]);
  return toAdminSummary(u, groups);
}

export interface CreateUserInput {
  username: string;
  email: string;
  firstName: string;
  lastName: string;
  enabled: boolean;
  groups: string[];
  password?: string;
  temporaryPassword?: boolean;
}

export async function createUser(input: CreateUserInput): Promise<AdminUserSummary> {
  const userRep: Record<string, unknown> = {
    username: input.username,
    email: input.email,
    firstName: input.firstName,
    lastName: input.lastName,
    enabled: input.enabled,
    emailVerified: true,
  };
  if (input.password) {
    userRep.credentials = [
      { type: 'password', value: input.password, temporary: !!input.temporaryPassword },
    ];
  }

  // Create the user — Keycloak returns 201 with Location header pointing
  // to the new user ID.
  const createRes = await adminRequest('/users', {
    method: 'POST',
    body: JSON.stringify(userRep),
  });
  const location = createRes.headers.get('location');
  if (!location) {
    throw new KeycloakAdminError(502, 'Keycloak did not return a Location header after create');
  }
  const newId = location.split('/').pop();
  if (!newId) {
    throw new KeycloakAdminError(502, `Unable to parse user id from Location: ${location}`);
  }

  // Attach groups.
  if (input.groups.length > 0) {
    const ids = await resolveGroupIds(input.groups);
    for (const id of ids.values()) {
      await adminRequest(`/users/${encodeURIComponent(newId)}/groups/${encodeURIComponent(id)}`, {
        method: 'PUT',
      });
    }
  }

  return getUser(newId);
}

export interface UpdateUserInput {
  email?: string;
  firstName?: string;
  lastName?: string;
  enabled?: boolean;
  groups?: string[];
}

export async function updateUser(id: string, input: UpdateUserInput): Promise<AdminUserSummary> {
  const patch: Record<string, unknown> = {};
  if (input.email !== undefined) patch.email = input.email;
  if (input.firstName !== undefined) patch.firstName = input.firstName;
  if (input.lastName !== undefined) patch.lastName = input.lastName;
  if (input.enabled !== undefined) patch.enabled = input.enabled;

  if (Object.keys(patch).length > 0) {
    await adminRequest(`/users/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
  }

  if (input.groups !== undefined) {
    await syncUserGroups(id, input.groups);
  }

  return getUser(id);
}

/**
 * Aligne les appartenances d'un compte sur la liste demandee.
 *
 * PORTEE RESTREINTE aux groupes geres (`isManagedGroup`), dans les deux sens :
 * on ne retire que des groupes Annumica, et on n'en ajoute que des groupes
 * Annumica. Les autres appartenances sont laissees telles quelles.
 *
 * Sans cette restriction, modifier le prenom d'un utilisateur suffisait a le
 * sortir de tous ses autres groupes Keycloak : le formulaire ne coche que les
 * groupes `annumica-*`, il renvoyait donc une liste ou les autres manquaient,
 * et ils etaient interpretes comme « a retirer ».
 */
async function syncUserGroups(userId: string, targetGroupNames: string[]): Promise<void> {
  const current = await adminFetch<KcGroup[]>(`/users/${encodeURIComponent(userId)}/groups`);

  const ignored = targetGroupNames.filter((name) => !isManagedGroup(name));
  if (ignored.length > 0) {
    logger.warn({ userId, ignored }, 'Ignoring non-Annumica groups in membership update');
  }
  const target = new Set(targetGroupNames.filter(isManagedGroup));
  const currentNames = new Set(current.map((g) => g.name));

  // Remove managed memberships not in target — never the others.
  for (const g of current) {
    if (isManagedGroup(g.name) && !target.has(g.name)) {
      await adminRequest(
        `/users/${encodeURIComponent(userId)}/groups/${encodeURIComponent(g.id)}`,
        { method: 'DELETE' },
      );
    }
  }

  // Add missing memberships.
  const toAdd = [...target].filter((name) => !currentNames.has(name));
  if (toAdd.length === 0) return;
  const ids = await resolveGroupIds(toAdd);
  for (const id of ids.values()) {
    await adminRequest(
      `/users/${encodeURIComponent(userId)}/groups/${encodeURIComponent(id)}`,
      { method: 'PUT' },
    );
  }
}

export async function deleteUser(id: string): Promise<void> {
  await adminRequest(`/users/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function setUserPassword(
  id: string,
  password: string,
  temporary: boolean,
): Promise<void> {
  await adminRequest(`/users/${encodeURIComponent(id)}/reset-password`, {
    method: 'PUT',
    body: JSON.stringify({ type: 'password', value: password, temporary }),
  });
}
