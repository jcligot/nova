import { type ImportFormat } from '@annumica/shared';
/**
 * Lecture des fichiers CSV et XLSX.
 *
 * Le parseur ne connait rien des categories ni des champs : il produit une
 * matrice de chaines de caracteres et les numeros de ligne d'origine. Toute la
 * semantique metier (mapping, coercition, unicite) vit dans les modules
 * suivants. Cette separation est ce qui rend le parseur testable sans base.
 */
/** Une ligne de donnees, avec son numero de ligne DANS LE FICHIER (en-tete = 1). */
export interface ParsedRow {
    line: number;
    cells: string[];
}
export interface ParsedFile {
    format: ImportFormat;
    /** En-tetes normalises : jamais vides, jamais dupliques. */
    columns: string[];
    rows: ParsedRow[];
    /** Separateur retenu (CSV) ou `null` (XLSX). */
    delimiter: string | null;
    /** Feuille lue (XLSX) ou `null` (CSV). */
    sheetName: string | null;
    /** Encodage retenu (CSV) ou `null` (XLSX). */
    encoding: string | null;
}
/**
 * Determine le format REEL a partir du contenu, jamais de l'extension seule.
 *
 * Le `Content-Type` envoye par le navigateur est purement declaratif (Windows
 * annonce d'ailleurs `application/vnd.ms-excel` pour un simple .csv) : il sert
 * uniquement a departager les cas ou les octets sont ambigus.
 */
export declare function detectFormat(buffer: Buffer, filename: string): ImportFormat;
/** Verifie le plafond de taille propre au format. */
export declare function assertSizeWithinLimit(sizeBytes: number, format: ImportFormat): void;
/**
 * Decode un CSV en texte.
 *
 * Ordre de decision :
 *  1. BOM explicite (UTF-8, UTF-16 LE/BE) — sans ambiguite ;
 *  2. UTF-8, qui est le cas nominal impose par le cahier des charges ;
 *  3. repli windows-1252 si le decodage UTF-8 a produit des caracteres de
 *     remplacement. Ce repli n'est pas du zele : « Enregistrer sous > CSV »
 *     depuis Excel FR produit encore du CP1252 par defaut, et sans lui tous
 *     les accents du fichier arrivent casses en base.
 */
export declare function decodeCsv(buffer: Buffer): {
    text: string;
    encoding: string;
};
/**
 * Choisit le separateur en comptant les occurrences HORS GUILLEMETS sur les
 * premieres lignes. Compter sur l'en-tete seul suffit d'ordinaire, mais un
 * en-tete d'une seule colonne ne departage rien — d'ou l'echantillon.
 */
export declare function detectDelimiter(sample: string): string;
/**
 * Rend les en-tetes utilisables comme cles de mapping : jamais vides, jamais
 * dupliques. Une colonne sans titre devient `Colonne 3` (rang dans le
 * fichier), un doublon `Email` devient `Email (2)`.
 */
export declare function normalizeHeaders(raw: string[]): string[];
export declare function parseImportFile(buffer: Buffer, format: ImportFormat): ParsedFile;
//# sourceMappingURL=parser.d.ts.map