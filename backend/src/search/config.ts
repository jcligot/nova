import { z } from 'zod';

/**
 * Tunables for the fuzzy entry search.
 *
 * Every value has a working default, so an empty environment yields a valid
 * configuration. The schema is here to reject a typo in a deployment `.env`
 * loudly at boot rather than to silently fall back to a default — a
 * `SEARCH_FUZZY_THRESHOLD=O.3` (letter O) that degrades relevance without a
 * single log line is the failure mode we are avoiding.
 */
export const SearchConfigSchema = z.object({
  /**
   * Master switch. When `false`, `GET /api/entries?search=` keeps the plain
   * SQL `ILIKE '%…%'` behaviour — no in-memory index is ever built.
   */
  fuzzyEnabled: z
    .boolean({ invalid_type_error: 'SEARCH_FUZZY_ENABLED must be a boolean (true/false)' })
    .default(true),
  /**
   * Fuse.js match tolerance: `0` = exact only, `1` = matches anything. `0.3`
   * is the point where `marsielle` still reaches `Marseille` without a common
   * word dragging in unrelated entries.
   */
  threshold: z.coerce.number().min(0).max(1).default(0.3),
  /**
   * Queries shorter than this fall back to `ILIKE`. Bitap on a single
   * character matches nearly every entry and ranks them by noise.
   */
  minQueryLength: z.coerce.number().int().min(1).default(2),
  /**
   * Above this many entries the corpus is not loaded in memory at all and the
   * SQL path takes over. A directory of that size needs a real full-text
   * index (`tsvector` + GIN), not a per-replica JavaScript one — the fallback
   * keeps the endpoint correct instead of turning it into an OOM.
   */
  maxIndexedEntries: z.coerce.number().int().min(1).default(50_000),
  /**
   * Index lifetime. A write served by THIS replica invalidates the index
   * immediately; this TTL only bounds how long a write served by ANOTHER
   * replica can stay invisible to this one.
   */
  indexTtlMs: z.coerce.number().int().min(0).default(60_000),
  /**
   * Hard cap on the number of ranked matches. Doubles as the bound on the
   * `id IN (…)` list handed to Postgres, so a two-letter query can never
   * build a megabyte-long statement.
   */
  maxResults: z.coerce.number().int().min(1).default(2_000),
});

export type SearchConfig = z.infer<typeof SearchConfigSchema>;

/** Schema field -> environment variable, so errors name what the operator typed. */
const ENV_NAMES: Record<string, string> = {
  fuzzyEnabled: 'SEARCH_FUZZY_ENABLED',
  threshold: 'SEARCH_FUZZY_THRESHOLD',
  minQueryLength: 'SEARCH_FUZZY_MIN_QUERY_LENGTH',
  maxIndexedEntries: 'SEARCH_INDEX_MAX_ENTRIES',
  indexTtlMs: 'SEARCH_INDEX_TTL_MS',
  maxResults: 'SEARCH_MAX_RESULTS',
};

const TRUTHY = new Set(['true', '1', 'yes', 'on']);
const FALSY = new Set(['false', '0', 'no', 'off']);

/**
 * Maps an env string to a boolean. An unrecognised value is returned as-is so
 * that Zod rejects it with a type error instead of it being read as `false`.
 */
function parseBoolean(raw: string | undefined): boolean | string | undefined {
  if (raw === undefined) return undefined;
  const value = raw.trim().toLowerCase();
  if (value === '') return undefined;
  if (TRUTHY.has(value)) return true;
  if (FALSY.has(value)) return false;
  return raw;
}

/**
 * Loads and validates the search configuration from a process environment.
 * Throws a descriptive Error when validation fails — the caller is expected to
 * abort process startup, consistently with `loadOidcConfigFromEnv`.
 */
export function loadSearchConfigFromEnv(env: NodeJS.ProcessEnv = process.env): SearchConfig {
  const raw: Record<string, unknown> = {
    fuzzyEnabled: parseBoolean(env.SEARCH_FUZZY_ENABLED),
    threshold: env.SEARCH_FUZZY_THRESHOLD,
    minQueryLength: env.SEARCH_FUZZY_MIN_QUERY_LENGTH,
    maxIndexedEntries: env.SEARCH_INDEX_MAX_ENTRIES,
    indexTtlMs: env.SEARCH_INDEX_TTL_MS,
    maxResults: env.SEARCH_MAX_RESULTS,
  };

  // Strip undefined/empty to let Zod defaults apply.
  const cleaned = Object.fromEntries(
    Object.entries(raw).filter(([, value]) => value !== undefined && value !== '')
  );

  const parsed = SearchConfigSchema.safeParse(cleaned);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => {
        const field = String(issue.path[0] ?? '');
        return `${ENV_NAMES[field] ?? (field || '<root>')}: ${issue.message}`;
      })
      .join('; ');
    throw new Error(`Invalid search configuration: ${issues}`);
  }

  return parsed.data;
}

let cached: SearchConfig | null = null;

/** Memoised configuration. First call validates; later calls are free. */
export function getSearchConfig(): SearchConfig {
  cached ??= loadSearchConfigFromEnv();
  return cached;
}

/** Test seam — drops the memoised configuration. */
export function resetSearchConfig(): void {
  cached = null;
}
