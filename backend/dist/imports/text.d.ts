/**
 * Normalisations textuelles partagees par le mapping automatique et la
 * coercition de valeurs. Volontairement sans dependance : ce sont les seules
 * fonctions du pipeline appelees des dizaines de milliers de fois par import,
 * et leur comportement doit rester lisible et testable isolement.
 */
/** Retire les diacritiques : `Eboueur` avec accent -> `Eboueur`. */
export declare function stripAccents(input: string): string;
/**
 * Forme comparable « souple » d'un libelle : sans accent, en minuscules,
 * espaces (y compris insecables) reduits a un seul.
 *
 *   `  Date  d'entree ` -> `date d'entree`
 */
export declare function normalizeLabel(input: string): string;
/**
 * Forme comparable « stricte » : uniquement [a-z0-9]. Permet de rapprocher
 * `Date entree`, `date_entree` et `dateEntree`, qui sont la meme intention
 * exprimee dans trois conventions de nommage differentes.
 */
export declare function slugKey(input: string): string;
/** Reduit tous les espaces a un seul et supprime ceux des extremites. */
export declare function collapseWhitespace(input: string): string;
/** Supprime uniquement les espaces de tete et de fin (insecables compris). */
export declare function trimWhitespace(input: string): string;
/**
 * Coupe une chaine a `max` caracteres en signalant la troncature. Utilise pour
 * les messages d'erreur, qui finissent en base et dans un CSV : une cellule
 * pathologique de 4 Mio ne doit pas se propager au rapport.
 */
export declare function truncate(input: string, max: number): string;
//# sourceMappingURL=text.d.ts.map