import { z } from 'zod';
import type {
  FieldDefinition,
  ImportContactMapping,
  ImportContactTarget,
  ImportContactValue,
  ImportMapping,
  ImportRowError,
} from '@annumica/shared';
import { contactRequiresKeyword } from '@annumica/shared';
import { coerceValue, type CoercionLookups } from './coercion.js';
import { coerceContact, describeContactTarget } from './contacts.service.js';
import { ImportError } from './errors.js';
import type { ParsedRow } from './parser.js';
import { collapseWhitespace, trimWhitespace, truncate } from './text.js';

/** Longueur de `entry_contacts.keyword` — un en-tete plus long est tronque. */
const CONTACT_KEYWORD_MAX = 100;

/**
 * Pipeline de validation d'une ligne, construit dynamiquement a partir des
 * metadonnees de la categorie.
 *
 * Zod sert ici de moteur de composition : un `ZodEffects<ZodString, string>`
 * par champ, agreges en un `ZodObject` par categorie. La coercition est faite
 * DANS le `transform` (et non avant, puis re-verifiee) pour que chaque cellule
 * ne soit convertie qu'une fois — sur 10 000 lignes x 15 colonnes, une double
 * passe se voit dans le budget des 30 secondes.
 *
 * Les cles du schema sont les `fieldId` en chaine : c'est ce que `path[0]`
 * renvoie dans les issues Zod, ce qui permet de rattacher chaque erreur au bon
 * champ sans table de correspondance supplementaire.
 */

const ERROR_VALUE_MAX = 80;

/** Schema d'un champ : trim -> obligatoire ? -> coercition typee. */
export function buildFieldSchema(
  field: FieldDefinition,
  lookups: CoercionLookups
): z.ZodType<string, z.ZodTypeDef, string> {
  return z.string().transform((raw, ctx): string => {
    const value = trimWhitespace(raw);

    if (value === '') {
      if (field.required) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Le champ « ${field.label} » est requis`,
        });
        return z.NEVER;
      }
      return '';
    }

    const result = coerceValue(value, field, lookups);
    if (!result.ok) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: result.error });
      return z.NEVER;
    }
    return result.value;
  });
}

export type RowSchema = z.ZodType<Record<string, string>, z.ZodTypeDef, Record<string, string>>;

/** Agrege les schemas des champs REELLEMENT mappes en un schema de ligne. */
export function buildRowSchema(fields: FieldDefinition[], lookups: CoercionLookups): RowSchema {
  const shape: Record<string, z.ZodType<string, z.ZodTypeDef, string>> = {};
  for (const field of fields) {
    shape[String(field.id)] = buildFieldSchema(field, lookups);
  }
  return z.object(shape) as unknown as RowSchema;
}

/**
 * Rejette les mappings impossibles a valider AVANT de lancer l'import, plutot
 * que de produire la meme erreur sur chacune des 10 000 lignes.
 */
export function assertFieldsAreImportable(fields: FieldDefinition[]): void {
  for (const field of fields) {
    if ((field.type === 'select' || field.type === 'multiselect') && (field.options ?? []).length === 0) {
      throw ImportError.badRequest(
        'FIELD_NOT_IMPORTABLE',
        `Le champ « ${field.label} » est de type ${field.type} mais n'a aucune option configuree : il ne peut pas etre alimente par import.`
      );
    }
  }
}

export interface ValidatedRow {
  line: number;
  /** Valeurs canoniques indexees par `fieldId`. Vide si la ligne est invalide. */
  values: Record<number, string>;
  /** Coordonnees validees, dans l'ordre des colonnes du fichier. */
  contacts: ImportContactValue[];
  errors: ImportRowError[];
  /** `true` quand la ligne est rejetee pour violation d'unicite uniquement. */
  duplicate: boolean;
}

/**
 * Valide les lignes d'un fichier, une par une, en maintenant l'etat necessaire
 * a la detection de doublons.
 *
 * L'unicite est verifiee sur deux ensembles distincts, parce que les deux
 * erreurs n'ont pas la meme cause et n'appellent pas la meme correction :
 *  - les valeurs deja presentes en base pour la categorie (chargees une fois) ;
 *  - les valeurs vues plus haut DANS LE MEME fichier.
 *
 * La comparaison porte sur la valeur canonique post-coercition : `Jean@X.FR` et
 * `jean@x.fr` sont donc bien detectes comme un doublon (les emails sont
 * normalises en minuscules), tandis que deux libelles differant par la casse
 * restent distincts — Annumica ne presume pas qu'un identifiant metier est
 * insensible a la casse.
 */
export class RowValidator {
  private readonly schema: RowSchema;
  private readonly fieldsById: Map<number, FieldDefinition>;
  private readonly columnToField: [string, number][];
  private readonly uniqueFieldIds: number[];
  /** fieldId -> valeur canonique -> ligne du fichier ou elle est apparue. */
  private readonly seenInFile = new Map<number, Map<string, number>>();
  /** fieldId -> valeurs deja presentes en base. */
  private readonly existing: Map<number, Set<string>>;

  /** Colonnes visant le panneau Coordonnees, dans l'ordre du fichier. */
  private readonly contactColumns: { column: string; index: number; target: ImportContactTarget }[];

  constructor(
    fields: FieldDefinition[],
    mapping: ImportMapping,
    private readonly columns: string[],
    private readonly lookups: CoercionLookups,
    existingUniqueValues: Map<number, Set<string>> = new Map(),
    contactMapping: ImportContactMapping = {}
  ) {
    const mappedFieldIds = new Set(Object.values(mapping));
    const mappedFields = fields.filter((field) => mappedFieldIds.has(field.id));

    assertFieldsAreImportable(mappedFields);

    this.schema = buildRowSchema(mappedFields, lookups);
    this.fieldsById = new Map(mappedFields.map((field) => [field.id, field]));
    this.columnToField = Object.entries(mapping).filter(([, fieldId]) =>
      this.fieldsById.has(fieldId)
    );
    this.uniqueFieldIds = mappedFields.filter((field) => field.unique).map((field) => field.id);
    this.existing = existingUniqueValues;

    for (const fieldId of this.uniqueFieldIds) {
      this.seenInFile.set(fieldId, new Map());
    }

    // L'ordre des colonnes du fichier fixe l'ordre d'affichage des contacts
    // dans le panneau Coordonnees : on le fige ici, une fois pour tout l'import.
    this.contactColumns = Object.entries(contactMapping)
      .map(([column, target]) => ({ column, index: columns.indexOf(column), target }))
      .filter((entry) => entry.index >= 0)
      .sort((a, b) => a.index - b.index);
  }

  /** Index de chaque colonne mappee dans le tableau `cells`. */
  private columnIndex(column: string): number {
    return this.columns.indexOf(column);
  }

  validate(row: ParsedRow): ValidatedRow {
    const input: Record<string, string> = {};
    for (const [column, fieldId] of this.columnToField) {
      const index = this.columnIndex(column);
      input[String(fieldId)] = index >= 0 ? (row.cells[index] ?? '') : '';
    }

    const parsed = this.schema.safeParse(input);
    const contactResult = this.validateContacts(row);

    if (!parsed.success || contactResult.errors.length > 0) {
      const errors: ImportRowError[] = parsed.success
        ? []
        : parsed.error.issues.map((issue) => {
            const fieldId = Number(issue.path[0]);
            const field = this.fieldsById.get(fieldId);
            return {
              line: row.line,
              field: field?.name ?? null,
              value: truncate(input[String(fieldId)] ?? '', ERROR_VALUE_MAX),
              error: issue.message,
            };
          });
      return {
        line: row.line,
        values: {},
        contacts: [],
        errors: [...errors, ...contactResult.errors],
        duplicate: false,
      };
    }

    const values: Record<number, string> = {};
    for (const [key, value] of Object.entries(parsed.data)) {
      values[Number(key)] = value;
    }

    const duplicateErrors = this.checkUniqueness(row.line, values);
    if (duplicateErrors.length > 0) {
      return {
        line: row.line,
        values: {},
        contacts: [],
        errors: duplicateErrors,
        duplicate: true,
      };
    }

    this.remember(row.line, values);
    return {
      line: row.line,
      values,
      contacts: contactResult.contacts,
      errors: [],
      duplicate: false,
    };
  }

  /**
   * Valide les colonnes visant le panneau Coordonnees.
   *
   * Une cellule vide n'est jamais une erreur : les coordonnees ne sont pas
   * obligatoires, et un fichier reel a toujours des lignes sans portable.
   * Elle produit simplement zero contact, la ou une valeur invalide fait
   * rejeter la ligne comme n'importe quel champ mal rempli.
   */
  /**
   * Mot-cle d'une coordonnee importee.
   *
   * `null` partout sauf pour un NUMERO de type `autre`, ou deux sources sont
   * possibles, dans cet ordre :
   *
   *  1. le mot-cle porte par la cible, extrait de l'en-tete par
   *     `parsePhoneColumnHeader` — « Tel astreinte » donne « astreinte », le
   *     jeton de canal en moins ;
   *  2. a defaut, l'EN-TETE COMPLET, qui fait office de libelle libre : une
   *     colonne « Astreinte » mappee a la main sur Telephone/autre produit le
   *     mot-cle « Astreinte ».
   *
   * Ce repli n'est pas defensif : les `contact_mapping` enregistres avant
   * l'ajout du mot-cle n'en portent aucun, et ils doivent continuer a produire
   * exactement ce qu'ils produisaient. L'en-tete n'etant jamais vide, aucun
   * `autre` importe ne peut sortir sans mot-cle — ce que la validation du
   * formulaire exige.
   */
  private contactKeyword(target: ImportContactTarget, column: string): string | null {
    if (target.channel !== 'phone' || !contactRequiresKeyword(target.label)) return null;
    const fromTarget = collapseWhitespace(target.keyword ?? '');
    const source = fromTarget !== '' ? fromTarget : collapseWhitespace(column);
    return truncate(source, CONTACT_KEYWORD_MAX) || null;
  }

  private validateContacts(row: ParsedRow): {
    contacts: ImportContactValue[];
    errors: ImportRowError[];
  } {
    const contacts: ImportContactValue[] = [];
    const errors: ImportRowError[] = [];

    for (const { column, index, target } of this.contactColumns) {
      const raw = trimWhitespace(row.cells[index] ?? '');
      if (raw === '') continue;

      const result = coerceContact(raw, target, this.lookups);
      if (!result.ok) {
        errors.push({
          line: row.line,
          field: describeContactTarget(target),
          value: truncate(raw, ERROR_VALUE_MAX),
          error: `${result.error} (colonne « ${column} »)`,
        });
        continue;
      }
      contacts.push({ ...target, value: result.value, keyword: this.contactKeyword(target, column) });
    }

    return { contacts, errors };
  }

  private checkUniqueness(line: number, values: Record<number, string>): ImportRowError[] {
    const errors: ImportRowError[] = [];

    for (const fieldId of this.uniqueFieldIds) {
      const value = values[fieldId];
      // Une valeur absente n'est pas un doublon : c'est l'affaire du drapeau
      // `required`, deja traite par le schema.
      if (value === undefined || value === '') continue;

      const field = this.fieldsById.get(fieldId)!;
      const shown = truncate(value, ERROR_VALUE_MAX);

      if (this.existing.get(fieldId)?.has(value)) {
        errors.push({
          line,
          field: field.name,
          value: shown,
          error: `Doublon : « ${shown} » existe deja dans la categorie`,
        });
        continue;
      }

      const firstSeenAt = this.seenInFile.get(fieldId)?.get(value);
      if (firstSeenAt !== undefined) {
        errors.push({
          line,
          field: field.name,
          value: shown,
          error: `Doublon : « ${shown} » apparait deja ligne ${firstSeenAt} du fichier`,
        });
      }
    }

    return errors;
  }

  private remember(line: number, values: Record<number, string>): void {
    for (const fieldId of this.uniqueFieldIds) {
      const value = values[fieldId];
      if (value === undefined || value === '') continue;
      this.seenInFile.get(fieldId)?.set(value, line);
    }
  }

  /**
   * Enregistre une ligne comme desormais presente en base. Appele par
   * l'executor apres un lot valide, pour qu'une reprise ou un second fichier
   * voient les valeurs fraichement inserees.
   */
  markPersisted(values: Record<number, string>): void {
    for (const fieldId of this.uniqueFieldIds) {
      const value = values[fieldId];
      if (value === undefined || value === '') continue;
      let set = this.existing.get(fieldId);
      if (!set) {
        set = new Set<string>();
        this.existing.set(fieldId, set);
      }
      set.add(value);
    }
  }

  get hasUniqueFields(): boolean {
    return this.uniqueFieldIds.length > 0;
  }
}
