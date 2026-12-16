import { createHash, randomUUID } from 'node:crypto';
import {
  IMPORT_PREVIEW_ROWS,
  type ImportContactMapping,
  type ImportPreviewRequest,
  type ImportPreviewResponse,
  type ImportPreviewRow,
  type ImportRowError,
  type ImportUploadResponse,
} from '@annumica/shared';
import { logger } from '../lib/logger.js';
import { CountryLookup } from './coercion.js';
import { suggestContactMapping, validateContactMapping } from './contacts.service.js';
import { ImportError } from './errors.js';
import { suggestMapping, validateMapping } from './mapping.service.js';
import { assertSizeWithinLimit, detectFormat, parseImportFile } from './parser.js';
import {
  getImportFile,
  insertImportFile,
  loadCategoryFields,
  loadCountries,
  loadExistingUniqueValues,
} from './repository.js';
import { scanBuffer } from './scanner.js';
import { RowValidator } from './validation.js';

/**
 * Orchestration des deux premieres etapes : depot du fichier, puis
 * prevusualisation d'un mapping. Aucune de ces operations n'ecrit dans
 * `entries` — c'est ce qui rend l'assistant librement reversible tant que
 * l'utilisateur n'a pas confirme.
 */

/** Duree de vie d'un fichier depose, avant purge. */
function fileTtlMs(): number {
  const minutes = Number.parseInt(process.env.IMPORT_FILE_TTL_MINUTES ?? '120', 10);
  return (Number.isFinite(minutes) && minutes > 0 ? minutes : 120) * 60_000;
}

/** Nombre max d'erreurs renvoyees par `/preview`. */
const PREVIEW_MAX_ERRORS = 200;

/** Lignes brutes jointes a la reponse pour illustrer l'etape de mapping. */
const SAMPLE_ROWS = 3;

export interface UploadInput {
  buffer: Buffer;
  filename: string;
  mimeType: string;
  userId: string;
}

/**
 * Depose un fichier et en extrait la structure.
 *
 * Le fichier est parse integralement des l'upload, avant d'etre stocke : un
 * fichier illisible doit echouer immediatement, avec un message utile, plutot
 * qu'a l'etape 3 quand l'utilisateur a deja construit son mapping.
 */
export async function handleUpload(input: UploadInput): Promise<ImportUploadResponse> {
  const { buffer, filename, mimeType, userId } = input;

  const format = detectFormat(buffer, filename);
  assertSizeWithinLimit(buffer.length, format);
  await scanBuffer(buffer, filename);

  const parsed = parseImportFile(buffer, format);

  const fileId = randomUUID();
  const expiresAt = new Date(Date.now() + fileTtlMs());
  const checksum = createHash('sha256').update(buffer).digest('hex');

  await insertImportFile({
    id: fileId,
    filename,
    format,
    mimeType,
    sizeBytes: buffer.length,
    checksum,
    content: buffer,
    columns: parsed.columns,
    rowCount: parsed.rows.length,
    delimiter: parsed.delimiter,
    sheetName: parsed.sheetName,
    createdBy: userId,
    expiresAt,
  });

  logger.info(
    {
      fileId,
      filename,
      format,
      sizeBytes: buffer.length,
      rows: parsed.rows.length,
      columns: parsed.columns.length,
      encoding: parsed.encoding,
      delimiter: parsed.delimiter,
    },
    'Import file uploaded'
  );

  return {
    fileId,
    filename,
    format,
    columns: parsed.columns,
    rowCount: parsed.rows.length,
    delimiter: parsed.delimiter,
    sheetName: parsed.sheetName,
    expiresAt: expiresAt.toISOString(),
  };
}

/**
 * Valide un mapping contre le fichier reel, sans rien ecrire.
 *
 * Le fichier est valide EN ENTIER (pour que les compteurs valides/invalides et
 * la detection de doublons soient exacts) mais seules les
 * `IMPORT_PREVIEW_ROWS` premieres lignes sont renvoyees. C'est le meme code de
 * validation que l'executor : ce qui s'affiche a l'etape 3 est exactement ce
 * qui se produira a l'etape 4.
 */
export async function buildPreview(request: ImportPreviewRequest): Promise<ImportPreviewResponse> {
  const [file, category] = await Promise.all([
    getImportFile(request.fileId),
    loadCategoryFields(request.categoryId),
  ]);

  const parsed = parseImportFile(file.content, file.format);
  const { mapping: suggested, suggestions } = suggestMapping(parsed.columns, category.fields);

  const requested = request.mapping ?? suggested;
  const { mapping, missingRequiredFields } = validateMapping(
    requested,
    parsed.columns,
    category.fields
  );

  // Les coordonnees sont deduites des colonnes que le mapping des champs n'a
  // pas prises. Le client qui fournit `mapping` fournit aussi `contactMapping`
  // (eventuellement vide) : sans cela, une colonne qu'il a volontairement
  // detachee se verrait re-proposer en coordonnee a chaque aller-retour.
  const { contactMapping: suggestedContacts, contactSuggestions } = suggestContactMapping(
    parsed.columns,
    mapping
  );
  const contactMapping = validateContactMapping(
    request.mapping ? (request.contactMapping ?? {}) : suggestedContacts,
    parsed.columns,
    mapping
  );

  const validator = await createValidator(
    category.fields,
    mapping,
    parsed.columns,
    request.categoryId,
    contactMapping
  );

  const rows: ImportPreviewRow[] = [];
  const errors: ImportRowError[] = [];
  let validRows = 0;
  let invalidRows = 0;
  let duplicateRows = 0;

  for (const row of parsed.rows) {
    const result = validator.validate(row);

    if (result.errors.length === 0) {
      validRows += 1;
    } else {
      invalidRows += 1;
      if (result.duplicate) duplicateRows += 1;
      for (const error of result.errors) {
        if (errors.length < PREVIEW_MAX_ERRORS) errors.push(error);
      }
    }

    if (rows.length < IMPORT_PREVIEW_ROWS) {
      rows.push({
        line: result.line,
        values: result.values,
        contacts: result.contacts,
        errors: result.errors,
      });
    }
  }

  return {
    fileId: file.id,
    categoryId: request.categoryId,
    columns: parsed.columns,
    mapping,
    contactMapping,
    suggestions,
    contactSuggestions,
    missingRequiredFields,
    rows,
    sampleRows: parsed.rows.slice(0, SAMPLE_ROWS).map((row) => row.cells),
    totalRows: parsed.rows.length,
    validRows,
    invalidRows,
    duplicateRows,
    errors,
    errorsTruncated: invalidRows > 0 && errors.length >= PREVIEW_MAX_ERRORS,
  };
}

/**
 * Fabrique un validateur pret a l'emploi : schema Zod de la categorie, table
 * des pays, et valeurs deja presentes pour les champs uniques.
 */
export async function createValidator(
  fields: Parameters<typeof validateMapping>[2],
  mapping: Record<string, number>,
  columns: string[],
  categoryId: number,
  contactMapping: ImportContactMapping = {}
): Promise<RowValidator> {
  const mappedFieldIds = new Set(Object.values(mapping));
  const uniqueFieldIds = fields
    .filter((field) => field.unique && mappedFieldIds.has(field.id))
    .map((field) => field.id);

  const needsCountries = fields.some(
    (field) => field.type === 'pavillon' && mappedFieldIds.has(field.id)
  );

  const [countryRows, existing] = await Promise.all([
    needsCountries ? loadCountries() : Promise.resolve([]),
    loadExistingUniqueValues(categoryId, uniqueFieldIds),
  ]);

  return new RowValidator(
    fields,
    mapping,
    columns,
    { countries: new CountryLookup(countryRows) },
    existing,
    contactMapping
  );
}

/** Verifie que le mapping couvre tous les champs obligatoires. */
export function assertRequiredFieldsMapped(
  missingRequiredFields: { fieldId: number; label: string }[]
): void {
  if (missingRequiredFields.length === 0) return;
  const labels = missingRequiredFields.map((field) => `« ${field.label} »`).join(', ');
  throw ImportError.badRequest(
    'MISSING_REQUIRED_MAPPING',
    `Mapping incomplet : aucun champ du fichier n'alimente ${labels}.`
  );
}
