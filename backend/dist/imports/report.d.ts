import { type ImportReport } from '@annumica/shared';
export declare function buildReport(jobId: string): Promise<ImportReport>;
/**
 * Rapport d'erreurs au format CSV, pret a etre ouvert dans Excel puis corrige
 * ligne par ligne. Les colonnes sont volontairement dans l'ordre de lecture
 * d'un correcteur : ou (ligne, champ), quoi (valeur), pourquoi (erreur).
 *
 * Les valeurs passent par `buildCsv`, qui neutralise les formules : un fichier
 * d'erreurs contient par construction les cellules les plus douteuses de
 * l'import, c'est le dernier endroit ou relacher cette garde.
 */
export declare function buildErrorCsv(jobId: string): Promise<{
    filename: string;
    content: string;
}>;
//# sourceMappingURL=report.d.ts.map