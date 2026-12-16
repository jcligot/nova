import type { EntryContact } from './contacts.js';

/**
 * Rapport de quasi-doublons d'UNE categorie.
 *
 * Le perimetre est volontairement la categorie et jamais l'annuaire entier :
 * deux entrees de categories differentes ne decrivent pas le meme objet (un
 * navire et une capitainerie peuvent legitimement porter le meme nom), et
 * comparer les valeurs de deux schemas de champs distincts n'aurait aucun
 * sens — les `fieldId` ne sont pas les memes.
 *
 * Le rapport est purement consultatif : il ne supprime rien, ne fusionne rien
 * et ne bloque aucune saisie. C'est un outil de nettoyage, pas une contrainte.
 * L'unicite *bloquante* reste ce qu'elle est aujourd'hui — le drapeau `unique`
 * d'un champ, verifie par le pipeline d'import.
 */

/** Champ retenu dans la comparaison, avec le poids qu'il y pese. */
export interface DuplicateComparedField {
  fieldId: number;
  label: string;
  /** Poids relatif dans le score global (un champ `unique` compte plus). */
  weight: number;
  /**
   * `true` quand seule l'egalite stricte a un sens pour ce type. Une date, un
   * booleen ou une option de liste fermee ne se « ressemblent » pas : soit
   * elles sont egales, soit elles designent autre chose.
   */
  exactOnly: boolean;
}

/** Similarite d'un champ entre les deux entrees d'une paire. */
export interface DuplicateFieldMatch {
  fieldId: number;
  /** 0 = rien en commun, 1 = identique apres normalisation. */
  score: number;
  /** Valeurs brutes, telles qu'elles sont en base, pour affichage. */
  left: string;
  right: string;
}

/** Deux entrees jugees proches, et le detail de ce qui les rapproche. */
export interface DuplicatePair {
  left: number;
  right: number;
  /** Score global de la paire, 0 a 1. */
  score: number;
  /** Detail champ par champ, du plus similaire au moins similaire. */
  fields: DuplicateFieldMatch[];
  /** Coordonnees communes aux deux entrees (valeurs de `left`). */
  sharedContacts: string[];
}

/** Entree telle qu'elle apparait dans le rapport. */
export interface DuplicateEntrySummary {
  id: number;
  /** Valeurs brutes indexees par `fieldId`. */
  values: Record<number, string>;
  contacts: EntryContact[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  /** Import d'origine, `null` pour une saisie manuelle. */
  importJobId: string | null;
}

/**
 * Groupe d'entrees reliees entre elles par au moins une paire au-dessus du
 * seuil. La relation « se ressemble » n'est pas transitive : A proche de B et
 * B proche de C ne fait pas de A un doublon de C. Le groupe rassemble donc une
 * *composante connexe*, et `pairs` dit exactement quelles paires ont ete
 * retenues — c'est ce detail qui permet de trancher a l'oeil.
 */
export interface DuplicateGroup {
  /** Identifiant stable dans le rapport : les ids tries, joints par `-`. */
  id: string;
  /** Score de la paire la plus proche du groupe. */
  score: number;
  entries: DuplicateEntrySummary[];
  pairs: DuplicatePair[];
}

export interface DuplicateScanResult {
  categoryId: number;
  categoryLabel: string;
  /** Seuil effectivement applique (celui demande, borne). */
  threshold: number;
  comparedFields: DuplicateComparedField[];
  scannedEntries: number;
  /** Nombre de paires reellement notees (le blocking en ecarte l'immense majorite). */
  comparedPairs: number;
  groups: DuplicateGroup[];
  /** Groupes ecartes du rapport par le plafond d'affichage. */
  omittedGroups: number;
  /**
   * `true` quand le scan a ete plafonne (trop de paires candidates) : le
   * rapport reste exact sur ce qu'il montre, mais il peut etre incomplet.
   */
  truncated: boolean;
  /**
   * `true` quand la categorie depasse le plafond d'entrees analysables. Aucun
   * groupe n'est alors renvoye — mieux vaut le dire que rendre un rapport
   * partiel qu'on croirait complet.
   */
  skipped: boolean;
  durationMs: number;
}

/**
 * Bornes du seuil acceptees par l'API.
 *
 * En dessous de 0,5 tout ressemble a tout : le rapport devient une liste de
 * paires au hasard, et l'operateur perd confiance en l'outil. 1 est l'egalite
 * stricte apres normalisation — utile pour ne voir que les doublons parfaits.
 */
export const DUPLICATE_THRESHOLD_MIN = 0.5;
export const DUPLICATE_THRESHOLD_MAX = 1;

/**
 * Reglages proposes par l'interface. Nommes plutot que numeriques : « 0,82 »
 * ne veut rien dire pour qui n'a pas lu l'algorithme, « Equilibre » si.
 */
export const DUPLICATE_THRESHOLD_PRESETS: ReadonlyArray<{
  value: number;
  label: string;
  hint: string;
}> = [
  { value: 0.92, label: 'Strict', hint: 'Quasi identiques uniquement' },
  { value: 0.8, label: 'Équilibré', hint: 'Fautes de frappe et abréviations' },
  { value: 0.65, label: 'Large', hint: 'Beaucoup de bruit, à relire' },
];
