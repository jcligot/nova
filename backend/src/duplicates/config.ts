import { z } from 'zod';
import { DUPLICATE_THRESHOLD_MAX, DUPLICATE_THRESHOLD_MIN } from '@annumica/shared';

/**
 * Reglages du scan de doublons.
 *
 * Meme contrat que `search/config.ts` : des defauts qui marchent sur un
 * environnement vide, et un refus BRUYANT en cas de faute de frappe dans un
 * `.env` de deploiement. Un `DUPLICATES_THRESHOLD=O.8` (lettre O) qui
 * retomberait silencieusement sur le defaut ferait croire a un reglage pris en
 * compte alors qu'il ne l'est pas.
 */
export const DuplicatesConfigSchema = z.object({
  /**
   * Seuil par defaut du rapport, quand la requete n'en impose pas. 0,8 est le
   * point ou une faute de frappe et une abreviation sont vues sans que deux
   * homonymes d'une meme ville remontent.
   */
  threshold: z.coerce.number().min(DUPLICATE_THRESHOLD_MIN).max(DUPLICATE_THRESHOLD_MAX).default(0.8),
  /**
   * Au-dela de ce nombre d'entrees, la categorie n'est pas analysee du tout.
   * Le scan est synchrone dans la requete HTTP : mieux vaut annoncer un refus
   * net qu'occuper un replica pendant une minute et rendre un 504.
   */
  maxEntries: z.coerce.number().int().min(1).default(20_000),
  /**
   * Plafond de paires notees. Le blocking ramene deja le nombre de candidats
   * tres en dessous du n(n-1)/2 theorique ; ce plafond est la pour le cas
   * pathologique (une categorie ou toutes les entrees partagent leurs mots),
   * et il est signale par `truncated` dans le rapport.
   */
  maxPairs: z.coerce.number().int().min(1).default(400_000),
  /**
   * Nombre de groupes renvoyes, les mieux notes d'abord. Le surplus est
   * compte dans `omittedGroups` : un rapport de 5 000 groupes n'est pas
   * exploitable, et le charger dans le navigateur ne le rend pas plus lisible.
   */
  maxGroups: z.coerce.number().int().min(1).default(200),
});

export type DuplicatesConfig = z.infer<typeof DuplicatesConfigSchema>;

/** Champ du schema -> variable d'environnement, pour nommer ce que l'operateur a tape. */
const ENV_NAMES: Record<string, string> = {
  threshold: 'DUPLICATES_THRESHOLD',
  maxEntries: 'DUPLICATES_MAX_ENTRIES',
  maxPairs: 'DUPLICATES_MAX_PAIRS',
  maxGroups: 'DUPLICATES_MAX_GROUPS',
};

export function loadDuplicatesConfigFromEnv(
  env: NodeJS.ProcessEnv = process.env
): DuplicatesConfig {
  const raw: Record<string, unknown> = {
    threshold: env.DUPLICATES_THRESHOLD,
    maxEntries: env.DUPLICATES_MAX_ENTRIES,
    maxPairs: env.DUPLICATES_MAX_PAIRS,
    maxGroups: env.DUPLICATES_MAX_GROUPS,
  };

  const cleaned = Object.fromEntries(
    Object.entries(raw).filter(([, value]) => value !== undefined && value !== '')
  );

  const parsed = DuplicatesConfigSchema.safeParse(cleaned);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => {
        const field = String(issue.path[0] ?? '');
        return `${ENV_NAMES[field] ?? (field || '<root>')}: ${issue.message}`;
      })
      .join('; ');
    throw new Error(`Invalid duplicates configuration: ${issues}`);
  }

  return parsed.data;
}

let cached: DuplicatesConfig | null = null;

/** Configuration memoisee. Le premier appel valide, les suivants sont gratuits. */
export function getDuplicatesConfig(): DuplicatesConfig {
  cached ??= loadDuplicatesConfigFromEnv();
  return cached;
}

/** Point de test — oublie la configuration memoisee. */
export function resetDuplicatesConfig(): void {
  cached = null;
}

/**
 * Ramene un seuil demande par un client dans les bornes acceptees. Une valeur
 * absente ou illisible retombe sur le defaut configure plutot que de faire
 * echouer la requete : le seuil est un curseur d'affichage, pas une donnee.
 */
export function clampThreshold(requested: unknown, fallback: number): number {
  const value = typeof requested === 'number' ? requested : Number.parseFloat(String(requested ?? ''));
  if (!Number.isFinite(value)) return fallback;
  return Math.min(DUPLICATE_THRESHOLD_MAX, Math.max(DUPLICATE_THRESHOLD_MIN, value));
}
