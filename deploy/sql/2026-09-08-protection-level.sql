-- ===========================================================================
-- Annumica — niveau de protection (classification d'affichage).
--
-- Ajoute à la ligne singleton `app_settings` le niveau affiché en bandeau en
-- haut de l'application. Valeurs : NON_PROTEGE, DIFFUSION_RESTREINTE, SECRET.
--
-- `varchar` et non un enum Postgres : ajouter un niveau ne doit pas demander
-- une migration de type, et la valeur est de toute façon renormalisée à la
-- lecture par `toProtectionLevel` (shared/src/types/branding.ts) — une valeur
-- inconnue retombe sur NON_PROTEGE, jamais sur SECRET.
--
-- Le déploiement de référence applique le schéma avec `drizzle-kit push`
-- (voir deploy/k3s/manifests/12-backend-migrate.yaml) ; ce script est
-- l'équivalent explicite. Il est idempotent : ré-exécutable sans effet de bord.
--
--   psql "$DATABASE_URL" -f deploy/sql/2026-09-08-protection-level.sql
-- ===========================================================================

BEGIN;

ALTER TABLE app_settings
  ADD COLUMN IF NOT EXISTS protection_level varchar(40) NOT NULL DEFAULT 'NON_PROTEGE';

COMMIT;
