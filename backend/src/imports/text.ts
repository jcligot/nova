/**
 * Normalisations textuelles partagees par le mapping automatique et la
 * coercition de valeurs. Volontairement sans dependance : ce sont les seules
 * fonctions du pipeline appelees des dizaines de milliers de fois par import,
 * et leur comportement doit rester lisible et testable isolement.
 */

/** Diacritiques combinatoires produits par la decomposition NFD. */
const COMBINING_MARKS = /[\u0300-\u036f]/g;

/**
 * Espaces au sens large. `\s` ne couvre pas l'espace insecable (U+00A0) ni
 * l'insecable etroit (U+202F), tous deux courants dans les exports tableur
 * francais — et invisibles a l'oeil quand on debugge un mapping qui echoue.
 */
const WHITESPACE = /[\s\u00a0\u202f]+/g;

/** Retire les diacritiques : `Eboueur` avec accent -> `Eboueur`. */
export function stripAccents(input: string): string {
  return input.normalize('NFD').replace(COMBINING_MARKS, '');
}

/**
 * Forme comparable « souple » d'un libelle : sans accent, en minuscules,
 * espaces (y compris insecables) reduits a un seul.
 *
 *   `  Date  d'entree ` -> `date d'entree`
 */
export function normalizeLabel(input: string): string {
  return stripAccents(input).toLowerCase().replace(WHITESPACE, ' ').trim();
}

/**
 * Forme comparable « stricte » : uniquement [a-z0-9]. Permet de rapprocher
 * `Date entree`, `date_entree` et `dateEntree`, qui sont la meme intention
 * exprimee dans trois conventions de nommage differentes.
 */
export function slugKey(input: string): string {
  return stripAccents(input)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

/** Reduit tous les espaces a un seul et supprime ceux des extremites. */
export function collapseWhitespace(input: string): string {
  return input.replace(WHITESPACE, ' ').trim();
}

/** Supprime uniquement les espaces de tete et de fin (insecables compris). */
export function trimWhitespace(input: string): string {
  return input.replace(/^[\s\u00a0\u202f]+/, '').replace(/[\s\u00a0\u202f]+$/, '');
}

/**
 * Coupe une chaine a `max` caracteres en signalant la troncature. Utilise pour
 * les messages d'erreur, qui finissent en base et dans un CSV : une cellule
 * pathologique de 4 Mio ne doit pas se propager au rapport.
 */
export function truncate(input: string, max: number): string {
  return input.length <= max ? input : `${input.slice(0, max)}…`;
}
