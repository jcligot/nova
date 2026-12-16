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
/** Types MIME acceptés à l'upload. Le sniffing magic-bytes serveur fait foi. */
export const IMPORT_MIME_TYPES = {
    csv: ['text/csv', 'application/csv', 'text/plain', 'application/vnd.ms-excel'],
    xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
};
/** Plafonds de taille, en octets. Appliqués côté client ET côté serveur. */
export const IMPORT_SIZE_LIMITS = {
    csv: 10 * 1024 * 1024,
    xlsx: 20 * 1024 * 1024,
};
/** Nombre de lignes de données renvoyées par `/preview`. */
export const IMPORT_PREVIEW_ROWS = 20;
/** Taille de lot par défaut pour l'exécution transactionnelle. */
export const IMPORT_DEFAULT_BATCH_SIZE = 500;
export const IMPORT_MIN_BATCH_SIZE = 50;
export const IMPORT_MAX_BATCH_SIZE = 5000;
/**
 * Plafond dur du nombre de lignes de données d'un fichier. Sert de garde-fou
 * mémoire : au-delà, l'upload est refusé plutôt que de laisser le parseur
 * matérialiser un tableau non borné.
 */
export const IMPORT_MAX_ROWS = 200_000;
/**
 * `CANCELLED` ne figure pas dans le modèle conceptuel initial mais est requis
 * par « possibilité d'annuler un import en cours » : un job interrompu n'est
 * ni un succès ni un échec technique, et le distinguer évite de déclencher les
 * alertes branchées sur FAILED.
 */
export const IMPORT_JOB_STATUSES = [
    'PENDING',
    'RUNNING',
    'SUCCESS',
    'FAILED',
    'CANCELLED',
];
/** Politique appliquée quand une ligne viole une contrainte d'unicité. */
export const IMPORT_DUPLICATE_STRATEGIES = ['skip', 'fail'];
/** Nombre maximum d'erreurs persistées par job. Au-delà, on ne compte plus que. */
export const IMPORT_MAX_STORED_ERRORS = 5000;
//# sourceMappingURL=imports.js.map