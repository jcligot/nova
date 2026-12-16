import type {
  DuplicateComparedField,
  DuplicateEntrySummary,
  DuplicateFieldMatch,
  DuplicateGroup,
  DuplicatePair,
} from '@annumica/shared';
import {
  isExactOnlyType,
  normalizeForCompare,
  phoneKey,
  tokenize,
  valueSimilarity,
} from './similarity.js';

/**
 * Detection de quasi-doublons dans une categorie.
 *
 * Fonction pure : elle recoit les entrees deja chargees et ne touche ni la base
 * ni la configuration. Tout le comportement est donc reproductible depuis un
 * test, ce qui est indispensable pour un algorithme de scoring — la seule facon
 * de discuter d'un seuil est de pouvoir montrer ce qu'il retient.
 *
 * ## Pourquoi pas une comparaison de toutes les paires
 *
 * n(n-1)/2 paires, c'est 50 millions de comparaisons pour 10 000 entrees : ni
 * la requete HTTP ni le replica n'y survivent. On passe donc par un *blocking*
 * (index inverse mot -> entrees) qui ne propose a la notation que les paires
 * partageant au moins un mot, un prefixe, un suffixe ou une coordonnee. Le
 * compromis est assume : deux entrees dont AUCUN mot ne se rapproche ne seront
 * jamais comparees. En pratique un doublon partage toujours quelque chose —
 * c'est ce qui en fait un doublon.
 *
 * ## Comment un score est construit
 *
 * Chaque champ compte pour un poids : `UNIQUE_FIELD_WEIGHT` s'il est marque
 * `unique` (il porte alors l'identite metier declaree par l'administrateur),
 * `FIELD_WEIGHT` sinon. Le score d'une paire est la moyenne ponderee des
 * similarites champ par champ, calculee **sur les seuls champs renseignes des
 * deux cotes** : un champ vide d'un cote n'est pas une preuve de difference,
 * c'est une absence d'information.
 *
 * Cette moyenne est ensuite multipliee par une *confiance* proportionnelle au
 * poids reellement compare. Sans elle, deux entrees n'ayant en commun qu'une
 * ville identique obtiendraient 1,0 — un score parfait fonde sur un seul champ
 * peu discriminant. Avec elle, il faut au moins `MIN_EVIDENCE_WEIGHT` de poids
 * compare pour qu'une paire puisse atteindre son score plein.
 */

/** Poids d'un champ marque `unique` : c'est l'identite declaree de l'entree. */
const UNIQUE_FIELD_WEIGHT = 3;

/** Poids d'un champ ordinaire. */
const FIELD_WEIGHT = 1;

/**
 * Poids du panneau Coordonnees, compte une fois pour l'ensemble des telephones
 * et adresses. Une coordonnee partagee est un signal fort (deux fiches qui
 * sonnent le meme poste sont tres probablement la meme entite), mais elle ne
 * doit pas peser plus que le nom de l'entree.
 */
const CONTACT_WEIGHT = 1.5;

/**
 * Poids compare minimal pour qu'une paire atteigne son score plein. Fixe a la
 * valeur de deux champs ordinaires : un seul champ banal en commun ne pourra
 * jamais faire un doublon a plus de 50 %, alors qu'un champ `unique` (poids 3)
 * suffit a lui seul.
 */
const MIN_EVIDENCE_WEIGHT = 2;

/** En dessous de cette taille, un bloc est toujours exploite. */
const MIN_BLOCK_SIZE_CAP = 40;

/**
 * Part du corpus au-dela de laquelle un mot est juge trop commun pour
 * discriminer (« sarl », « france », le nom de la ville du siege). Il est
 * ignore par le blocking : les paires qu'il aurait proposees sont de toute
 * facon rattrapees par un mot plus rare des memes entrees.
 */
const MAX_BLOCK_RATIO = 0.1;

/** Longueur minimale d'un mot pour produire des blocs prefixe / suffixe. */
const AFFIX_MIN_TOKEN_LENGTH = 5;
const AFFIX_LENGTH = 4;

export interface ScanField {
  id: number;
  label: string;
  type: string;
  unique: boolean;
}

export interface ScanOptions {
  /** Score minimal pour qu'une paire soit retenue. */
  threshold: number;
  /** Plafond de paires notees ; au-dela le rapport est marque `truncated`. */
  maxPairs: number;
  /** Nombre de groupes renvoyes, les mieux notes d'abord. */
  maxGroups: number;
}

export interface DuplicateScanOutcome {
  comparedFields: DuplicateComparedField[];
  comparedPairs: number;
  groups: DuplicateGroup[];
  omittedGroups: number;
  truncated: boolean;
}

interface WeightedField {
  field: ScanField;
  weight: number;
}

interface PreparedEntry {
  entry: DuplicateEntrySummary;
  /** fieldId -> valeur normalisee, uniquement les non vides. */
  normalized: Map<number, string>;
  /** cle normalisee -> valeur brute, pour les coordonnees. */
  contactKeys: Map<string, string>;
  blockKeys: string[];
}

/** Trois decimales : assez pour trier, assez stable pour un test. */
function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * Cle de comparaison d'une coordonnee. Un numero se compare sur ses chiffres
 * (voir `phoneKey`), une adresse en minuscules. Le canal fait partie de la cle :
 * rien ne garantit qu'un operateur n'a pas saisi un numero dans un champ email.
 */
function contactKey(channel: string, value: string): string {
  return channel === 'phone' ? `phone:${phoneKey(value)}` : `email:${value.trim().toLowerCase()}`;
}

function prepare(entry: DuplicateEntrySummary, fields: readonly WeightedField[]): PreparedEntry {
  const normalized = new Map<number, string>();
  const blockKeys = new Set<string>();

  const addTokens = (text: string): void => {
    for (const token of tokenize(text)) {
      blockKeys.add(`t:${token}`);
      if (token.length >= AFFIX_MIN_TOKEN_LENGTH) {
        // Prefixe ET suffixe : le prefixe seul manquerait une faute sur les
        // premieres lettres, le suffixe seul une faute sur les dernieres. Les
        // deux ensemble ne laissent passer que les mots deformes aux deux bouts.
        blockKeys.add(`p:${token.slice(0, AFFIX_LENGTH)}`);
        blockKeys.add(`s:${token.slice(-AFFIX_LENGTH)}`);
      }
    }
  };

  for (const { field } of fields) {
    const value = normalizeForCompare(field.type, entry.values[field.id]);
    if (value === '') continue;
    normalized.set(field.id, value);
    addTokens(value);
  }

  const contactKeys = new Map<string, string>();
  for (const contact of entry.contacts) {
    const raw = contact.value?.trim() ?? '';
    if (raw === '') continue;
    const key = contactKey(contact.channel, raw);
    if (!contactKeys.has(key)) contactKeys.set(key, raw);
    // Une coordonnee identique est a elle seule une raison de comparer deux
    // entrees, meme quand aucun mot de leurs champs ne se rapproche.
    blockKeys.add(`c:${key}`);
  }

  return { entry, normalized, contactKeys, blockKeys: [...blockKeys] };
}

interface PairScore {
  score: number;
  fields: DuplicateFieldMatch[];
  sharedContacts: string[];
}

function scorePair(
  left: PreparedEntry,
  right: PreparedEntry,
  fields: readonly WeightedField[]
): PairScore {
  const matches: DuplicateFieldMatch[] = [];
  let matched = 0;
  let basis = 0;

  for (const { field, weight } of fields) {
    const a = left.normalized.get(field.id);
    const b = right.normalized.get(field.id);
    if (a === undefined || b === undefined) continue;

    const similarity = valueSimilarity(field.type, a, b);
    matched += weight * similarity;
    basis += weight;
    matches.push({
      fieldId: field.id,
      score: round(similarity),
      left: left.entry.values[field.id] ?? '',
      right: right.entry.values[field.id] ?? '',
    });
  }

  const sharedContacts: string[] = [];
  // Les coordonnees ne comptent que si les DEUX entrees en ont : sinon
  // l'absence d'un cote ferait baisser le score d'une fiche simplement moins
  // renseignee que l'autre.
  if (left.contactKeys.size > 0 && right.contactKeys.size > 0) {
    for (const [key, raw] of left.contactKeys) {
      if (right.contactKeys.has(key)) sharedContacts.push(raw);
    }
    matched += sharedContacts.length > 0 ? CONTACT_WEIGHT : 0;
    basis += CONTACT_WEIGHT;
  }

  matches.sort((a, b) => b.score - a.score || a.fieldId - b.fieldId);
  if (basis === 0) return { score: 0, fields: matches, sharedContacts };

  const confidence = Math.min(1, basis / MIN_EVIDENCE_WEIGHT);
  return { score: round((matched / basis) * confidence), fields: matches, sharedContacts };
}

/**
 * Union-find sur les indices d'entrees. Sert a rassembler en un seul groupe les
 * entrees reliees par une chaine de paires retenues, sans jamais pretendre que
 * la ressemblance est transitive : `pairs` garde le detail de ce qui a
 * effectivement ete rapproche.
 */
class DisjointSet {
  private readonly parent: number[];

  constructor(size: number) {
    this.parent = Array.from({ length: size }, (_, i) => i);
  }

  find(node: number): number {
    let root = node;
    while (this.parent[root] !== root) root = this.parent[root]!;
    // Compression de chemin : une categorie ou beaucoup d'entrees se
    // ressemblent deux a deux produit des chaines longues.
    let current = node;
    while (this.parent[current] !== root) {
      const next = this.parent[current]!;
      this.parent[current] = root;
      current = next;
    }
    return root;
  }

  union(a: number, b: number): void {
    const rootA = this.find(a);
    const rootB = this.find(b);
    if (rootA !== rootB) this.parent[rootB] = rootA;
  }
}

/** Paires candidates issues du blocking, encodees `i * n + j` avec i < j. */
function candidatePairs(
  prepared: readonly PreparedEntry[],
  maxPairs: number
): { pairs: number[]; truncated: boolean } {
  const total = prepared.length;
  const blocks = new Map<string, number[]>();
  for (let i = 0; i < total; i += 1) {
    for (const key of prepared[i]!.blockKeys) {
      const bucket = blocks.get(key);
      if (bucket) bucket.push(i);
      else blocks.set(key, [i]);
    }
  }

  const blockSizeCap = Math.max(MIN_BLOCK_SIZE_CAP, Math.ceil(total * MAX_BLOCK_RATIO));
  const seen = new Set<number>();
  let truncated = false;

  for (const bucket of blocks.values()) {
    if (bucket.length < 2 || bucket.length > blockSizeCap) continue;
    for (let a = 0; a < bucket.length - 1 && !truncated; a += 1) {
      for (let b = a + 1; b < bucket.length; b += 1) {
        seen.add(bucket[a]! * total + bucket[b]!);
        if (seen.size >= maxPairs) {
          truncated = true;
          break;
        }
      }
    }
    if (truncated) break;
  }

  return { pairs: [...seen], truncated };
}

/**
 * Poids de chaque champ comparable.
 *
 * L'appelant est responsable d'ecarter les champs masques, par coherence avec
 * l'export : ce qui ne s'affiche pas ne fait pas partie de l'identite visible
 * d'une entree, et fonder un doublon sur une donnee que personne ne voit
 * rendrait le rapport inexplicable.
 */
export function weighFields(fields: readonly ScanField[]): WeightedField[] {
  return fields.map((field) => ({
    field,
    weight: field.unique ? UNIQUE_FIELD_WEIGHT : FIELD_WEIGHT,
  }));
}

export function describeComparedFields(
  weighted: readonly WeightedField[]
): DuplicateComparedField[] {
  return weighted.map(({ field, weight }) => ({
    fieldId: field.id,
    label: field.label,
    weight,
    exactOnly: isExactOnlyType(field.type),
  }));
}

export function findDuplicateGroups(
  fields: readonly ScanField[],
  entries: readonly DuplicateEntrySummary[],
  options: ScanOptions
): DuplicateScanOutcome {
  const weighted = weighFields(fields);
  const comparedFields = describeComparedFields(weighted);

  if (entries.length < 2 || weighted.length === 0) {
    return { comparedFields, comparedPairs: 0, groups: [], omittedGroups: 0, truncated: false };
  }

  const prepared = entries.map((entry) => prepare(entry, weighted));
  const { pairs, truncated } = candidatePairs(prepared, options.maxPairs);

  const union = new DisjointSet(prepared.length);
  /** Paires retenues, indexees par l'indice de leur membre de gauche. */
  const retained: { leftIndex: number; pair: DuplicatePair }[] = [];

  for (const encoded of pairs) {
    const leftIndex = Math.floor(encoded / prepared.length);
    const rightIndex = encoded % prepared.length;
    const left = prepared[leftIndex]!;
    const right = prepared[rightIndex]!;

    const result = scorePair(left, right, weighted);
    if (result.score < options.threshold) continue;

    retained.push({
      leftIndex,
      pair: {
        left: left.entry.id,
        right: right.entry.id,
        score: result.score,
        fields: result.fields,
        sharedContacts: result.sharedContacts,
      },
    });
    union.union(leftIndex, rightIndex);
  }

  // Les paires d'abord, les membres ensuite : une entree qui n'apparait dans
  // aucune paire retenue forme une composante d'un seul element, qui n'a rien
  // a faire dans un rapport de doublons.
  const pairsByRoot = new Map<number, DuplicatePair[]>();
  for (const { leftIndex, pair } of retained) {
    const root = union.find(leftIndex);
    const bucket = pairsByRoot.get(root);
    if (bucket) bucket.push(pair);
    else pairsByRoot.set(root, [pair]);
  }

  const membersByRoot = new Map<number, DuplicateEntrySummary[]>();
  for (let i = 0; i < prepared.length; i += 1) {
    const root = union.find(i);
    if (!pairsByRoot.has(root)) continue;
    const bucket = membersByRoot.get(root);
    if (bucket) bucket.push(prepared[i]!.entry);
    else membersByRoot.set(root, [prepared[i]!.entry]);
  }

  const groups: DuplicateGroup[] = [];
  for (const [root, groupPairs] of pairsByRoot) {
    const members = (membersByRoot.get(root) ?? []).slice().sort((a, b) => a.id - b.id);
    groupPairs.sort((a, b) => b.score - a.score || a.left - b.left || a.right - b.right);
    groups.push({
      id: members.map((entry) => entry.id).join('-'),
      score: groupPairs[0]!.score,
      entries: members,
      pairs: groupPairs,
    });
  }

  // Les mieux notes d'abord, puis les plus gros : c'est l'ordre dans lequel un
  // operateur veut traiter sa file de nettoyage.
  groups.sort(
    (a, b) =>
      b.score - a.score ||
      b.entries.length - a.entries.length ||
      a.entries[0]!.id - b.entries[0]!.id
  );

  const shown = groups.slice(0, options.maxGroups);
  return {
    comparedFields,
    comparedPairs: pairs.length,
    groups: shown,
    omittedGroups: groups.length - shown.length,
    truncated,
  };
}
