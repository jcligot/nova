import { describe, expect, it } from 'vitest';
import { clampThreshold, loadDuplicatesConfigFromEnv } from '../config.js';

describe('loadDuplicatesConfigFromEnv', () => {
  it('rend une configuration complete sur un environnement vide', () => {
    expect(loadDuplicatesConfigFromEnv({})).toEqual({
      threshold: 0.8,
      maxEntries: 20_000,
      maxPairs: 400_000,
      maxGroups: 200,
    });
  });

  it('lit les valeurs fournies', () => {
    const config = loadDuplicatesConfigFromEnv({
      DUPLICATES_THRESHOLD: '0.9',
      DUPLICATES_MAX_ENTRIES: '500',
    });
    expect(config.threshold).toBe(0.9);
    expect(config.maxEntries).toBe(500);
  });

  it('ignore une variable vide plutot que de la lire comme un zero', () => {
    expect(loadDuplicatesConfigFromEnv({ DUPLICATES_THRESHOLD: '' }).threshold).toBe(0.8);
  });

  it('refuse bruyamment une faute de frappe, en nommant la variable', () => {
    // « O.8 » avec la lettre O : le piege exact que ce schema existe pour
    // attraper. Retomber en silence sur le defaut ferait croire au reglage.
    expect(() => loadDuplicatesConfigFromEnv({ DUPLICATES_THRESHOLD: 'O.8' })).toThrow(
      /DUPLICATES_THRESHOLD/
    );
  });

  it('refuse un seuil hors bornes', () => {
    expect(() => loadDuplicatesConfigFromEnv({ DUPLICATES_THRESHOLD: '0.1' })).toThrow(
      /DUPLICATES_THRESHOLD/
    );
  });
});

describe('clampThreshold', () => {
  it('borne la demande du client', () => {
    expect(clampThreshold('0.1', 0.8)).toBe(0.5);
    expect(clampThreshold('4', 0.8)).toBe(1);
  });

  it('retombe sur le defaut quand la demande est illisible ou absente', () => {
    expect(clampThreshold(undefined, 0.8)).toBe(0.8);
    expect(clampThreshold('abc', 0.8)).toBe(0.8);
  });

  it('respecte une demande valide', () => {
    expect(clampThreshold('0.92', 0.8)).toBe(0.92);
  });
});
