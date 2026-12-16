import { describe, expect, it } from 'vitest';
import { suggestMapping, validateMapping } from '../mapping.service.js';
import { makeField } from './fixtures.js';
const fields = [
    makeField({ id: 10, name: 'nomComplet', label: 'Nom complet' }),
    makeField({ id: 11, name: 'email', label: 'Email', type: 'email' }),
    makeField({ id: 12, name: 'dateEntree', label: "Date d'entree", type: 'date' }),
    makeField({ id: 13, name: 'service', label: 'Service' }),
];
describe('suggestMapping', () => {
    it('resout le cas de reference du cahier des charges', () => {
        const { mapping } = suggestMapping(['Nom complet', 'Email', 'Date entree'], fields);
        expect(mapping).toEqual({
            'Nom complet': 10,
            Email: 11,
            'Date entree': 12,
        });
    });
    it('rapproche par egalite exacte sur le libelle', () => {
        const { suggestions } = suggestMapping(['Nom complet'], fields);
        expect(suggestions[0]).toMatchObject({ fieldId: 10, strategy: 'exact' });
    });
    it('rapproche en ignorant la casse', () => {
        const { suggestions } = suggestMapping(['NOM COMPLET'], fields);
        expect(suggestions[0]).toMatchObject({ fieldId: 10, strategy: 'case' });
    });
    it('rapproche en ignorant accents et espaces multiples', () => {
        const { suggestions } = suggestMapping(["Date  d'entree"], fields);
        expect(suggestions[0]).toMatchObject({ fieldId: 12, strategy: 'normalized' });
    });
    it('rapproche les conventions de nommage entre elles', () => {
        const { suggestions } = suggestMapping(['date_entree'], fields);
        expect(suggestions[0]).toMatchObject({ fieldId: 12, strategy: 'slug' });
    });
    it('rapproche une colonne au nom technique du champ', () => {
        const { mapping } = suggestMapping(['nomComplet'], fields);
        expect(mapping).toEqual({ nomComplet: 10 });
    });
    it('laisse non mappee une colonne sans correspondance', () => {
        const { mapping } = suggestMapping(['Matricule interne'], fields);
        expect(mapping).toEqual({});
    });
    it("n'affecte jamais deux colonnes au meme champ", () => {
        const { mapping } = suggestMapping(['Email', 'email', 'EMAIL'], fields);
        expect(Object.values(mapping)).toEqual([11]);
    });
    it('donne la priorite au match exact sur le match approximatif', () => {
        // « Service » doit revenir a la colonne exacte, pas a la colonne sluggable
        // traitee en premier dans l'ordre du fichier.
        const { mapping } = suggestMapping(['service_', 'Service'], fields);
        expect(mapping.Service).toBe(13);
        expect(mapping.service_).toBeUndefined();
    });
    it('prefere un match exact sur le nom technique a un match approximatif ailleurs', () => {
        const concurrents = [
            makeField({ id: 20, name: 'tel', label: 'Telephone' }),
            makeField({ id: 21, name: 'telephone', label: 'Tel' }),
        ];
        // « tel » est le nom technique EXACT du champ 20 ; le champ 21 ne le
        // rejoint qu'a la casse pres. La strategie la plus sure doit l'emporter.
        expect(suggestMapping(['tel'], concurrents).mapping).toEqual({ tel: 20 });
    });
    it('ne propose rien quand deux champs produisent la meme cle', () => {
        const ambigus = [
            makeField({ id: 20, name: 'tel1', label: 'Telephone' }),
            makeField({ id: 21, name: 'tel2', label: 'Telephone' }),
        ];
        // Les deux champs repondent a « Telephone » avec la meme strategie :
        // choisir au hasard serait pire que laisser l'utilisateur trancher.
        expect(suggestMapping(['Telephone'], ambigus).mapping).toEqual({});
    });
});
describe('validateMapping', () => {
    const columns = ['Nom complet', 'Email'];
    it('conserve un mapping coherent', () => {
        const result = validateMapping({ 'Nom complet': 10, Email: 11 }, columns, fields);
        expect(result.mapping).toEqual({ 'Nom complet': 10, Email: 11 });
        expect(result.missingRequiredFields).toEqual([]);
    });
    it('ecarte une colonne absente du fichier', () => {
        const result = validateMapping({ Fantome: 10, Email: 11 }, columns, fields);
        expect(result.mapping).toEqual({ Email: 11 });
    });
    it('ecarte un champ qui n appartient pas a la categorie', () => {
        const result = validateMapping({ Email: 999 }, columns, fields);
        expect(result.mapping).toEqual({});
    });
    it('ecarte la seconde colonne visant un champ deja pris', () => {
        const result = validateMapping({ 'Nom complet': 11, Email: 11 }, columns, fields);
        expect(Object.values(result.mapping)).toEqual([11]);
    });
    it('signale les champs obligatoires non couverts', () => {
        const avecRequis = [...fields, makeField({ id: 14, name: 'matricule', label: 'Matricule', required: true })];
        const result = validateMapping({ Email: 11 }, columns, avecRequis);
        expect(result.missingRequiredFields).toEqual([{ fieldId: 14, label: 'Matricule' }]);
    });
});
//# sourceMappingURL=mapping.service.test.js.map