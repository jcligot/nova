import { ROLES } from './users.js';
/**
 * Whether an account's visibility is restricted to a selected set of
 * categories.
 *
 * The rule, stated once here and consumed by both the API and the SPA so the
 * two can never drift: an account is scoped when it holds `annumica-user`
 * and is NOT an administrator. Administrators are excluded because they
 * configure the scopes — an admin who could not see a category could not
 * grant it either.
 *
 * A scoped account that holds `annumica-editor` as well stays scoped: the
 * restriction is about which categories are *visible*, and editing what you
 * cannot see is not a meaningful capability.
 */
export function isCategoryScoped(roles) {
    return roles.includes(ROLES.USER) && !roles.includes(ROLES.ADMIN);
}
//# sourceMappingURL=permissions.js.map