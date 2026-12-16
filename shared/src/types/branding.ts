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
} as const;

export type ProtectionLevel = keyof typeof PROTECTION_LEVELS;

/** Ordre d'affichage dans la liste déroulante — du moins au plus sensible. */
export const PROTECTION_LEVEL_VALUES = Object.keys(PROTECTION_LEVELS) as ProtectionLevel[];

export const DEFAULT_PROTECTION_LEVEL: ProtectionLevel = 'NON_PROTEGE';

/**
 * Garde de type sur une valeur venant de la base ou du réseau.
 *
 * Utilisé pour NORMALISER plutôt que pour rejeter : un niveau inconnu (retour
 * arrière de version, édition SQL à la main) doit retomber sur `NON_PROTEGE`
 * plutôt que faire échouer l'application — mais surtout jamais retomber sur
 * `SECRET`, qui afficherait une classification que personne n'a demandée.
 */
export function isProtectionLevel(value: unknown): value is ProtectionLevel {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(PROTECTION_LEVELS, value);
}

/** Ramène n'importe quelle entrée à un niveau valide. */
export function toProtectionLevel(value: unknown): ProtectionLevel {
  return isProtectionLevel(value) ? value : DEFAULT_PROTECTION_LEVEL;
}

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

export const ALLOWED_LOGO_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/svg+xml',
] as const;

export type LogoMimeType = (typeof ALLOWED_LOGO_MIME_TYPES)[number];

export interface UploadLogo {
  /** Base64-encoded image payload — with or without the `data:…;base64,` prefix. */
  data: string;
  mimeType: LogoMimeType;
}

/** Hard upper bound on accepted logo size (in bytes) — 1 MiB. */
export const MAX_LOGO_BYTES = 1024 * 1024;
