import { describe, expect, it } from 'vitest';
import { buildCsv, escapeCsvFormula, isFormulaInjection, quoteCsvCell } from '../csv-writer.js';
const BOM = String.fromCharCode(0xfeff);
describe('isFormulaInjection', () => {
    it.each(['=SOMME(A1)', '+1+1', '-2+3', '@SUM(A1)', '\tcmd', '\rcmd', '  =1+1'])('detecte %j', (value) => {
        expect(isFormulaInjection(value)).toBe(true);
    });
    it.each(['Jean', '', '33 6 12 34 56 78', 'a=b'])('laisse passer %j', (value) => {
        expect(isFormulaInjection(value)).toBe(false);
    });
});
describe('escapeCsvFormula', () => {
    it('prefixe une formule sans en perdre le contenu', () => {
        expect(escapeCsvFormula('=cmd|calc')).toBe("'=cmd|calc");
    });
    it('neutralise la charge DDE classique', () => {
        const attaque = '=cmd|\' /C calc\'!A0';
        expect(escapeCsvFormula(attaque).startsWith("'=")).toBe(true);
    });
    it('ne touche pas a une valeur ordinaire', () => {
        expect(escapeCsvFormula('Dupont')).toBe('Dupont');
    });
});
describe('quoteCsvCell', () => {
    it('entoure de guillemets une valeur contenant le separateur', () => {
        expect(quoteCsvCell('Doe; John', ';')).toBe('"Doe; John"');
    });
    it('double les guillemets internes', () => {
        expect(quoteCsvCell('Jean "Le Grand"', ';')).toBe('"Jean ""Le Grand"""');
    });
    it('entoure une valeur multiligne', () => {
        expect(quoteCsvCell('a\nb', ';')).toBe('"a\nb"');
    });
});
describe('buildCsv', () => {
    it('produit un fichier lisible par Excel FR (BOM + point-virgule + CRLF)', () => {
        const csv = buildCsv(['Ligne', 'Erreur'], [['12', 'Format invalide']]);
        expect(csv).toBe(`${BOM}Ligne;Erreur\r\n12;Format invalide\r\n`);
    });
    it('neutralise les formules du rapport d erreurs', () => {
        const csv = buildCsv(['Valeur'], [['=1+1']]);
        expect(csv).toContain("'=1+1");
    });
    it('accepte un autre separateur et l absence de BOM', () => {
        const csv = buildCsv(['a', 'b'], [['1', '2']], { delimiter: ',', bom: false });
        expect(csv).toBe('a,b\r\n1,2\r\n');
    });
});
//# sourceMappingURL=csv-writer.test.js.map