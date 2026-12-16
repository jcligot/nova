/**
 * Annumica role contract.
 *
 * Roles are identified by the literal IdP group names emitted in the OIDC
 * `groups` claim. The mapping between IdP groups and these constants is
 * intentionally identity (no aliasing) so that `req.user.roles.includes(ROLES.ADMIN)`
 * matches the raw token value without any provider-specific transformation.
 */
export const ROLES = {
    ADMIN: 'annumica-admin',
    EDITOR: 'annumica-editor',
    USER: 'annumica-user',
    READONLY: 'annumica-readonly',
    /**
     * Droit d'alimenter une catégorie par import de fichier. Séparé de EDITOR
     * parce qu'un import écrit des milliers de lignes d'un coup : on veut
     * pouvoir l'accorder (ou le retirer) sans toucher au droit d'édition
     * unitaire. ADMIN l'a implicitement (logique OR de `requireRoles`).
     */
    IMPORT_DATA: 'annumica-import-data',
};
export const ALL_ROLES = Object.values(ROLES);
//# sourceMappingURL=users.js.map