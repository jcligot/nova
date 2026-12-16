import * as React from 'react';
import { cn } from '@/lib/utils';

export interface ProgressProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Avancement en pourcentage. Les valeurs hors [0, 100] sont ramenées dans l'intervalle. */
  value: number;
  /** Indéterminé : anime la barre au lieu d'afficher une position. */
  indeterminate?: boolean;
}

/**
 * Barre de progression. Volontairement sans dépendance Radix : le composant
 * n'a ni état, ni interaction, ni piège d'accessibilité au-delà des attributs
 * ARIA posés ici.
 */
const Progress = React.forwardRef<HTMLDivElement, ProgressProps>(
  ({ className, value, indeterminate = false, ...props }, ref) => {
    const clamped = Math.min(100, Math.max(0, Number.isFinite(value) ? value : 0));
    return (
      <div
        ref={ref}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={indeterminate ? undefined : clamped}
        className={cn('relative h-2 w-full overflow-hidden rounded-full bg-secondary', className)}
        {...props}
      >
        <div
          className={cn(
            'h-full rounded-full bg-primary transition-all duration-300',
            indeterminate && 'w-1/3 animate-pulse',
          )}
          style={indeterminate ? undefined : { width: `${clamped}%` }}
        />
      </div>
    );
  },
);
Progress.displayName = 'Progress';

export { Progress };
