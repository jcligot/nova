import { useMemo } from 'react';
import type { EntryWithValues } from '@annumica/shared';
import {
  createEntryIndex,
  rangesByEntryId,
  rankEntries,
  type FuzzyMatch,
  type FuzzyRanges,
} from '@/lib/fuzzy';

/**
 * Memoises the Fuse index on the entry list and the ranking on the query, so
 * typing one character rebuilds neither the index nor the tokenizer state.
 */
function useEntryIndex(entries: readonly EntryWithValues[]) {
  return useMemo(() => createEntryIndex(entries), [entries]);
}

/**
 * Entries reordered by local relevance, with highlight ranges.
 *
 * Returns an empty array when nothing matches locally — which is NOT the same
 * as "no results": the index only holds what the server last returned, so an
 * empty result usually just means the answer for the current keystroke has not
 * arrived yet. Callers must fall back to the unfiltered list rather than
 * showing "aucun résultat".
 */
export function useRankedEntries(
  entries: readonly EntryWithValues[],
  query: string
): FuzzyMatch[] {
  const index = useEntryIndex(entries);
  return useMemo(() => rankEntries(index, query), [index, query]);
}

/** Highlight ranges keyed by entry id, leaving the caller's order untouched. */
export function useEntryHighlights(
  entries: readonly EntryWithValues[],
  query: string
): ReadonlyMap<number, FuzzyRanges> {
  const index = useEntryIndex(entries);
  return useMemo(() => rangesByEntryId(index, query), [index, query]);
}
