import type { FieldDefinition } from '@annumica/shared';
import { CountryLookup } from '../coercion.js';

/** Fabrique un `FieldDefinition` complet a partir de quelques attributs. */
export function makeField(overrides: Partial<FieldDefinition> & { id: number; name: string }): FieldDefinition {
  return {
    categoryId: 1,
    label: overrides.name,
    type: 'text',
    required: false,
    unique: false,
    placeholder: null,
    options: null,
    order: overrides.id,
    visible: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

export const countryLookup = new CountryLookup([
  { code: 'FR', name: 'France' },
  { code: 'BE', name: 'Belgique' },
  { code: 'CI', name: "Cote d'Ivoire" },
]);

export const lookups = { countries: countryLookup };
