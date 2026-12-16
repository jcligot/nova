/**
 * Niveau de protection (classification d'affichage) de l'instance.
 *
 * Les **valeurs techniques** (les clés) sont ce qui circule et se stocke ; les
 * **libellés** sont ce qui s'affiche. Les séparer n'est pas cosmétique : un
 * libellé est du texte d'interface, il peut être reformulé ou traduit, et si
 * la base contenait « Diffusion Restreinte » un simple ajustement de casse
 * casserait la lecture de toutes les lignes existantes.
 *
 * La classe CSS est portée ici plutôt que déduite dans le composant, pour que
 * l'ajout d'un niveau soit une seule entrée dans cette table.
 */
export const PROTECTION_LEVELS = {
    NON_PROTEGE: {
        label: 'Non Protégé',
        className: 'protection-level--non-protege',
    },
    DIFFUSION_RESTREINTE: {
        label: 'Diffusion Restreinte',
        className: 'protection-level--diffusion-restreinte',
    },
    SECRET: {
        label: 'Secret',
        className: 'protection-level--secret',
    },
};
/** Ordre d'affichage dans la liste déroulante — du moins au plus sensible. */
export const PROTECTION_LEVEL_VALUES = Object.keys(PROTECTION_LEVELS);
export const DEFAULT_PROTECTION_LEVEL = 'NON_PROTEGE';
/**
 * Garde de type sur une valeur venant de la base ou du réseau.
 *
 * Utilisé pour NORMALISER plutôt que pour rejeter : un niveau inconnu (retour
 * arrière de version, édition SQL à la main) doit retomber sur `NON_PROTEGE`
 * plutôt que faire échouer l'application — mais surtout jamais retomber sur
 * `SECRET`, qui afficherait une classification que personne n'a demandée.
 */
export function isProtectionLevel(value) {
    return typeof value === 'string' && Object.prototype.hasOwnProperty.call(PROTECTION_LEVELS, value);
}
/** Ramène n'importe quelle entrée à un niveau valide. */
export function toProtectionLevel(value) {
    return isProtectionLevel(value) ? value : DEFAULT_PROTECTION_LEVEL;
}
export const ALLOWED_LOGO_MIME_TYPES = [
    'image/png',
    'image/jpeg',
    'image/svg+xml',
];
/** Hard upper bound on accepted logo size (in bytes) — 1 MiB. */
export const MAX_LOGO_BYTES = 1024 * 1024;
//# sourceMappingURL=branding.js.map