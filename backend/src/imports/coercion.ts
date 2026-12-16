import type { FieldDefinition } from '@annumica/shared';
import { collapseWhitespace, normalizeLabel, trimWhitespace, truncate } from './text.js';

/**
 * Conversion d'une cellule brute vers la representation canonique attendue par
 * `entry_values.value`.
 *
 * Point de vigilance : Annumica stocke TOUTES les valeurs en `text`, quel que
 * soit le type declare du champ. La forme canonique doit donc etre exactement
 * celle que produit le formulaire de saisie (`components/dynamic-field.tsx`),
 * sinon une entree importee et une entree saisie a la main ne se filtrent, ne
 * se trient et ne s'affichent pas pareil :
 *
 *   boolean      'true' | 'false'
 *   date         'YYYY-MM-DD'          (valeur d'un <input type="date">)
 *   multiselect  '["A","B"]'           (JSON.stringify d'un tableau)
 *   pavillon     'FR|France'           ("CODE|NOM")
 *   number       notation JS canonique
 */

export type CoercionResult = { ok: true; value: string } | { ok: false; error: string };

const ok = (value: string): CoercionResult => ({ ok: true, value });
const fail = (error: string): CoercionResult => ({ ok: false, error });

/** Longueur max d'une valeur reprise dans un message d'erreur. */
const ERROR_VALUE_MAX = 80;

// --- Pays ------------------------------------------------------------------

export interface CountryRef {
  code: string;
  name: string;
}

/**
 * Resolution d'un pavillon depuis un code ISO (`FR`), un nom (`France`), ou la
 * forme deja canonique (`FR|France`). Construit une seule fois par import.
 */
export class CountryLookup {
  private readonly byCode = new Map<string, CountryRef>();
  private readonly byName = new Map<string, CountryRef>();

  constructor(countries: CountryRef[]) {
    for (const country of countries) {
      this.byCode.set(country.code.toUpperCase(), country);
      this.byName.set(normalizeLabel(country.name), country);
    }
  }

  find(raw: string): CountryRef | null {
    const candidate = raw.includes('|') ? raw.split('|')[0]! : raw;
    const trimmed = trimWhitespace(candidate);
    return (
      this.byCode.get(trimmed.toUpperCase()) ?? this.byName.get(normalizeLabel(trimmed)) ?? null
    );
  }

  get size(): number {
    return this.byCode.size;
  }
}

// --- Nombres ---------------------------------------------------------------

/**
 * Interprete un nombre ecrit a la francaise comme a l'anglaise.
 *
 * Regle de desambiguisation : quand les deux separateurs sont presents, le
 * DERNIER rencontre est le separateur decimal (`1.234,56` -> 1234.56,
 * `1,234.56` -> 1234.56). Quand seule la virgule est presente, elle est traitee
 * comme separateur decimal — choix assume pour un outil francophone, qui rend
 * `1,234` egal a 1.234 et non a 1234.
 */
export function parseNumber(raw: string): number | null {
  const cleaned = raw.replace(/[\s\u00a0\u202f]/g, '').replace(/^\+/, '');
  if (!/^-?[\d.,]*\d$/.test(cleaned)) return null;

  const sign = cleaned.startsWith('-') ? '-' : '';
  const body = sign ? cleaned.slice(1) : cleaned;

  const lastComma = body.lastIndexOf(',');
  const lastDot = body.lastIndexOf('.');

  /**
   * Un separateur de milliers n'est accepte que s'il groupe REELLEMENT par
   * trois (`1.234.567`). Sans cette verification, `1..2` serait silencieusement
   * lu comme 12 : une saisie manifestement fautive deviendrait une donnee
   * plausible, le pire des resultats pour un import.
   */
  const groupsValid = (integer: string, separator: string): boolean =>
    new RegExp(`^\\d{1,3}(?:\\${separator}\\d{3})+$`).test(integer);

  const split = (integer: string, fraction: string, separator: string | null): number | null => {
    if (fraction !== '' && !/^\d+$/.test(fraction)) return null;
    let digits: string;
    if (separator === null || !integer.includes(separator)) {
      if (!/^\d*$/.test(integer)) return null;
      digits = integer;
    } else {
      if (!groupsValid(integer, separator)) return null;
      digits = integer.split(separator).join('');
    }
    const value = Number(`${sign}${digits || '0'}${fraction ? `.${fraction}` : ''}`);
    return Number.isFinite(value) ? value : null;
  };

  // Les deux separateurs : le DERNIER rencontre est le separateur decimal.
  if (lastComma >= 0 && lastDot >= 0) {
    const decimalIndex = Math.max(lastComma, lastDot);
    const thousandSep = lastComma > lastDot ? '.' : ',';
    return split(body.slice(0, decimalIndex), body.slice(decimalIndex + 1), thousandSep);
  }

  const separator = lastComma >= 0 ? ',' : lastDot >= 0 ? '.' : null;
  if (separator === null) return split(body, '', null);

  const occurrences = body.split(separator).length - 1;
  if (occurrences === 1) {
    // Une seule occurrence : lue comme separateur decimal.
    return split(body.slice(0, lastComma >= 0 ? lastComma : lastDot), body.slice((lastComma >= 0 ? lastComma : lastDot) + 1), null);
  }
  // Plusieurs occurrences : ce ne peut etre qu'un groupement de milliers.
  return split(body, '', separator);
}

// --- Dates -----------------------------------------------------------------

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2})?)?/;
const DMY_DATE = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/;
const DMY_SHORT_YEAR = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2})$/;
const YMD_SLASH = /^(\d{4})[/.](\d{1,2})[/.](\d{1,2})$/;
const EXCEL_SERIAL = /^\d{1,5}(?:[.,]\d+)?$/;

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** Verifie que le triplet designe une date reelle (rejette le 31/02). */
function buildDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

/**
 * Convertit un numero de serie Excel. L'epoque est le 30/12/1899 et non le
 * 01/01/1900 : Excel considere a tort 1900 comme bissextile, decalage que
 * cette epoque compense pour toutes les dates posterieures au 01/03/1900.
 */
export function excelSerialToDate(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 1 || serial > 2_958_465) return null;
  const ms = Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000;
  const date = new Date(ms);
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

/** Normalise une date vers `YYYY-MM-DD`, ou `null` si non interpretable. */
export function parseDate(raw: string): string | null {
  const value = trimWhitespace(raw);

  const iso = ISO_DATE.exec(value);
  if (iso) return buildDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  const ymd = YMD_SLASH.exec(value);
  if (ymd) return buildDate(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]));

  const dmy = DMY_DATE.exec(value);
  if (dmy) return buildDate(Number(dmy[3]), Number(dmy[2]), Number(dmy[1]));

  const short = DMY_SHORT_YEAR.exec(value);
  if (short) {
    // Pivot a 70, la convention POSIX : 00-69 -> 2000-2069, 70-99 -> 1970-1999.
    const yy = Number(short[3]);
    const year = yy < 70 ? 2000 + yy : 1900 + yy;
    return buildDate(year, Number(short[2]), Number(short[1]));
  }

  if (EXCEL_SERIAL.test(value)) {
    const serial = parseNumber(value);
    if (serial !== null) return excelSerialToDate(serial);
  }

  return null;
}

// --- Booleens --------------------------------------------------------------

const TRUE_TOKENS = new Set(['true', 'vrai', 'oui', 'yes', 'y', 'o', '1', 'x', 'on']);
const FALSE_TOKENS = new Set(['false', 'faux', 'non', 'no', 'n', '0', 'off', '']);

/** `null` si le jeton n'est ni vrai ni faux. */
export function parseBoolean(raw: string): boolean | null {
  const token = normalizeLabel(raw);
  if (TRUE_TOKENS.has(token)) return true;
  if (FALSE_TOKENS.has(token)) return false;
  return null;
}

// --- Autres types ----------------------------------------------------------

// Volontairement pragmatique et non exhaustive au sens RFC 5322 : une adresse
// est validee par l'usage, pas par une grammaire. Le quantifieur est borne
// pour rester lineaire (pas de backtracking exponentiel sur une saisie hostile).
const EMAIL = /^[^\s@,;<>()[\]\\]{1,64}@[^\s@,;<>()[\]\\.]{1,63}(?:\.[^\s@,;<>()[\]\\.]{1,63}){1,8}$/;

const PHONE_ALLOWED = /^[\d+.() /-]+$/;

/** Rapproche une valeur des options d'un champ select, accents/casse ignores. */
function matchOption(raw: string, options: string[]): string | null {
  const key = normalizeLabel(raw);
  return options.find((option) => normalizeLabel(option) === key) ?? null;
}

function optionsHint(options: string[]): string {
  const preview = options.slice(0, 8).join(', ');
  return options.length > 8 ? `${preview}, ...` : preview;
}

export interface CoercionLookups {
  countries: CountryLookup;
}

/**
 * Convertit `raw` (deja non vide, deja trimme) selon le type de `field`.
 *
 * L'absence de valeur n'est PAS traitee ici : le caractere obligatoire est
 * gere en amont par le schema Zod, qui seul connait le contexte de la ligne.
 */
export function coerceValue(
  raw: string,
  field: FieldDefinition,
  lookups: CoercionLookups
): CoercionResult {
  const shown = truncate(raw, ERROR_VALUE_MAX);

  switch (field.type) {
    case 'number': {
      const parsed = parseNumber(raw);
      return parsed === null ? fail(`Nombre invalide : « ${shown} »`) : ok(String(parsed));
    }

    case 'date': {
      const parsed = parseDate(raw);
      return parsed === null
        ? fail(`Date invalide : « ${shown} » (formats acceptes : JJ/MM/AAAA, AAAA-MM-JJ)`)
        : ok(parsed);
    }

    case 'boolean': {
      const parsed = parseBoolean(raw);
      return parsed === null
        ? fail(`Booleen invalide : « ${shown} » (attendu : oui/non, true/false, 1/0)`)
        : ok(String(parsed));
    }

    case 'email': {
      const value = trimWhitespace(raw).toLowerCase();
      return EMAIL.test(value) ? ok(value) : fail(`Format d'email invalide : « ${shown} »`);
    }

    case 'url': {
      const value = trimWhitespace(raw);
      // Un tableur contient tres souvent `www.exemple.fr` sans schema : on le
      // complete plutot que de rejeter une donnee parfaitement exploitable.
      const candidate = /^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`;
      try {
        const url = new URL(candidate);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') {
          return fail(`URL invalide : seuls http et https sont acceptes (« ${shown} »)`);
        }
        return ok(url.toString());
      } catch {
        return fail(`URL invalide : « ${shown} »`);
      }
    }

    case 'phone': {
      const value = collapseWhitespace(raw);
      const digits = value.replace(/\D/g, '');
      if (!PHONE_ALLOWED.test(value) || digits.length < 6) {
        return fail(`Numero de telephone invalide : « ${shown} »`);
      }
      return ok(value);
    }

    case 'select': {
      const options = field.options ?? [];
      if (options.length === 0) {
        return fail(`Le champ « ${field.label} » n'a aucune option configuree`);
      }
      const matched = matchOption(raw, options);
      return matched === null
        ? fail(`Valeur hors liste : « ${shown} » (attendu : ${optionsHint(options)})`)
        : ok(matched);
    }

    case 'multiselect': {
      const options = field.options ?? [];
      if (options.length === 0) {
        return fail(`Le champ « ${field.label} » n'a aucune option configuree`);
      }
      // `;` prioritaire sur `,` : une option peut legitimement contenir une
      // virgule (« Marseille, 13 »), beaucoup plus rarement un point-virgule.
      const separator = raw.includes(';') ? ';' : ',';
      const tokens = raw
        .split(separator)
        .map((token) => trimWhitespace(token))
        .filter((token) => token !== '');
      if (tokens.length === 0) return ok('[]');

      const matched: string[] = [];
      for (const token of tokens) {
        const option = matchOption(token, options);
        if (option === null) {
          return fail(
            `Valeur hors liste : « ${truncate(token, ERROR_VALUE_MAX)} » (attendu : ${optionsHint(options)})`
          );
        }
        if (!matched.includes(option)) matched.push(option);
      }
      return ok(JSON.stringify(matched));
    }

    case 'pavillon': {
      const country = lookups.countries.find(raw);
      return country === null
        ? fail(`Pays inconnu : « ${shown} » (attendu : un code ISO ou un nom de pays)`)
        : ok(`${country.code}|${country.name}`);
    }

    case 'text':
    case 'textarea':
    default:
      return ok(trimWhitespace(raw));
  }
}
