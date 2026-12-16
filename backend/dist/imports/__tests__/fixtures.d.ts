import type { FieldDefinition } from '@annumica/shared';
import { CountryLookup } from '../coercion.js';
/** Fabrique un `FieldDefinition` complet a partir de quelques attributs. */
export declare function makeField(overrides: Partial<FieldDefinition> & {
    id: number;
    name: string;
}): FieldDefinition;
export declare const countryLookup: CountryLookup;
export declare const lookups: {
    countries: CountryLookup;
};
//# sourceMappingURL=fixtures.d.ts.map