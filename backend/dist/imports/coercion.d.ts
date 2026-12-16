import type { FieldDefinition } from '@annumica/shared';
/**
 * Conversion d'une cellule brute vers la representation canonique attendue par
 * `entry_values.value`.
 *
 * Point de vigilance : Annumica stocke TOUTES les valeurs en `text`, quel que
 * soit le type declare du champ. La forme canonique doit donc etre exactement
 * celle que produit le formulaire de saisie (`components/dynamic-field.tsx`),
 * sinon une entree importee et une entree saisie a la main ne se filtrent, ne
 * se trient et ne s'affichent pas pareil :
 *
 *   boolean      'true' | 'false'
 *   date         'YYYY-MM-DD'          (valeur d'un <input type="date">)
 *   multiselect  '["A","B"]'           (JSON.stringify d'un tableau)
 *   pavillon     'FR|France'           ("CODE|NOM")
 *   number       notation JS canonique
 */
export type CoercionResult = {
    ok: true;
    value: string;
} | {
    ok: false;
    error: string;
};
export interface CountryRef {
    code: string;
    name: string;
}
/**
 * Resolution d'un pavillon depuis un code ISO (`FR`), un nom (`France`), ou la
 * forme deja canonique (`FR|France`). Construit une seule fois par import.
 */
export declare class CountryLookup {
    private readonly byCode;
    private readonly byName;
    constructor(countries: CountryRef[]);
    find(raw: string): CountryRef | null;
    get size(): number;
}
/**
 * Interprete un nombre ecrit a la francaise comme a l'anglaise.
 *
 * Regle de desambiguisation : quand les deux separateurs sont presents, le
 * DERNIER rencontre est le separateur decimal (`1.234,56` -> 1234.56,
 * `1,234.56` -> 1234.56). Quand seule la virgule est presente, elle est traitee
 * comme separateur decimal — choix assume pour un outil francophone, qui rend
 * `1,234` egal a 1.234 et non a 1234.
 */
export declare function parseNumber(raw: string): number | null;
/**
 * Convertit un numero de serie Excel. L'epoque est le 30/12/1899 et non le
 * 01/01/1900 : Excel considere a tort 1900 comme bissextile, decalage que
 * cette epoque compense pour toutes les dates posterieures au 01/03/1900.
 */
export declare function excelSerialToDate(serial: number): string | null;
/** Normalise une date vers `YYYY-MM-DD`, ou `null` si non interpretable. */
export declare function parseDate(raw: string): string | null;
/** `null` si le jeton n'est ni vrai ni faux. */
export declare function parseBoolean(raw: string): boolean | null;
export interface CoercionLookups {
    countries: CountryLookup;
}
/**
 * Convertit `raw` (deja non vide, deja trimme) selon le type de `field`.
 *
 * L'absence de valeur n'est PAS traitee ici : le caractere obligatoire est
 * gere en amont par le schema Zod, qui seul connait le contexte de la ligne.
 */
export declare function coerceValue(raw: string, field: FieldDefinition, lookups: CoercionLookups): CoercionResult;
//# sourceMappingURL=coercion.d.ts.map