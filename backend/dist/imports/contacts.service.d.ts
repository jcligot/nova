import type { ImportContactMapping, ImportContactSuggestion, ImportContactTarget, ImportMapping } from '@annumica/shared';
import { type CoercionLookups, type CoercionResult } from './coercion.js';
/** Libelle lisible d'une cible, pour les messages d'erreur. */
export declare function describeContactTarget(target: ImportContactTarget): string;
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
export declare function suggestContactMapping(columns: string[], fieldMapping: ImportMapping): ContactSuggestionResult;
/**
 * Nettoie un mapping de coordonnees fourni par le client : colonnes inconnues,
 * cibles invalides et conflits avec le mapping des champs sont ecartes.
 *
 * Comme pour `validateMapping`, on ecarte plutot qu'on ne rejette : une colonne
 * disparue entre deux etapes de l'assistant est un cas de concurrence banal.
 */
export declare function validateContactMapping(contactMapping: ImportContactMapping | null | undefined, columns: string[], fieldMapping: ImportMapping): ImportContactMapping;
/** Valide et normalise une coordonnee. La valeur vide n'arrive jamais ici. */
export declare function coerceContact(raw: string, target: ImportContactTarget, lookups: CoercionLookups): CoercionResult;
//# sourceMappingURL=contacts.service.d.ts.map