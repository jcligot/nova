import { describe, expect, it } from 'vitest';
import { ALL_ROLES } from '@annumica/shared';
import { isManagedGroup } from '../keycloak-admin.js';

/**
 * `isManagedGroup` délimite ce qu'Annumica a le droit de retirer à un compte.
 * C'est la seule barrière entre « je corrige un prénom » et « je sors
 * l'utilisateur de tous ses groupes Keycloak ».
 */
describe('isManagedGroup', () => {
  it('recognises every Annumica role as managed', () => {
    for (const role of ALL_ROLES) {
      expect(isManagedGroup(role)).toBe(true);
    }
  });

  it('treats any other realm group as out of scope', () => {
    // Fédération LDAP, autre application du realm, groupe métier…
    expect(isManagedGroup('ldap-marine')).toBe(false);
    expect(isManagedGroup('offline_access')).toBe(false);
    expect(isManagedGroup('default-roles-annumica')).toBe(false);
    expect(isManagedGroup('')).toBe(false);
  });

  it('is not fooled by a group that merely contains the prefix', () => {
    // Le préfixe doit être en TÊTE : un `not-annumica-admin` n'est pas à nous.
    expect(isManagedGroup('not-annumica-admin')).toBe(false);
    expect(isManagedGroup('legacy_annumica-user')).toBe(false);
  });

  it('accepts a future annumica-* role without code change', () => {
    expect(isManagedGroup('annumica-auditeur')).toBe(true);
  });
});
