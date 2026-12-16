import { Router, type NextFunction, type Request, type Response } from 'express';
import multer, { MulterError } from 'multer';
import { z } from 'zod';
import {
  CONTACT_CHANNELS,
  CONTACT_LABELS,
  IMPORT_DUPLICATE_STRATEGIES,
  IMPORT_MAX_BATCH_SIZE,
  IMPORT_MIN_BATCH_SIZE,
  IMPORT_SIZE_LIMITS,
  ROLES,
  type ImportProgress,
} from '@annumica/shared';
import { authMiddleware, requireRoles } from '../auth/index.js';
import { logger } from '../lib/logger.js';
import { ImportError } from '../imports/errors.js';
import { startImportJob } from '../imports/executor.js';
import { buildErrorCsv, buildReport } from '../imports/report.js';
import {
  deleteJobEntries,
  getJob,
  listJobs,
  requestCancel,
} from '../imports/repository.js';
import { buildPreview, handleUpload } from '../imports/service.js';

/**
 * Routes d'import CSV / Excel.
 *
 * Toutes exigent le role IMPORT_DATA (ou ADMIN). Le controle est pose route
 * par route et non sur le routeur entier : c'est la convention deja suivie par
 * `routes/entries.ts`, et elle garde visible, a la lecture d'une ligne, qui
 * peut l'appeler.
 */

const router = Router();

const canImport = [authMiddleware, requireRoles(ROLES.ADMIN, ROLES.IMPORT_DATA)] as const;

// --- Upload ----------------------------------------------------------------

/**
 * Stockage en memoire : le fichier est immediatement analyse puis recopie en
 * base (`import_files`). Ecrire un temporaire sur le disque du pod n'aurait
 * aucun interet ici et introduirait un etat local a nettoyer.
 *
 * La limite multer est la plus haute des deux (XLSX) ; le plafond propre au
 * format est applique juste apres, une fois le format REEL connu.
 */
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: Math.max(IMPORT_SIZE_LIMITS.csv, IMPORT_SIZE_LIMITS.xlsx),
    files: 1,
    fields: 4,
  },
});

/** Traduit les erreurs multer en reponses HTTP explicites. */
function uploadMiddleware(req: Request, res: Response, next: NextFunction): void {
  upload.single('file')(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }
    if (err instanceof MulterError) {
      const mb = Math.round(Math.max(IMPORT_SIZE_LIMITS.csv, IMPORT_SIZE_LIMITS.xlsx) / (1024 * 1024));
      const message =
        err.code === 'LIMIT_FILE_SIZE'
          ? `Fichier trop volumineux : la limite absolue est de ${mb} Mo.`
          : `Upload refuse (${err.code}).`;
      res.status(413).json({ message, code: err.code });
      return;
    }
    next(err);
  });
}

// --- Schemas de requete ----------------------------------------------------

const mappingSchema = z.record(z.string(), z.number().int().positive());

/**
 * Mapping des coordonnees : en-tete de colonne -> canal + libelle. Separe de
 * `mappingSchema` parce que les deux cibles n'ont ni la meme forme de valeur ni
 * les memes regles (une coordonnee peut etre visee par plusieurs colonnes).
 */
const contactMappingSchema = z.record(
  z.string(),
  z.object({
    channel: z.enum(CONTACT_CHANNELS),
    label: z.enum(CONTACT_LABELS),
    // Doit figurer ici pour survivre : `z.object` SUPPRIME les cles inconnues.
    // Sans cette ligne le mot-cle deduit de l'en-tete repartirait du client
    // ampute, sans la moindre erreur, et le numero `autre` retomberait
    // silencieusement sur l'en-tete complet.
    keyword: z.string().max(100).nullish(),
  })
);

const previewSchema = z.object({
  fileId: z.string().uuid(),
  categoryId: z.number().int().positive(),
  mapping: mappingSchema.optional(),
  contactMapping: contactMappingSchema.optional(),
});

const executeSchema = z.object({
  fileId: z.string().uuid(),
  categoryId: z.number().int().positive(),
  mapping: mappingSchema,
  contactMapping: contactMappingSchema.optional(),
  options: z
    .object({
      batchSize: z.number().int().min(IMPORT_MIN_BATCH_SIZE).max(IMPORT_MAX_BATCH_SIZE).optional(),
      onDuplicate: z.enum(IMPORT_DUPLICATE_STRATEGIES).optional(),
      skipInvalidRows: z.boolean().optional(),
    })
    .optional(),
});

/** Parse un corps de requete et transforme un echec Zod en 400 lisible. */
function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'corps'} : ${issue.message}`)
      .join(' ; ');
    throw ImportError.badRequest('INVALID_REQUEST', `Requete invalide — ${detail}`);
  }
  return parsed.data;
}

/**
 * Enveloppe asynchrone : centralise la traduction `ImportError` -> HTTP et
 * garantit qu'aucune promesse rejetee ne s'echappe du handler (Express 4 ne
 * capture pas les rejets d'un handler `async`).
 */
function handle(
  name: string,
  fn: (req: Request, res: Response) => Promise<void>
): (req: Request, res: Response) => void {
  return (req, res) => {
    fn(req, res).catch((err: unknown) => {
      if (err instanceof ImportError) {
        res.status(err.status).json({ message: err.message, code: err.code });
        return;
      }
      logger.error({ err, route: name }, 'Unhandled error in imports route');
      res.status(500).json({ message: "Erreur interne pendant l'import." });
    });
  };
}

// --- Endpoints -------------------------------------------------------------

/**
 * POST /api/imports/upload
 * multipart/form-data, champ `file`.
 */
router.post(
  '/upload',
  ...canImport,
  uploadMiddleware,
  handle('upload', async (req, res) => {
    if (!req.file) {
      throw ImportError.badRequest('NO_FILE', "Aucun fichier recu (champ attendu : « file »).");
    }
    const result = await handleUpload({
      buffer: req.file.buffer,
      filename: req.file.originalname,
      mimeType: req.file.mimetype,
      userId: req.user!.sub,
    });
    res.status(201).json(result);
  })
);

/** POST /api/imports/preview — valide un mapping sans rien ecrire. */
router.post(
  '/preview',
  ...canImport,
  handle('preview', async (req, res) => {
    const request = parseBody(previewSchema, req.body);
    res.json(await buildPreview(request));
  })
);

/**
 * POST /api/imports/execute
 * Repond 202 : le job est cree, l'ecriture se poursuit en tache de fond.
 * Le client suit l'avancement via GET /api/imports/:id.
 */
router.post(
  '/execute',
  ...canImport,
  handle('execute', async (req, res) => {
    const request = parseBody(executeSchema, req.body);
    const job = await startImportJob(request, req.user!.sub);
    res.status(202).json(job);
  })
);

/** GET /api/imports?categoryId=&limit= — historique des imports. */
router.get(
  '/',
  ...canImport,
  handle('list', async (req, res) => {
    const categoryId = req.query.categoryId
      ? Number.parseInt(String(req.query.categoryId), 10)
      : undefined;
    const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit ?? '20'), 10) || 20));
    res.json(await listJobs(Number.isNaN(categoryId!) ? undefined : categoryId, limit));
  })
);

/** GET /api/imports/:id — progression, pour le polling de l'assistant. */
router.get(
  '/:id',
  ...canImport,
  handle('progress', async (req, res) => {
    const job = await getJob(req.params.id!);
    const percent =
      job.totalRows === 0
        ? job.status === 'PENDING' || job.status === 'RUNNING'
          ? 0
          : 100
        : Math.min(100, Math.round((job.processedRows / job.totalRows) * 100));
    const progress: ImportProgress = { ...job, percent };
    res.json(progress);
  })
);

/** GET /api/imports/:id/report — rapport JSON. */
router.get(
  '/:id/report',
  ...canImport,
  handle('report', async (req, res) => {
    res.json(await buildReport(req.params.id!));
  })
);

/** GET /api/imports/:id/report.csv — rapport d'erreurs telechargeable. */
router.get(
  '/:id/report.csv',
  ...canImport,
  handle('report-csv', async (req, res) => {
    const { filename, content } = await buildErrorCsv(req.params.id!);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(content);
  })
);

/**
 * DELETE /api/imports/:id — demande d'annulation.
 *
 * Cooperative : le drapeau est pose en base et l'executor s'arrete au prochain
 * point de controle. C'est ce qui permet a la demande d'aboutir meme quand le
 * job tourne sur un autre replica que celui qui recoit l'appel.
 */
router.delete(
  '/:id',
  ...canImport,
  handle('cancel', async (req, res) => {
    const job = await getJob(req.params.id!);
    if (job.status !== 'PENDING' && job.status !== 'RUNNING') {
      throw ImportError.conflict(
        'JOB_NOT_RUNNING',
        `Cet import est deja termine (statut ${job.status}).`
      );
    }
    await requestCancel(job.id);
    res.status(202).json({ message: 'Annulation demandee.' });
  })
);

/**
 * DELETE /api/imports/:id/entries — annule les effets d'un import termine.
 *
 * Reserve a ADMIN : c'est une suppression de masse de donnees metier, pas une
 * operation d'import. Fonctionne grace a `entries.import_job_id`.
 */
router.delete(
  '/:id/entries',
  authMiddleware,
  requireRoles(ROLES.ADMIN),
  handle('rollback', async (req, res) => {
    const job = await getJob(req.params.id!);
    if (job.status === 'PENDING' || job.status === 'RUNNING') {
      throw ImportError.conflict(
        'JOB_STILL_RUNNING',
        "Annulez d'abord l'import en cours avant de supprimer ses entrees."
      );
    }
    const deleted = await deleteJobEntries(job.id);
    logger.warn({ jobId: job.id, deleted, by: req.user!.sub }, 'Import entries rolled back');
    res.json({ deleted });
  })
);

export default router;
