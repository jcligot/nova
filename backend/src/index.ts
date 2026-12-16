import 'dotenv/config';
import cors from 'cors';
import express from 'express';
import { initOidc } from './auth/index.js';
import { logger } from './lib/logger.js';
import { initEntrySearch } from './search/index.js';
import brandingRouter from './routes/branding.js';
import categoriesRouter from './routes/categories.js';
import countriesRouter from './routes/countries.js';
import duplicatesRouter from './routes/duplicates.js';
import entriesRouter from './routes/entries.js';
import fieldsRouter from './routes/fields.js';
import importsRouter from './routes/imports.js';
import usersRouter from './routes/users.js';
import { purgeExpiredFiles, reclaimStaleJobs } from './imports/repository.js';
import { isAntivirusEnabled } from './imports/scanner.js';

async function main(): Promise<void> {
  // OIDC discovery happens BEFORE the HTTP listener starts. If discovery
  // fails (invalid env, unreachable issuer, missing jwks_uri, …) the process
  // exits non-zero — there is no degraded mode.
  await initOidc();

  const app = express();
  const port = Number.parseInt(process.env.BACKEND_PORT ?? '4001', 10);

  app.use(
    cors({
      origin: [
        'http://localhost:3000',
        'http://localhost:3001',
        'http://localhost:3002',
        'http://localhost:5173',
      ],
      credentials: true,
    }),
  );
  // 2 MiB JSON body limit — accommodates base64-encoded logo uploads
  // (up to ~1.33 MiB encoded for a 1 MiB binary).
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  app.use('/api/branding', brandingRouter);
  app.use('/api/categories', categoriesRouter);
  app.use('/api/fields', fieldsRouter);
  app.use('/api/entries', entriesRouter);
  app.use('/api/users', usersRouter);
  app.use('/api/countries', countriesRouter);
  app.use('/api/imports', importsRouter);
  app.use('/api/duplicates', duplicatesRouter);

  // Validates SEARCH_* and warms the fuzzy index in the background. Placed
  // after the routes so a slow first corpus read never delays `listen()`.
  initEntrySearch();

  startImportHousekeeping();

  app.listen(port, () => {
    logger.info({ port }, `Backend running on http://localhost:${port}`);
  });
}

/**
 * Entretien du sous-systeme d'import.
 *
 * Deux taches, volontairement dans le processus applicatif plutot que dans un
 * CronJob k3s : elles doivent tourner meme en developpement hors cluster, et
 * leur cout est negligeable.
 *
 *  - au boot, on marque en echec les jobs restes RUNNING alors que le pod qui
 *    les executait a disparu (detecte par un heartbeat fige) ;
 *  - periodiquement, on purge les fichiers deposes puis abandonnes.
 *
 * Les erreurs sont journalisees sans jamais faire tomber le serveur : un
 * menage rate n'est pas une raison d'arreter de servir l'API.
 */
function startImportHousekeeping(): void {
  const STALE_JOB_MS = 5 * 60_000;
  const PURGE_INTERVAL_MS = 15 * 60_000;

  if (!isAntivirusEnabled()) {
    logger.warn(
      'ANTIVIRUS_CLAMD_HOST is not set - uploaded import files will NOT be scanned',
    );
  }

  reclaimStaleJobs(STALE_JOB_MS)
    .then((count) => {
      if (count > 0) logger.warn({ count }, 'Marked stale import jobs as FAILED');
    })
    .catch((err: unknown) => logger.error({ err }, 'Could not reclaim stale import jobs'));

  const purge = (): void => {
    purgeExpiredFiles()
      .then((count) => {
        if (count > 0) logger.info({ count }, 'Purged expired import files');
      })
      .catch((err: unknown) => logger.error({ err }, 'Could not purge expired import files'));
  };

  purge();
  // `unref()` : ce timer ne doit pas maintenir le process en vie a lui seul.
  setInterval(purge, PURGE_INTERVAL_MS).unref();
}

main().catch((err: unknown) => {
  // Use stderr directly here: the logger may be misconfigured if startup
  // failed before its initialization completed.
  // eslint-disable-next-line no-console
  console.error('Backend failed to start:', err);
  process.exit(1);
});
