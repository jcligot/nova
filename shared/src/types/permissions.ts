import { ROLES } from './users.js';

/**
 * Per-user category scope.
 *
 * The permission is attached to a USER, not to the role itself: two accounts
 * holding `annumica-user` are expected to see different subsets of the
 * directory. The role is only the *trigger* — it is what makes an account
 * subject to a scope at all.
 *
 * `userId` is the OIDC `sub` of the account. Annumica stores no user table of
 * its own (accounts live in the IdP), so this is a bare identifier with no
 * foreign key behind it.
 */
export interface UserCategoryPermissions {
  userId: string;
  categoryIds: number[];
}

export interface SetUserCategoryPermissionsInput {
  categoryIds: number[];
}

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
export function isCategoryScoped(roles: readonly string[]): boolean {
  return roles.includes(ROLES.USER) && !roles.includes(ROLES.ADMIN);
}
