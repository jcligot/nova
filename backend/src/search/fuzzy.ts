import Fuse, { type FuseOptionKey, type IFuseOptions } from 'fuse.js';

/**
 * Flattened, searchable projection of an entry.
 *
 * Field values and contacts are kept in two separate arrays rather than
 * concatenated into one blob: Fuse's field-length norm rewards a hit in a
 * short field, and merging `"Marseille"` into a 400-character blob would bury
 * it. Keeping them apart also lets contacts carry a lower weight — matching a
 * phone number is a weaker signal of relevance than matching a name.
 *
 * Values are stored raw (accents included). Accent-insensitivity is handled by
 * Fuse's `ignoreDiacritics`, which normalises the query the same way, so no
 * lossy pre-normalisation of the corpus is needed.
 */
export interface EntrySearchDocument {
  id: number;
  categoryId: number;
  /** Every non-empty dynamic field value of the entry. */
  values: string[];
  /** Every contact value (phone number, email address). */
  contacts: string[];
}

/**
 * Searched fields and their relative weights. Mirrored client-side in
 * `frontend/src/lib/fuzzy.ts` so the dropdown re-ranks the way the server did.
 */
export const ENTRY_SEARCH_KEYS: FuseOptionKey<EntrySearchDocument>[] = [
  { name: 'values', weight: 1 },
  { name: 'contacts', weight: 0.4 },
];

/**
 * Builds the Fuse options for the entry corpus.
 *
 * The three non-obvious choices:
 *
 *  - `ignoreLocation` — without it Fuse only scores matches near the start of
 *    a string, so `Marseille` in a "Ville" field would rank far below the same
 *    word at the head of an address. Entry values have no meaningful "start".
 *  - `useTokenSearch` + `tokenMatch: 'all'` — each word of the query is
 *    fuzzy-matched on its own and results are ranked BM25-style, so a rare
 *    surname outweighs a common city. `'all'` makes a second word *narrow*
 *    the result set, which is what a user typing into a filter box expects.
 *  - `ignoreDiacritics` — `peron` must reach `Péron`; French directory data
 *    is full of accents that nobody types into a search box.
 */
export function buildFuseOptions(threshold: number): IFuseOptions<EntrySearchDocument> {
  return {
    keys: ENTRY_SEARCH_KEYS,
    threshold,
    ignoreLocation: true,
    ignoreDiacritics: true,
    isCaseSensitive: false,
    useTokenSearch: true,
    tokenMatch: 'all',
    includeScore: true,
    shouldSort: true,
    minMatchCharLength: 2,
  };
}

/** Builds an in-memory Fuse index over the given documents. */
export function buildEntryIndex(
  documents: readonly EntrySearchDocument[],
  threshold: number
): Fuse<EntrySearchDocument> {
  return new Fuse(documents, buildFuseOptions(threshold));
}

export interface RankOptions {
  /** Restrict to a single category, mirroring the `categoryId` query param. */
  categoryId?: number;
  /**
   * Categories the caller is allowed to see, or `undefined` when unrestricted.
   * Applied here rather than by the caller: filtering ids AFTER the
   * `SEARCH_MAX_RESULTS` cut would silently shrink a restricted user's result
   * set, since the cap would have been spent on entries they cannot see.
   */
  allowedCategoryIds?: ReadonlySet<number>;
  /** Hard cap on the number of ids returned. */
  limit: number;
}

/**
 * Returns entry ids ordered by descending relevance.
 *
 * The category filter is applied *after* scoring rather than by indexing one
 * Fuse instance per category: token search derives its IDF weights from the
 * whole corpus, and re-deriving them per category would make the same query
 * rank differently depending on which pill the user had selected.
 */
export function rankEntryIds(
  index: Fuse<EntrySearchDocument>,
  query: string,
  { categoryId, allowedCategoryIds, limit }: RankOptions
): number[] {
  const results = index.search(query);
  const ids: number[] = [];
  for (const result of results) {
    if (categoryId !== undefined && result.item.categoryId !== categoryId) continue;
    if (allowedCategoryIds && !allowedCategoryIds.has(result.item.categoryId)) continue;
    ids.push(result.item.id);
    if (ids.length >= limit) break;
  }
  return ids;
}
