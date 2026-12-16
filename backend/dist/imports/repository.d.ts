import type { FieldDefinition, ImportContactMapping, ImportContactValue, ImportExecuteOptions, ImportJob, ImportJobStatus, ImportMapping, ImportRowError } from '@annumica/shared';
import { importFiles, importJobs } from '../db/schema.js';
import type { CountryRef } from './coercion.js';
/**
 * Tous les acces base du pipeline d'import.
 *
 * Regrouper les requetes ici plutot que de les disperser dans les services a
 * un effet concret : les tests unitaires du parseur, du mapping et de la
 * validation n'ont besoin d'aucune base, et seuls l'executor et les routes
 * dependent de ce module.
 */
export interface CategoryFields {
    categoryId: number;
    categoryLabel: string;
    fields: FieldDefinition[];
}
export declare function loadCategoryFields(categoryId: number): Promise<CategoryFields>;
export declare function loadCountries(): Promise<CountryRef[]>;
/**
 * Charge les valeurs deja presentes pour les champs marques `unique`.
 *
 * Une seule requete, resultat garde en memoire pour tout l'import : la
 * detection de doublon devient un `Set.has` au lieu d'un aller-retour SQL par
 * ligne (soit 10 000 requetes evitees sur un fichier de reference).
 */
export declare function loadExistingUniqueValues(categoryId: number, uniqueFieldIds: number[]): Promise<Map<number, Set<string>>>;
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
export declare function insertImportFile(row: typeof importFiles.$inferInsert): Promise<void>;
/**
 * Relit un fichier depose. Un fichier expire est traite comme absent : c'est
 * le message d'erreur le plus actionnable pour l'utilisateur (« recommencez
 * l'upload ») et cela evite de dependre de l'horaire exact de la purge.
 */
export declare function getImportFile(fileId: string): Promise<StoredImportFile>;
export declare function deleteImportFile(fileId: string): Promise<void>;
/** Supprime les fichiers temporaires expires. Renvoie le nombre efface. */
export declare function purgeExpiredFiles(): Promise<number>;
export declare function createJob(row: typeof importJobs.$inferInsert): Promise<ImportJob>;
export declare function getJob(jobId: string): Promise<ImportJob>;
/**
 * Variante interne de `getJob` qui expose aussi `mapping` et `options`.
 *
 * Le DTO `ImportJob` les omet volontairement : ce sont des parametres
 * d'execution, sans interet pour le client, et le mapping peut etre volumineux
 * sur une categorie a cinquante champs. Seul l'executor en a besoin.
 */
export declare function getJobExecution(jobId: string): Promise<{
    job: ImportJob;
    mapping: ImportMapping;
    contactMapping: ImportContactMapping;
    options: ImportExecuteOptions;
}>;
export declare function listJobs(categoryId: number | undefined, limit: number): Promise<ImportJob[]>;
export declare function markJobRunning(jobId: string, totalRows: number): Promise<void>;
export interface JobProgress {
    processedRows: number;
    importedRows: number;
    skippedRows: number;
    errorRows: number;
}
export declare function updateJobProgress(jobId: string, progress: JobProgress): Promise<void>;
export declare function finishJob(jobId: string, status: Exclude<ImportJobStatus, 'PENDING' | 'RUNNING'>, progress: JobProgress, error: string | null): Promise<void>;
export declare function requestCancel(jobId: string): Promise<void>;
/**
 * Relit le seul drapeau d'annulation. Requete volontairement minimale : elle
 * est executee entre chaque lot, donc jusqu'a plusieurs centaines de fois.
 */
export declare function isCancelRequested(jobId: string): Promise<boolean>;
export declare function insertJobErrors(jobId: string, errors: ImportRowError[]): Promise<void>;
export declare function countJobErrors(jobId: string): Promise<number>;
export declare function listJobErrors(jobId: string, limit: number): Promise<ImportRowError[]>;
export interface EntryDraft {
    values: Record<number, string>;
    contacts: ImportContactValue[];
}
/**
 * Ecrit un lot d'entrees dans UNE transaction : soit les N lignes du lot sont
 * en base avec toutes leurs valeurs, soit aucune. Le decoupage en lots est
 * donc aussi le grain de reprise en cas de panne.
 */
export declare function insertEntriesBatch(categoryId: number, jobId: string, createdBy: string, drafts: EntryDraft[]): Promise<number>;
/** Supprime toutes les entrees creees par un job (rollback complet). */
export declare function deleteJobEntries(jobId: string): Promise<number>;
/**
 * Marque en echec les jobs RUNNING dont le heartbeat est fige : leur processus
 * a disparu (pod evince, redemarrage). Appele au boot.
 */
export declare function reclaimStaleJobs(staleAfterMs: number): Promise<number>;
//# sourceMappingURL=repository.d.ts.map