import type { AdminUserSummary } from '@annumica/shared';
export declare class KeycloakAdminError extends Error {
    readonly status: number;
    readonly body: string | null;
    constructor(status: number, message: string, body?: string | null);
}
/** Test helper: clears cached token to force a refresh on next call. */
export declare function __resetKeycloakAdminCacheForTests(): void;
export declare function listAvailableGroupNames(): Promise<string[]>;
export interface ListUsersOptions {
    search?: string;
    first?: number;
    max?: number;
}
export declare function listUsers(opts: ListUsersOptions): Promise<{
    users: AdminUserSummary[];
    total: number;
}>;
export declare function getUser(id: string): Promise<AdminUserSummary>;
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
export declare function createUser(input: CreateUserInput): Promise<AdminUserSummary>;
export interface UpdateUserInput {
    email?: string;
    firstName?: string;
    lastName?: string;
    enabled?: boolean;
    groups?: string[];
}
export declare function updateUser(id: string, input: UpdateUserInput): Promise<AdminUserSummary>;
export declare function deleteUser(id: string): Promise<void>;
export declare function setUserPassword(id: string, password: string, temporary: boolean): Promise<void>;
//# sourceMappingURL=keycloak-admin.d.ts.map