-- ===========================================================================
-- Annumica — mot-clé libre sur une coordonnée (type « Autre »).
--
-- `entry_contacts.label` porte le TYPE du numéro
-- (professionnel / personnel / autre / urgent / pnia). Aucune colonne
-- existante ne pouvait porter le libellé libre saisi pour le type « Autre »
-- sans détruire cette information : d'où cette colonne dédiée.
--
-- Strictement rétrocompatible :
--   - nullable, sans valeur par défaut : les lignes existantes restent
--     valides telles quelles et gardent NULL ;
--   - les types `professionnel` / `personnel` déjà enregistrés ne sont pas
--     touchés, et leurs règles de saisie sont inchangées ;
--   - `urgent` et `pnia` sont de nouvelles valeurs de `label`, qui est déjà
--     un varchar(50) libre — aucune contrainte à faire évoluer.
--
-- Le déploiement de référence applique le schéma avec `drizzle-kit push`
-- (voir deploy/k3s/manifests/12-backend-migrate.yaml) ; ce script est
-- l'équivalent explicite. Il est idempotent : ré-exécutable sans effet de bord.
--
--   psql "$DATABASE_URL" -f deploy/sql/2026-09-09-contact-keyword.sql
-- ===========================================================================

BEGIN;

ALTER TABLE entry_contacts
  ADD COLUMN IF NOT EXISTS keyword varchar(100);

COMMIT;
