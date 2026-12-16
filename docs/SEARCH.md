# Recherche floue (Fuse.js)

> Portée : `GET /api/entries?search=…`, l'autocomplétion et le tableau de
> l'annuaire. Les autres champs de recherche de l'application
> (sélecteur de pays, sélecteur d'icônes, mapping d'import) ne sont pas
> concernés.

---

## Ce qui change

Avant, `search=` était traduit en `ILIKE '%terme%'` sur `entry_values` et
`entry_contacts`. Conséquences :

- **aucune tolérance à la faute** — `marsielle` ne renvoyait rien ;
- **aucune tolérance aux accents** — `peron` ne trouvait pas `Péron` ;
- **aucun classement** — les résultats sortaient par `created_at`, donc la
  correspondance exacte pouvait se retrouver en page 3 ;
- **plusieurs mots élargissaient au lieu de restreindre**, parce que
  `'%dupont marseille%'` cherche la chaîne littérale et ne trouve rien.

Désormais la recherche passe par un index [Fuse.js](https://fusejs.io) 7
construit en mémoire côté backend. Le comportement obtenu :

| Saisie | Résultat |
|---|---|
| `dupont` | `Marie Dupont` d'abord, `Jean Dupond` ensuite |
| `marsielle` | trouve `Marseille` (faute de frappe) |
| `peron` | trouve `Péron` (accents ignorés dans les deux sens) |
| `capitaine marseille` | ne garde que les entrées qui matchent **les deux** mots |
| `marseille capitaine` | strictement le même résultat (ordre des mots indifférent) |
| `sgm.example` | matche aussi les coordonnées, pas seulement les champs |

---

## Architecture

```
backend/src/search/
├── config.ts          # Schéma Zod des variables SEARCH_* (+ défauts)
├── fuzzy.ts           # Pur : document indexable, options Fuse, classement
├── entries.index.ts   # Index en mémoire : construction, cache, invalidation
└── index.ts           # API publique du module

frontend/src/
├── lib/fuzzy.ts               # Mêmes options Fuse, côté client
├── hooks/use-entry-fuzzy.ts   # Hooks mémoïsés (classement / surlignage)
└── components/highlight.tsx   # Rendu des plages surlignées
```

### Document indexé

```ts
interface EntrySearchDocument {
  id: number;
  categoryId: number;
  values: string[];    // toutes les valeurs de champs non vides
  contacts: string[];  // téléphones et e-mails
}
```

`values` et `contacts` restent **deux tableaux distincts** au lieu d'être
concaténés : Fuse pondère un match d'autant plus fort que le champ est court
(*field-length norm*), et noyer `Marseille` dans un bloc de 400 caractères le
ferait descendre dans le classement. La séparation permet aussi de donner un
poids moindre aux coordonnées (`0.4` contre `1`) — matcher un numéro de
téléphone est un signal de pertinence plus faible que matcher un nom.

Les valeurs sont stockées **avec** leurs accents : `ignoreDiacritics`
normalise la requête et le corpus de la même façon, il n'y a donc pas besoin
d'une pré-normalisation destructrice.

### Options Fuse retenues

| Option | Valeur | Pourquoi |
|---|---|---|
| `ignoreLocation` | `true` | Sans elle, Fuse ne score bien que les matchs en début de chaîne. Une valeur de champ n'a pas de « début » signifiant. |
| `useTokenSearch` | `true` | Chaque mot de la requête est matché indépendamment, avec pondération BM25 : un patronyme rare pèse plus qu'une ville fréquente. |
| `tokenMatch` | `'all'` | Un mot supplémentaire **restreint** le résultat — ce qu'attend quelqu'un qui tape dans un filtre. |
| `ignoreDiacritics` | `true` | Personne ne tape les accents dans une barre de recherche. |
| `threshold` | `0.3` | Point où `marsielle` atteint encore `Marseille` sans qu'un mot courant ne ramasse des entrées sans rapport. |
| `minMatchCharLength` | `2` | Un match d'un seul caractère est du bruit. |

---

## Cohérence et fraîcheur de l'index

C'est le vrai compromis de cette implémentation, énoncé explicitement :

- une écriture servie **par le même réplica** (création, modification,
  suppression d'entrée, rollback d'import) invalide l'index de façon
  synchrone : l'auteur d'une modification la retrouve dès sa recherche
  suivante ;
- une écriture servie **par un autre réplica** devient visible au bout de
  `SEARCH_INDEX_TTL_MS` (60 s par défaut) ;
- un import en cours publie ses lots au fil du TTL, puis force la bascule à la
  fin du job.

Sous k3s, Annumica tourne en plusieurs réplicas derrière un Service : chacun
tient son propre index. Une fenêtre de staleness bornée est le prix à payer
pour ne pas exploiter un service de recherche partagé. Un déploiement qui ne
peut pas l'accepter repasse en `SEARCH_FUZZY_ENABLED=false`, qui restaure le
comportement SQL strictement cohérent.

### Repli automatique sur SQL

La route retombe sur `ILIKE` — sans erreur, sans dégradation visible autre que
la pertinence — dans quatre cas :

1. `SEARCH_FUZZY_ENABLED=false` ;
2. requête plus courte que `SEARCH_FUZZY_MIN_QUERY_LENGTH` ;
3. corpus au-delà de `SEARCH_INDEX_MAX_ENTRIES` (un annuaire de cette taille
   demande un vrai `tsvector` + GIN, pas un index JavaScript par pod) ;
4. échec de construction de l'index (base injoignable) — journalisé en
   `error`.

---

## Variables d'environnement

Toutes optionnelles ; les valeurs par défaut donnent une configuration
fonctionnelle. Elles sont validées par Zod **au démarrage** : une faute de
frappe (`O.3` avec un O majuscule) fait échouer le boot avec un message
nommant la variable, plutôt que de dégrader silencieusement la pertinence.

| Variable | Défaut | Rôle |
|---|---|---|
| `SEARCH_FUZZY_ENABLED` | `true` | Interrupteur général. `false` = comportement `ILIKE` d'origine. |
| `SEARCH_FUZZY_THRESHOLD` | `0.3` | Tolérance Fuse. `0` = exact seulement, `1` = tout matche. |
| `SEARCH_FUZZY_MIN_QUERY_LENGTH` | `2` | En dessous, repli sur `ILIKE`. |
| `SEARCH_INDEX_MAX_ENTRIES` | `50000` | Au-delà, l'index n'est pas construit du tout. |
| `SEARCH_INDEX_TTL_MS` | `60000` | Borne la latence de propagation entre réplicas. |
| `SEARCH_MAX_RESULTS` | `2000` | Plafond de résultats classés ; borne aussi la taille du `id IN (…)` envoyé à Postgres. |

Valeurs acceptées pour le booléen : `true/false`, `1/0`, `yes/no`, `on/off`
(insensible à la casse). Toute autre valeur est refusée — elle n'est **pas**
lue comme `false`.

---

## Effets sur le contrat d'API

La forme de la réponse (`PaginatedResponse<EntryWithValues>`) est inchangée.
Deux différences de sémantique quand le chemin flou s'applique :

- **`data` est trié par pertinence** et non par `created_at`. Le paramètre
  `sortOrder` n'a donc pas d'effet sur une requête avec `search=`.
- **`total` est le nombre de correspondances pertinentes**, plafonné à
  `SEARCH_MAX_RESULTS` — là où le chemin SQL renvoyait le nombre de lignes
  contenant la sous-chaîne.

Les filtres `filter_<fieldId>` restent traités en SQL dans tous les cas : ce
sont des filtres exacts sur un champ précis, pas une question de pertinence.
Quand il y en a, les candidats classés par Fuse sont restreints par une
seconde requête avant pagination.

La pagination du chemin flou se fait en JavaScript et non par `LIMIT/OFFSET` :
l'ordre est un score de pertinence qui n'existe pas dans Postgres, et le
reproduire en SQL demanderait un `CASE … WHEN id = ? THEN n` aussi long que la
liste de candidats.

---

## Côté frontend

Fuse tourne **aussi** dans le navigateur, mais ce n'est pas un second moteur
de recherche : il ne voit que les lignes déjà renvoyées par le serveur. Il
apporte les deux choses qu'un aller-retour réseau ne peut pas donner.

**Latence.** La requête de suggestions est débouncée à 150 ms. Entre deux
frappes, l'ancienne implémentation affichait les résultats de la requête
précédente. Le passage Fuse local reclasse la dernière page reçue contre la
frappe en cours, donc la liste suit la saisie immédiatement.

> Un résultat local vide signifie « la réponse pour cette frappe n'est pas
> encore arrivée », **jamais** « aucun résultat » : l'index client ne connaît
> que ce que le serveur a déjà envoyé. Le composant retombe donc sur la liste
> serveur non filtrée plutôt que de vider le menu déroulant.

**Surlignage.** Fuse indique *où* chaque match est tombé
(`includeMatches`), ce qui permet de surligner les caractères concernés au
lieu de la cellule entière — dans l'autocomplétion comme dans le tableau de
l'annuaire.

Les options client de [`frontend/src/lib/fuzzy.ts`](../frontend/src/lib/fuzzy.ts)
sont volontairement identiques à celles du serveur : toute divergence se
verrait comme un réordonnancement visible du menu au moment où la réponse
arrive.

Dans le tableau de l'annuaire, le passage local **ne réordonne rien** — le
serveur a déjà décidé de la page et de son ordre ; le classement client n'y
sert qu'à produire les plages à surligner.

---

## Tests

```bash
cd backend && npm test
```

- [`src/search/__tests__/fuzzy.test.ts`](../backend/src/search/__tests__/fuzzy.test.ts) —
  classement exact avant flou, tolérance à la faute, accents, casse,
  restriction par mot ajouté, indépendance à l'ordre des mots, recherche dans
  les coordonnées, filtre par catégorie, plafond de résultats, corpus vide.
- [`src/search/__tests__/config.test.ts`](../backend/src/search/__tests__/config.test.ts) —
  défauts, lecture de chaque variable, formes booléennes acceptées, rejet
  d'un seuil hors bornes ou non numérique.

Le module `entries.index.ts` n'est pas couvert en unitaire : il ne fait que
lire la base et cacher le résultat, la logique testable vit dans `fuzzy.ts`.

---

## Pistes si le corpus grossit

`SEARCH_INDEX_MAX_ENTRIES` est un garde-fou, pas une solution. Au-delà de
quelques dizaines de milliers d'entrées, la bonne réponse est un index
Postgres (`tsvector` + GIN, avec `pg_trgm` pour la tolérance à la faute), ce
qui supprime l'index par pod et la fenêtre de staleness. Le repli SQL déjà en
place est le point d'accroche naturel pour cette évolution.
