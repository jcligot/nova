import { IMPORT_MAX_STORED_ERRORS, type ImportReport } from '@annumica/shared';
import { buildCsv } from './csv-writer.js';
import { countJobErrors, getJob, listJobErrors } from './repository.js';

/**
 * Rapport d'import : le job, ses compteurs, et le detail des lignes rejetees.
 */

/** Nombre d'erreurs renvoyees dans la reponse JSON (le CSV, lui, est complet). */
const REPORT_JSON_LIMIT = 500;

export async function buildReport(jobId: string): Promise<ImportReport> {
  const [job, errorCount] = await Promise.all([getJob(jobId), countJobErrors(jobId)]);
  const errors = await listJobErrors(jobId, REPORT_JSON_LIMIT);
  return {
    job,
    errors,
    errorsTruncated: errorCount > errors.length,
    errorCount,
  };
}

/**
 * Rapport d'erreurs au format CSV, pret a etre ouvert dans Excel puis corrige
 * ligne par ligne. Les colonnes sont volontairement dans l'ordre de lecture
 * d'un correcteur : ou (ligne, champ), quoi (valeur), pourquoi (erreur).
 *
 * Les valeurs passent par `buildCsv`, qui neutralise les formules : un fichier
 * d'erreurs contient par construction les cellules les plus douteuses de
 * l'import, c'est le dernier endroit ou relacher cette garde.
 */
export async function buildErrorCsv(jobId: string): Promise<{ filename: string; content: string }> {
  const job = await getJob(jobId);
  const errors = await listJobErrors(jobId, IMPORT_MAX_STORED_ERRORS);

  const content = buildCsv(
    ['Ligne', 'Champ', 'Valeur', 'Erreur'],
    errors.map((error) => [
      String(error.line),
      error.field ?? '',
      error.value,
      error.error,
    ])
  );

  const base = job.filename.replace(/\.[^.]+$/, '') || 'import';
  return { filename: `erreurs-${sanitizeFilename(base)}.csv`, content };
}

/**
 * Restreint le nom de fichier a un jeu sur pour un en-tete
 * `Content-Disposition` : le nom vient d'un upload utilisateur, donc d'une
 * source non fiable (guillemets, retours a la ligne, chemins).
 */
function sanitizeFilename(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'import';
}
