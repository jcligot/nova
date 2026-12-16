import { describe, expect, it } from 'vitest';
import { loadSearchConfigFromEnv } from '../config.js';

describe('loadSearchConfigFromEnv', () => {
  it('returns working defaults for an empty environment', () => {
    expect(loadSearchConfigFromEnv({})).toEqual({
      fuzzyEnabled: true,
      threshold: 0.3,
      minQueryLength: 2,
      maxIndexedEntries: 50_000,
      indexTtlMs: 60_000,
      maxResults: 2_000,
    });
  });

  it('reads every documented variable', () => {
    const config = loadSearchConfigFromEnv({
      SEARCH_FUZZY_ENABLED: 'false',
      SEARCH_FUZZY_THRESHOLD: '0.45',
      SEARCH_FUZZY_MIN_QUERY_LENGTH: '3',
      SEARCH_INDEX_MAX_ENTRIES: '10000',
      SEARCH_INDEX_TTL_MS: '5000',
      SEARCH_MAX_RESULTS: '500',
    });
    expect(config).toEqual({
      fuzzyEnabled: false,
      threshold: 0.45,
      minQueryLength: 3,
      maxIndexedEntries: 10_000,
      indexTtlMs: 5_000,
      maxResults: 500,
    });
  });

  it.each(['true', 'TRUE', '1', 'yes', 'on'])('reads %s as enabled', (raw) => {
    expect(loadSearchConfigFromEnv({ SEARCH_FUZZY_ENABLED: raw }).fuzzyEnabled).toBe(true);
  });

  it.each(['false', 'FALSE', '0', 'no', 'off'])('reads %s as disabled', (raw) => {
    expect(loadSearchConfigFromEnv({ SEARCH_FUZZY_ENABLED: raw }).fuzzyEnabled).toBe(false);
  });

  it('treats an empty value as absent', () => {
    expect(loadSearchConfigFromEnv({ SEARCH_FUZZY_THRESHOLD: '' }).threshold).toBe(0.3);
  });

  it('rejects a non-boolean switch instead of reading it as false', () => {
    expect(() => loadSearchConfigFromEnv({ SEARCH_FUZZY_ENABLED: 'maybe' })).toThrow(
      /SEARCH_FUZZY_ENABLED/
    );
  });

  it('rejects a threshold outside [0, 1]', () => {
    expect(() => loadSearchConfigFromEnv({ SEARCH_FUZZY_THRESHOLD: '1.5' })).toThrow(
      /SEARCH_FUZZY_THRESHOLD/
    );
  });

  it('rejects a non-numeric threshold', () => {
    // The failure this guards against: `O.3` with a letter O, which coerces to
    // NaN and would otherwise silently disable fuzzy matching.
    expect(() => loadSearchConfigFromEnv({ SEARCH_FUZZY_THRESHOLD: 'O.3' })).toThrow(
      /SEARCH_FUZZY_THRESHOLD/
    );
  });

  it('rejects a fractional entry count', () => {
    expect(() => loadSearchConfigFromEnv({ SEARCH_INDEX_MAX_ENTRIES: '1.5' })).toThrow(
      /SEARCH_INDEX_MAX_ENTRIES/
    );
  });
});
