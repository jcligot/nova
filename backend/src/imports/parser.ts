import { parse as parseCsvSync } from 'csv-parse/sync';
import * as XLSX from 'xlsx';
import {
  IMPORT_MAX_ROWS,
  IMPORT_SIZE_LIMITS,
  type ImportFormat,
} from '@annumica/shared';
import { ImportError } from './errors.js';
import { trimWhitespace } from './text.js';

/**
 * Lecture des fichiers CSV et XLSX.
 *
 * Le parseur ne connait rien des categories ni des champs : il produit une
 * matrice de chaines de caracteres et les numeros de ligne d'origine. Toute la
 * semantique metier (mapping, coercition, unicite) vit dans les modules
 * suivants. Cette separation est ce qui rend le parseur testable sans base.
 */

/** Une ligne de donnees, avec son numero de ligne DANS LE FICHIER (en-tete = 1). */
export interface ParsedRow {
  line: number;
  cells: string[];
}

export interface ParsedFile {
  format: ImportFormat;
  /** En-tetes normalises : jamais vides, jamais dupliques. */
  columns: string[];
  rows: ParsedRow[];
  /** Separateur retenu (CSV) ou `null` (XLSX). */
  delimiter: string | null;
  /** Feuille lue (XLSX) ou `null` (CSV). */
  sheetName: string | null;
  /** Encodage retenu (CSV) ou `null` (XLSX). */
  encoding: string | null;
}

// --- Detection de format ---------------------------------------------------

const MAGIC_ZIP = [0x50, 0x4b, 0x03, 0x04];
const MAGIC_ZIP_EMPTY = [0x50, 0x4b, 0x05, 0x06];
const MAGIC_OLE2 = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const MAGIC_PDF = [0x25, 0x50, 0x44, 0x46];

function startsWith(buffer: Buffer, magic: number[]): boolean {
  if (buffer.length < magic.length) return false;
  return magic.every((byte, i) => buffer[i] === byte);
}

/**
 * Determine le format REEL a partir du contenu, jamais de l'extension seule.
 *
 * Le `Content-Type` envoye par le navigateur est purement declaratif (Windows
 * annonce d'ailleurs `application/vnd.ms-excel` pour un simple .csv) : il sert
 * uniquement a departager les cas ou les octets sont ambigus.
 */
export function detectFormat(buffer: Buffer, filename: string): ImportFormat {
  if (buffer.length === 0) {
    throw ImportError.badRequest('EMPTY_FILE', 'Le fichier est vide.');
  }

  if (startsWith(buffer, MAGIC_OLE2)) {
    throw ImportError.unsupportedMedia(
      'LEGACY_XLS',
      "Format Excel 97-2003 (.xls) non supporte. Enregistrez le fichier au format .xlsx puis reessayez."
    );
  }

  if (startsWith(buffer, MAGIC_PDF)) {
    throw ImportError.unsupportedMedia('NOT_A_SPREADSHEET', 'Un PDF ne peut pas etre importe.');
  }

  if (startsWith(buffer, MAGIC_ZIP) || startsWith(buffer, MAGIC_ZIP_EMPTY)) {
    // Un .xlsx est un conteneur ZIP. On ne valide pas plus loin ici : c'est
    // `XLSX.read` qui echouera proprement si l'archive n'est pas un classeur.
    return 'xlsx';
  }

  // Reste le cas texte. Un octet NUL dans l'entete est le marqueur le plus
  // fiable d'un binaire deguise en .csv (et la seule chose qu'un CSV UTF-8
  // legitime ne contient jamais).
  const probe = buffer.subarray(0, Math.min(buffer.length, 8192));
  if (probe.includes(0x00) && !hasUtf16Bom(buffer)) {
    throw ImportError.unsupportedMedia(
      'BINARY_CONTENT',
      "Le fichier contient des donnees binaires : ce n'est pas un CSV valide."
    );
  }

  if (/\.xlsx$/i.test(filename)) {
    throw ImportError.unsupportedMedia(
      'CORRUPT_XLSX',
      "Le fichier porte l'extension .xlsx mais n'est pas un classeur Excel valide (archive illisible)."
    );
  }

  return 'csv';
}

/** Verifie le plafond de taille propre au format. */
export function assertSizeWithinLimit(sizeBytes: number, format: ImportFormat): void {
  const limit = IMPORT_SIZE_LIMITS[format];
  if (sizeBytes > limit) {
    const mb = Math.round(limit / (1024 * 1024));
    throw ImportError.tooLarge(
      'FILE_TOO_LARGE',
      `Fichier trop volumineux : la limite est de ${mb} Mo pour un ${format.toUpperCase()}.`
    );
  }
}

// --- Encodage CSV ----------------------------------------------------------

const REPLACEMENT_CHAR = String.fromCharCode(0xfffd);

function hasUtf16Bom(buffer: Buffer): boolean {
  return (
    (buffer[0] === 0xff && buffer[1] === 0xfe) || (buffer[0] === 0xfe && buffer[1] === 0xff)
  );
}

/**
 * Decode un CSV en texte.
 *
 * Ordre de decision :
 *  1. BOM explicite (UTF-8, UTF-16 LE/BE) — sans ambiguite ;
 *  2. UTF-8, qui est le cas nominal impose par le cahier des charges ;
 *  3. repli windows-1252 si le decodage UTF-8 a produit des caracteres de
 *     remplacement. Ce repli n'est pas du zele : « Enregistrer sous > CSV »
 *     depuis Excel FR produit encore du CP1252 par defaut, et sans lui tous
 *     les accents du fichier arrivent casses en base.
 */
export function decodeCsv(buffer: Buffer): { text: string; encoding: string } {
  if (buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return { text: buffer.subarray(3).toString('utf8'), encoding: 'utf-8' };
  }
  if (buffer[0] === 0xff && buffer[1] === 0xfe) {
    return { text: buffer.subarray(2).toString('utf16le'), encoding: 'utf-16le' };
  }
  if (buffer[0] === 0xfe && buffer[1] === 0xff) {
    const swapped = Buffer.from(buffer.subarray(2));
    swapped.swap16();
    return { text: swapped.toString('utf16le'), encoding: 'utf-16be' };
  }

  const utf8 = buffer.toString('utf8');
  if (!utf8.includes(REPLACEMENT_CHAR)) {
    return { text: utf8, encoding: 'utf-8' };
  }
  return {
    text: new TextDecoder('windows-1252').decode(buffer),
    encoding: 'windows-1252',
  };
}

// --- Detection de separateur ----------------------------------------------

const CSV_DELIMITER_CANDIDATES = [',', ';', '\t'] as const;

/**
 * Choisit le separateur en comptant les occurrences HORS GUILLEMETS sur les
 * premieres lignes. Compter sur l'en-tete seul suffit d'ordinaire, mais un
 * en-tete d'une seule colonne ne departage rien — d'ou l'echantillon.
 */
export function detectDelimiter(sample: string): string {
  const counts = new Map<string, number>(CSV_DELIMITER_CANDIDATES.map((d) => [d, 0]));
  let inQuotes = false;
  let lines = 0;

  for (let i = 0; i < sample.length && lines < 5; i += 1) {
    const char = sample[i]!;
    if (char === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (inQuotes) continue;
    if (char === '\n') {
      lines += 1;
      continue;
    }
    const current = counts.get(char);
    if (current !== undefined) counts.set(char, current + 1);
  }

  let best = ',';
  let bestCount = 0;
  for (const candidate of CSV_DELIMITER_CANDIDATES) {
    const count = counts.get(candidate) ?? 0;
    if (count > bestCount) {
      best = candidate;
      bestCount = count;
    }
  }
  return best;
}

// --- Normalisation des en-tetes -------------------------------------------

/**
 * Rend les en-tetes utilisables comme cles de mapping : jamais vides, jamais
 * dupliques. Une colonne sans titre devient `Colonne 3` (rang dans le
 * fichier), un doublon `Email` devient `Email (2)`.
 */
export function normalizeHeaders(raw: string[]): string[] {
  const seen = new Map<string, number>();
  return raw.map((header, index) => {
    const base = trimWhitespace(header) || `Colonne ${index + 1}`;
    const occurrences = seen.get(base) ?? 0;
    seen.set(base, occurrences + 1);
    return occurrences === 0 ? base : `${base} (${occurrences + 1})`;
  });
}

function isBlankRow(cells: string[]): boolean {
  return cells.every((cell) => trimWhitespace(cell) === '');
}

/** Aligne une ligne sur le nombre de colonnes de l'en-tete. */
function padRow(cells: string[], width: number): string[] {
  if (cells.length === width) return cells;
  if (cells.length > width) return cells.slice(0, width);
  return [...cells, ...Array<string>(width - cells.length).fill('')];
}

function assertRowCount(count: number): void {
  if (count > IMPORT_MAX_ROWS) {
    throw ImportError.tooLarge(
      'TOO_MANY_ROWS',
      `Le fichier contient ${count} lignes, au-dela du plafond de ${IMPORT_MAX_ROWS}.`
    );
  }
}

// --- CSV -------------------------------------------------------------------

function parseCsv(buffer: Buffer): ParsedFile {
  const { text, encoding } = decodeCsv(buffer);
  const delimiter = detectDelimiter(text.slice(0, 65536));

  let records: { record: string[]; info: { lines: number } }[];
  try {
    records = parseCsvSync(text, {
      delimiter,
      bom: false,
      // `relax_*` : un export metier reel contient des guillemets mal fermes et
      // des lignes plus courtes que l'en-tete. On prefere importer ces lignes
      // et signaler les erreurs champ par champ plutot que refuser le fichier.
      relax_quotes: true,
      relax_column_count: true,
      skip_empty_lines: true,
      trim: false,
      info: true,
    }) as { record: string[]; info: { lines: number } }[];
  } catch (err) {
    throw ImportError.badRequest(
      'CSV_PARSE_FAILED',
      `CSV illisible : ${err instanceof Error ? err.message : 'erreur inconnue'}`
    );
  }

  if (records.length === 0) {
    throw ImportError.badRequest('EMPTY_FILE', 'Le fichier ne contient aucune ligne.');
  }

  const columns = normalizeHeaders(records[0]!.record);
  const rows: ParsedRow[] = [];
  for (let i = 1; i < records.length; i += 1) {
    const { record, info } = records[i]!;
    if (isBlankRow(record)) continue;
    rows.push({ line: info.lines, cells: padRow(record, columns.length) });
  }
  assertRowCount(rows.length);

  return { format: 'csv', columns, rows, delimiter, sheetName: null, encoding };
}

// --- XLSX ------------------------------------------------------------------

function formatDateCell(date: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  const ymd = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const hasTime =
    date.getHours() !== 0 || date.getMinutes() !== 0 || date.getSeconds() !== 0;
  return hasTime
    ? `${ymd}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
    : ymd;
}

function cellToString(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return formatDateCell(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  return String(value);
}

function parseXlsx(buffer: Buffer): ParsedFile {
  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(buffer, {
      type: 'buffer',
      // `sheets: 0` ne materialise QUE la premiere feuille. Sur un classeur a
      // vingt onglets, c'est la difference entre quelques Mio et plusieurs
      // centaines — c'est la garde principale contre le depassement memoire.
      sheets: 0,
      dense: true,
      cellDates: true,
      cellFormula: false,
      cellHTML: false,
      cellStyles: false,
      cellNF: false,
      sheetStubs: false,
    });
  } catch (err) {
    throw ImportError.badRequest(
      'XLSX_PARSE_FAILED',
      `Classeur Excel illisible ou corrompu : ${err instanceof Error ? err.message : 'erreur inconnue'}`
    );
  }

  const sheetName = workbook.SheetNames[0];
  const sheet = sheetName ? workbook.Sheets[sheetName] : undefined;
  if (!sheetName || !sheet) {
    throw ImportError.badRequest('EMPTY_WORKBOOK', 'Le classeur ne contient aucune feuille.');
  }

  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    // `blankrows: true` conserve les lignes vides : c'est ce qui garantit que
    // l'index du tableau reste egal au numero de ligne Excel affiche a
    // l'utilisateur. Les lignes vides sont filtrees juste apres.
    blankrows: true,
    raw: true,
    defval: '',
  });

  if (matrix.length === 0) {
    throw ImportError.badRequest(
      'EMPTY_SHEET',
      `La feuille « ${sheetName} » est vide.`
    );
  }

  const columns = normalizeHeaders((matrix[0] ?? []).map(cellToString));
  const rows: ParsedRow[] = [];
  for (let i = 1; i < matrix.length; i += 1) {
    const cells = (matrix[i] ?? []).map(cellToString);
    if (isBlankRow(cells)) continue;
    rows.push({ line: i + 1, cells: padRow(cells, columns.length) });
  }
  assertRowCount(rows.length);

  return { format: 'xlsx', columns, rows, delimiter: null, sheetName, encoding: null };
}

// --- Point d'entree --------------------------------------------------------

export function parseImportFile(buffer: Buffer, format: ImportFormat): ParsedFile {
  const parsed = format === 'xlsx' ? parseXlsx(buffer) : parseCsv(buffer);
  if (parsed.columns.length === 0) {
    throw ImportError.badRequest('NO_COLUMNS', "Aucune colonne detectee dans l'en-tete.");
  }
  return parsed;
}
