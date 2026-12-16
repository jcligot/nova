import { type ImportContactMapping, type ImportPreviewRequest, type ImportPreviewResponse, type ImportUploadResponse } from '@annumica/shared';
import { validateMapping } from './mapping.service.js';
import { RowValidator } from './validation.js';
export interface UploadInput {
    buffer: Buffer;
    filename: string;
    mimeType: string;
    userId: string;
}
/**
 * Depose un fichier et en extrait la structure.
 *
 * Le fichier est parse integralement des l'upload, avant d'etre stocke : un
 * fichier illisible doit echouer immediatement, avec un message utile, plutot
 * qu'a l'etape 3 quand l'utilisateur a deja construit son mapping.
 */
export declare function handleUpload(input: UploadInput): Promise<ImportUploadResponse>;
/**
 * Valide un mapping contre le fichier reel, sans rien ecrire.
 *
 * Le fichier est valide EN ENTIER (pour que les compteurs valides/invalides et
 * la detection de doublons soient exacts) mais seules les
 * `IMPORT_PREVIEW_ROWS` premieres lignes sont renvoyees. C'est le meme code de
 * validation que l'executor : ce qui s'affiche a l'etape 3 est exactement ce
 * qui se produira a l'etape 4.
 */
export declare function buildPreview(request: ImportPreviewRequest): Promise<ImportPreviewResponse>;
/**
 * Fabrique un validateur pret a l'emploi : schema Zod de la categorie, table
 * des pays, et valeurs deja presentes pour les champs uniques.
 */
export declare function createValidator(fields: Parameters<typeof validateMapping>[2], mapping: Record<string, number>, columns: string[], categoryId: number, contactMapping?: ImportContactMapping): Promise<RowValidator>;
/** Verifie que le mapping couvre tous les champs obligatoires. */
export declare function assertRequiredFieldsMapped(missingRequiredFields: {
    fieldId: number;
    label: string;
}[]): void;
//# sourceMappingURL=service.d.ts.map