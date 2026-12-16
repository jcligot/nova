import { asc, eq, inArray } from 'drizzle-orm';
import { isCategoryScoped } from '@annumica/shared';
import type { NormalizedUser } from '../auth/index.js';
import { db } from '../db/index.js';
import { categories, userCategoryPermissions } from '../db/schema.js';

/**
 * Perimetre de categories d'un compte.
 *
 * `null` signifie « aucune restriction » : administrateurs, et tout compte
 * qui ne porte pas `annumica-user`. Un `Set` vide, lui, signifie « restreint
 * a rien » — les deux cas sont volontairement distincts, les confondre
 * transformerait un perimetre non configure en acces total.
 */
export type CategoryScope = ReadonlySet<number> | null;

/** Identifiants de categories accordes a un compte, quels que soient ses roles. */
export async function listUserCategoryIds(userId: string): Promise<number[]> {
  const rows = await db
    .select({ categoryId: userCategoryPermissions.categoryId })
    .from(userCategoryPermissions)
    .where(eq(userCategoryPermissions.userId, userId))
    .orderBy(asc(userCategoryPermissions.categoryId));
  return rows.map((row) => row.categoryId);
}

/**
 * Remplace le perimetre d'un compte.
 *
 * Remplacement et non fusion : l'ecran d'administration envoie la selection
 * complete, une fusion rendrait tout retrait impossible. En transaction, pour
 * qu'un echec en cours de route ne laisse pas le compte avec un perimetre
 * tronque — c'est-a-dire un acces silencieusement reduit.
 *
 * Les identifiants inexistants sont ignores plutot que refuses : une categorie
 * supprimee entre l'ouverture du formulaire et sa validation ne doit pas faire
 * echouer l'enregistrement des autres.
 */
export async function setUserCategoryIds(
  userId: string,
  categoryIds: readonly number[]
): Promise<number[]> {
  const requested = [...new Set(categoryIds)];

  const existing =
    requested.length === 0
      ? []
      : await db
          .select({ id: categories.id })
          .from(categories)
          .where(inArray(categories.id, requested));
  const valid = existing.map((row) => row.id).sort((a, b) => a - b);

  await db.transaction(async (tx) => {
    await tx.delete(userCategoryPermissions).where(eq(userCategoryPermissions.userId, userId));
    if (valid.length > 0) {
      await tx
        .insert(userCategoryPermissions)
        .values(valid.map((categoryId) => ({ userId, categoryId })));
    }
  });

  return valid;
}

/** Retire le perimetre d'un compte (appele a la suppression du compte). */
export async function clearUserCategoryIds(userId: string): Promise<void> {
  await db.delete(userCategoryPermissions).where(eq(userCategoryPermissions.userId, userId));
}

/**
 * Perimetre applicable a la requete en cours.
 *
 * Volontairement « fail-closed » : un compte porteur d'`annumica-user` sans
 * aucune ligne de permission obtient un `Set` vide, donc ne voit rien. Ouvrir
 * l'acces dans ce cas serait plus confortable a la migration, mais ferait
 * qu'un oubli de configuration se traduirait par un acces total sans que rien
 * ne le signale — exactement l'inverse de ce que la fonctionnalite promet.
 * Voir l'encart de deploy/sql/2026-09-08-user-category-permissions.sql pour
 * la reprise des comptes anterieurs.
 *
 * `user` absent (route non authentifiee) renvoie `null` : ces routes portent
 * desormais `authMiddleware`, le cas ne devrait pas se presenter, et le
 * signaler serait plus trompeur qu'utile.
 */
export async function getCategoryScope(user: NormalizedUser | undefined): Promise<CategoryScope> {
  if (!user || !isCategoryScoped(user.roles)) return null;
  return new Set(await listUserCategoryIds(user.sub));
}

/** `true` si la categorie est visible dans ce perimetre. */
export function scopeAllows(scope: CategoryScope, categoryId: number): boolean {
  return scope === null || scope.has(categoryId);
}

/**
 * Le perimetre sous forme de liste, ou `null` s'il n'y a rien a restreindre.
 *
 * Une liste VIDE est un resultat legitime — « restreint a rien » — et non un
 * synonyme de `null`. L'appelant doit la court-circuiter avant d'atteindre
 * SQL : `inArray(col, [])` produit du SQL degenere selon les versions de
 * Drizzle, la reponse correcte est une page vide sans requete.
 */
export function scopeToIds(scope: CategoryScope): number[] | null {
  return scope === null ? null : [...scope];
}

export { isCategoryScoped };
