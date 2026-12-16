import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PROTECTION_LEVEL,
  PROTECTION_LEVELS,
  PROTECTION_LEVEL_VALUES,
  isProtectionLevel,
  toProtectionLevel,
} from '@annumica/shared';

/**
 * Le contrat du niveau de protection : valeurs techniques, libellés, classes
 * CSS et normalisation. Les assertions d'affichage (couleur rendue, centrage)
 * ne sont pas ici — le frontend n'a pas de lanceur de tests.
 */
describe('PROTECTION_LEVELS', () => {
  it('contains exactly the three required values, from least to most sensitive', () => {
    expect(PROTECTION_LEVEL_VALUES).toEqual([
      'NON_PROTEGE',
      'DIFFUSION_RESTREINTE',
      'SECRET',
    ]);
  });

  it('maps each value to the exact UI label', () => {
    expect(PROTECTION_LEVELS.NON_PROTEGE.label).toBe('Non Protégé');
    expect(PROTECTION_LEVELS.DIFFUSION_RESTREINTE.label).toBe('Diffusion Restreinte');
    expect(PROTECTION_LEVELS.SECRET.label).toBe('Secret');
  });

  it('maps each value to its dedicated CSS class', () => {
    // La couleur n'est jamais dans le code métier : le composant applique une
    // classe, `index.css` décide de la teinte.
    expect(PROTECTION_LEVELS.NON_PROTEGE.className).toBe('protection-level--non-protege');
    expect(PROTECTION_LEVELS.DIFFUSION_RESTREINTE.className).toBe(
      'protection-level--diffusion-restreinte',
    );
    expect(PROTECTION_LEVELS.SECRET.className).toBe('protection-level--secret');
  });

  it('separates technical values from displayed labels', () => {
    // Un libellé est du texte d'interface : il doit pouvoir être reformulé
    // sans invalider ce qui est stocké en base.
    for (const value of PROTECTION_LEVEL_VALUES) {
      expect(PROTECTION_LEVELS[value].label).not.toBe(value);
    }
  });
});

describe('DEFAULT_PROTECTION_LEVEL', () => {
  it('is NON_PROTEGE', () => {
    expect(DEFAULT_PROTECTION_LEVEL).toBe('NON_PROTEGE');
  });
});

describe('isProtectionLevel', () => {
  it('accepts the three known values', () => {
    for (const value of PROTECTION_LEVEL_VALUES) {
      expect(isProtectionLevel(value)).toBe(true);
    }
  });

  it('rejects labels, unknown strings and non-strings', () => {
    expect(isProtectionLevel('Secret')).toBe(false); // le libellé, pas la valeur
    expect(isProtectionLevel('TOP_SECRET')).toBe(false);
    expect(isProtectionLevel('')).toBe(false);
    expect(isProtectionLevel(null)).toBe(false);
    expect(isProtectionLevel(undefined)).toBe(false);
    expect(isProtectionLevel(3)).toBe(false);
  });

  it('is not fooled by inherited Object properties', () => {
    // `'toString' in PROTECTION_LEVELS` serait vrai — d'où le
    // `hasOwnProperty` dans l'implémentation.
    expect(isProtectionLevel('toString')).toBe(false);
    expect(isProtectionLevel('constructor')).toBe(false);
  });
});

describe('toProtectionLevel', () => {
  it('passes known values through', () => {
    expect(toProtectionLevel('SECRET')).toBe('SECRET');
    expect(toProtectionLevel('DIFFUSION_RESTREINTE')).toBe('DIFFUSION_RESTREINTE');
  });

  it('falls back to NON_PROTEGE on anything unknown', () => {
    // Retour arrière de version, édition SQL manuelle, colonne vide…
    expect(toProtectionLevel('CONFIDENTIEL_DEFENSE')).toBe('NON_PROTEGE');
    expect(toProtectionLevel(null)).toBe('NON_PROTEGE');
    expect(toProtectionLevel(undefined)).toBe('NON_PROTEGE');
    expect(toProtectionLevel('')).toBe('NON_PROTEGE');
  });

  it('never falls back to a more restrictive level than asked', () => {
    // Le sens du repli compte : afficher SECRET par défaut annoncerait une
    // classification que personne n'a demandée.
    expect(toProtectionLevel('inconnu')).not.toBe('SECRET');
    expect(toProtectionLevel('inconnu')).not.toBe('DIFFUSION_RESTREINTE');
  });
});
