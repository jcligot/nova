import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { assertSizeWithinLimit, decodeCsv, detectDelimiter, detectFormat, normalizeHeaders, parseImportFile, } from '../parser.js';
import { ImportError } from '../errors.js';
const utf8 = (text) => Buffer.from(text, 'utf8');
function xlsxBuffer(rows, sheetName = 'Feuil1') {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), sheetName);
    return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
}
describe('detectFormat', () => {
    it('reconnait un xlsx a son entete ZIP', () => {
        expect(detectFormat(xlsxBuffer([['a']]), 'donnees.xlsx')).toBe('xlsx');
    });
    it('reconnait un csv', () => {
        expect(detectFormat(utf8('nom,email\nA,a@b.fr'), 'donnees.csv')).toBe('csv');
    });
    it('rejette un fichier vide', () => {
        expect(() => detectFormat(Buffer.alloc(0), 'vide.csv')).toThrow(ImportError);
    });
    it('rejette un .xls (OLE2) avec un message actionnable', () => {
        const ole2 = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00]);
        expect(() => detectFormat(ole2, 'vieux.xls')).toThrow(/\.xlsx/);
    });
    it('rejette un PDF renomme en csv', () => {
        expect(() => detectFormat(Buffer.from('%PDF-1.7 ...'), 'facture.csv')).toThrow(ImportError);
    });
    it('rejette un binaire deguise en csv', () => {
        const binaire = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x1a, 0x0a, 0x00]);
        expect(() => detectFormat(binaire, 'image.csv')).toThrow(/binaires/);
    });
    it('rejette un .xlsx qui n est pas une archive', () => {
        expect(() => detectFormat(utf8('nom;email'), 'faux.xlsx')).toThrow(/n'est pas un classeur/);
    });
});
describe('assertSizeWithinLimit', () => {
    it('accepte un csv de 9 Mo', () => {
        expect(() => assertSizeWithinLimit(9 * 1024 * 1024, 'csv')).not.toThrow();
    });
    it('refuse un csv de 11 Mo', () => {
        expect(() => assertSizeWithinLimit(11 * 1024 * 1024, 'csv')).toThrow(/10 Mo/);
    });
    it('accepte pour un xlsx une taille refusee pour un csv', () => {
        expect(() => assertSizeWithinLimit(15 * 1024 * 1024, 'xlsx')).not.toThrow();
    });
});
describe('decodeCsv', () => {
    it('retire le BOM UTF-8', () => {
        const buffer = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), utf8('nom;ville')]);
        expect(decodeCsv(buffer)).toEqual({ text: 'nom;ville', encoding: 'utf-8' });
    });
    it('decode l UTF-16 LE', () => {
        const buffer = Buffer.concat([
            Buffer.from([0xff, 0xfe]),
            Buffer.from('nom;ville', 'utf16le'),
        ]);
        expect(decodeCsv(buffer).text).toBe('nom;ville');
    });
    it('bascule en windows-1252 quand l UTF-8 echoue', () => {
        // 0xE9 seul est un octet invalide en UTF-8, et vaut « e accent aigu » en CP1252.
        const buffer = Buffer.from([0x63, 0x6c, 0xe9, 0x3b, 0x78]);
        const result = decodeCsv(buffer);
        expect(result.encoding).toBe('windows-1252');
        expect(result.text).toBe(`cl${String.fromCharCode(0xe9)};x`);
    });
});
describe('detectDelimiter', () => {
    it('choisit le point-virgule', () => {
        expect(detectDelimiter('nom;email;ville\nA;a@b.fr;Paris')).toBe(';');
    });
    it('choisit la virgule', () => {
        expect(detectDelimiter('nom,email,ville\nA,a@b.fr,Paris')).toBe(',');
    });
    it('ignore les separateurs situes entre guillemets', () => {
        expect(detectDelimiter('"nom, prenom";ville\n"Doe, John";Paris')).toBe(';');
    });
    it('retombe sur la virgule quand rien ne tranche', () => {
        expect(detectDelimiter('nom\nA')).toBe(',');
    });
});
describe('normalizeHeaders', () => {
    it('nomme les colonnes sans titre par leur rang', () => {
        expect(normalizeHeaders(['Nom', '  ', 'Email'])).toEqual(['Nom', 'Colonne 2', 'Email']);
    });
    it('suffixe les doublons pour garder des cles de mapping distinctes', () => {
        expect(normalizeHeaders(['Email', 'Email', 'Email'])).toEqual([
            'Email',
            'Email (2)',
            'Email (3)',
        ]);
    });
});
describe('parseImportFile - CSV', () => {
    it('lit un CSV virgule', () => {
        const parsed = parseImportFile(utf8('nom,email\nJean,j@x.fr\nMarie,m@x.fr'), 'csv');
        expect(parsed.columns).toEqual(['nom', 'email']);
        expect(parsed.rows).toHaveLength(2);
        expect(parsed.rows[0]).toEqual({ line: 2, cells: ['Jean', 'j@x.fr'] });
    });
    it('lit un CSV point-virgule', () => {
        const parsed = parseImportFile(utf8('nom;email\nJean;j@x.fr'), 'csv');
        expect(parsed.delimiter).toBe(';');
        expect(parsed.rows[0].cells).toEqual(['Jean', 'j@x.fr']);
    });
    it('conserve les valeurs entre guillemets contenant le separateur', () => {
        const parsed = parseImportFile(utf8('nom;ville\n"Doe; John";Paris'), 'csv');
        expect(parsed.rows[0].cells).toEqual(['Doe; John', 'Paris']);
    });
    it('ignore les lignes vides sans decaler la numerotation', () => {
        const parsed = parseImportFile(utf8('nom\nJean\n\n\nMarie'), 'csv');
        expect(parsed.rows.map((row) => row.line)).toEqual([2, 5]);
    });
    it('complete les lignes plus courtes que l entete', () => {
        const parsed = parseImportFile(utf8('a;b;c\n1;2'), 'csv');
        expect(parsed.rows[0].cells).toEqual(['1', '2', '']);
    });
    it('tronque les lignes plus longues que l entete', () => {
        const parsed = parseImportFile(utf8('a;b\n1;2;3'), 'csv');
        expect(parsed.rows[0].cells).toEqual(['1', '2']);
    });
});
describe('parseImportFile - XLSX', () => {
    it('lit la premiere feuille', () => {
        const buffer = xlsxBuffer([
            ['Nom', 'Age'],
            ['Jean', 42],
        ], 'Personnel');
        const parsed = parseImportFile(buffer, 'xlsx');
        expect(parsed.sheetName).toBe('Personnel');
        expect(parsed.columns).toEqual(['Nom', 'Age']);
        expect(parsed.rows[0]).toEqual({ line: 2, cells: ['Jean', '42'] });
    });
    it('rend les dates au format ISO', () => {
        const buffer = xlsxBuffer([['Date'], [new Date(Date.UTC(2026, 7, 14, 12))]]);
        expect(parseImportFile(buffer, 'xlsx').rows[0].cells[0]).toMatch(/^2026-08-1[34]/);
    });
    it('conserve la numerotation Excel malgre les lignes vides', () => {
        const buffer = xlsxBuffer([['Nom'], ['Jean'], [''], [''], ['Marie']]);
        expect(parseImportFile(buffer, 'xlsx').rows.map((row) => row.line)).toEqual([2, 5]);
    });
    it('rejette une archive qui n est pas un classeur', () => {
        // Entete ZIP valide, contenu inexploitable.
        const faux = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(64)]);
        expect(() => parseImportFile(faux, 'xlsx')).toThrow(ImportError);
    });
});
describe('parseImportFile - volumetrie', () => {
    it('lit 10 000 lignes', () => {
        const lignes = ['nom;email'];
        for (let i = 0; i < 10_000; i += 1)
            lignes.push(`Nom ${i};user${i}@x.fr`);
        const parsed = parseImportFile(utf8(lignes.join('\n')), 'csv');
        expect(parsed.rows).toHaveLength(10_000);
        expect(parsed.rows.at(-1).line).toBe(10_001);
    });
});
//# sourceMappingURL=parser.test.js.map