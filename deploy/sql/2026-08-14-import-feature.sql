-- ===========================================================================
-- Annumica — import CSV / Excel vers une catégorie dynamique.
--
-- Le déploiement de référence applique le schéma avec `drizzle-kit push`
-- (voir deploy/k3s/manifests/12-backend-migrate.yaml) ; ce script est
-- l'équivalent explicite, pour les environnements où le DDL doit être relu
-- et appliqué à la main. Il est idempotent : ré-exécutable sans effet de bord.
--
--   psql "$DATABASE_URL" -f deploy/sql/2026-08-14-import-feature.sql
-- ===========================================================================

BEGIN;

-- --- Champs discriminants -------------------------------------------------
-- `unique` étant un mot réservé SQL, la colonne s'appelle `is_unique`.
ALTER TABLE field_definitions
  ADD COLUMN IF NOT EXISTS is_unique boolean NOT NULL DEFAULT false;

-- --- Fichiers déposés, en attente de mapping ------------------------------
CREATE TABLE IF NOT EXISTS import_files (
  id          varchar(40)  PRIMARY KEY,
  filename    varchar(500) NOT NULL,
  format      varchar(10)  NOT NULL,
  mime_type   varchar(200) NOT NULL,
  size_bytes  integer      NOT NULL,
  checksum    varchar(64)  NOT NULL,
  content     bytea        NOT NULL,
  columns     jsonb        NOT NULL,
  row_count   integer      NOT NULL,
  delimiter   varchar(4),
  sheet_name  varchar(255),
  created_by  varchar(255) NOT NULL,
  created_at  timestamptz  NOT NULL DEFAULT now(),
  expires_at  timestamptz  NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_import_file_expires ON import_files (expires_at);

-- --- Jobs d'import --------------------------------------------------------
-- Pas de FK vers import_files : le fichier temporaire est purgé bien avant le
-- job, qui doit rester consultable comme trace d'audit.
CREATE TABLE IF NOT EXISTS import_jobs (
  id               varchar(40)  PRIMARY KEY,
  category_id      integer      NOT NULL REFERENCES categories (id) ON DELETE CASCADE,
  file_id          varchar(40)  NOT NULL,
  filename         varchar(500) NOT NULL,
  status           varchar(20)  NOT NULL DEFAULT 'PENDING',
  mapping          jsonb        NOT NULL,
  options          jsonb        NOT NULL,
  total_rows       integer      NOT NULL DEFAULT 0,
  processed_rows   integer      NOT NULL DEFAULT 0,
  imported_rows    integer      NOT NULL DEFAULT 0,
  skipped_rows     integer      NOT NULL DEFAULT 0,
  error_rows       integer      NOT NULL DEFAULT 0,
  error            text,
  cancel_requested boolean      NOT NULL DEFAULT false,
  created_by       varchar(255) NOT NULL,
  created_at       timestamptz  NOT NULL DEFAULT now(),
  started_at       timestamptz,
  finished_at      timestamptz,
  -- Touche a chaque lot : un heartbeat fige sur un job RUNNING signale un pod
  -- disparu (voir reclaimStaleJobs cote backend).
  heartbeat_at     timestamptz
);

CREATE INDEX IF NOT EXISTS idx_import_job_category ON import_jobs (category_id);
CREATE INDEX IF NOT EXISTS idx_import_job_status   ON import_jobs (status);
CREATE INDEX IF NOT EXISTS idx_import_job_created  ON import_jobs (created_at);

-- --- Erreurs de ligne -----------------------------------------------------
CREATE TABLE IF NOT EXISTS import_job_errors (
  id      serial       PRIMARY KEY,
  job_id  varchar(40)  NOT NULL REFERENCES import_jobs (id) ON DELETE CASCADE,
  line    integer      NOT NULL,
  field   varchar(255),
  value   text         NOT NULL DEFAULT '',
  error   text         NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_import_error_job ON import_job_errors (job_id, line);

-- --- Tracabilite des entrees importees ------------------------------------
-- Permet d'annuler un import en un seul DELETE, sans dependre d'une liste
-- d'identifiants gardee en memoire par le processus.
ALTER TABLE entries
  ADD COLUMN IF NOT EXISTS import_job_id varchar(40);

CREATE INDEX IF NOT EXISTS idx_entry_import_job ON entries (import_job_id);

COMMIT;
