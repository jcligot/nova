import type Fuse from 'fuse.js';
import { sql } from 'drizzle-orm';
import { db } from '../db/index.js';
import { entries, entryContacts, entryValues } from '../db/schema.js';
import { logger } from '../lib/logger.js';
import { getSearchConfig } from './config.js';
import { buildEntryIndex, rankEntryIds, type EntrySearchDocument } from './fuzzy.js';

/**
 * In-memory Fuse index over the whole entry corpus, rebuilt lazily.
 *
 * Why an in-process index rather than a Postgres `tsvector`:
 * Annumica's searchable text lives in `entry_values`, one row per (entry,
 * field). A SQL full-text index over that shape means either a materialised
 * view kept in sync by triggers, or a `tsvector` column duplicated on every
 * write — and neither of them tolerates a typo, which is the whole point of
 * this change. For a directory-sized corpus the JavaScript index costs a few
 * MB and a sub-second build.
 *
 * Consistency model, stated plainly because it is the real trade-off:
 *  - a write served by THIS replica invalidates the index synchronously, so
 *    the author of a change always sees it on their next search;
 *  - a write served by ANOTHER replica becomes visible after at most
 *    `SEARCH_INDEX_TTL_MS` (60 s by default).
 * That window is acceptable for a directory and it is the price of not
 * running a shared search service. `SEARCH_FUZZY_ENABLED=false` restores the
 * strictly-consistent SQL behaviour for a deployment that cannot accept it.
 */
interface CachedIndex {
  /** `null` when the corpus exceeded `SEARCH_INDEX_MAX_ENTRIES`. */
  fuse: Fuse<EntrySearchDocument> | null;
  size: number;
  builtAt: number;
}

let cache: CachedIndex | null = null;
let inFlight: Promise<CachedIndex> | null = null;
/**
 * Bumped by every invalidation. A build that started before an invalidation
 * must not publish its now-stale result, and comparing generations is the
 * only way to detect that from inside the promise.
 */
let generation = 0;

/**
 * Drops the cached index. Called by every route that writes entries, so a
 * create/update/delete is reflected on the very next search of the same
 * replica.
 */
export function invalidateEntrySearchIndex(): void {
  generation += 1;
  cache = null;
  inFlight = null;
}

/** Loads the searchable projection of every entry. */
async function loadDocuments(): Promise<EntrySearchDocument[]> {
  const [entryRows, valueRows, contactRows] = await Promise.all([
    db.select({ id: entries.id, categoryId: entries.categoryId }).from(entries),
    db.select({ entryId: entryValues.entryId, value: entryValues.value }).from(entryValues),
    db.select({ entryId: entryContacts.entryId, value: entryContacts.value }).from(entryContacts),
  ]);

  const documents = new Map<number, EntrySearchDocument>();
  for (const row of entryRows) {
    documents.set(row.id, { id: row.id, categoryId: row.categoryId, values: [], contacts: [] });
  }
  for (const row of valueRows) {
    if (row.value.trim() === '') continue;
    documents.get(row.entryId)?.values.push(row.value);
  }
  for (const row of contactRows) {
    if (row.value.trim() === '') continue;
    documents.get(row.entryId)?.contacts.push(row.value);
  }
  return [...documents.values()];
}

async function build(): Promise<CachedIndex> {
  const startedAt = Date.now();
  const startedGeneration = generation;
  const config = getSearchConfig();

  const [countRow] = await db.select({ count: sql<number>`count(*)` }).from(entries);
  const total = Number(countRow.count);

  let result: CachedIndex;
  if (total > config.maxIndexedEntries) {
    logger.warn(
      { total, maxIndexedEntries: config.maxIndexedEntries },
      'Entry corpus exceeds SEARCH_INDEX_MAX_ENTRIES - falling back to SQL ILIKE search'
    );
    result = { fuse: null, size: total, builtAt: Date.now() };
  } else {
    const documents = await loadDocuments();
    result = {
      fuse: buildEntryIndex(documents, config.threshold),
      size: documents.length,
      builtAt: Date.now(),
    };
    logger.debug(
      { entries: documents.length, durationMs: Date.now() - startedAt },
      'Built entry search index'
    );
  }

  // An invalidation landed while we were reading: publishing would resurrect
  // a corpus that is already known to be stale.
  if (startedGeneration === generation) cache = result;
  return result;
}

async function getIndex(): Promise<CachedIndex> {
  const config = getSearchConfig();
  if (cache && Date.now() - cache.builtAt < config.indexTtlMs) return cache;

  // Coalesce concurrent misses: a cold start under load must trigger one
  // corpus read, not one per in-flight request.
  if (!inFlight) {
    const pending = build();
    inFlight = pending;
    pending
      .catch(() => undefined)
      .finally(() => {
        if (inFlight === pending) inFlight = null;
      });
  }
  return inFlight;
}

export interface EntrySearchOptions {
  categoryId?: number;
  /** Perimetre du compte appelant, `undefined` s'il n'est pas restreint. */
  allowedCategoryIds?: ReadonlySet<number>;
}

/**
 * Fuzzy-ranked entry ids for `query`, most relevant first.
 *
 * Returns `null` when fuzzy search does not apply and the caller must keep the
 * SQL `ILIKE` path: feature disabled, query too short to score meaningfully,
 * or corpus larger than `SEARCH_INDEX_MAX_ENTRIES`. An empty array means the
 * search ran and genuinely matched nothing — the two cases are deliberately
 * distinct.
 */
export async function searchEntryIds(
  query: string,
  { categoryId, allowedCategoryIds }: EntrySearchOptions = {}
): Promise<number[] | null> {
  const config = getSearchConfig();
  if (!config.fuzzyEnabled) return null;

  const trimmed = query.trim();
  if (trimmed.length < config.minQueryLength) return null;

  let index: CachedIndex;
  try {
    index = await getIndex();
  } catch (err: unknown) {
    // A search must not 500 because the index could not be built; degrade to
    // the SQL path and let the operator see why in the logs.
    logger.error({ err }, 'Could not build entry search index - falling back to SQL ILIKE search');
    return null;
  }

  if (!index.fuse) return null;
  return rankEntryIds(index.fuse, trimmed, {
    categoryId,
    allowedCategoryIds,
    limit: config.maxResults,
  });
}

/**
 * Validates the configuration at boot and warms the index in the background.
 *
 * Warming is fire-and-forget: the database may not be reachable yet when the
 * HTTP listener starts, and a cold index only costs the first search a rebuild.
 */
export function initEntrySearch(): void {
  const config = getSearchConfig();
  if (!config.fuzzyEnabled) {
    logger.info('Fuzzy entry search disabled (SEARCH_FUZZY_ENABLED=false) - using SQL ILIKE');
    return;
  }
  logger.info(
    { threshold: config.threshold, maxIndexedEntries: config.maxIndexedEntries },
    'Fuzzy entry search enabled'
  );
  getIndex().catch((err: unknown) =>
    logger.warn({ err }, 'Could not warm the entry search index at boot')
  );
}
