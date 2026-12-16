import { describe, expect, it } from 'vitest';
import { coerceValue, excelSerialToDate, parseBoolean, parseDate, parseNumber } from '../coercion.js';
import { lookups, makeField } from './fixtures.js';
const NBSP = String.fromCharCode(0xa0);
describe('parseNumber', () => {
    it.each([
        ['42', 42],
        ['-3', -3],
        ['+7', 7],
        ['3.14', 3.14],
        ['3,14', 3.14],
        ['1 234,56', 1234.56],
        [`1${NBSP}234,56`, 1234.56],
        ['1.234,56', 1234.56],
        ['1,234.56', 1234.56],
        ['1,234,567', 1234567],
    ])('interprete %s', (input, expected) => {
        expect(parseNumber(input)).toBe(expected);
    });
    it.each(['', 'abc', '12abc', '1..2', '--3'])('rejette %s', (input) => {
        expect(parseNumber(input)).toBeNull();
    });
});
describe('parseDate', () => {
    it.each([
        ['2026-08-14', '2026-08-14'],
        ['2026-08-14T09:30:00', '2026-08-14'],
        ['14/08/2026', '2026-08-14'],
        ['14-08-2026', '2026-08-14'],
        ['14.08.2026', '2026-08-14'],
        ['2026/08/14', '2026-08-14'],
        ['14/08/26', '2026-08-14'],
        ['14/08/99', '1999-08-14'],
    ])('normalise %s', (input, expected) => {
        expect(parseDate(input)).toBe(expected);
    });
    it('rejette une date qui n existe pas au calendrier', () => {
        expect(parseDate('31/02/2026')).toBeNull();
        expect(parseDate('2026-13-01')).toBeNull();
    });
    it('convertit un numero de serie Excel', () => {
        // 45883 = 14/08/2025 dans le referentiel Excel.
        expect(parseDate('45883')).toBe('2025-08-14');
    });
    it('cale l epoque Excel sur le 30/12/1899', () => {
        expect(excelSerialToDate(1)).toBe('1899-12-31');
        expect(excelSerialToDate(60)).toBe('1900-02-28');
    });
});
describe('parseBoolean', () => {
    it.each(['oui', 'OUI', 'Vrai', 'true', 'TRUE', '1', 'x', 'yes', 'o', 'on'])('reconnait %s comme vrai', (input) => {
        expect(parseBoolean(input)).toBe(true);
    });
    it.each(['non', 'NON', 'faux', 'false', '0', 'no', 'n', 'off'])('reconnait %s comme faux', (input) => {
        expect(parseBoolean(input)).toBe(false);
    });
    it('rejette un jeton ambigu', () => {
        expect(parseBoolean('peut-etre')).toBeNull();
    });
});
describe('coerceValue', () => {
    it('conserve la forme canonique des booleens du formulaire', () => {
        const field = makeField({ id: 1, name: 'actif', type: 'boolean' });
        expect(coerceValue('Oui', field, lookups)).toEqual({ ok: true, value: 'true' });
    });
    it('met les emails en minuscules', () => {
        const field = makeField({ id: 2, name: 'email', type: 'email' });
        expect(coerceValue('Jean.DUPONT@Exemple.FR', field, lookups)).toEqual({
            ok: true,
            value: 'jean.dupont@exemple.fr',
        });
    });
    it('rejette un email malforme avec le message attendu', () => {
        const field = makeField({ id: 2, name: 'email', type: 'email' });
        const result = coerceValue('abc@', field, lookups);
        expect(result.ok).toBe(false);
        expect(result.ok === false && result.error).toMatch(/email invalide/);
    });
    it('complete une URL sans schema', () => {
        const field = makeField({ id: 3, name: 'site', type: 'url' });
        expect(coerceValue('www.exemple.fr', field, lookups)).toEqual({
            ok: true,
            value: 'https://www.exemple.fr/',
        });
    });
    it('refuse une URL en javascript:', () => {
        const field = makeField({ id: 3, name: 'site', type: 'url' });
        expect(coerceValue('javascript:alert(1)', field, lookups).ok).toBe(false);
    });
    it('rapproche une option select malgre accents et casse', () => {
        const field = makeField({
            id: 4,
            name: 'service',
            type: 'select',
            options: ['Ressources humaines', 'Operations'],
        });
        expect(coerceValue('RESSOURCES HUMAINES', field, lookups)).toEqual({
            ok: true,
            value: 'Ressources humaines',
        });
    });
    it('liste les options attendues quand la valeur est hors liste', () => {
        const field = makeField({ id: 4, name: 'service', type: 'select', options: ['A', 'B'] });
        const result = coerceValue('C', field, lookups);
        expect(result.ok === false && result.error).toContain('A, B');
    });
    it('serialise un multiselect comme le formulaire', () => {
        const field = makeField({
            id: 5,
            name: 'langues',
            type: 'multiselect',
            options: ['Francais', 'Anglais', 'Espagnol'],
        });
        expect(coerceValue('Francais; Anglais', field, lookups)).toEqual({
            ok: true,
            value: '["Francais","Anglais"]',
        });
    });
    it('privilegie le point-virgule sur la virgule en multiselect', () => {
        const field = makeField({
            id: 5,
            name: 'villes',
            type: 'multiselect',
            options: ['Marseille, 13', 'Lyon'],
        });
        expect(coerceValue('Marseille, 13; Lyon', field, lookups)).toEqual({
            ok: true,
            value: '["Marseille, 13","Lyon"]',
        });
    });
    it('resout un pavillon par code ou par nom', () => {
        const field = makeField({ id: 6, name: 'pavillon', type: 'pavillon' });
        expect(coerceValue('fr', field, lookups)).toEqual({ ok: true, value: 'FR|France' });
        expect(coerceValue('France', field, lookups)).toEqual({ ok: true, value: 'FR|France' });
        expect(coerceValue("COTE D'IVOIRE", field, lookups)).toEqual({
            ok: true,
            value: "CI|Cote d'Ivoire",
        });
        expect(coerceValue('BE|Belgique', field, lookups)).toEqual({ ok: true, value: 'BE|Belgique' });
    });
    it('rejette un pays inconnu', () => {
        const field = makeField({ id: 6, name: 'pavillon', type: 'pavillon' });
        expect(coerceValue('Atlantide', field, lookups).ok).toBe(false);
    });
    it('valide un numero de telephone plausible et rejette le reste', () => {
        const field = makeField({ id: 7, name: 'tel', type: 'phone' });
        expect(coerceValue('+33 6 12 34 56 78', field, lookups)).toEqual({
            ok: true,
            value: '+33 6 12 34 56 78',
        });
        expect(coerceValue('appelez-moi', field, lookups).ok).toBe(false);
    });
    it('signale un select sans option configuree plutot que d accepter au hasard', () => {
        const field = makeField({ id: 8, name: 'vide', type: 'select', options: [] });
        expect(coerceValue('quoi que ce soit', field, lookups).ok).toBe(false);
    });
});
//# sourceMappingURL=coercion.test.js.map