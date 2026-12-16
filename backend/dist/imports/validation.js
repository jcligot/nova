import { z } from 'zod';
import { coerceValue } from './coercion.js';
import { coerceContact, describeContactTarget } from './contacts.service.js';
import { ImportError } from './errors.js';
import { trimWhitespace, truncate } from './text.js';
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
export function buildFieldSchema(field, lookups) {
    return z.string().transform((raw, ctx) => {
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
/** Agrege les schemas des champs REELLEMENT mappes en un schema de ligne. */
export function buildRowSchema(fields, lookups) {
    const shape = {};
    for (const field of fields) {
        shape[String(field.id)] = buildFieldSchema(field, lookups);
    }
    return z.object(shape);
}
/**
 * Rejette les mappings impossibles a valider AVANT de lancer l'import, plutot
 * que de produire la meme erreur sur chacune des 10 000 lignes.
 */
export function assertFieldsAreImportable(fields) {
    for (const field of fields) {
        if ((field.type === 'select' || field.type === 'multiselect') && (field.options ?? []).length === 0) {
            throw ImportError.badRequest('FIELD_NOT_IMPORTABLE', `Le champ « ${field.label} » est de type ${field.type} mais n'a aucune option configuree : il ne peut pas etre alimente par import.`);
        }
    }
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
    columns;
    lookups;
    schema;
    fieldsById;
    columnToField;
    uniqueFieldIds;
    /** fieldId -> valeur canonique -> ligne du fichier ou elle est apparue. */
    seenInFile = new Map();
    /** fieldId -> valeurs deja presentes en base. */
    existing;
    /** Colonnes visant le panneau Coordonnees, dans l'ordre du fichier. */
    contactColumns;
    constructor(fields, mapping, columns, lookups, existingUniqueValues = new Map(), contactMapping = {}) {
        this.columns = columns;
        this.lookups = lookups;
        const mappedFieldIds = new Set(Object.values(mapping));
        const mappedFields = fields.filter((field) => mappedFieldIds.has(field.id));
        assertFieldsAreImportable(mappedFields);
        this.schema = buildRowSchema(mappedFields, lookups);
        this.fieldsById = new Map(mappedFields.map((field) => [field.id, field]));
        this.columnToField = Object.entries(mapping).filter(([, fieldId]) => this.fieldsById.has(fieldId));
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
    columnIndex(column) {
        return this.columns.indexOf(column);
    }
    validate(row) {
        const input = {};
        for (const [column, fieldId] of this.columnToField) {
            const index = this.columnIndex(column);
            input[String(fieldId)] = index >= 0 ? (row.cells[index] ?? '') : '';
        }
        const parsed = this.schema.safeParse(input);
        const contactResult = this.validateContacts(row);
        if (!parsed.success || contactResult.errors.length > 0) {
            const errors = parsed.success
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
        const values = {};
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
    validateContacts(row) {
        const contacts = [];
        const errors = [];
        for (const { column, index, target } of this.contactColumns) {
            const raw = trimWhitespace(row.cells[index] ?? '');
            if (raw === '')
                continue;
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
            contacts.push({ ...target, value: result.value });
        }
        return { contacts, errors };
    }
    checkUniqueness(line, values) {
        const errors = [];
        for (const fieldId of this.uniqueFieldIds) {
            const value = values[fieldId];
            // Une valeur absente n'est pas un doublon : c'est l'affaire du drapeau
            // `required`, deja traite par le schema.
            if (value === undefined || value === '')
                continue;
            const field = this.fieldsById.get(fieldId);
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
    remember(line, values) {
        for (const fieldId of this.uniqueFieldIds) {
            const value = values[fieldId];
            if (value === undefined || value === '')
                continue;
            this.seenInFile.get(fieldId)?.set(value, line);
        }
    }
    /**
     * Enregistre une ligne comme desormais presente en base. Appele par
     * l'executor apres un lot valide, pour qu'une reprise ou un second fichier
     * voient les valeurs fraichement inserees.
     */
    markPersisted(values) {
        for (const fieldId of this.uniqueFieldIds) {
            const value = values[fieldId];
            if (value === undefined || value === '')
                continue;
            let set = this.existing.get(fieldId);
            if (!set) {
                set = new Set();
                this.existing.set(fieldId, set);
            }
            set.add(value);
        }
    }
    get hasUniqueFields() {
        return this.uniqueFieldIds.length > 0;
    }
}
//# sourceMappingURL=validation.js.map