-- ===========================================================================
-- Annumica — périmètre de catégories par utilisateur.
--
-- Adosse à chaque compte porteur du rôle `annumica-user` la liste des
-- catégories qu'il a le droit de voir. Un compte administrateur n'est jamais
-- restreint (voir `isCategoryScoped` dans shared/src/types/permissions.ts).
--
-- Le déploiement de référence applique le schéma avec `drizzle-kit push`
-- (voir deploy/k3s/manifests/12-backend-migrate.yaml) ; ce script est
-- l'équivalent explicite, pour les environnements où le DDL doit être relu
-- et appliqué à la main. Il est idempotent : ré-exécutable sans effet de bord.
--
--   psql "$DATABASE_URL" -f deploy/sql/2026-09-08-user-category-permissions.sql
-- ===========================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS user_category_permissions (
  -- `sub` OIDC du compte. Pas de clé étrangère : les comptes vivent dans
  -- l'IdP, pas dans Postgres.
  user_id     varchar(255) NOT NULL,
  category_id integer      NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  created_at  timestamptz  NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, category_id)
);

CREATE INDEX IF NOT EXISTS idx_user_category_perm_user
  ON user_category_permissions (user_id);

COMMIT;

-- ---------------------------------------------------------------------------
-- ATTENTION — comptes existants.
--
-- L'application est « fail-closed » : un compte porteur d'`annumica-user`
-- SANS aucune ligne ici ne voit AUCUNE catégorie. C'est le comportement
-- voulu (un périmètre non configuré n'est pas un périmètre ouvert), mais il
-- s'applique dès le déploiement aux comptes créés avant cette table.
--
-- Pour restaurer l'accès complet aux comptes existants pendant la transition,
-- décommenter et exécuter en remplaçant les identifiants par les `sub` des
-- comptes concernés (visibles dans Keycloak, ou via GET /api/users) :
--
--   INSERT INTO user_category_permissions (user_id, category_id)
--   SELECT u.sub, c.id
--     FROM (VALUES ('<sub-1>'), ('<sub-2>')) AS u(sub)
--     CROSS JOIN categories c
--   ON CONFLICT DO NOTHING;
-- ---------------------------------------------------------------------------
