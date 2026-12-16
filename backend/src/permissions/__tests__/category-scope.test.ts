import { describe, expect, it } from 'vitest';
import { ROLES, isCategoryScoped } from '@annumica/shared';
import { scopeAllows, scopeToIds, type CategoryScope } from '../category-scope.js';

describe('isCategoryScoped', () => {
  it('scopes an account holding only annumica-user', () => {
    expect(isCategoryScoped([ROLES.USER])).toBe(true);
  });

  it('never scopes an administrator', () => {
    // Un admin qui ne verrait pas une catégorie ne pourrait pas l'accorder.
    expect(isCategoryScoped([ROLES.ADMIN])).toBe(false);
    expect(isCategoryScoped([ROLES.USER, ROLES.ADMIN])).toBe(false);
  });

  it('keeps an editor scoped when they also hold annumica-user', () => {
    // La restriction porte sur ce qui est VISIBLE : éditer ce qu'on ne voit
    // pas n'est pas une capacité utile.
    expect(isCategoryScoped([ROLES.USER, ROLES.EDITOR])).toBe(true);
  });

  it('does not scope roles that are not annumica-user', () => {
    expect(isCategoryScoped([ROLES.EDITOR])).toBe(false);
    expect(isCategoryScoped([ROLES.READONLY])).toBe(false);
    expect(isCategoryScoped([ROLES.IMPORT_DATA])).toBe(false);
    expect(isCategoryScoped([])).toBe(false);
  });

  it('ignores unknown groups emitted by the IdP', () => {
    expect(isCategoryScoped(['some-other-group'])).toBe(false);
    expect(isCategoryScoped(['some-other-group', ROLES.USER])).toBe(true);
  });
});

describe('scopeAllows', () => {
  const unrestricted: CategoryScope = null;
  const restricted: CategoryScope = new Set([1, 3]);
  const empty: CategoryScope = new Set<number>();

  it('allows everything when unrestricted', () => {
    expect(scopeAllows(unrestricted, 1)).toBe(true);
    expect(scopeAllows(unrestricted, 999)).toBe(true);
  });

  it('allows only the granted categories', () => {
    expect(scopeAllows(restricted, 1)).toBe(true);
    expect(scopeAllows(restricted, 3)).toBe(true);
    expect(scopeAllows(restricted, 2)).toBe(false);
  });

  it('allows nothing on an empty scope', () => {
    // Fail-closed : un périmètre non configuré ne doit surtout pas se
    // comporter comme un périmètre absent.
    expect(scopeAllows(empty, 1)).toBe(false);
  });
});

describe('scopeToIds', () => {
  it('returns null when unrestricted', () => {
    expect(scopeToIds(null)).toBeNull();
  });

  it('distinguishes an empty scope from an absent one', () => {
    expect(scopeToIds(new Set<number>())).toEqual([]);
  });

  it('lists the granted ids', () => {
    const ids = scopeToIds(new Set([2, 5]));
    expect(ids).not.toBeNull();
    expect([...(ids ?? [])].sort((a, b) => a - b)).toEqual([2, 5]);
  });
});
