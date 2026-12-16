import { describe, expect, it } from 'vitest';
import { buildEntryIndex, rankEntryIds, type EntrySearchDocument } from '../fuzzy.js';

const DOCUMENTS: EntrySearchDocument[] = [
  {
    id: 1,
    categoryId: 1,
    values: ['Marie Dupont', 'Capitaine', 'Marseille'],
    contacts: ['marie.dupont@example.org', '+33 6 12 34 56 78'],
  },
  {
    id: 2,
    categoryId: 1,
    values: ['Jean Dupond', 'Second capitaine', 'Le Havre'],
    contacts: ['j.dupond@example.org'],
  },
  {
    id: 3,
    categoryId: 2,
    values: ['Societe Generale Maritime', 'Armateur', 'Marseille'],
    contacts: ['contact@sgm.example'],
  },
  {
    id: 4,
    categoryId: 2,
    values: ['Péron & Fils', 'Chantier naval', 'Brest'],
    contacts: [],
  },
];

const THRESHOLD = 0.3;
const LIMIT = 100;

function rank(query: string, categoryId?: number): number[] {
  const index = buildEntryIndex(DOCUMENTS, THRESHOLD);
  return rankEntryIds(index, query, { categoryId, limit: LIMIT });
}

describe('rankEntryIds', () => {
  it('ranks an exact match above a fuzzy one', () => {
    // Both entries carry a "Dupon?" surname; the one spelled exactly as typed
    // must come first, otherwise the autocomplete jumps to the wrong person.
    expect(rank('dupont')).toEqual([1, 2]);
    expect(rank('dupond')).toEqual([2, 1]);
  });

  it('tolerates a typo', () => {
    expect(rank('marsielle')).toEqual(expect.arrayContaining([1, 3]));
  });

  it('ignores diacritics in both directions', () => {
    expect(rank('peron')).toEqual([4]);
    expect(rank('Péron')).toEqual([4]);
  });

  it('is case insensitive', () => {
    // Not `toEqual([1])`: at threshold 0.3 `marie` also reaches `Maritime`,
    // which is correct fuzzy behaviour. What matters is that casing changes
    // neither the result set nor its order.
    expect(rank('MARIE')).toEqual(rank('marie'));
    expect(rank('MARIE')[0]).toBe(1);
  });

  it('narrows on each additional word rather than widening', () => {
    // `capitaine` alone reaches both crew members; adding the city must keep
    // only the one who matches BOTH terms (tokenMatch: 'all').
    expect(rank('capitaine').sort()).toEqual([1, 2]);
    expect(rank('capitaine marseille')).toEqual([1]);
  });

  it('is word-order independent', () => {
    expect(rank('marseille capitaine')).toEqual(rank('capitaine marseille'));
  });

  it('searches contacts as well as field values', () => {
    expect(rank('sgm.example')).toEqual([3]);
  });

  it('restricts to a category without changing the relative order', () => {
    expect(rank('marseille', 2)).toEqual([3]);
    expect(rank('marseille', 1)).toEqual([1]);
  });

  it('returns nothing for a query that matches no entry', () => {
    expect(rank('zzzzzz')).toEqual([]);
  });

  it('honours the result limit', () => {
    const index = buildEntryIndex(DOCUMENTS, THRESHOLD);
    expect(rankEntryIds(index, 'marseille', { limit: 1 })).toHaveLength(1);
  });

  it('handles an empty corpus', () => {
    const index = buildEntryIndex([], THRESHOLD);
    expect(rankEntryIds(index, 'dupont', { limit: LIMIT })).toEqual([]);
  });
});
