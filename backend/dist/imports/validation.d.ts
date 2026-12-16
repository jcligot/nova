import { z } from 'zod';
import type { FieldDefinition, ImportContactMapping, ImportContactValue, ImportMapping, ImportRowError } from '@annumica/shared';
import { type CoercionLookups } from './coercion.js';
import type { ParsedRow } from './parser.js';
/** Schema d'un champ : trim -> obligatoire ? -> coercition typee. */
export declare function buildFieldSchema(field: FieldDefinition, lookups: CoercionLookups): z.ZodType<string, z.ZodTypeDef, string>;
export type RowSchema = z.ZodType<Record<string, string>, z.ZodTypeDef, Record<string, string>>;
/** Agrege les schemas des champs REELLEMENT mappes en un schema de ligne. */
export declare function buildRowSchema(fields: FieldDefinition[], lookups: CoercionLookups): RowSchema;
/**
 * Rejette les mappings impossibles a valider AVANT de lancer l'import, plutot
 * que de produire la meme erreur sur chacune des 10 000 lignes.
 */
export declare function assertFieldsAreImportable(fields: FieldDefinition[]): void;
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
export declare class RowValidator {
    private readonly columns;
    private readonly lookups;
    private readonly schema;
    private readonly fieldsById;
    private readonly columnToField;
    private readonly uniqueFieldIds;
    /** fieldId -> valeur canonique -> ligne du fichier ou elle est apparue. */
    private readonly seenInFile;
    /** fieldId -> valeurs deja presentes en base. */
    private readonly existing;
    /** Colonnes visant le panneau Coordonnees, dans l'ordre du fichier. */
    private readonly contactColumns;
    constructor(fields: FieldDefinition[], mapping: ImportMapping, columns: string[], lookups: CoercionLookups, existingUniqueValues?: Map<number, Set<string>>, contactMapping?: ImportContactMapping);
    /** Index de chaque colonne mappee dans le tableau `cells`. */
    private columnIndex;
    validate(row: ParsedRow): ValidatedRow;
    /**
     * Valide les colonnes visant le panneau Coordonnees.
     *
     * Une cellule vide n'est jamais une erreur : les coordonnees ne sont pas
     * obligatoires, et un fichier reel a toujours des lignes sans portable.
     * Elle produit simplement zero contact, la ou une valeur invalide fait
     * rejeter la ligne comme n'importe quel champ mal rempli.
     */
    private validateContacts;
    private checkUniqueness;
    private remember;
    /**
     * Enregistre une ligne comme desormais presente en base. Appele par
     * l'executor apres un lot valide, pour qu'une reprise ou un second fichier
     * voient les valeurs fraichement inserees.
     */
    markPersisted(values: Record<number, string>): void;
    get hasUniqueFields(): boolean;
}
//# sourceMappingURL=validation.d.ts.map