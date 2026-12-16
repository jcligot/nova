# Vérification de doublons par catégorie

> Portée : `GET /api/duplicates?categoryId=…` et l'écran **Doublons**
> (`/admin/duplicates`). Il s'agit d'un **rapport d'audit** sur les entrées
> déjà en base. Le contrôle d'unicité *bloquant* est un autre mécanisme —
> le drapeau `unique` d'un champ, appliqué par le pipeline d'import
> (voir [`IMPORT.md`](IMPORT.md)).

---

## Ce que ça fait, et ce que ça ne fait pas

Le rapport rapproche les entrées **d'une même catégorie** qui se ressemblent :
fautes de frappe, abréviations, mots intervertis, accents oubliés, coordonnées
communes. Il affiche chaque groupe champ par champ, colonne par entrée, et
laisse l'opérateur trancher.

Ce qu'il ne fait pas, volontairement :

- **il ne fusionne rien** — une fusion pilotée par un score de ressemblance
  détruirait des données qu'aucun `Ctrl+Z` ne rendrait, et deux entrées très
  proches sont parfois deux entrées légitimes (deux navires jumeaux, deux
  personnes d'un même foyer) ;
- **il ne bloque aucune saisie** — le formulaire d'entrée reste inchangé ;
- **il ne compare jamais deux catégories entre elles.** Les `fieldId` d'une
  catégorie n'existent pas dans une autre, et un navire homonyme d'une
  capitainerie n'est pas un doublon. Le périmètre du scan est la catégorie,
  toujours.

---

## Architecture

```
backend/src/duplicates/
├── config.ts       # Schéma Zod des variables DUPLICATES_* (+ défauts)
├── similarity.ts   # Pur : normalisation par type, Dice, Levenshtein
├── detector.ts     # Pur : blocking, scoring des paires, regroupement
├── repository.ts   # Lectures (catégorie, champs visibles, entrées)
├── service.ts      # Orchestration : plafonds, chargement, mise en forme
└── index.ts        # API publique du module

backend/src/routes/duplicates.ts   # GET /api/duplicates
frontend/src/pages/admin-duplicates.tsx
shared/src/types/duplicates.ts     # DTO du rapport, seuils, presets
```

`similarity.ts` et `detector.ts` sont **purs** : aucune base, aucune
configuration lue. C'est ce qui rend l'algorithme discutable — la seule façon
de débattre d'un seuil est de pouvoir montrer ce qu'il retient, et c'est ce que
font les tests.

### Pourquoi pas Fuse.js

La recherche floue de l'annuaire ([`SEARCH.md`](SEARCH.md)) répond à « quels
documents ressemblent à **cette requête** ». Un scan de doublons demande autre
chose : la ressemblance **deux à deux**, que Fuse n'expose pas. L'employer
quand même supposerait de lancer une recherche par entrée — *n* recherches sur
un corpus de *n*. Les principes sont en revanche les mêmes : insensibilité à la
casse et aux accents, tolérance à la faute de frappe.

---

## Comment un score est calculé

### 1. Normalisation, selon le type du champ

Lossy et jamais réécrite en base : elle ne sert qu'à comparer. Le rapport
affiche toujours les valeurs brutes, sinon l'opérateur ne reconnaîtrait pas ses
données.

| Type | Forme comparée |
|---|---|
| `text`, `textarea` | sans accent, minuscules, espaces réduits |
| `email` | minuscules |
| `phone` | les 9 derniers chiffres (`+33 6 12…` = `06 12…`) |
| `url` | sans schéma, sans `www.`, sans `/` final |
| `pavillon` | le code pays seul (`FR\|France` → `fr`) |
| `number`, `date`, `boolean`, `select`, `multiselect` | valeur telle quelle |

### 2. Similarité d'un champ

Pour les types « fermés » (`number`, `date`, `boolean`, `select`,
`multiselect`, `pavillon`, `phone`) : **égalité stricte, 0 ou 1**. Deux dates à
un jour d'écart ne sont pas un doublon à 90 %, ce sont deux dates ; un chiffre
de différence sur un numéro désigne un autre abonné.

Pour le texte, on prend le **maximum** de plusieurs mesures — chacune est
aveugle à un cas que les autres voient :

- **Sørensen-Dice sur les bigrammes** — robuste aux suffixes en trop
  (`Dupont` / `Dupont SARL`) ;
- **distance de Levenshtein** (au-delà de 96 caractères : abandonnée, Dice
  suffit) — voit la lettre intervertie que Dice pénalise lourdement
  (`marsielle` / `marseille`) ;
- les deux mesures **sur les mots triés** — `Dupont Jean` et `Jean Dupont` sont
  la même personne saisie dans deux ordres.

### 3. Score de la paire

```
          Σ (poids_champ × similarité_champ)
score  =  ─────────────────────────────────── × confiance
                 Σ poids_champ
```

- **Poids** : `3` pour un champ marqué `unique` (c'est l'identité métier
  déclarée par l'administrateur dans *Catégories → Champs*), `1` sinon, `1,5`
  pour le panneau Coordonnées pris dans son ensemble.
- **Seuls les champs renseignés des deux côtés comptent.** Un champ vide d'un
  côté n'est pas une preuve de différence, c'est une absence d'information :
  une fiche moins remplie que sa jumelle n'est pas pénalisée.
- Idem pour les coordonnées : elles ne pèsent que si les deux entrées en ont.
- **Confiance** = `min(1, poids comparé / 2)`. Sans elle, deux entrées n'ayant
  en commun qu'une ville identique obtiendraient 1,0 — un score parfait fondé
  sur un seul champ peu discriminant. Avec elle, un champ banal seul plafonne à
  50 %, alors qu'un champ `unique` (poids 3) suffit à porter un score plein.

Conséquences utiles à connaître :

- deux sociétés qui partagent un standard téléphonique mais rien d'autre **ne
  sont pas** un doublon (le nom, poids 3, tire le score vers le bas) ;
- une coordonnée commune **renforce** une paire déjà proche par le nom ;
- deux entrées identiques dont l'une est simplement plus complète scorent 1.

### 4. Groupes

Les paires retenues sont réunies en **composantes connexes**. La ressemblance
n'étant pas transitive, le rapport affiche toujours le détail des paires : un
groupe de trois entrées peut n'être qu'une chaîne `A~B~C` où `A` et `C` n'ont
rien à voir. Le score du groupe est celui de sa paire la plus proche.

---

## Pourquoi le scan tient dans une requête HTTP

`n(n-1)/2` paires, c'est 50 millions de comparaisons pour 10 000 entrées. Le
détecteur passe donc par un **blocking** : un index inversé mot → entrées, qui
ne propose à la notation que les paires partageant au moins

- un mot entier, ou
- un préfixe de 4 lettres, ou un suffixe de 4 lettres (préfixe seul : une faute
  sur les premières lettres passerait ; suffixe seul : une faute sur les
  dernières), ou
- une coordonnée normalisée.

Les mots présents dans plus de 10 % du corpus (« sarl », « france », la ville
du siège) sont ignorés pour le blocking : les paires qu'ils auraient proposées
sont rattrapées par un mot plus rare des mêmes entrées.

**Limite assumée :** deux entrées dont aucun mot ne se rapproche ne seront
jamais comparées. En pratique un doublon partage toujours quelque chose — c'est
ce qui en fait un doublon.

Le scan est **synchrone**, contrairement à un import qui passe par un job : il
ne modifie rien, il n'y a donc ni reprise ni annulation à gérer, et un rapport
qu'on attend deux secondes est plus simple à utiliser qu'un rapport qu'il faut
aller rechercher. Ce sont les plafonds qui rendent ce choix tenable, et le
rapport dit toujours quand l'un d'eux a mordu (`skipped`, `truncated`,
`omittedGroups`).

---

## Variables d'environnement (backend)

| Variable | Défaut | Description |
|---|---|---|
| `DUPLICATES_THRESHOLD` | `0.8` | Seuil par défaut quand la requête n'en impose pas |
| `DUPLICATES_MAX_ENTRIES` | `20000` | Au-delà, la catégorie n'est pas analysée (`skipped`) |
| `DUPLICATES_MAX_PAIRS` | `400000` | Plafond de paires notées (`truncated`) |
| `DUPLICATES_MAX_GROUPS` | `200` | Groupes renvoyés, les mieux notés d'abord (`omittedGroups`) |

Validation Zod au chargement, comme les variables `SEARCH_*` : un
`DUPLICATES_THRESHOLD=O.8` (lettre O) est **refusé bruyamment** plutôt que de
retomber en silence sur le défaut, ce qui ferait croire à un réglage pris en
compte.

---

## Contrat d'API

```
GET /api/duplicates?categoryId=1&threshold=0.8
```

- **Rôles** : `annumica-admin` ou `annumica-editor`. Un lecteur n'a rien à
  faire ici : le rapport expose côte à côte des fiches qu'il n'aurait aucune
  raison de comparer.
- **Périmètre par catégorie** appliqué ensuite : une catégorie hors périmètre
  répond **404**, jamais 403 — un 403 confirmerait son existence.
- `threshold` est borné à `[0.5, 1]` ; une valeur absente ou illisible retombe
  sur le défaut configuré (c'est un curseur d'affichage, pas une donnée).
- `400` si `categoryId` manque ou n'est pas un entier.

Réponse : `DuplicateScanResult` (voir
[`shared/src/types/duplicates.ts`](../shared/src/types/duplicates.ts)), qui
porte le seuil appliqué, les champs comparés avec leur poids, le nombre de
paires réellement notées, les groupes, et les trois drapeaux de plafond.

---

## Côté frontend

Écran **Doublons** dans la barre latérale (admin et editor), route
`/admin/duplicates` :

1. choix de la catégorie et de la **sévérité** (`Strict` 92 %, `Équilibré`
   80 %, `Large` 65 % — nommée plutôt que numérique, « 0,8 » ne veut rien dire
   pour qui n'a pas lu cette page) ;
2. le scan n'est **jamais** lancé au chargement : il coûte une lecture de toute
   la catégorie, c'est l'opérateur qui le déclenche ;
3. chaque groupe s'affiche en tableau — une ligne par champ, une colonne par
   entrée. Les lignes dont les valeurs diffèrent sont mises en évidence : c'est
   exactement ce qu'il faut arbitrer ;
4. actions par entrée : voir, modifier, et supprimer (admin seul, avec
   ressaisie de l'identifiant). Une suppression retire l'entrée du rapport
   affiché sans relancer le scan — les scores des paires restantes ne
   dépendent pas d'elle, et la liste ne saute pas sous le curseur.

---

## Tests

`backend/src/duplicates/__tests__/` — 42 tests, sans base de données :

- `similarity.test.ts` — normalisation par type, Dice, Levenshtein, plafond de
  longueur, égalité stricte des types fermés ;
- `detector.test.ts` — comportements attendus plutôt que valeurs numériques
  exactes (« une abréviation est rapprochée », « une ville commune ne suffit
  pas », « un standard partagé ne fait pas un doublon », plafonds et
  regroupement en chaîne) ;
- `config.test.ts` — défauts, bornes, refus d'une faute de frappe.

Les tests de `detector.test.ts` fixent des **comportements** : une pondération
peut être ajustée sans les réécrire, alors qu'un score gelé à trois décimales
casserait au moindre réglage sans que rien de réel ait changé.
