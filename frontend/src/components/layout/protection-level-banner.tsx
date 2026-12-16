import { PROTECTION_LEVELS } from '@annumica/shared';
import { useBranding } from '@/contexts/branding-context';
import { cn } from '@/lib/utils';

/**
 * Bandeau de classification, en haut de l'application.
 *
 * Aucune logique métier : il lit le niveau courant dans le contexte de
 * personnalisation, affiche son libellé et applique la classe CSS déclarée
 * avec lui dans `PROTECTION_LEVELS`. Ajouter un niveau ne touche donc pas ce
 * fichier — une entrée dans la table partagée et une règle dans `index.css`.
 *
 * Il est monté hors de la zone de défilement (voir `layout.tsx`), donc il
 * reste visible quelle que soit la page et quelle que soit la position dans
 * un contenu long. Il coûte une trentaine de pixels de hauteur : le contenu
 * n'est pas recouvert, seulement décalé d'autant.
 *
 * Accessibilité : le LIBELLÉ porte l'information, la couleur ne fait que la
 * renforcer — un daltonien ou une impression en noir et blanc lisent la même
 * chose. Le `role="status"` fait annoncer le changement par un lecteur
 * d'écran au moment où l'administrateur bascule le niveau, sans voler le
 * focus.
 */
export function ProtectionLevelBanner() {
  const { protectionLevel } = useBranding();
  const { label, className } = PROTECTION_LEVELS[protectionLevel];

  return (
    <div
      role="status"
      aria-live="polite"
      className="shrink-0 border-b bg-[hsl(var(--protection-banner-bg))]"
    >
      <p
        className={cn(
          'px-4 py-1.5 text-center text-sm font-semibold uppercase tracking-wide sm:text-base',
          className,
        )}
      >
        <span className="sr-only">Niveau de protection : </span>
        {label}
      </p>
    </div>
  );
}
