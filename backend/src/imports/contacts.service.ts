import type {
  ContactChannel,
  ContactLabel,
  ImportContactMapping,
  ImportContactSuggestion,
  ImportContactTarget,
  ImportMapping,
} from '@annumica/shared';
import {
  CONTACT_CHANNELS,
  contactRequiresKeyword,
  contactUsesPniaMask,
  formatPniaNumber,
  labelsForChannel,
} from '@annumica/shared';
import { coerceValue, type CoercionLookups, type CoercionResult } from './coercion.js';
import type { FieldDefinition } from '@annumica/shared';
import { collapseWhitespace, normalizeLabel } from './text.js';

/**
 * Ciblage du panneau « Coordonnees » (`entry_contacts`) par l'import.
 *
 * Ces coordonnees ne sont PAS des champs dynamiques : table dediee, editeur
 * dedie, presentes sur toutes les categories. Elles ont donc leur propre
 * mapping, leur propre detection automatique et leurs propres regles — en
 * particulier, plusieurs colonnes peuvent viser la meme cible (« Tel 1 » et
 * « Tel 2 » sont deux numeros professionnels legitimes), ce qu'un champ
 * dynamique n'autorise jamais.
 */

const CHANNEL_LABELS: Record<ContactChannel, string> = {
  phone: 'Telephone',
  email: 'Email',
};

const LABEL_LABELS: Record<ContactLabel, string> = {
  personnel: 'personnel',
  professionnel: 'professionnel',
  autre: 'autre',
  urgent: 'urgent',
  pnia: 'PNIA',
};

/**
 * Libelle lisible d'une cible, pour les messages d'erreur.
 *
 * Le mot-cle est mentionne quand il y en a un : deux colonnes visant
 * « Telephone autre » sont indiscernables sans lui, et l'operateur doit savoir
 * laquelle des deux porte la valeur refusee.
 */
export function describeContactTarget(target: ImportContactTarget): string {
  const base = `${CHANNEL_LABELS[target.channel]} ${LABEL_LABELS[target.label]}`;
  return target.keyword ? `${base} « ${target.keyword} »` : base;
}

// --- Detection automatique -------------------------------------------------

/**
 * Jetons qui designent le canal telephone. Extraits de `CHANNEL_HINTS` pour
 * servir de source unique a `parsePhoneColumnHeader`, qui doit les consommer
 * (ils ne qualifient rien) autant que les reconnaitre.
 */
const PHONE_TOKENS = ['telephone', 'tel', 'phone', 'portable', 'mobile', 'gsm', 'fixe'];

/**
 * Indices de canal.
 *
 * Volontairement restrictif : `numero` et `num` en sont absents alors qu'ils
 * designent souvent un telephone, parce qu'ils designent tout aussi souvent
 * autre chose (un numero IMO, un matricule). Une detection qui se trompe coute
 * plus cher qu'une detection qui s'abstient : l'utilisateur voit une colonne
 * non mappee et la corrige, alors qu'un mauvais rattachement passe inapercu.
 */
const CHANNEL_HINTS: { channel: ContactChannel; tokens: string[] }[] = [
  { channel: 'phone', tokens: PHONE_TOKENS },
  { channel: 'email', tokens: ['email', 'e-mail', 'mail', 'courriel', 'mel'] },
];

const LABEL_HINTS: { label: ContactLabel; tokens: string[] }[] = [
  { label: 'professionnel', tokens: ['professionnel', 'professionnelle', 'pro', 'bureau', 'travail', 'work', 'societe', 'entreprise'] },
  { label: 'personnel', tokens: ['personnel', 'personnelle', 'perso', 'prive', 'privee', 'domicile', 'maison', 'home', 'personal'] },
  { label: 'autre', tokens: ['autre', 'other', 'secondaire'] },
];

/**
 * Qualifiants reconnus sur un en-tete de TELEPHONE.
 *
 * Surensemble de `LABEL_HINTS` : `urgent` et `pnia` sont propres au telephone
 * (`labelsForChannel`), les chercher sur un email produirait une cible que
 * `validateContactMapping` rejetterait ensuite.
 */
const PHONE_QUALIFIERS: { label: ContactLabel; tokens: string[] }[] = [
  ...LABEL_HINTS.filter((hint) => hint.label !== 'autre'),
  { label: 'urgent', tokens: ['urgent', 'urgente', 'urgence', 'urgences'] },
  { label: 'pnia', tokens: ['pnia'] },
  { label: 'autre', tokens: ['autre', 'autres', 'other', 'secondaire'] },
];

/**
 * Mots qui structurent un en-tete sans le qualifier. Sans cette liste,
 * « Ligne fixe » verrait « ligne » comme un mot-cle libre et basculerait de
 * `professionnel` vers `autre` — une regression silencieuse sur un en-tete
 * parfaitement banal.
 */
const NOISE_TOKENS = new Set([
  'ligne', 'lignes', 'numero', 'numeros', 'num', 'no', 'contact', 'contacts',
  'coordonnee', 'coordonnees',
]);

/**
 * Articles et prepositions retires en TETE d'un mot-cle, jamais en son milieu :
 * « Telephone de la prefecture » donne « prefecture », mais « Standard de la
 * prefecture » reste « Standard de la prefecture ». Charcuter l'interieur
 * trahirait l'expression exacte saisie par l'operateur.
 */
const LEADING_STOPWORDS = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'd', 'l', 'pour']);

/**
 * Le libelle par defaut quand le canal est reconnu mais pas le contexte.
 * `professionnel` plutot que `autre` : c'est ce que pose l'editeur manuel a la
 * creation d'un contact, et un annuaire metier est professionnel par nature.
 */
const DEFAULT_LABEL: ContactLabel = 'professionnel';

/** Longueur maximale d'un mot-cle, alignee sur `entry_contacts.keyword`. */
const KEYWORD_MAX = 100;

/** Decoupe un en-tete en jetons comparables (`Tel. pro` -> ['tel', 'pro']). */
function tokenize(column: string): string[] {
  return normalizeLabel(column)
    .split(/[^a-z0-9-]+/)
    .filter((token) => token !== '');
}

/**
 * Mot d'en-tete, garde sous ses DEUX formes : la forme normalisee sert a
 * comparer, la forme brute a restituer le mot-cle tel que l'operateur l'a
 * ecrit (« Astreinte », et non « astreinte »).
 */
interface HeaderWord {
  raw: string;
  key: string;
}

function splitHeaderWords(header: string): HeaderWord[] {
  return collapseWhitespace(header)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '')
    .map((raw) => ({ raw, key: normalizeLabel(raw) }));
}

/**
 * Mot sans valeur informative : un nombre nu ou une lettre isolee.
 *
 * Indispensable pour deux cas tres courants : « Tel 1 » / « Tel 2 », deux
 * numeros professionnels legitimes, et le suffixe pose par `normalizeHeaders`
 * sur un en-tete duplique (« Telephone (2) »). Sans ce filtre, tous les trois
 * deviendraient des `autre` porteurs d'un mot-cle « 1 », « 2 »…
 */
function isFiller(key: string): boolean {
  return key.length < 2 || /^\d+$/.test(key);
}

function findPhoneQualifier(key: string): ContactLabel | null {
  return PHONE_QUALIFIERS.find((qualifier) => qualifier.tokens.includes(key))?.label ?? null;
}

export interface PhoneHeaderParseResult {
  label: ContactLabel;
  /**
   * Mot-cle libre, uniquement pour `autre`. `null` quand il n'y a rien a en
   * tirer : l'appelant retombe alors sur l'en-tete complet, comme avant.
   */
  keyword: string | null;
  /** `true` quand un qualifiant explicite ou un mot-cle a ete reconnu. */
  qualified: boolean;
}

/**
 * Analyse un en-tete de colonne visant un TELEPHONE.
 *
 * Renvoie `null` si l'en-tete ne designe pas un telephone — l'appelant tente
 * alors le canal email.
 *
 * La regle, dans l'ordre ou elle s'applique :
 *
 *   1. les jetons de canal (`telephone`, `tel`, `portable`, `fixe`…) sont
 *      consommes, ils ne qualifient rien ;
 *   2. le PREMIER qualifiant connu rencontre fixe le type — `pro` ->
 *      `professionnel`, `perso` -> `personnel`, `urgent` -> `urgent`,
 *      `PNIA` -> `pnia`, `autre`/`secondaire` -> `autre`. On lit dans l'ordre
 *      de l'en-tete, celui que l'operateur a ecrit, plutot que dans un ordre
 *      de priorite interne qui ferait dependre le resultat d'un detail
 *      d'implementation ;
 *   3. ce qui reste — mots inconnus, ni bruit ni remplissage — devient un
 *      mot-cle libre, dans sa forme d'origine, et le type bascule sur `autre`.
 *      C'est le seul emplacement du modele capable de porter une expression
 *      libre (« Astreinte », « Standard prefecture ») : `entry_contacts.keyword`
 *      n'existe que pour `autre` ;
 *   4. un qualifiant explicite l'emporte sur un mot-cle libre : « Tel pro
 *      astreinte » reste `professionnel`, sans mot-cle.
 *
 * Sans qualifiant ni mot-cle, le comportement historique est conserve :
 * `professionnel`.
 */
export function parsePhoneColumnHeader(header: string): PhoneHeaderParseResult | null {
  const words = splitHeaderWords(header);
  if (!words.some((word) => PHONE_TOKENS.includes(word.key))) return null;

  let label: ContactLabel | null = null;
  const leftovers: HeaderWord[] = [];

  for (const word of words) {
    if (PHONE_TOKENS.includes(word.key)) continue;
    if (NOISE_TOKENS.has(word.key) || isFiller(word.key)) continue;

    const qualifier = findPhoneQualifier(word.key);
    if (qualifier !== null) {
      // Un second qualifiant est ignore, il ne devient pas un mot-cle : seuls
      // les mots INCONNUS peuvent en former un.
      label ??= qualifier;
      continue;
    }

    leftovers.push(word);
  }

  while (leftovers.length > 0 && LEADING_STOPWORDS.has(leftovers[0]!.key)) leftovers.shift();
  const keyword = leftovers.map((word) => word.raw).join(' ').slice(0, KEYWORD_MAX) || null;

  if (label === null) {
    return keyword === null
      ? { label: DEFAULT_LABEL, keyword: null, qualified: false }
      : { label: 'autre', keyword, qualified: true };
  }

  // Le mot-cle n'a de sens que pour `autre` ; ailleurs le type porte deja le
  // sens, et un mot-cle survivant serait ecarte plus loin de toute facon.
  return { label, keyword: label === 'autre' ? keyword : null, qualified: true };
}

function detectTarget(column: string): { target: ImportContactTarget; matched: 'channel' | 'channel+label' } | null {
  // Le telephone est examine en premier, comme le faisait l'ordre de
  // `CHANNEL_HINTS` : un en-tete portant les deux indices reste un telephone.
  const phone = parsePhoneColumnHeader(column);
  if (phone !== null) {
    const target: ImportContactTarget = { channel: 'phone', label: phone.label };
    // Propriete posee seulement quand elle vaut quelque chose : un
    // `keyword: null` systematique alourdirait le `contact_mapping` stocke.
    if (phone.keyword !== null) target.keyword = phone.keyword;
    return { target, matched: phone.qualified ? 'channel+label' : 'channel' };
  }

  const tokens = tokenize(column);
  if (tokens.length === 0) return null;

  const channel = CHANNEL_HINTS.find((hint) =>
    tokens.some((token) => hint.tokens.includes(token))
  )?.channel;
  if (channel === undefined) return null;

  const label = LABEL_HINTS.find((hint) => tokens.some((token) => hint.tokens.includes(token)))?.label;

  return {
    target: { channel, label: label ?? DEFAULT_LABEL },
    matched: label === undefined ? 'channel' : 'channel+label',
  };
}

export interface ContactSuggestionResult {
  contactMapping: ImportContactMapping;
  contactSuggestions: ImportContactSuggestion[];
}

/**
 * Propose des coordonnees pour les colonnes NON deja rattachees a un champ.
 *
 * Le mapping des champs dynamiques est prioritaire : si la categorie declare un
 * champ « Email », la colonne `Email` lui revient, et la detection de
 * coordonnees ne la reconsidere pas. C'est ce qui garantit que l'ajout de cette
 * fonctionnalite ne change aucun import qui fonctionnait deja.
 */
export function suggestContactMapping(
  columns: string[],
  fieldMapping: ImportMapping
): ContactSuggestionResult {
  const contactMapping: ImportContactMapping = {};
  const contactSuggestions: ImportContactSuggestion[] = [];

  for (const column of columns) {
    if (fieldMapping[column] !== undefined) continue;
    const detected = detectTarget(column);
    if (!detected) continue;
    contactMapping[column] = detected.target;
    contactSuggestions.push({
      column,
      target: detected.target,
      matched: detected.matched,
    });
  }

  return { contactMapping, contactSuggestions };
}

/**
 * Nettoie un mapping de coordonnees fourni par le client : colonnes inconnues,
 * cibles invalides et conflits avec le mapping des champs sont ecartes.
 *
 * Comme pour `validateMapping`, on ecarte plutot qu'on ne rejette : une colonne
 * disparue entre deux etapes de l'assistant est un cas de concurrence banal.
 */
export function validateContactMapping(
  contactMapping: ImportContactMapping | null | undefined,
  columns: string[],
  fieldMapping: ImportMapping
): ImportContactMapping {
  const columnSet = new Set(columns);
  const cleaned: ImportContactMapping = {};

  // `null` est un cas reel et non defensif : les jobs crees avant l'ajout de
  // la colonne `contact_mapping` n'en portent aucune valeur.
  for (const [column, target] of Object.entries(contactMapping ?? {})) {
    if (!columnSet.has(column)) continue;
    // Une colonne ne peut pas alimenter a la fois un champ et une coordonnee :
    // le champ gagne, c'est la cible la plus explicitement choisie.
    if (fieldMapping[column] !== undefined) continue;
    if (!target || typeof target !== 'object') continue;
    if (!(CONTACT_CHANNELS as readonly string[]).includes(target.channel)) continue;
    // Le libelle est valide POUR CE CANAL : `urgent` et `pnia` sont propres au
    // telephone, les accepter sur un email produirait une cible absurde.
    if (!(labelsForChannel(target.channel) as readonly string[]).includes(target.label)) continue;

    const next: ImportContactTarget = { channel: target.channel, label: target.label };
    // Le mot-cle ne survit que sur un TELEPHONE de type `autre` : c'est la
    // seule combinaison ou `entry_contacts.keyword` a un sens. Un reliquat
    // laisse par un changement de cible cote client est donc efface ici, et
    // non plus tard — la meme regle que celle de l'editeur manuel.
    if (next.channel === 'phone' && contactRequiresKeyword(next.label)) {
      const keyword = collapseWhitespace(String(target.keyword ?? '')).slice(0, KEYWORD_MAX);
      if (keyword !== '') next.keyword = keyword;
    }
    cleaned[column] = next;
  }

  return cleaned;
}

// --- Validation des valeurs ------------------------------------------------

/**
 * Champ synthetique servant a reutiliser `coerceValue`.
 *
 * Les coordonnees doivent suivre EXACTEMENT les memes regles que les champs
 * dynamiques de type `phone` / `email` — emails en minuscules, telephones
 * limites aux caracteres plausibles. Fabriquer un `FieldDefinition` ici plutot
 * que de dupliquer ces regles garantit qu'elles ne divergeront jamais.
 */
function syntheticField(target: ImportContactTarget): FieldDefinition {
  return {
    id: -1,
    categoryId: -1,
    name: `${target.channel}_${target.label}`,
    label: describeContactTarget(target),
    type: target.channel === 'phone' ? 'phone' : 'email',
    required: false,
    unique: false,
    placeholder: null,
    options: null,
    order: 0,
    visible: true,
    createdAt: '',
  };
}

/** Valide et normalise une coordonnee. La valeur vide n'arrive jamais ici. */
export function coerceContact(
  raw: string,
  target: ImportContactTarget,
  lookups: CoercionLookups
): CoercionResult {
  const result = coerceValue(raw, syntheticField(target), lookups);
  // Un numero PNIA importe doit porter le meme masque qu'un numero saisi :
  // sans cela l'import serait le seul chemin capable d'ecrire un PNIA non
  // conforme, que le formulaire refuserait ensuite d'enregistrer.
  if (result.ok && contactUsesPniaMask(target.label) && result.value !== '') {
    return { ...result, value: formatPniaNumber(result.value) };
  }
  return result;
}
