import { collapseWhitespace, stripAccents, trimWhitespace } from '../imports/text.js';

/**
 * Mesures de ressemblance entre deux valeurs de champ.
 *
 * Module volontairement pur et sans dependance a la base : c'est le coeur de
 * la detection de doublons, celui qu'on veut pouvoir tester valeur par valeur
 * sans monter un jeu de donnees. Tout le reste (blocking, regroupement,
 * chargement) est construit par-dessus.
 *
 * Aucune reutilisation de Fuse.js ici, et c'est deliberé : Fuse repond a la
 * question « quels documents ressemblent a CETTE requete » et n'expose aucune
 * comparaison deux-a-deux. L'employer pour un scan reviendrait a lancer une
 * recherche par entree — O(n) recherches sur un corpus de n — la ou une
 * mesure directe coute quelques microsecondes par paire. Les principes sont en
 * revanche les memes que ceux de `search/fuzzy.ts` : insensibilite aux accents
 * et a la casse, et tolerance a la faute de frappe.
 */

/**
 * Types pour lesquels seule l'egalite stricte a un sens.
 *
 * Une date, un booleen ou une option de liste fermee ne se « ressemblent »
 * pas : `2024-01-02` et `2024-01-03` ne sont pas un doublon a 90 %, ce sont
 * deux dates. Idem pour un numero de telephone — un chiffre de difference
 * designe un autre abonne, pas une faute de frappe a signaler.
 */
const EXACT_ONLY_TYPES: ReadonlySet<string> = new Set([
  'number',
  'date',
  'boolean',
  'select',
  'multiselect',
  'pavillon',
  'phone',
]);

export function isExactOnlyType(type: string): boolean {
  return EXACT_ONLY_TYPES.has(type);
}

/** Longueur au-dela de laquelle on renonce a la distance d'edition. */
const LEVENSHTEIN_MAX_LENGTH = 96;

/** Nombre de chiffres significatifs retenus d'un numero de telephone. */
const PHONE_KEY_DIGITS = 9;

/**
 * Cle de comparaison d'un numero : ses derniers chiffres.
 *
 * `+33 6 12 34 56 78` et `06 12 34 56 78` sont le meme numero ecrit deux fois.
 * Plutot que de coder en dur les indicatifs pays (ce qui ferait de la
 * detection de doublons un sujet de reglementation telephonique), on compare
 * les 9 derniers chiffres : c'est ce qui reste identique entre les deux
 * ecritures, et la collision entre deux abonnes reels y est negligeable.
 */
export function phoneKey(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  return digits.length > PHONE_KEY_DIGITS ? digits.slice(-PHONE_KEY_DIGITS) : digits;
}

/**
 * Forme comparable d'une valeur, selon le type du champ.
 *
 * La normalisation est LOSSY et n'est jamais reecrite en base : elle ne sert
 * qu'a comparer. Les valeurs affichees dans le rapport restent les valeurs
 * brutes, sinon l'operateur ne reconnaitrait pas ses donnees.
 */
export function normalizeForCompare(type: string, raw: string | undefined): string {
  const value = trimWhitespace(raw ?? '');
  if (value === '') return '';

  switch (type) {
    case 'email':
      return value.toLowerCase();

    case 'phone':
      return phoneKey(value);

    case 'url':
      // Le schema, le `www.` et le `/` final sont du bruit d'ecriture :
      // `https://www.exemple.fr/` et `exemple.fr` designent la meme page.
      return value
        .toLowerCase()
        .replace(/^[a-z][a-z\d+.-]*:\/\//, '')
        .replace(/^www\./, '')
        .replace(/\/+$/, '');

    case 'pavillon': {
      // Stocke sous la forme `FR|France` : le code suffit, le libelle en est
      // deduit et varie selon la langue du referentiel au moment de la saisie.
      const [code] = value.split('|');
      return (code ?? value).trim().toLowerCase();
    }

    case 'boolean':
      return value.toLowerCase();

    default:
      return collapseWhitespace(stripAccents(value)).toLowerCase();
  }
}

/** Coupe une chaine normalisee en mots exploitables (les monogrammes sont du bruit). */
export function tokenize(normalized: string): string[] {
  return normalized.split(/[^a-z0-9]+/).filter((token) => token.length >= 2);
}

/** Multi-ensemble des bigrammes d'une chaine. */
function bigrams(input: string): Map<string, number> {
  const result = new Map<string, number>();
  for (let i = 0; i < input.length - 1; i += 1) {
    const pair = input.slice(i, i + 2);
    result.set(pair, (result.get(pair) ?? 0) + 1);
  }
  return result;
}

/**
 * Coefficient de Sorensen-Dice sur les bigrammes : robuste aux mots
 * intervertis et aux prefixes/suffixes en trop (`Dupont` vs `Dupont SARL`).
 */
export function diceSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;

  const left = bigrams(a);
  const right = bigrams(b);
  let shared = 0;
  let leftTotal = 0;
  for (const [pair, count] of left) {
    leftTotal += count;
    const other = right.get(pair);
    if (other !== undefined) shared += Math.min(count, other);
  }
  let rightTotal = 0;
  for (const count of right.values()) rightTotal += count;

  return (2 * shared) / (leftTotal + rightTotal);
}

/**
 * Similarite fondee sur la distance d'edition, `0` au-dela de
 * `LEVENSHTEIN_MAX_LENGTH`.
 *
 * Elle complete Dice la ou celui-ci est severe : une lettre intervertie au
 * milieu d'un mot (`marsielle` / `marseille`) casse quatre bigrammes mais ne
 * coute que deux editions. Le plafond de longueur borne le cout quadratique —
 * un champ `textarea` de 4 000 caracteres est compare par Dice seul.
 */
export function levenshteinRatio(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length === 0 || b.length === 0) return 0;
  if (a.length > LEVENSHTEIN_MAX_LENGTH || b.length > LEVENSHTEIN_MAX_LENGTH) return 0;

  // Deux lignes suffisent : seule la distance finale nous interesse, pas le
  // chemin d'edition.
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  let current = new Array<number>(b.length + 1);

  for (let i = 1; i <= a.length; i += 1) {
    current[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + cost);
    }
    [previous, current] = [current, previous];
  }

  const distance = previous[b.length]!;
  return 1 - distance / Math.max(a.length, b.length);
}

/**
 * Similarite de deux valeurs NORMALISEES et non vides, 0 a 1.
 *
 * On prend le maximum de plusieurs mesures plutot que leur moyenne : chacune
 * est aveugle a un cas que les autres voient, et un doublon signale par une
 * seule d'entre elles reste un doublon. L'operateur relit de toute facon le
 * detail champ par champ avant d'agir.
 */
export function valueSimilarity(type: string, a: string, b: string): number {
  if (a === b) return 1;
  if (isExactOnlyType(type)) return 0;

  let best = Math.max(diceSimilarity(a, b), levenshteinRatio(a, b));
  if (best >= 1) return 1;

  // `Dupont Jean` et `Jean Dupont` sont la meme personne saisie dans deux
  // ordres : comparer les mots tries neutralise la permutation.
  const leftTokens = tokenize(a);
  const rightTokens = tokenize(b);
  if (leftTokens.length > 1 || rightTokens.length > 1) {
    const sortedLeft = [...leftTokens].sort().join(' ');
    const sortedRight = [...rightTokens].sort().join(' ');
    best = Math.max(best, diceSimilarity(sortedLeft, sortedRight), levenshteinRatio(sortedLeft, sortedRight));
  }

  return best;
}
