/**
 * DTOs exchanged between the SPA admin UI and the backend's
 * /api/users routes. The shape mirrors a subset of Keycloak's
 * UserRepresentation but stays vendor-neutral on the Annumica side:
 * the SPA never imports Keycloak types directly.
 */
export interface AdminUserSummary {
    id: string;
    username: string;
    email: string;
    firstName: string;
    lastName: string;
    enabled: boolean;
    emailVerified: boolean;
    /** Annumica RBAC groups assigned to this user (e.g. ["annumica-admin"]). */
    groups: string[];
    /** Epoch milliseconds of the user's creation timestamp (best-effort). */
    createdTimestamp?: number;
}
export interface AdminUserListResponse {
    users: AdminUserSummary[];
    /** Total number of users matching the search (NOT the page size). */
    total: number;
}
export interface CreateAdminUserInput {
    username: string;
    email: string;
    firstName: string;
    lastName: string;
    enabled: boolean;
    groups: string[];
    password?: string;
    temporaryPassword?: boolean;
}
export interface UpdateAdminUserInput {
    email?: string;
    firstName?: string;
    lastName?: string;
    enabled?: boolean;
    groups?: string[];
}
export interface SetPasswordInput {
    password: string;
    temporary?: boolean;
}
export interface AdminUserListQuery {
    search?: string;
    first?: number;
    max?: number;
    /**
     * `true` = comptes actifs seulement, `false` = désactivés seulement,
     * absent = tous. Appliqué côté serveur pour que `total` compte exactement
     * les lignes renvoyées.
     */
    enabled?: boolean;
}
//# sourceMappingURL=users-admin.d.ts.map