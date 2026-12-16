import { randomUUID } from 'node:crypto';
import {
  IMPORT_DEFAULT_BATCH_SIZE,
  IMPORT_MAX_BATCH_SIZE,
  IMPORT_MAX_STORED_ERRORS,
  IMPORT_MIN_BATCH_SIZE,
  type ImportExecuteOptions,
  type ImportExecuteRequest,
  type ImportJob,
  type ImportRowError,
} from '@annumica/shared';
import { logger } from '../lib/logger.js';
import { invalidateEntrySearchIndex } from '../search/index.js';
import { validateContactMapping } from './contacts.service.js';
import { ImportError } from './errors.js';
import { validateMapping } from './mapping.service.js';
import { parseImportFile } from './parser.js';
import {
  createJob,
  deleteJobEntries,
  finishJob,
  getImportFile,
  getJobExecution,
  insertEntriesBatch,
  insertJobErrors,
  isCancelRequested,
  loadCategoryFields,
  markJobRunning,
  updateJobProgress,
  type EntryDraft,
  type JobProgress,
} from './repository.js';
import { assertRequiredFieldsMapped, createValidator } from './service.js';

/**
 * Execution d'un import.
 *
 * Modele de traitement : le job est cree de facon synchrone (le client recoit
 * son identifiant immediatement) puis l'ecriture se poursuit en tache de fond
 * dans le meme processus. Il n'y a volontairement PAS de file d'attente
 * externe — Annumica n'a ni Redis ni broker en service, et l'ajouter pour cette
 * seule fonctionnalite serait un cout d'exploitation disproportionne.
 *
 * Les consequences de ce choix sont assumees et traitees :
 *  - l'etat vit en base, donc n'importe quel replica peut repondre au polling
 *    de progression et a la demande d'annulation ;
 *  - un pod qui meurt en cours de route laisse un job RUNNING fige, rattrape
 *    au boot par `reclaimStaleJobs` (heartbeat).
 */

/** Nombre max d'erreurs accumulees avant ecriture en base. */
const ERROR_FLUSH_THRESHOLD = 500;

function resolveOptions(options: ImportExecuteOptions | undefined): Required<ImportExecuteOptions> {
  const requested = options?.batchSize ?? IMPORT_DEFAULT_BATCH_SIZE;
  const batchSize = Math.min(
    IMPORT_MAX_BATCH_SIZE,
    Math.max(IMPORT_MIN_BATCH_SIZE, Number.isFinite(requested) ? requested : IMPORT_DEFAULT_BATCH_SIZE)
  );
  return {
    batchSize,
    onDuplicate: options?.onDuplicate ?? 'skip',
    skipInvalidRows: options?.skipInvalidRows ?? true,
  };
}

/**
 * Cree le job apres avoir revalide la demande, et lance son execution.
 *
 * La revalidation n'est pas redondante avec `/preview` : rien n'oblige le
 * client a avoir appele preview, et la categorie a pu changer entre-temps.
 */
export async function startImportJob(
  request: ImportExecuteRequest,
  userId: string
): Promise<ImportJob> {
  const [file, category] = await Promise.all([
    getImportFile(request.fileId),
    loadCategoryFields(request.categoryId),
  ]);

  const { mapping, missingRequiredFields } = validateMapping(
    request.mapping,
    file.columns,
    category.fields
  );
  const contactMapping = validateContactMapping(
    request.contactMapping ?? {},
    file.columns,
    mapping
  );

  if (Object.keys(mapping).length === 0 && Object.keys(contactMapping).length === 0) {
    throw ImportError.badRequest(
      'EMPTY_MAPPING',
      "Aucune colonne n'est associee a un champ ni a une coordonnee : il n'y a rien a importer."
    );
  }
  assertRequiredFieldsMapped(missingRequiredFields);

  const options = resolveOptions(request.options);
  const job = await createJob({
    id: randomUUID(),
    categoryId: request.categoryId,
    fileId: file.id,
    filename: file.filename,
    status: 'PENDING',
    mapping,
    contactMapping,
    options,
    totalRows: file.rowCount,
    createdBy: userId,
  });

  // Detache volontairement : la route repond 202 sans attendre la fin. Toute
  // erreur est capturee et transcrite dans le job, jamais laissee en rejet non
  // gere (qui tuerait le processus sous Node 20).
  void runImportJob(job.id).catch((err: unknown) => {
    logger.error({ err, jobId: job.id }, 'Import job crashed outside its own handler');
  });

  return job;
}

/**
 * Deroule un job jusqu'a son terme. Idempotent au sens ou un job deja termine
 * n'est jamais re-execute (le statut est verifie avant de commencer).
 */
export async function runImportJob(jobId: string): Promise<void> {
  const {
    job,
    mapping: requestedMapping,
    contactMapping: requestedContactMapping,
    options: requestedOptions,
  } = await getJobExecution(jobId);
  if (job.status !== 'PENDING') {
    logger.warn({ jobId, status: job.status }, 'Refusing to run a job that is not PENDING');
    return;
  }

  const progress: JobProgress = {
    processedRows: 0,
    importedRows: 0,
    skippedRows: 0,
    errorRows: 0,
  };
  let storedErrors = 0;
  const pendingErrors: ImportRowError[] = [];

  const flushErrors = async (force: boolean): Promise<void> => {
    if (pendingErrors.length === 0) return;
    if (!force && pendingErrors.length < ERROR_FLUSH_THRESHOLD) return;
    const room = IMPORT_MAX_STORED_ERRORS - storedErrors;
    if (room > 0) {
      const slice = pendingErrors.slice(0, room);
      await insertJobErrors(jobId, slice);
      storedErrors += slice.length;
    }
    pendingErrors.length = 0;
  };

  try {
    const [file, category] = await Promise.all([
      getImportFile(job.fileId),
      loadCategoryFields(job.categoryId),
    ]);

    const parsed = parseImportFile(file.content, file.format);
    const { mapping } = validateMapping(requestedMapping, parsed.columns, category.fields);
    const contactMapping = validateContactMapping(
      requestedContactMapping,
      parsed.columns,
      mapping
    );
    const validator = await createValidator(
      category.fields,
      mapping,
      parsed.columns,
      job.categoryId,
      contactMapping
    );

    const options = resolveOptions(requestedOptions);
    await markJobRunning(jobId, parsed.rows.length);

    let batch: EntryDraft[] = [];
    let cancelled = false;

    /**
     * L'annulation est relue a intervalle regulier de LIGNES TRAITEES, et non
     * de lots ecrits : un fichier integralement invalide ne produit aucun lot,
     * et resterait sinon insensible a la demande d'annulation.
     */
    const checkCancel = async (): Promise<boolean> => {
      if (progress.processedRows % options.batchSize !== 0) return false;
      cancelled = await isCancelRequested(jobId);
      return cancelled;
    };

    const commitBatch = async (): Promise<void> => {
      if (batch.length === 0) return;
      const inserted = await insertEntriesBatch(
        job.categoryId,
        jobId,
        job.createdBy,
        batch
      );
      progress.importedRows += inserted;
      for (const draft of batch) validator.markPersisted(draft.values);
      batch = [];
      await updateJobProgress(jobId, progress);
      await flushErrors(true);
    };

    for (const row of parsed.rows) {
      const result = validator.validate(row);
      progress.processedRows += 1;

      if (result.errors.length > 0) {
        for (const error of result.errors) pendingErrors.push(error);

        const isDuplicate = result.duplicate;
        const abort =
          (isDuplicate && options.onDuplicate === 'fail') ||
          (!isDuplicate && !options.skipInvalidRows);

        if (abort) {
          await commitBatch();
          await flushErrors(true);
          const removed = await deleteJobEntries(jobId);
          logger.warn(
            { jobId, line: row.line, removed },
            'Import aborted on an invalid row - rolling back'
          );
          await finishJob(jobId, 'FAILED', { ...progress, importedRows: 0 }, buildAbortMessage(result.errors));
          return;
        }

        if (isDuplicate) progress.skippedRows += 1;
        else progress.errorRows += 1;
        await flushErrors(false);
        if (await checkCancel()) break;
        continue;
      }

      batch.push({ values: result.values, contacts: result.contacts });

      if (batch.length >= options.batchSize) {
        await commitBatch();
      }
      if (await checkCancel()) break;
    }

    await commitBatch();
    await flushErrors(true);

    if (cancelled) {
      logger.info({ jobId, ...progress }, 'Import cancelled by user');
      await finishJob(
        jobId,
        'CANCELLED',
        progress,
        // Message explicite : les lignes deja ecrites sont CONSERVEES.
        // Annuler signifie « arrete-toi », pas « defais ce qui est fait » —
        // sans quoi un utilisateur qui interrompt un import de 50 000 lignes a
        // 90 % perdrait tout le travail deja valide. Le rollback complet reste
        // disponible explicitement via DELETE /api/imports/:id/entries.
        "Import interrompu a la demande de l'utilisateur. Les lignes deja importees sont conservees."
      );
      return;
    }

    await finishJob(jobId, 'SUCCESS', progress, null);
    // Les lots ecrits pendant le job ne deviennent visibles de la recherche
    // floue qu'au prochain rafraichissement d'index (TTL) ; on force la
    // bascule des la fin du job pour que l'utilisateur retrouve immediatement
    // ce qu'il vient d'importer.
    invalidateEntrySearchIndex();
    logger.info({ jobId, ...progress }, 'Import finished');
  } catch (err) {
    const message =
      err instanceof ImportError
        ? err.message
        : `Erreur interne pendant l'import : ${err instanceof Error ? err.message : 'inconnue'}`;
    logger.error({ err, jobId }, 'Import job failed');
    try {
      await flushErrors(true);
    } catch (flushErr) {
      logger.error({ err: flushErr, jobId }, 'Could not persist import errors');
    }
    await finishJob(jobId, 'FAILED', progress, message);
  }
}

function buildAbortMessage(errors: ImportRowError[]): string {
  const first = errors[0];
  if (!first) return "Import interrompu : ligne invalide, aucune ligne n'a ete conservee.";
  return `Import interrompu ligne ${first.line} (${first.error}). Aucune ligne n'a ete conservee.`;
}
