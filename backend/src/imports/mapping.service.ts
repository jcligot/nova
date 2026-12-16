import type {
  FieldDefinition,
  ImportMapping,
  ImportMappingSuggestion,
} from '@annumica/shared';
import { normalizeLabel, slugKey, trimWhitespace } from './text.js';

/**
 * Rapprochement automatique colonne de fichier -> champ dynamique.
 *
 * Quatre strategies, de la plus sure a la plus permissive. Elles sont
 * appliquees en vagues successives : la vague `exact` epuise toutes les
 * colonnes qu'elle peut resoudre avant que `case` ne commence. Sans cela, une
 * colonne traitee tot pourrait « voler » par ressemblance approximative un
 * champ qu'une colonne suivante aurait matche exactement.
 *
 *   exact      Nom complet          == FieldDefinition.label (ou .name)
 *   case       nom complet          == label, casse ignoree
 *   normalized date entree          == "Date entree", accents/espaces ignores
 *   slug       dateentree           == dateEntree / date_entree / Date entree
 *
 * Un champ ne peut recevoir qu'une seule colonne, et reciproquement : le
 * modele de donnees (`entry_values` indexe par `field_id`) n'a pas de place
 * pour deux colonnes visant le meme champ.
 */

const STRATEGIES = ['exact', 'case', 'normalized', 'slug'] as const;
type Strategy = (typeof STRATEGIES)[number];

/** Cle de comparaison d'un libelle pour une strategie donnee. */
function keyFor(value: string, strategy: Strategy): string {
  switch (strategy) {
    case 'exact':
      return trimWhitespace(value);
    case 'case':
      return trimWhitespace(value).toLowerCase();
    case 'normalized':
      return normalizeLabel(value);
    case 'slug':
      return slugKey(value);
  }
}

/**
 * Index des champs pour une strategie. Un champ est indexe sous son `label`
 * (ce que voit l'utilisateur) ET son `name` (l'identifiant technique), les
 * deux etant des noms de colonne plausibles dans un export.
 *
 * Une cle ambigue (deux champs y repondent) est retiree de l'index : mieux
 * vaut ne rien proposer que proposer au hasard, l'utilisateur tranchera a
 * l'etape 3 de l'assistant.
 */
function indexFields(fields: FieldDefinition[], strategy: Strategy): Map<string, FieldDefinition> {
  const index = new Map<string, FieldDefinition>();
  const ambiguous = new Set<string>();

  for (const field of fields) {
    for (const candidate of [field.label, field.name]) {
      const key = keyFor(candidate, strategy);
      if (key === '') continue;
      const existing = index.get(key);
      if (existing && existing.id !== field.id) {
        ambiguous.add(key);
        continue;
      }
      if (!existing) index.set(key, field);
    }
  }

  for (const key of ambiguous) index.delete(key);
  return index;
}

export interface MappingSuggestionResult {
  mapping: ImportMapping;
  suggestions: ImportMappingSuggestion[];
}

/**
 * Propose un mapping pour les colonnes fournies. Les colonnes non resolues
 * sont simplement absentes du resultat — c'est a l'utilisateur de completer.
 */
export function suggestMapping(
  columns: string[],
  fields: FieldDefinition[]
): MappingSuggestionResult {
  const mapping: ImportMapping = {};
  const suggestions: ImportMappingSuggestion[] = [];
  const usedFieldIds = new Set<number>();
  const resolvedColumns = new Set<string>();

  for (const strategy of STRATEGIES) {
    const index = indexFields(
      fields.filter((field) => !usedFieldIds.has(field.id)),
      strategy
    );

    for (const column of columns) {
      if (resolvedColumns.has(column)) continue;
      const field = index.get(keyFor(column, strategy));
      if (!field || usedFieldIds.has(field.id)) continue;

      mapping[column] = field.id;
      suggestions.push({
        column,
        fieldId: field.id,
        fieldLabel: field.label,
        strategy,
      });
      usedFieldIds.add(field.id);
      resolvedColumns.add(column);
    }
  }

  return { mapping, suggestions };
}

export interface MappingValidationResult {
  /** Mapping nettoye : colonnes inconnues et champs hors categorie retires. */
  mapping: ImportMapping;
  /** Champs `required` de la categorie qu'aucune colonne n'alimente. */
  missingRequiredFields: { fieldId: number; label: string }[];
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
export function validateMapping(
  mapping: ImportMapping,
  columns: string[],
  fields: FieldDefinition[]
): MappingValidationResult {
  const columnSet = new Set(columns);
  const fieldsById = new Map(fields.map((field) => [field.id, field]));
  const cleaned: ImportMapping = {};
  const usedFieldIds = new Set<number>();

  for (const [column, fieldId] of Object.entries(mapping)) {
    if (!columnSet.has(column)) continue;
    if (!fieldsById.has(fieldId)) continue;
    if (usedFieldIds.has(fieldId)) continue;
    cleaned[column] = fieldId;
    usedFieldIds.add(fieldId);
  }

  const missingRequiredFields = fields
    .filter((field) => field.required && !usedFieldIds.has(field.id))
    .map((field) => ({ fieldId: field.id, label: field.label }));

  return { mapping: cleaned, missingRequiredFields };
}
