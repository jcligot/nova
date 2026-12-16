import Fuse, { type FuseOptionKey, type IFuseOptions, type RangeTuple } from 'fuse.js';
import type { EntryWithValues } from '@annumica/shared';

/**
 * Client-side fuzzy matching over entries.
 *
 * This is NOT a second search engine: `GET /api/entries?search=` already ranks
 * the whole corpus server-side (see `backend/src/search/`). Fuse is used here
 * on the rows the server already returned, for the two things a round-trip
 * cannot give:
 *
 *  - **latency** — the suggestion request is debounced, so between two
 *    keystrokes the dropdown would otherwise show results for the previous
 *    query. Re-ranking the last page locally makes it track typing at once.
 *  - **highlighting** — Fuse reports WHERE each match landed, which is what
 *    lets us underline the matched characters instead of the whole cell.
 *
 * The options mirror `backend/src/search/fuzzy.ts` so the local order matches
 * the one the server is about to send; any divergence would show up as the
 * dropdown visibly reshuffling when the response lands.
 */
const FUZZY_OPTIONS: IFuseOptions<EntryWithValues> = {
  threshold: 0.3,
  ignoreLocation: true,
  ignoreDiacritics: true,
  isCaseSensitive: false,
  useTokenSearch: true,
  tokenMatch: 'all',
  includeMatches: true,
  includeScore: true,
  shouldSort: true,
  minMatchCharLength: 2,
};

/**
 * `values` is a `Record<fieldId, string>` and `contacts` an array of objects,
 * so neither is reachable by a plain key path — both need a `getFn`. The
 * flattened shape is the same as the server's `EntrySearchDocument`.
 */
const ENTRY_KEYS: FuseOptionKey<EntryWithValues>[] = [
  {
    name: 'values',
    weight: 1,
    getFn: (entry) => Object.values(entry.values).filter((value) => value?.trim()),
  },
  {
    name: 'contacts',
    weight: 0.4,
    getFn: (entry) => (entry.contacts ?? []).map((contact) => contact.value),
  },
];

/**
 * Where a query matched, keyed by the exact string it matched in.
 *
 * Keying by the text rather than by field id is deliberate: the renderer holds
 * a cell value, not the Fuse key path it came from, so `ranges.get(cellText)`
 * is all it needs. Two fields holding the same text highlight identically,
 * which is the desired outcome anyway.
 */
export type FuzzyRanges = ReadonlyMap<string, readonly RangeTuple[]>;

export const NO_RANGES: FuzzyRanges = new Map();

export interface FuzzyMatch {
  item: EntryWithValues;
  ranges: FuzzyRanges;
}

/** Builds a Fuse index over a page of entries. Cheap: pages are ≤ 100 rows. */
export function createEntryIndex(entries: readonly EntryWithValues[]): Fuse<EntryWithValues> {
  return new Fuse(entries, { ...FUZZY_OPTIONS, keys: ENTRY_KEYS });
}

function toRanges(matches: readonly { value?: string; indices: readonly RangeTuple[] }[]): FuzzyRanges {
  const ranges = new Map<string, RangeTuple[]>();
  for (const match of matches) {
    if (!match.value) continue;
    const existing = ranges.get(match.value);
    if (existing) existing.push(...match.indices);
    else ranges.set(match.value, [...match.indices]);
  }
  return ranges;
}

/** Entries reordered by local relevance, each carrying its highlight ranges. */
export function rankEntries(
  index: Fuse<EntryWithValues>,
  query: string
): FuzzyMatch[] {
  if (query.trim().length < 2) return [];
  return index
    .search(query.trim())
    .map((result) => ({ item: result.item, ranges: toRanges(result.matches ?? []) }));
}

/**
 * Highlight ranges per entry id, WITHOUT touching order.
 *
 * Used by the directory table, where the server already decided both the page
 * and its order; re-sorting client-side would make row positions jump around
 * for no reason.
 */
export function rangesByEntryId(
  index: Fuse<EntryWithValues>,
  query: string
): ReadonlyMap<number, FuzzyRanges> {
  const byId = new Map<number, FuzzyRanges>();
  for (const match of rankEntries(index, query)) byId.set(match.item.id, match.ranges);
  return byId;
}
