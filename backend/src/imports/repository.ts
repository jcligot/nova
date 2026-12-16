import { and, asc, desc, eq, inArray, lt, sql } from 'drizzle-orm';
import type {
  FieldDefinition,
  ImportContactMapping,
  ImportContactValue,
  ImportExecuteOptions,
  ImportJob,
  ImportJobStatus,
  ImportMapping,
  ImportRowError,
} from '@annumica/shared';
import { db } from '../db/index.js';
import {
  categories,
  countries,
  entries,
  entryContacts,
  entryValues,
  fieldDefinitions,
  importFiles,
  importJobErrors,
  importJobs,
} from '../db/schema.js';
import { invalidateEntrySearchIndex } from '../search/index.js';
import type { CountryRef } from './coercion.js';
import { ImportError } from './errors.js';

/**
 * Tous les acces base du pipeline d'import.
 *
 * Regrouper les requetes ici plutot que de les disperser dans les services a
 * un effet concret : les tests unitaires du parseur, du mapping et de la
 * validation n'ont besoin d'aucune base, et seuls l'executor et les routes
 * dependent de ce module.
 */

// --- Categorie et champs ---------------------------------------------------

export interface CategoryFields {
  categoryId: number;
  categoryLabel: string;
  fields: FieldDefinition[];
}

function toFieldDefinition(row: typeof fieldDefinitions.$inferSelect): FieldDefinition {
  return {
    id: row.id,
    categoryId: row.categoryId,
    name: row.name,
    label: row.label,
    type: row.type as FieldDefinition['type'],
    required: row.required,
    unique: row.unique,
    placeholder: row.placeholder,
    options: row.options,
    order: row.order,
    visible: row.visible,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function loadCategoryFields(categoryId: number): Promise<CategoryFields> {
  const [category] = await db.select().from(categories).where(eq(categories.id, categoryId));
  if (!category) {
    throw ImportError.notFound('CATEGORY_NOT_FOUND', 'Categorie introuvable.');
  }

  const rows = await db
    .select()
    .from(fieldDefinitions)
    .where(eq(fieldDefinitions.categoryId, categoryId))
    .orderBy(asc(fieldDefinitions.order));

  if (rows.length === 0) {
    throw ImportError.badRequest(
      'CATEGORY_HAS_NO_FIELD',
      `La categorie « ${category.label} » n'a aucun champ : rien a alimenter.`
    );
  }

  return {
    categoryId: category.id,
    categoryLabel: category.label,
    fields: rows.map(toFieldDefinition),
  };
}

export async function loadCountries(): Promise<CountryRef[]> {
  const rows = await db.select({ code: countries.code, name: countries.name }).from(countries);
  return rows;
}

/**
 * Charge les valeurs deja presentes pour les champs marques `unique`.
 *
 * Une seule requete, resultat garde en memoire pour tout l'import : la
 * detection de doublon devient un `Set.has` au lieu d'un aller-retour SQL par
 * ligne (soit 10 000 requetes evitees sur un fichier de reference).
 */
export async function loadExistingUniqueValues(
  categoryId: number,
  uniqueFieldIds: number[]
): Promise<Map<number, Set<string>>> {
  const result = new Map<number, Set<string>>();
  if (uniqueFieldIds.length === 0) return result;

  for (const fieldId of uniqueFieldIds) result.set(fieldId, new Set());

  const rows = await db
    .select({ fieldId: entryValues.fieldId, value: entryValues.value })
    .from(entryValues)
    .innerJoin(entries, eq(entries.id, entryValues.entryId))
    .where(and(eq(entries.categoryId, categoryId), inArray(entryValues.fieldId, uniqueFieldIds)));

  for (const row of rows) {
    result.get(row.fieldId)?.add(row.value);
  }
  return result;
}

// --- Fichiers temporaires --------------------------------------------------

export interface StoredImportFile {
  id: string;
  filename: string;
  format: 'csv' | 'xlsx';
  content: Buffer;
  columns: string[];
  rowCount: number;
  delimiter: string | null;
  sheetName: string | null;
  createdBy: string;
  expiresAt: Date;
}

export async function insertImportFile(
  row: typeof importFiles.$inferInsert
): Promise<void> {
  await db.insert(importFiles).values(row);
}

/**
 * Relit un fichier depose. Un fichier expire est traite comme absent : c'est
 * le message d'erreur le plus actionnable pour l'utilisateur (« recommencez
 * l'upload ») et cela evite de dependre de l'horaire exact de la purge.
 */
export async function getImportFile(fileId: string): Promise<StoredImportFile> {
  const [row] = await db.select().from(importFiles).where(eq(importFiles.id, fileId));
  if (!row || row.expiresAt.getTime() <= Date.now()) {
    throw ImportError.notFound(
      'FILE_NOT_FOUND',
      'Fichier introuvable ou expire. Merci de le deposer a nouveau.'
    );
  }
  return {
    id: row.id,
    filename: row.filename,
    format: row.format as 'csv' | 'xlsx',
    content: Buffer.from(row.content),
    columns: row.columns,
    rowCount: row.rowCount,
    delimiter: row.delimiter,
    sheetName: row.sheetName,
    createdBy: row.createdBy,
    expiresAt: row.expiresAt,
  };
}

export async function deleteImportFile(fileId: string): Promise<void> {
  await db.delete(importFiles).where(eq(importFiles.id, fileId));
}

/** Supprime les fichiers temporaires expires. Renvoie le nombre efface. */
export async function purgeExpiredFiles(): Promise<number> {
  const deleted = await db
    .delete(importFiles)
    .where(lt(importFiles.expiresAt, new Date()))
    .returning({ id: importFiles.id });
  return deleted.length;
}

// --- Jobs ------------------------------------------------------------------

function toImportJob(row: typeof importJobs.$inferSelect): ImportJob {
  return {
    id: row.id,
    categoryId: row.categoryId,
    fileId: row.fileId,
    filename: row.filename,
    status: row.status as ImportJobStatus,
    totalRows: row.totalRows,
    processedRows: row.processedRows,
    importedRows: row.importedRows,
    skippedRows: row.skippedRows,
    errorRows: row.errorRows,
    error: row.error,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    startedAt: row.startedAt?.toISOString() ?? null,
    finishedAt: row.finishedAt?.toISOString() ?? null,
  };
}

export async function createJob(row: typeof importJobs.$inferInsert): Promise<ImportJob> {
  const [created] = await db.insert(importJobs).values(row).returning();
  return toImportJob(created!);
}

export async function getJob(jobId: string): Promise<ImportJob> {
  const [row] = await db.select().from(importJobs).where(eq(importJobs.id, jobId));
  if (!row) throw ImportError.notFound('JOB_NOT_FOUND', 'Import introuvable.');
  return toImportJob(row);
}

/**
 * Variante interne de `getJob` qui expose aussi `mapping` et `options`.
 *
 * Le DTO `ImportJob` les omet volontairement : ce sont des parametres
 * d'execution, sans interet pour le client, et le mapping peut etre volumineux
 * sur une categorie a cinquante champs. Seul l'executor en a besoin.
 */
export async function getJobExecution(jobId: string): Promise<{
  job: ImportJob;
  mapping: ImportMapping;
  contactMapping: ImportContactMapping;
  options: ImportExecuteOptions;
}> {
  const [row] = await db.select().from(importJobs).where(eq(importJobs.id, jobId));
  if (!row) throw ImportError.notFound('JOB_NOT_FOUND', 'Import introuvable.');
  return {
    job: toImportJob(row),
    mapping: row.mapping,
    // `?? {}` : les jobs crees avant l'ajout de la colonne n'ont pas de valeur.
    contactMapping: row.contactMapping ?? {},
    options: row.options,
  };
}

export async function listJobs(categoryId: number | undefined, limit: number): Promise<ImportJob[]> {
  const rows = await db
    .select()
    .from(importJobs)
    .where(categoryId ? eq(importJobs.categoryId, categoryId) : undefined)
    .orderBy(desc(importJobs.createdAt))
    .limit(limit);
  return rows.map(toImportJob);
}

export async function markJobRunning(jobId: string, totalRows: number): Promise<void> {
  const now = new Date();
  await db
    .update(importJobs)
    .set({ status: 'RUNNING', totalRows, startedAt: now, heartbeatAt: now })
    .where(eq(importJobs.id, jobId));
}

export interface JobProgress {
  processedRows: number;
  importedRows: number;
  skippedRows: number;
  errorRows: number;
}

export async function updateJobProgress(jobId: string, progress: JobProgress): Promise<void> {
  await db
    .update(importJobs)
    .set({ ...progress, heartbeatAt: new Date() })
    .where(eq(importJobs.id, jobId));
}

export async function finishJob(
  jobId: string,
  status: Exclude<ImportJobStatus, 'PENDING' | 'RUNNING'>,
  progress: JobProgress,
  error: string | null
): Promise<void> {
  const now = new Date();
  await db
    .update(importJobs)
    .set({ ...progress, status, error, finishedAt: now, heartbeatAt: now })
    .where(eq(importJobs.id, jobId));
}

export async function requestCancel(jobId: string): Promise<void> {
  await db.update(importJobs).set({ cancelRequested: true }).where(eq(importJobs.id, jobId));
}

/**
 * Relit le seul drapeau d'annulation. Requete volontairement minimale : elle
 * est executee entre chaque lot, donc jusqu'a plusieurs centaines de fois.
 */
export async function isCancelRequested(jobId: string): Promise<boolean> {
  const [row] = await db
    .select({ cancelRequested: importJobs.cancelRequested })
    .from(importJobs)
    .where(eq(importJobs.id, jobId));
  return row?.cancelRequested ?? false;
}

export async function insertJobErrors(jobId: string, errors: ImportRowError[]): Promise<void> {
  if (errors.length === 0) return;
  await db.insert(importJobErrors).values(
    errors.map((error) => ({
      jobId,
      line: error.line,
      field: error.field,
      value: error.value,
      error: error.error,
    }))
  );
}

export async function countJobErrors(jobId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)` })
    .from(importJobErrors)
    .where(eq(importJobErrors.jobId, jobId));
  return Number(row?.count ?? 0);
}

export async function listJobErrors(jobId: string, limit: number): Promise<ImportRowError[]> {
  const rows = await db
    .select()
    .from(importJobErrors)
    .where(eq(importJobErrors.jobId, jobId))
    .orderBy(asc(importJobErrors.line), asc(importJobErrors.id))
    .limit(limit);
  return rows.map((row) => ({
    line: row.line,
    field: row.field,
    value: row.value,
    error: row.error,
  }));
}

// --- Ecriture des entrees --------------------------------------------------

export interface EntryDraft {
  values: Record<number, string>;
  contacts: ImportContactValue[];
}

/**
 * Ecrit un lot d'entrees dans UNE transaction : soit les N lignes du lot sont
 * en base avec toutes leurs valeurs, soit aucune. Le decoupage en lots est
 * donc aussi le grain de reprise en cas de panne.
 */
export async function insertEntriesBatch(
  categoryId: number,
  jobId: string,
  createdBy: string,
  drafts: EntryDraft[]
): Promise<number> {
  if (drafts.length === 0) return 0;

  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(entries)
      .values(
        drafts.map(() => ({
          categoryId,
          createdBy,
          importJobId: jobId,
        }))
      )
      .returning({ id: entries.id });

    const valueRows: (typeof entryValues.$inferInsert)[] = [];
    const contactRows: (typeof entryContacts.$inferInsert)[] = [];

    inserted.forEach((entry, index) => {
      const draft = drafts[index]!;
      for (const [fieldId, value] of Object.entries(draft.values)) {
        // Une valeur vide n'est pas stockee : c'est la convention deja suivie
        // par POST /api/entries, et la garder evite des lignes inutiles dans
        // une table qui est la plus volumineuse du schema.
        if (value === '') continue;
        valueRows.push({ entryId: entry.id, fieldId: Number(fieldId), value });
      }
      draft.contacts.forEach((contact, order) => {
        contactRows.push({
          entryId: entry.id,
          channel: contact.channel,
          label: contact.label,
          keyword: contact.keyword ?? null,
          value: contact.value,
          order,
        });
      });
    });

    // Postgres plafonne a 65535 parametres par requete ; a 3 ou 5 colonnes par
    // ligne, on decoupe bien en dessous pour garder de la marge.
    const CHUNK = 5000;
    for (let i = 0; i < valueRows.length; i += CHUNK) {
      await tx.insert(entryValues).values(valueRows.slice(i, i + CHUNK));
    }
    for (let i = 0; i < contactRows.length; i += CHUNK) {
      await tx.insert(entryContacts).values(contactRows.slice(i, i + CHUNK));
    }

    return inserted.length;
  });
}

/** Supprime toutes les entrees creees par un job (rollback complet). */
export async function deleteJobEntries(jobId: string): Promise<number> {
  const deleted = await db
    .delete(entries)
    .where(eq(entries.importJobId, jobId))
    .returning({ id: entries.id });
  // Une entree supprimee ne doit jamais rester proposee par la recherche :
  // contrairement a un ajout, la latence du TTL est ici visible comme un bug.
  invalidateEntrySearchIndex();
  return deleted.length;
}

/**
 * Marque en echec les jobs RUNNING dont le heartbeat est fige : leur processus
 * a disparu (pod evince, redemarrage). Appele au boot.
 */
export async function reclaimStaleJobs(staleAfterMs: number): Promise<number> {
  const threshold = new Date(Date.now() - staleAfterMs);
  const reclaimed = await db
    .update(importJobs)
    .set({
      status: 'FAILED',
      error: "L'import a ete interrompu par un redemarrage du service.",
      finishedAt: new Date(),
    })
    .where(and(eq(importJobs.status, 'RUNNING'), lt(importJobs.heartbeatAt, threshold)))
    .returning({ id: importJobs.id });
  return reclaimed.length;
}
