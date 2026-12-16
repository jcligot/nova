import type { FieldDefinition, ImportMapping, ImportMappingSuggestion } from '@annumica/shared';
export interface MappingSuggestionResult {
    mapping: ImportMapping;
    suggestions: ImportMappingSuggestion[];
}
/**
 * Propose un mapping pour les colonnes fournies. Les colonnes non resolues
 * sont simplement absentes du resultat — c'est a l'utilisateur de completer.
 */
export declare function suggestMapping(columns: string[], fields: FieldDefinition[]): MappingSuggestionResult;
export interface MappingValidationResult {
    /** Mapping nettoye : colonnes inconnues et champs hors categorie retires. */
    mapping: ImportMapping;
    /** Champs `required` de la categorie qu'aucune colonne n'alimente. */
    missingRequiredFields: {
        fieldId: number;
        label: string;
    }[];
}
/**
 * Verifie qu'un mapping fourni par le client est coherent avec le fichier et
 * la categorie, et signale les champs obligatoires non couverts.
 *
 * Les entrees invalides sont ecartees plutot que rejetees : une colonne
 * disparue ou un champ supprime entre l'etape 2 et l'etape 3 de l'assistant
 * est un cas de concurrence banal, pas une tentative d'abus. En revanche un
 * champ obligatoire non couvert bloque l'import (verifie par l'appelant).
 */
export declare function validateMapping(mapping: ImportMapping, columns: string[], fields: FieldDefinition[]): MappingValidationResult;
//# sourceMappingURL=mapping.service.d.ts.map