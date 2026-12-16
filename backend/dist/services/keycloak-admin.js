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
export class KeycloakAdminError extends Error {
    status;
    body;
    constructor(status, message, body = null) {
        super(message);
        this.name = 'KeycloakAdminError';
        this.status = status;
        this.body = body;
    }
}
let cachedToken = null;
let inFlightTokenPromise = null;
async function fetchNewAdminToken() {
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
        throw new KeycloakAdminError(res.status, `Failed to obtain admin access token (${res.status})`, text);
    }
    const payload = JSON.parse(text);
    cachedToken = {
        accessToken: payload.access_token,
        // Refresh 30 s before expiry.
        expiresAt: Date.now() + Math.max(0, payload.expires_in - 30) * 1000,
    };
    return cachedToken.accessToken;
}
async function getAdminToken() {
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
export function __resetKeycloakAdminCacheForTests() {
    cachedToken = null;
    inFlightTokenPromise = null;
    groupsCache = null;
    groupsCacheUntil = 0;
}
// ---------------------------------------------------------------------------
// Admin base URL — derived from the issuer URL. Issuer typically looks like
//   http://kc:8080/realms/annumica
// Admin API base is then
//   http://kc:8080/admin/realms/annumica
// ---------------------------------------------------------------------------
function deriveAdminBaseUrl() {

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

            `expected path */realms/<realm>`

        );

    }

 

    const prefix = match[1];

    const realm = match[2];

 

    return {

        base: `${issuer.origin}${prefix}/admin/realms/${realm}`,

        realm

    };

}
async function adminRequest(path, options = {}) {
    const { base } = deriveAdminBaseUrl();
    const token = await getAdminToken();
    const url = new URL(`${base}${path}`);
    if (options.query) {
        for (const [k, v] of Object.entries(options.query)) {
            if (v !== undefined && v !== null)
                url.searchParams.set(k, String(v));
        }
    }
    const headers = {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
    };
    if (options.body !== undefined && options.body !== null) {
        headers['Content-Type'] = 'application/json';
    }
    const res = await fetch(url, {
        method: options.method ?? 'GET',
        body: options.body,
        headers,
    });
    if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        throw new KeycloakAdminError(res.status, summariseKeycloakError(res.status, errBody), errBody || null);
    }
    return res;
}
async function adminFetch(path, options = {}) {
    const res = await adminRequest(path, options);
    if (options.noBody || res.status === 204)
        return undefined;
    const text = await res.text();
    if (!text)
        return undefined;
    return JSON.parse(text);
}
function summariseKeycloakError(status, body) {
    if (!body)
        return `Keycloak admin API returned ${status}`;
    try {
        const parsed = JSON.parse(body);
        return parsed.errorMessage ?? parsed.error_description ?? parsed.error ?? `Keycloak admin API returned ${status}`;
    }
    catch {
        return `Keycloak admin API returned ${status}`;
    }
}
let groupsCache = null;
let groupsCacheUntil = 0;
async function fetchAllGroups() {
    if (groupsCache && groupsCacheUntil > Date.now())
        return groupsCache;
    const flat = await adminFetch('/groups', { query: { max: 200 } });
    groupsCache = flat;
    groupsCacheUntil = Date.now() + 60_000;
    return flat;
}
function invalidateGroupsCache() {
    groupsCache = null;
    groupsCacheUntil = 0;
}
export async function listAvailableGroupNames() {
    invalidateGroupsCache();
    const all = await fetchAllGroups();
    return all
        .map((g) => g.name)
        .filter((name) => name.startsWith('annumica-'))
        .sort();
}
async function resolveGroupIds(names) {
    if (names.length === 0)
        return new Map();
    const all = await fetchAllGroups();
    const byName = new Map(all.map((g) => [g.name, g.id]));
    const result = new Map();
    for (const name of names) {
        const id = byName.get(name);
        if (id)
            result.set(name, id);
        else
            logger.warn({ name }, 'Keycloak group not found — skipping assignment');
    }
    return result;
}
function toAdminSummary(u, groups) {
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
async function fetchUserGroups(userId) {
    const list = await adminFetch(`/users/${encodeURIComponent(userId)}/groups`);
    return list.map((g) => g.name);
}
export async function listUsers(opts) {
    const [users, total] = await Promise.all([
        adminFetch('/users', {
            query: {
                search: opts.search,
                first: opts.first ?? 0,
                max: opts.max ?? 20,
                briefRepresentation: false,
            },
        }),
        adminFetch('/users/count', {
            query: { search: opts.search },
        }),
    ]);
    // Fetch each user's groups in parallel. The API does not return group
    // membership inline, so we accept the extra round-trip per row.
    const detailed = await Promise.all(users.map(async (u) => toAdminSummary(u, await fetchUserGroups(u.id))));
    return { users: detailed, total: typeof total === 'number' ? total : detailed.length };
}
export async function getUser(id) {
    const [u, groups] = await Promise.all([
        adminFetch(`/users/${encodeURIComponent(id)}`),
        fetchUserGroups(id),
    ]);
    return toAdminSummary(u, groups);
}
export async function createUser(input) {
    const userRep = {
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
export async function updateUser(id, input) {
    const patch = {};
    if (input.email !== undefined)
        patch.email = input.email;
    if (input.firstName !== undefined)
        patch.firstName = input.firstName;
    if (input.lastName !== undefined)
        patch.lastName = input.lastName;
    if (input.enabled !== undefined)
        patch.enabled = input.enabled;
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
async function syncUserGroups(userId, targetGroupNames) {
    const current = await adminFetch(`/users/${encodeURIComponent(userId)}/groups`);
    const target = new Set(targetGroupNames);
    const currentNames = new Set(current.map((g) => g.name));
    // Remove memberships not in target.
    for (const g of current) {
        if (!target.has(g.name)) {
            await adminRequest(`/users/${encodeURIComponent(userId)}/groups/${encodeURIComponent(g.id)}`, { method: 'DELETE' });
        }
    }
    // Add missing memberships.
    const toAdd = [...target].filter((name) => !currentNames.has(name));
    if (toAdd.length === 0)
        return;
    const ids = await resolveGroupIds(toAdd);
    for (const id of ids.values()) {
        await adminRequest(`/users/${encodeURIComponent(userId)}/groups/${encodeURIComponent(id)}`, { method: 'PUT' });
    }
}
export async function deleteUser(id) {
    await adminRequest(`/users/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
export async function setUserPassword(id, password, temporary) {
    await adminRequest(`/users/${encodeURIComponent(id)}/reset-password`, {
        method: 'PUT',
        body: JSON.stringify({ type: 'password', value: password, temporary }),
    });
}
//# sourceMappingURL=keycloak-admin.js.map