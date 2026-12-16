import { describe, expect, it } from 'vitest';
import type { DuplicateEntrySummary, EntryContact } from '@annumica/shared';
import { findDuplicateGroups, type ScanField, type ScanOptions } from '../detector.js';

/**
 * Le scan est un algorithme de scoring : la seule facon de discuter d'un seuil
 * est de montrer ce qu'il retient. Ces tests fixent donc des COMPORTEMENTS
 * (« un nom mal orthographie est rapproche », « une ville commune ne suffit
 * pas ») plutot que des valeurs numeriques exactes, qui bougeraient au moindre
 * reglage de ponderation sans que rien de reel ait change.
 */

const NOM: ScanField = { id: 1, label: 'Nom', type: 'text', unique: true };
const VILLE: ScanField = { id: 2, label: 'Ville', type: 'text', unique: false };
const CREATION: ScanField = { id: 3, label: 'Créé le', type: 'date', unique: false };

const FIELDS = [NOM, VILLE];

function contact(value: string, channel: 'phone' | 'email' = 'email'): EntryContact {
  return { channel, label: 'professionnel', value, order: 0 };
}

function entry(
  id: number,
  values: Record<number, string>,
  contacts: EntryContact[] = []
): DuplicateEntrySummary {
  return {
    id,
    values,
    contacts,
    createdBy: 'test',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    importJobId: null,
  };
}

function options(overrides: Partial<ScanOptions> = {}): ScanOptions {
  return { threshold: 0.8, maxPairs: 10_000, maxGroups: 50, ...overrides };
}

describe('findDuplicateGroups', () => {
  it('rapproche deux entrees qui ne different que par une abreviation', () => {
    const result = findDuplicateGroups(
      FIELDS,
      [
        entry(1, { 1: 'Société Générale Maritime', 2: 'Marseille' }),
        entry(2, { 1: 'Societe Generale Maritime SA', 2: 'Marseille' }),
      ],
      options()
    );

    expect(result.groups).toHaveLength(1);
    expect(result.groups[0]!.entries.map((e) => e.id)).toEqual([1, 2]);
    expect(result.groups[0]!.pairs).toHaveLength(1);
    expect(result.groups[0]!.score).toBeGreaterThan(0.9);
  });

  it('rapproche une faute de frappe sur le champ identifiant', () => {
    const result = findDuplicateGroups(
      [NOM],
      [entry(1, { 1: 'Marseille Port Service' }), entry(2, { 1: 'Marsielle Port Service' })],
      options()
    );

    expect(result.groups).toHaveLength(1);
  });

  it('ne rapproche pas deux entrees qui ne partagent qu un champ peu discriminant', () => {
    // Seule la ville est renseignee des deux cotes : un poids de 1 ne peut pas
    // porter un score plein (facteur de confiance), et deux entreprises de la
    // meme ville ne sont pas un doublon.
    const result = findDuplicateGroups(
      FIELDS,
      [entry(1, { 2: 'Marseille' }), entry(2, { 2: 'Marseille' })],
      options()
    );

    expect(result.groups).toEqual([]);
    // La paire a bien ete examinee : c'est le score qui l'a ecartee, pas le
    // blocking.
    expect(result.comparedPairs).toBe(1);
  });

  it('ne penalise pas une entree simplement moins renseignee', () => {
    const result = findDuplicateGroups(
      FIELDS,
      [entry(1, { 1: 'Marie Dupont' }), entry(2, { 1: 'Marie Dupont', 2: 'Marseille' })],
      options({ threshold: 0.99 })
    );

    expect(result.groups).toHaveLength(1);
    expect(result.groups[0]!.pairs[0]!.score).toBe(1);
  });

  it('neutralise l ordre des mots et les accents', () => {
    const result = findDuplicateGroups(
      [NOM],
      [entry(1, { 1: 'Péron & Fils' }), entry(2, { 1: 'Fils & Peron' })],
      options({ threshold: 0.99 })
    );

    expect(result.groups).toHaveLength(1);
  });

  it('renforce une paire quand les deux entrees partagent une coordonnee', () => {
    const left = [
      entry(1, { 1: 'Cabinet Martin', 2: 'Brest' }, [contact('contact@martin.example')]),
      entry(2, { 1: 'Martin Cabinet Conseil', 2: 'Brest' }, [contact('contact@martin.example')]),
    ];
    const right = [
      entry(1, { 1: 'Cabinet Martin', 2: 'Brest' }, [contact('contact@martin.example')]),
      entry(2, { 1: 'Martin Cabinet Conseil', 2: 'Brest' }, [contact('autre@ailleurs.example')]),
    ];

    const withShared = findDuplicateGroups(FIELDS, left, options({ threshold: 0.5 }));
    const withoutShared = findDuplicateGroups(FIELDS, right, options({ threshold: 0.5 }));

    expect(withShared.groups[0]!.score).toBeGreaterThan(withoutShared.groups[0]!.score);
    expect(withShared.groups[0]!.pairs[0]!.sharedContacts).toEqual(['contact@martin.example']);
    expect(withoutShared.groups[0]!.pairs[0]!.sharedContacts).toEqual([]);
  });

  it('ne fait pas un doublon de deux entreprises qui partagent un standard', () => {
    const result = findDuplicateGroups(
      [NOM],
      [
        entry(1, { 1: 'Alpha Logistique' }, [contact('02 98 00 00 00', 'phone')]),
        entry(2, { 1: 'Zeta Courtage' }, [contact('+33 2 98 00 00 00', 'phone')]),
      ],
      options()
    );

    expect(result.groups).toEqual([]);
  });

  it('rassemble une chaine de ressemblances en un seul groupe, en gardant le detail des paires', () => {
    const result = findDuplicateGroups(
      [NOM],
      [
        entry(1, { 1: 'Marie Dupont' }),
        entry(2, { 1: 'Marie Dupond' }),
        entry(3, { 1: 'Dupond Marie' }),
      ],
      options()
    );

    expect(result.groups).toHaveLength(1);
    expect(result.groups[0]!.entries.map((e) => e.id)).toEqual([1, 2, 3]);
    expect(result.groups[0]!.pairs.length).toBeGreaterThanOrEqual(2);
    // Le score du groupe est celui de sa paire la plus proche.
    expect(result.groups[0]!.score).toBe(
      Math.max(...result.groups[0]!.pairs.map((pair) => pair.score))
    );
  });

  it('laisse hors du rapport les entrees qui ne ressemblent a rien', () => {
    const result = findDuplicateGroups(
      [NOM],
      [
        entry(1, { 1: 'Marie Dupont' }),
        entry(2, { 1: 'Marie Dupond' }),
        entry(3, { 1: 'Chantier Naval de Brest' }),
      ],
      options()
    );

    expect(result.groups).toHaveLength(1);
    expect(result.groups.flatMap((group) => group.entries.map((e) => e.id))).not.toContain(3);
  });

  it('plafonne le nombre de groupes et annonce ce qu il a mis de cote', () => {
    // Quatre paires SANS mot commun d'une paire a l'autre : la moindre racine
    // partagee (« Societe », « Maritime ») les fondrait en un seul groupe, ce
    // qui ne testerait plus le plafond mais le regroupement.
    const noms = [
      ['Alpha Logistique', 'Alpha Logistiques'],
      ['Bravo Courtage', 'Bravo Courtages'],
      ['Charlie Peche', 'Charlie Peches'],
      ['Delta Remorquage', 'Delta Remorquages'],
    ];
    const entries = noms.flatMap(([left, right], index) => [
      entry(index * 10 + 1, { 1: left! }),
      entry(index * 10 + 2, { 1: right! }),
    ]);

    expect(findDuplicateGroups([NOM], entries, options()).groups).toHaveLength(4);

    const capped = findDuplicateGroups([NOM], entries, options({ maxGroups: 2 }));
    expect(capped.groups).toHaveLength(2);
    expect(capped.omittedGroups).toBe(2);
  });

  it('ne compare rien quand la categorie a moins de deux entrees ou aucun champ', () => {
    expect(findDuplicateGroups(FIELDS, [entry(1, { 1: 'Seul' })], options()).groups).toEqual([]);
    expect(findDuplicateGroups([], [entry(1, {}), entry(2, {})], options()).comparedPairs).toBe(0);
  });

  it('decrit les champs compares, leur poids et leur mode de comparaison', () => {
    const result = findDuplicateGroups([NOM, VILLE, CREATION], [], options());

    expect(result.comparedFields).toEqual([
      { fieldId: 1, label: 'Nom', weight: 3, exactOnly: false },
      { fieldId: 2, label: 'Ville', weight: 1, exactOnly: false },
      { fieldId: 3, label: 'Créé le', weight: 1, exactOnly: true },
    ]);
  });

  it('signale un scan tronque quand le plafond de paires est atteint', () => {
    const entries = Array.from({ length: 12 }, (_, i) =>
      entry(i + 1, { 1: 'Societe Generale Maritime' })
    );

    const result = findDuplicateGroups([NOM], entries, options({ maxPairs: 5 }));

    expect(result.truncated).toBe(true);
    expect(result.comparedPairs).toBeLessThanOrEqual(5);
  });
});
