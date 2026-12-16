# Import CSV / Excel vers une catégorie dynamique

Alimenter une catégorie définie à l'exécution à partir d'un fichier `.csv` ou
`.xlsx`, sans modification de schéma SQL et sans interruption de service.

---

## 1. Vue d'ensemble

L'import se déroule en trois appels serveur, correspondant aux quatre étapes de
l'assistant. Aucun n'écrit dans `entries` avant le dernier : tant que
l'utilisateur n'a pas confirmé, l'opération est intégralement réversible.

```
Étape 1        Étape 2                 Étape 3                    Étape 4
Catégorie      POST /imports/upload    POST /imports/preview      POST /imports/execute
(client)       ──> fileId + colonnes   ──> mapping + compteurs    ──> 202 + jobId
                                           (aucune écriture)          │
                                                                      ├─ GET /imports/:id      (polling)
                                                                      ├─ GET /imports/:id/report
                                                                      └─ DELETE /imports/:id   (annulation)
```

### Décisions structurantes

| Décision | Raison |
|---|---|
| Fichier stocké en base (`import_files.content`, `bytea`) et non sur disque | Sous k3s le backend tourne en plusieurs réplicas ; rien ne garantit que `/preview` et `/execute` atterrissent sur le même pod. Un temporaire local rendrait le flux non déterministe. |
| Exécution en tâche de fond **dans le processus**, sans file d'attente | Annumica n'a ni Redis ni broker en service. En ajouter un pour cette seule fonctionnalité serait un coût d'exploitation disproportionné. L'état vit en base, donc tout réplica peut servir la progression et l'annulation. |
| Heartbeat sur `import_jobs` | Contrepartie du point précédent : un pod qui meurt laisserait un job `RUNNING` figé. `reclaimStaleJobs` le bascule en `FAILED` au démarrage. |
| `entries.import_job_id` | Permet d'annuler un import en un seul `DELETE`, sans dépendre d'une liste d'identifiants gardée en mémoire — perdue au premier redémarrage. |
| Mapping indexé par `fieldId` (et non par nom de champ) | Cohérent avec `EntryWithValues.values`, lui aussi indexé par `fieldId`. Un renommage de champ ne casse pas un import en cours. |

---

## 2. Modèle de données

Aucune table par catégorie : le schéma reste **fixe**, quel que soit le nombre
de catégories créées.

```
categories ──< field_definitions          (+ colonne is_unique)
     │
     └──< entries ──< entry_values        (+ colonne import_job_id sur entries)
              │
import_jobs ──┘  ──< import_job_errors

import_files   (fichiers déposés, purgés à expiration)
```

### Tables ajoutées

| Table | Rôle |
|---|---|
| `import_files` | Fichier déposé en attente de mapping. Purgé par `expires_at` (défaut 2 h). |
| `import_jobs` | Un import : mapping, options, compteurs, statut, heartbeat. Conservé comme trace d'audit. |
| `import_job_errors` | Erreurs ligne par ligne, plafonnées à 5 000 par job. |

`import_jobs.contact_mapping` (jsonb) porte les colonnes visant le panneau
« Coordonnées ». Colonne distincte de `mapping` — voir §4.

### Colonnes ajoutées

| Colonne | Rôle |
|---|---|
| `field_definitions.is_unique` | Champ discriminant. `unique` étant un mot réservé SQL, la colonne porte un autre nom que la propriété TypeScript. Contrainte **applicative** : toutes les valeurs vivent dans `entry_values.value`, un index SQL y porterait sur la mauvaise granularité. |
| `entries.import_job_id` | Origine de l'entrée. `ON DELETE SET NULL` : purger l'historique des jobs n'emporte jamais les données métier. |

### Application du schéma

Le déploiement de référence utilise `drizzle-kit push`
([12-backend-migrate.yaml](../deploy/k3s/manifests/12-backend-migrate.yaml)).
Un équivalent DDL explicite et idempotent est fourni pour les environnements où
le SQL doit être relu :

```bash
psql "$DATABASE_URL" -f deploy/sql/2026-08-14-import-feature.sql
psql "$DATABASE_URL" -f deploy/sql/2026-08-14-import-contacts.sql
```

---

## 3. Architecture du backend

```
backend/src/imports/
  text.ts              Normalisations (accents, casse, espaces insécables)
  csv-writer.ts        Écriture CSV + neutralisation des formules
  errors.ts            ImportError, porteuse de son code HTTP
  scanner.ts           Antivirus (clamd INSTREAM), optionnel
  parser.ts            CSV + XLSX -> matrice de chaînes + numéros de ligne
  mapping.service.ts   Rapprochement automatique colonne -> champ
  contacts.service.ts  Rapprochement colonne -> coordonnée (entry_contacts)
  coercion.ts          Conversion typée vers la forme canonique
  validation.ts        Schémas Zod dynamiques + détection de doublons
  repository.ts        Tous les accès base
  service.ts           Orchestration upload + preview
  executor.ts          Exécution par lots, annulation, rollback
  report.ts            Rapport JSON et CSV
backend/src/routes/
  imports.ts           Routes Express + RBAC + validation des corps
```

La dépendance à la base est concentrée dans `repository.ts`. C'est ce qui rend
`parser`, `mapping.service`, `coercion` et `validation` testables sans
PostgreSQL — et c'est là que vit l'essentiel de la logique.

### Pipeline d'une ligne

```
cellules brutes
  → mapping colonne -> fieldId
  → schéma Zod de la catégorie
      trim → champ requis ? → coercion typée
  → détection de doublon (fichier + base)
  → lot de 500 → une transaction
```

Le **même** validateur sert à `/preview` et à `/execute` : ce que l'utilisateur
voit à l'étape 3 est exactement ce qui se produira à l'étape 4.

---

## 4. Correspondance automatique

Quatre stratégies, appliquées en **vagues successives** — `exact` épuise toutes
les colonnes qu'elle peut résoudre avant que `case` ne commence. Sans cela, une
colonne traitée tôt pourrait s'approprier par ressemblance un champ qu'une
colonne suivante aurait matché exactement.

| Stratégie | Exemple de colonne | Champ visé |
|---|---|---|
| `exact` | `Nom complet` | label `Nom complet` |
| `case` | `nom complet` | label `Nom complet` |
| `normalized` | `Date  d'entree` | label `Date d'entrée` |
| `slug` | `date_entree` | name `dateEntree` |

Chaque champ est indexé sous son `label` **et** son `name`. Une clé à laquelle
répondent deux champs est retirée de l'index : mieux vaut ne rien proposer que
proposer au hasard.

Un champ ne peut recevoir qu'une colonne, et réciproquement.

### Colonnes de coordonnées

Annumica stocke les téléphones et emails à **deux** endroits distincts, et une
colonne peut viser l'un ou l'autre :

| Cible | Table | Quand l'utiliser |
|---|---|---|
| Champ dynamique typé `phone` / `email` | `entry_values` | Une valeur unique et structurante, que l'on veut filtrer en colonne dans l'annuaire |
| Panneau « Coordonnées » | `entry_contacts` | Plusieurs numéros ou adresses par entrée, avec des libellés perso / pro / autre |

Le panneau « Coordonnées » n'est pas un champ dynamique : table dédiée, éditeur
dédié, présent sur **toutes** les catégories. Il a donc son propre mapping,
`contactMapping`, séparé de `mapping` dans l'API — les deux cibles n'ont ni la
même forme de valeur ni les mêmes règles.

**La différence de règle qui compte** : plusieurs colonnes peuvent viser la même
coordonnée (« Tél 1 » et « Tél 2 » sont deux numéros professionnels légitimes),
là où un champ dynamique n'accepte qu'une colonne. L'ordre des colonnes du
fichier fixe l'ordre d'affichage des contacts.

La détection automatique s'applique aux colonnes que le mapping des champs n'a
pas prises — le champ dynamique est toujours prioritaire, ce qui garantit qu'un
import qui fonctionnait avant cette fonctionnalité se comporte à l'identique.

| Indice | Reconnu comme |
|---|---|
| `telephone`, `tel`, `phone`, `portable`, `mobile`, `gsm`, `fixe` | canal `phone` |
| `email`, `e-mail`, `mail`, `courriel`, `mel` | canal `email` |
| `pro`, `professionnel`, `bureau`, `travail`, `societe`, `entreprise` | libellé `professionnel` |
| `perso`, `personnel`, `prive`, `domicile`, `maison`, `home` | libellé `personnel` |
| `urgent`, `urgence` | libellé `urgent` *(téléphone uniquement)* |
| `pnia` | libellé `pnia` *(téléphone uniquement)* |
| `autre`, `other`, `secondaire` | libellé `autre` |

Canal reconnu sans libellé → `professionnel`, comme l'éditeur manuel à la
création d'un contact.

#### Type et mot-clé d'un téléphone

Les en-têtes de **téléphone** passent par
[`parsePhoneColumnHeader`](../backend/src/imports/contacts.service.ts), qui va
plus loin que la simple reconnaissance de libellé. Insensible à la casse et aux
accents, il applique ces règles dans cet ordre :

1. les **jetons de canal** (`téléphone`, `tel`, `portable`, `fixe`…) sont
   consommés : ils ne qualifient rien ;
2. le **premier qualifiant connu** rencontré fixe le type. On lit dans l'ordre
   de l'en-tête — celui que l'opérateur a écrit — et non dans un ordre de
   priorité interne, qui ferait dépendre le résultat d'un détail
   d'implémentation ;
3. **ce qui reste** — mots inconnus, ni bruit ni remplissage — devient un
   **mot-clé libre**, dans sa forme d'origine, et le type bascule sur `autre`.
   C'est le seul emplacement du modèle capable de porter une expression libre :
   `entry_contacts.keyword` n'existe que pour `autre` ;
4. un qualifiant explicite **l'emporte** sur un mot-clé libre.

| En-tête | Type | Mot-clé |
|---|---|---|
| `Téléphone`, `Tel 1`, `Tel 2`, `Ligne fixe` | `professionnel` | — |
| `Tél pro`, `Téléphone bureau` | `professionnel` | — |
| `Tél perso`, `Tél domicile` | `personnel` | — |
| `Tél urgent` | `urgent` | — |
| `Tél PNIA` | `pnia` | — |
| `Tél Astreinte` | `autre` | `Astreinte` |
| `Téléphone Standard préfecture` | `autre` | `Standard préfecture` |
| `Tél pro astreinte` | `professionnel` | — *(le qualifiant l'emporte)* |
| `Astreinte` *(sans jeton de canal)* | — | — *(colonne non détectée, à mapper à la main)* |

**Une colonne mappée à la main sur Téléphone/`autre` prend l'en-tête COMPLET
comme mot-clé** : une colonne nommée `Astreinte`, que la détection automatique
ignore faute de jeton de canal, produit le mot-clé « Astreinte » une fois
rattachée depuis l'assistant. C'est le chemin le plus lisible quand le mot-clé
compte : **une colonne par mot-clé, nommée exactement comme le mot-clé
voulu**. Il n'y a jamais de colonne « mot-clé » séparée — le mot-clé vient
toujours de l'en-tête.

Trois détails qui se voient à l'usage :

- le mot-clé ne concerne que les **téléphones** de type `autre` ; un email
  `autre` n'en porte jamais ;
- les nombres nus sont ignorés (`Tél 1`, `Tél 2` restent professionnels), tout
  comme le suffixe posé sur un en-tête dupliqué (`Téléphone (2)`) ;
- espaces réduits, coupé à 100 caractères. L'en-tête n'étant jamais vide, un
  `autre` importé ne peut pas sortir sans mot-clé — ce que la validation du
  formulaire exige.

`numero` et `num` sont **volontairement absents** de la liste, bien qu'ils
désignent souvent un téléphone : dans un annuaire maritime ils désignent tout
aussi souvent un numéro IMO ou un matricule. Une détection qui s'abstient coûte
moins cher qu'une détection qui se trompe — l'utilisateur voit une colonne non
mappée et la corrige, alors qu'un mauvais rattachement passe inaperçu.

Une cellule de coordonnée vide n'est jamais une erreur : elle produit zéro
contact. Une cellule invalide fait rejeter la ligne, comme n'importe quel champ
mal rempli. Les valeurs passent par les **mêmes** règles de coercition que les
champs typés `phone` / `email` — un `FieldDefinition` synthétique est fabriqué
pour cela, plutôt que de dupliquer les règles et risquer qu'elles divergent.

#### Exemple

```
nom;compagnie;fonction;Tel pro;Mail perso;Portable;Astreinte
Dupont;CMA CGM;Commandant;+33 1 02 03 04 05;j.dupont@perso.fr;+33 6 12 34 56 78;06 11 22 33 44
```

`Tel pro`, `Mail perso` et `Portable` sont détectées automatiquement et écrites
dans le panneau « Coordonnées », au même endroit que les saisies manuelles.
`Astreinte` ne porte aucun jeton de canal : elle reste non mappée jusqu'à ce
que l'opérateur la rattache à Téléphone/`autre` dans l'assistant, où elle
devient un numéro de type `autre` portant le mot-clé « Astreinte ».

---

## 5. Coercition des valeurs

Annumica stocke toutes les valeurs en `text`. La forme canonique produite par
l'import doit être **identique** à celle du formulaire de saisie
([dynamic-field.tsx](../frontend/src/components/dynamic-field.tsx)), sinon une
entrée importée et une entrée saisie à la main ne se filtrent ni ne s'affichent
pareil.

| Type | Entrées acceptées | Forme stockée |
|---|---|---|
| `number` | `42`, `3,14`, `1 234,56`, `1.234,56`, `1,234.56` | `1234.56` |
| `date` | `AAAA-MM-JJ`, `JJ/MM/AAAA`, `JJ-MM-AA`, n° de série Excel | `AAAA-MM-JJ` |
| `boolean` | `oui/non`, `vrai/faux`, `true/false`, `1/0`, `x`, `on/off` | `true` / `false` |
| `email` | toute adresse plausible | minuscules |
| `url` | `www.exemple.fr` accepté et complété | URL absolue |
| `select` | option, accents et casse ignorés | l'option canonique |
| `multiselect` | `A; B` (`;` prioritaire sur `,`) | `["A","B"]` |
| `pavillon` | `FR`, `France`, `FR\|France` | `FR\|France` |

Deux règles méritent d'être connues :

- **Séparateur décimal.** Quand les deux séparateurs sont présents, le dernier
  rencontré est le décimal. Quand seule la virgule l'est, elle est décimale —
  choix assumé pour un outil francophone : `1,234` vaut 1.234, pas 1234.
  Un séparateur de milliers n'est accepté que s'il groupe réellement par trois,
  ce qui empêche `1..2` d'être silencieusement lu comme `12`.
- **Époque Excel.** Le 30/12/1899, et non le 01/01/1900 : Excel considère à tort
  1900 comme bissextile, décalage que cette époque compense.

---

## 6. Détection de doublons

Sur les champs marqués `unique`, deux ensembles distincts — parce que les deux
erreurs n'appellent pas la même correction :

- valeurs **déjà en base** pour la catégorie, chargées **une seule fois** par
  import (un `Set.has` au lieu de 10 000 allers-retours SQL) ;
- valeurs **déjà vues dans le fichier**, avec le numéro de la première occurrence.

La comparaison porte sur la valeur canonique post-coercition : `Jean@X.FR` et
`jean@x.fr` sont bien détectés comme doublons (les emails sont normalisés en
minuscules), tandis que deux libellés différant par la casse restent distincts —
Annumica ne présume pas qu'un identifiant métier est insensible à la casse.

---

## 7. Exécution, annulation, rollback

| Comportement | Règle |
|---|---|
| Lot | 500 lignes par défaut (50 à 5 000), **une transaction par lot** |
| Ligne invalide | Journalisée et ignorée, le traitement continue (`skipInvalidRows: true`, défaut) |
| `skipInvalidRows: false` | La première ligne invalide fait échouer le job et **supprime toutes** les lignes déjà écrites |
| Doublon | Ignoré et compté séparément (`onDuplicate: 'skip'`, défaut) |
| `onDuplicate: 'fail'` | Même traitement all-or-nothing |
| Annulation | Coopérative, relue **toutes les 500 lignes traitées** (et non tous les lots écrits — un fichier intégralement invalide ne produit aucun lot) |

**Ce que fait une annulation.** Elle arrête le traitement et **conserve** les
lignes déjà importées. Annuler signifie « arrête-toi », pas « défais ce qui est
fait » : sans cela, interrompre un import de 50 000 lignes à 90 % perdrait tout
le travail déjà validé. Le rollback complet reste disponible, explicitement, via
`DELETE /api/imports/:id/entries` (réservé aux administrateurs).

---

## 8. API

Toutes les routes exigent le rôle `annumica-import-data` **ou** `annumica-admin`.

| Méthode | Route | Réponse |
|---|---|---|
| `POST` | `/api/imports/upload` | `201` — `fileId`, `columns`, `rowCount`, format détecté |
| `POST` | `/api/imports/preview` | `200` — mapping appliqué, suggestions, compteurs, 20 lignes |
| `POST` | `/api/imports/execute` | `202` — le job créé ; l'écriture continue en tâche de fond |
| `GET` | `/api/imports` | `200` — historique (`?categoryId=`, `?limit=`) |
| `GET` | `/api/imports/:id` | `200` — progression + `percent` |
| `GET` | `/api/imports/:id/report` | `200` — rapport JSON (500 erreurs max) |
| `GET` | `/api/imports/:id/report.csv` | `200` — rapport complet en pièce jointe |
| `DELETE` | `/api/imports/:id` | `202` — demande d'annulation |
| `DELETE` | `/api/imports/:id/entries` | `200` — rollback, **ADMIN uniquement** |

Codes d'erreur : `400` requête ou fichier invalide · `403` rôle manquant ·
`404` fichier expiré ou job inconnu · `409` état incompatible ·
`413` taille dépassée · `415` type de fichier refusé · `503` antivirus indisponible.

---

## 9. Sécurité

| Menace | Traitement |
|---|---|
| Taille | 10 Mo (CSV) / 20 Mo (XLSX), vérifiés côté client **et** serveur, plus un plafond multer global |
| Volumétrie | 200 000 lignes maximum ; refus à l'upload plutôt que matérialisation d'un tableau non borné |
| Type de fichier | **Magic bytes**, jamais l'extension seule. `.xls` (OLE2), PDF et binaires déguisés en `.csv` sont refusés avec un message actionnable |
| Mémoire | `sheets: 0` ne matérialise que la première feuille du classeur ; sur vingt onglets c'est la différence entre quelques Mio et plusieurs centaines |
| Antivirus | `clamd` en TCP (INSTREAM), optionnel. Une fois activé, un clamd injoignable fait **refuser** l'upload : un scanner muet ne vaut pas laissez-passer |
| Injection CSV | Neutralisée **à l'export** (voir ci-dessous) |
| RBAC | `annumica-import-data`, distinct de `annumica-editor` : un import écrit des milliers de lignes d'un coup, on veut pouvoir l'accorder sans donner le droit d'édition unitaire |

### Pourquoi l'injection CSV est traitée à la sortie

Une valeur `=CMD(...)` stockée dans `entry_values` est inoffensive tant qu'elle
reste en base ou rendue par React, qui échappe. Le danger n'existe qu'au moment
où Annumica **réémet** un CSV qu'un utilisateur ouvrira dans Excel. L'échappement
est donc appliqué à l'écriture du fichier, pas à la lecture : préfixer les
valeurs à l'import corromprait silencieusement des données parfaitement
légitimes (`-12`, `+33 6 12 34 56 78`, `@vincent`).

Toute production de CSV dans le backend doit passer par `buildCsv`
([csv-writer.ts](../backend/src/imports/csv-writer.ts)).

---

## 10. Configuration

| Variable | Défaut | Rôle |
|---|---|---|
| `IMPORT_FILE_TTL_MINUTES` | `120` | Durée de vie d'un fichier déposé mais non importé |
| `ANTIVIRUS_CLAMD_HOST` | *(vide)* | Active l'analyse antivirale |
| `ANTIVIRUS_CLAMD_PORT` | `3310` | Port clamd |

Deux tâches d'entretien tournent dans le processus applicatif — elles doivent
fonctionner aussi en développement hors cluster, et leur coût est négligeable :
`reclaimStaleJobs` au démarrage, purge des fichiers expirés toutes les 15 minutes.

---

## 11. Frontend

```
frontend/src/pages/admin-import.tsx           Assistant, 4 étapes
frontend/src/components/import/
  import-stepper.tsx     Fil d'Ariane (retour arrière autorisé)
  import-dropzone.tsx    Glisser-déposer + sélecteur, pré-validation locale
  import-mapping.tsx     Table de correspondance + alerte bloquante
  import-preview.tsx     Compteurs, aperçu, liste d'erreurs
  import-progress.tsx    Barre temps réel, annulation, export CSV
```

- État serveur via **TanStack Query**, état de l'assistant en local. Le composant
  ne conserve jamais de copie de la prévisualisation ou de la progression : elles
  sont toujours relues du cache, ce qui évite deux vérités divergentes.
- Le polling s'arrête **de lui-même** dès qu'un statut terminal est atteint —
  `refetchInterval` renvoie `false`.
- L'import est bloqué tant qu'un champ obligatoire n'est alimenté par aucune
  colonne, ou qu'aucune ligne valide n'est détectée.
- Le téléchargement du rapport passe par `apiFetchBlob` : un `<a href>` ne peut
  pas porter l'en-tête `Authorization`.

---

## 12. Tests

```bash
npm run test:backend
```

| Fichier | Portée |
|---|---|
| `parser.test.ts` | Formats, magic bytes, encodages, séparateurs, numérotation, 10 000 lignes |
| `coercion.test.ts` | Tous les types, formats français, époque Excel, cas hostiles |
| `mapping.service.test.ts` | Les quatre stratégies, priorité, ambiguïté, nettoyage |
| `contacts.service.test.ts` | Détection canal/libellé, abstentions volontaires, priorité au champ dynamique |
| `validation.test.ts` | Schémas Zod dynamiques, doublons fichier/base, champs requis |
| `csv-writer.test.ts` | Injection de formules, échappement RFC 4180, format Excel FR |
| `executor.test.ts` | Découpage en lots, rollback, annulation, plafond d'erreurs, panne base |
| `routes/imports.route.test.ts` | Contrat HTTP, RBAC, validation des corps, masquage des erreurs |

Seul `executor.test.ts` simule la base — via `repository.ts`, ce qui laisse
tourner le pipeline réel (parseur, mapping, Zod, lots).
