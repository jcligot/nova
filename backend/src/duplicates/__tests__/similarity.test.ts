import { describe, expect, it } from 'vitest';
import {
  diceSimilarity,
  isExactOnlyType,
  levenshteinRatio,
  normalizeForCompare,
  phoneKey,
  tokenize,
  valueSimilarity,
} from '../similarity.js';

describe('normalizeForCompare', () => {
  it('rend un texte comparable sans accent, sans casse et sans espaces surnumeraires', () => {
    expect(normalizeForCompare('text', '  Péron   &  Fils ')).toBe('peron & fils');
  });

  it('traite les espaces insecables comme des espaces', () => {
    expect(normalizeForCompare('text', 'Le Havre')).toBe('le havre');
  });

  it('met les emails en minuscules', () => {
    expect(normalizeForCompare('email', ' Jean.Dupont@Example.ORG ')).toBe(
      'jean.dupont@example.org'
    );
  });

  it('ramene deux ecritures du meme numero a la meme cle', () => {
    expect(normalizeForCompare('phone', '+33 6 12 34 56 78')).toBe(
      normalizeForCompare('phone', '06 12 34 56 78')
    );
  });

  it('ignore schema, www et slash final dans une URL', () => {
    expect(normalizeForCompare('url', 'https://www.Exemple.fr/')).toBe('exemple.fr');
  });

  it('ne garde que le code pays d un pavillon', () => {
    expect(normalizeForCompare('pavillon', 'FR|France')).toBe('fr');
    expect(normalizeForCompare('pavillon', 'fr|FRANCE')).toBe('fr');
  });

  it('rend une chaine vide pour une valeur absente', () => {
    expect(normalizeForCompare('text', undefined)).toBe('');
    expect(normalizeForCompare('text', '   ')).toBe('');
  });
});

describe('phoneKey', () => {
  it('ne garde que les chiffres', () => {
    expect(phoneKey('01.23.45.67.89')).toBe('123456789');
  });

  it('laisse intact un numero court', () => {
    expect(phoneKey('1234')).toBe('1234');
  });
});

describe('tokenize', () => {
  it('coupe sur tout ce qui n est pas alphanumerique et jette les monogrammes', () => {
    expect(tokenize('societe generale a maritime-2024')).toEqual([
      'societe',
      'generale',
      'maritime',
      '2024',
    ]);
  });
});

describe('diceSimilarity', () => {
  it('vaut 1 pour deux chaines identiques', () => {
    expect(diceSimilarity('dupont', 'dupont')).toBe(1);
  });

  it('reste eleve quand un suffixe est ajoute', () => {
    expect(diceSimilarity('dupont', 'dupont sarl')).toBeGreaterThan(0.6);
  });

  it('vaut 0 pour deux chaines sans bigramme commun', () => {
    expect(diceSimilarity('abc', 'xyz')).toBe(0);
  });
});

describe('levenshteinRatio', () => {
  it('mesure une lettre intervertie', () => {
    // 2 editions sur 9 caracteres.
    expect(levenshteinRatio('marsielle', 'marseille')).toBeCloseTo(1 - 2 / 9, 5);
  });

  it('renonce au-dela du plafond de longueur, sans mentir sur le resultat', () => {
    const long = 'a'.repeat(200);
    expect(levenshteinRatio(long, `${long}b`)).toBe(0);
  });
});

describe('valueSimilarity', () => {
  it('rapproche une faute de frappe', () => {
    expect(valueSimilarity('text', 'marsielle', 'marseille')).toBeGreaterThan(0.75);
  });

  it('neutralise l ordre des mots', () => {
    expect(valueSimilarity('text', 'dupont jean', 'jean dupont')).toBe(1);
  });

  it('ne rapproche pas deux valeurs sans rapport', () => {
    expect(valueSimilarity('text', 'brest', 'marseille')).toBeLessThan(0.4);
  });

  it('exige l egalite stricte sur les types fermes', () => {
    expect(isExactOnlyType('date')).toBe(true);
    expect(valueSimilarity('date', '2024-01-02', '2024-01-03')).toBe(0);
    expect(valueSimilarity('date', '2024-01-02', '2024-01-02')).toBe(1);
  });

  it('ne tolere aucun ecart sur un numero de telephone', () => {
    // Un chiffre de difference designe un autre abonne, pas une coquille.
    expect(valueSimilarity('phone', '123456789', '123456788')).toBe(0);
  });

  it('rapproche une raison sociale abregee', () => {
    expect(
      valueSimilarity('text', 'societe generale maritime', 'societe generale maritime sa')
    ).toBeGreaterThan(0.9);
  });
});
