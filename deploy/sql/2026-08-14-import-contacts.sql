-- ===========================================================================
-- Annumica — import des coordonnées (panneau « Coordonnées », entry_contacts).
--
-- Complément de 2026-08-14-import-feature.sql : permet à une colonne du
-- fichier de viser une coordonnée (canal + libellé) plutôt qu'un champ
-- dynamique. Idempotent, strictement additif.
--
--   psql "$DATABASE_URL" -f deploy/sql/2026-08-14-import-contacts.sql
-- ===========================================================================

BEGIN;

ALTER TABLE import_jobs
  ADD COLUMN IF NOT EXISTS contact_mapping jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMIT;
