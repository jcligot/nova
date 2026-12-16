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
export declare const PROTECTION_LEVELS: {
    readonly NON_PROTEGE: {
        readonly label: "Non Protégé";
        readonly className: "protection-level--non-protege";
    };
    readonly DIFFUSION_RESTREINTE: {
        readonly label: "Diffusion Restreinte";
        readonly className: "protection-level--diffusion-restreinte";
    };
    readonly SECRET: {
        readonly label: "Secret";
        readonly className: "protection-level--secret";
    };
};
export type ProtectionLevel = keyof typeof PROTECTION_LEVELS;
/** Ordre d'affichage dans la liste déroulante — du moins au plus sensible. */
export declare const PROTECTION_LEVEL_VALUES: ProtectionLevel[];
export declare const DEFAULT_PROTECTION_LEVEL: ProtectionLevel;
/**
 * Garde de type sur une valeur venant de la base ou du réseau.
 *
 * Utilisé pour NORMALISER plutôt que pour rejeter : un niveau inconnu (retour
 * arrière de version, édition SQL à la main) doit retomber sur `NON_PROTEGE`
 * plutôt que faire échouer l'application — mais surtout jamais retomber sur
 * `SECRET`, qui afficherait une classification que personne n'a demandée.
 */
export declare function isProtectionLevel(value: unknown): value is ProtectionLevel;
/** Ramène n'importe quelle entrée à un niveau valide. */
export declare function toProtectionLevel(value: unknown): ProtectionLevel;
/**
 * Branding settings for the Annumica instance. A single-row resource —
 * there is at most one `Branding` per deployment.
 */
export interface Branding {
    /** Name displayed in the sidebar / page title. */
    displayName: string;
    /**
     * URL of the current logo, **relative to the API root**. Null when no
     * logo has been uploaded. The frontend prepends `apiBaseUrl` from the
     * runtime config to build the actual <img> src.
     */
    logoUrl: string | null;
    /** Classification affichée en bandeau. Jamais absente : le backend normalise. */
    protectionLevel: ProtectionLevel;
}
/**
 * Mise à jour partielle : les deux champs sont indépendants, l'écran de
 * personnalisation enregistre le nom et le niveau séparément. Le backend exige
 * qu'au moins un des deux soit fourni.
 */
export interface UpdateBranding {
    displayName?: string;
    protectionLevel?: ProtectionLevel;
}
export declare const ALLOWED_LOGO_MIME_TYPES: readonly ["image/png", "image/jpeg", "image/svg+xml"];
export type LogoMimeType = (typeof ALLOWED_LOGO_MIME_TYPES)[number];
export interface UploadLogo {
    /** Base64-encoded image payload — with or without the `data:…;base64,` prefix. */
    data: string;
    mimeType: LogoMimeType;
}
/** Hard upper bound on accepted logo size (in bytes) — 1 MiB. */
export declare const MAX_LOGO_BYTES: number;
//# sourceMappingURL=branding.d.ts.map