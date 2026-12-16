/**
 * Contrat d'import CSV / Excel vers une catégorie dynamique.
 *
 * Le flux est en trois appels serveur, dans cet ordre :
 *
 *   1. POST /api/imports/upload    → dépose le fichier, renvoie un `fileId`
 *                                    + les en-têtes détectés.
 *   2. POST /api/imports/preview   → valide un mapping colonne → champ sans
 *                                    rien écrire dans `entries`.
 *   3. POST /api/imports/execute   → crée un ImportJob et écrit par lots.
 *
 * Le mapping est intentionnellement typé `Record<string, number>` — clé =
 * en-tête EXACT tel qu'il apparaît dans le fichier, valeur = `FieldDefinition.id`.
 * On indexe par identifiant numérique et non par nom de champ pour rester
 * cohérent avec `EntryWithValues.values`, lui aussi indexé par `fieldId`.
 */
import type { ContactChannel, ContactLabel } from './contacts.js';
/** Types MIME acceptés à l'upload. Le sniffing magic-bytes serveur fait foi. */
export declare const IMPORT_MIME_TYPES: {
    readonly csv: readonly ["text/csv", "application/csv", "text/plain", "application/vnd.ms-excel"];
    readonly xlsx: readonly ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"];
};
export type ImportFormat = 'csv' | 'xlsx';
/** Plafonds de taille, en octets. Appliqués côté client ET côté serveur. */
export declare const IMPORT_SIZE_LIMITS: Record<ImportFormat, number>;
/** Nombre de lignes de données renvoyées par `/preview`. */
export declare const IMPORT_PREVIEW_ROWS = 20;
/** Taille de lot par défaut pour l'exécution transactionnelle. */
export declare const IMPORT_DEFAULT_BATCH_SIZE = 500;
export declare const IMPORT_MIN_BATCH_SIZE = 50;
export declare const IMPORT_MAX_BATCH_SIZE = 5000;
/**
 * Plafond dur du nombre de lignes de données d'un fichier. Sert de garde-fou
 * mémoire : au-delà, l'upload est refusé plutôt que de laisser le parseur
 * matérialiser un tableau non borné.
 */
export declare const IMPORT_MAX_ROWS = 200000;
/**
 * `CANCELLED` ne figure pas dans le modèle conceptuel initial mais est requis
 * par « possibilité d'annuler un import en cours » : un job interrompu n'est
 * ni un succès ni un échec technique, et le distinguer évite de déclencher les
 * alertes branchées sur FAILED.
 */
export declare const IMPORT_JOB_STATUSES: readonly ["PENDING", "RUNNING", "SUCCESS", "FAILED", "CANCELLED"];
export type ImportJobStatus = (typeof IMPORT_JOB_STATUSES)[number];
/** Politique appliquée quand une ligne viole une contrainte d'unicité. */
export declare const IMPORT_DUPLICATE_STRATEGIES: readonly ["skip", "fail"];
export type ImportDuplicateStrategy = (typeof IMPORT_DUPLICATE_STRATEGIES)[number];
/** Erreur attachée à une ligne. `line` est le numéro de ligne DU FICHIER (en-tête = 1). */
export interface ImportRowError {
    line: number;
    /** Nom du champ cible, ou `null` pour une erreur portant sur la ligne entière. */
    field: string | null;
    value: string;
    error: string;
}
export interface ImportUploadResponse {
    fileId: string;
    filename: string;
    format: ImportFormat;
    /** En-têtes de la première ligne, dans l'ordre du fichier. */
    columns: string[];
    /** Nombre de lignes de données (en-tête exclu). */
    rowCount: number;
    /** Séparateur retenu pour un CSV (`,` ou `;`). `null` pour un XLSX. */
    delimiter: string | null;
    /** Feuille lue pour un XLSX (la première non vide). `null` pour un CSV. */
    sheetName: string | null;
    /** Expiration du fichier temporaire (ISO 8601). */
    expiresAt: string;
}
/** Mapping en-tête de colonne → identifiant de champ dynamique. */
export type ImportMapping = Record<string, number>;
/**
 * Cible « coordonnée » d'une colonne : le panneau Coordonnées d'une entrée
 * (table `entry_contacts`) n'est PAS un champ dynamique — il a sa propre table,
 * son propre éditeur, et il est présent sur toutes les catégories. Une colonne
 * de téléphone ou d'email doit donc pouvoir viser cette table plutôt qu'un
 * `field_definitions.id`, sinon les données importées atterrissent ailleurs que
 * les saisies manuelles.
 */
export interface ImportContactTarget {
    channel: ContactChannel;
    label: ContactLabel;
    /**
     * Mot-clé libre du numéro, déduit de l'en-tête de colonne
     * (`parsePhoneColumnHeader`) : une colonne « Tél astreinte » vise
     * Téléphone/`autre` et porte le mot-clé « astreinte ».
     *
     * N'a de sens que pour un TÉLÉPHONE de type `autre` — la seule combinaison
     * pour laquelle `entry_contacts.keyword` existe. Optionnel, et c'est
     * essentiel : les `contact_mapping` déjà stockés en base n'en portent aucun,
     * et l'import retombe alors sur l'en-tête complet, comme avant.
     */
    keyword?: string | null;
}
/**
 * Mapping en-tête de colonne → coordonnée.
 *
 * Contrairement à `ImportMapping`, plusieurs colonnes PEUVENT viser la même
 * cible : une entrée porte légitimement deux numéros professionnels
 * (« Tél 1 », « Tél 2 »). L'ordre des colonnes du fichier fixe l'ordre
 * d'affichage des contacts.
 */
export type ImportContactMapping = Record<string, ImportContactTarget>;
/** Proposition automatique de coordonnée, avec l'indice qui l'a déclenchée. */
export interface ImportContactSuggestion {
    column: string;
    target: ImportContactTarget;
    /** `channel` seul détecté (libellé par défaut), ou canal ET libellé. */
    matched: 'channel' | 'channel+label';
}
/** Une proposition de mapping automatique, avec sa provenance. */
export interface ImportMappingSuggestion {
    column: string;
    fieldId: number;
    fieldLabel: string;
    /** `exact` > `case` > `normalized` > `slug`, par ordre de confiance décroissante. */
    strategy: 'exact' | 'case' | 'normalized' | 'slug';
}
export interface ImportPreviewRequest {
    fileId: string;
    categoryId: number;
    /**
     * Omis au premier appel : le serveur renvoie alors le mapping suggéré.
     * Fournir `mapping` sans `contactMapping` vaut « aucune coordonnée » — les
     * deux sont solidaires une fois que le client prend la main.
     */
    mapping?: ImportMapping;
    contactMapping?: ImportContactMapping;
}
export interface ImportPreviewRow {
    line: number;
    /** Valeurs déjà coercées et normalisées, indexées par `fieldId`. */
    values: Record<number, string>;
    /** Coordonnées déjà validées, dans l'ordre des colonnes du fichier. */
    contacts: ImportContactValue[];
    errors: ImportRowError[];
}
/** Une coordonnée prête à être écrite dans `entry_contacts`. */
export interface ImportContactValue extends ImportContactTarget {
    value: string;
    /**
     * Mot-clé libre, renseigné pour les numéros de type `autre`.
     *
     * L'import le déduit de l'EN-TÊTE DE COLONNE : c'est déjà le libellé libre
     * que le tableur associe au numéro, exactement ce que le formulaire fait
     * saisir à la main. Sans lui, l'import serait le seul chemin capable
     * d'écrire un `autre` sans mot-clé — donc une entrée que le formulaire
     * refuserait ensuite d'enregistrer.
     */
    keyword?: string | null;
}
export interface ImportPreviewResponse {
    fileId: string;
    categoryId: number;
    columns: string[];
    /** Mapping effectivement appliqué (celui fourni, ou celui déduit). */
    mapping: ImportMapping;
    contactMapping: ImportContactMapping;
    suggestions: ImportMappingSuggestion[];
    contactSuggestions: ImportContactSuggestion[];
    /** Champs `required` de la catégorie qu'aucune colonne n'alimente. */
    missingRequiredFields: {
        fieldId: number;
        label: string;
    }[];
    rows: ImportPreviewRow[];
    /**
     * Premières lignes BRUTES, alignées sur `columns`. Distinct de `rows`, qui
     * contient des valeurs déjà coercées et indexées par `fieldId` : à l'étape de
     * correspondance, l'utilisateur a besoin de voir le contenu réel du fichier
     * pour décider à quel champ rattacher une colonne.
     */
    sampleRows: string[][];
    totalRows: number;
    validRows: number;
    invalidRows: number;
    duplicateRows: number;
    /** Échantillon d'erreurs, plafonné — le rapport complet vient après exécution. */
    errors: ImportRowError[];
    /** `true` quand `errors` a été tronqué. */
    errorsTruncated: boolean;
}
export interface ImportExecuteOptions {
    batchSize?: number;
    onDuplicate?: ImportDuplicateStrategy;
    /**
     * `true` (défaut) : les lignes invalides sont journalisées et ignorées, le
     * reste est importé. `false` : la première ligne invalide fait échouer le job
     * et aucun lot n'est conservé.
     */
    skipInvalidRows?: boolean;
}
export interface ImportExecuteRequest {
    fileId: string;
    categoryId: number;
    mapping: ImportMapping;
    contactMapping?: ImportContactMapping;
    options?: ImportExecuteOptions;
}
export interface ImportJob {
    id: string;
    categoryId: number;
    fileId: string;
    filename: string;
    status: ImportJobStatus;
    totalRows: number;
    processedRows: number;
    importedRows: number;
    skippedRows: number;
    errorRows: number;
    /** Message d'échec global (job FAILED), sinon `null`. */
    error: string | null;
    createdBy: string;
    createdAt: string;
    startedAt: string | null;
    finishedAt: string | null;
}
/** Payload de `GET /api/imports/:id` — poll de progression. */
export interface ImportProgress extends ImportJob {
    /** Entier 0–100, dérivé de `processedRows / totalRows`. */
    percent: number;
}
/** Payload de `GET /api/imports/:id/report`. */
export interface ImportReport {
    job: ImportJob;
    errors: ImportRowError[];
    /** `true` quand `errors` est tronqué (voir `errorCount` pour le total réel). */
    errorsTruncated: boolean;
    errorCount: number;
}
/** Nombre maximum d'erreurs persistées par job. Au-delà, on ne compte plus que. */
export declare const IMPORT_MAX_STORED_ERRORS = 5000;
//# sourceMappingURL=imports.d.ts.map