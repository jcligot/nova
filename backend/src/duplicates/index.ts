export {
  clampThreshold,
  getDuplicatesConfig,
  loadDuplicatesConfigFromEnv,
  resetDuplicatesConfig,
  type DuplicatesConfig,
} from './config.js';
export {
  describeComparedFields,
  findDuplicateGroups,
  weighFields,
  type DuplicateScanOutcome,
  type ScanField,
  type ScanOptions,
} from './detector.js';
export {
  diceSimilarity,
  isExactOnlyType,
  levenshteinRatio,
  normalizeForCompare,
  phoneKey,
  tokenize,
  valueSimilarity,
} from './similarity.js';
export { scanCategoryDuplicates } from './service.js';
