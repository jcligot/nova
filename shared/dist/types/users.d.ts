/**
 * Annumica role contract.
 *
 * Roles are identified by the literal IdP group names emitted in the OIDC
 * `groups` claim. The mapping between IdP groups and these constants is
 * intentionally identity (no aliasing) so that `req.user.roles.includes(ROLES.ADMIN)`
 * matches the raw token value without any provider-specific transformation.
 */
export declare const ROLES: {
    readonly ADMIN: "annumica-admin";
    readonly EDITOR: "annumica-editor";
    readonly USER: "annumica-user";
    readonly READONLY: "annumica-readonly";
    /**
     * Droit d'alimenter une catégorie par import de fichier. Séparé de EDITOR
     * parce qu'un import écrit des milliers de lignes d'un coup : on veut
     * pouvoir l'accorder (ou le retirer) sans toucher au droit d'édition
     * unitaire. ADMIN l'a implicitement (logique OR de `requireRoles`).
     */
    readonly IMPORT_DATA: "annumica-import-data";
};
export type UserRole = (typeof ROLES)[keyof typeof ROLES];
export declare const ALL_ROLES: readonly UserRole[];
/**
 * Normalised user DTO returned by `GET /api/users/me`. Mirrors the fields
 * extracted from the OIDC token by the backend `claims.extractor`.
 */
export interface User {
    id: string;
    username: string;
    email: string;
    name: string;
    roles: UserRole[];
}
//# sourceMappingURL=users.d.ts.map