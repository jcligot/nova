import type { DuplicateScanResult } from '@annumica/shared';
import { logger } from '../lib/logger.js';
import { clampThreshold, getDuplicatesConfig } from './config.js';
import { findDuplicateGroups } from './detector.js';
import {
  countCategoryEntries,
  findCategory,
  loadCategoryEntries,
  loadComparableFields,
} from './repository.js';

/**
 * Orchestration d'un scan : plafonds, chargement, detection, mise en forme.
 *
 * Le scan est SYNCHRONE dans la requete HTTP, contrairement a un import qui
 * passe par un job. C'est un choix : il ne modifie rien, il n'y a donc ni
 * reprise ni annulation a gerer, et un rapport qu'on attend deux secondes est
 * plus simple a utiliser qu'un rapport qu'il faut aller rechercher. Les
 * plafonds (`DUPLICATES_MAX_ENTRIES`, `DUPLICATES_MAX_PAIRS`) sont ce qui rend
 * ce choix tenable, et le rapport dit toujours quand l'un d'eux a mordu.
 */
export async function scanCategoryDuplicates(
  categoryId: number,
  requestedThreshold?: unknown
): Promise<DuplicateScanResult | null> {
  const category = await findCategory(categoryId);
  if (!category) return null;

  const config = getDuplicatesConfig();
  const threshold = clampThreshold(requestedThreshold, config.threshold);
  const startedAt = Date.now();

  const [fields, total] = await Promise.all([
    loadComparableFields(categoryId),
    countCategoryEntries(categoryId),
  ]);

  const empty = (skipped: boolean, scannedEntries: number): DuplicateScanResult => ({
    categoryId,
    categoryLabel: category.label,
    threshold,
    comparedFields: [],
    scannedEntries,
    comparedPairs: 0,
    groups: [],
    omittedGroups: 0,
    truncated: false,
    skipped,
    durationMs: Date.now() - startedAt,
  });

  if (total > config.maxEntries) {
    logger.warn(
      { categoryId, total, maxEntries: config.maxEntries },
      'Duplicate scan skipped - category exceeds DUPLICATES_MAX_ENTRIES'
    );
    return empty(true, total);
  }
  if (total < 2 || fields.length === 0) return empty(false, total);

  const entries = await loadCategoryEntries(categoryId);
  const outcome = findDuplicateGroups(fields, entries, {
    threshold,
    maxPairs: config.maxPairs,
    maxGroups: config.maxGroups,
  });

  const durationMs = Date.now() - startedAt;
  logger.debug(
    {
      categoryId,
      threshold,
      entries: entries.length,
      comparedPairs: outcome.comparedPairs,
      groups: outcome.groups.length,
      durationMs,
    },
    'Duplicate scan completed'
  );

  return {
    categoryId,
    categoryLabel: category.label,
    threshold,
    comparedFields: outcome.comparedFields,
    scannedEntries: entries.length,
    comparedPairs: outcome.comparedPairs,
    groups: outcome.groups,
    omittedGroups: outcome.omittedGroups,
    truncated: outcome.truncated,
    skipped: false,
    durationMs,
  };
}
