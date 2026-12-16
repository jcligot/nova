import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

export const IMPORT_STEPS = [
  { key: 'category', label: 'Catégorie' },
  { key: 'upload', label: 'Fichier' },
  { key: 'mapping', label: 'Correspondance' },
  { key: 'run', label: 'Import' },
] as const;

export type ImportStepKey = (typeof IMPORT_STEPS)[number]['key'];

interface ImportStepperProps {
  current: number;
  /** Autorise le retour en arrière sur une étape déjà franchie. */
  onGoTo?: (index: number) => void;
}

/**
 * Fil d'Ariane des quatre étapes. Les étapes franchies restent cliquables :
 * corriger un mapping ne doit pas obliger à recommencer l'upload.
 */
export function ImportStepper({ current, onGoTo }: ImportStepperProps) {
  return (
    <ol className="flex items-center gap-2" aria-label="Étapes de l'import">
      {IMPORT_STEPS.map((step, index) => {
        const done = index < current;
        const active = index === current;
        const clickable = done && onGoTo !== undefined;

        return (
          <li key={step.key} className="flex flex-1 items-center gap-2">
            <button
              type="button"
              disabled={!clickable}
              onClick={clickable ? () => onGoTo(index) : undefined}
              aria-current={active ? 'step' : undefined}
              className={cn(
                'flex items-center gap-2 rounded-md px-2 py-1 text-sm transition-colors',
                clickable && 'hover:bg-accent',
                !clickable && 'cursor-default',
              )}
            >
              <span
                className={cn(
                  'flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs font-medium',
                  done && 'border-primary bg-primary text-primary-foreground',
                  active && 'border-primary text-primary',
                  !done && !active && 'border-muted-foreground/30 text-muted-foreground',
                )}
              >
                {done ? <Check className="h-4 w-4" /> : index + 1}
              </span>
              <span
                className={cn(
                  'hidden sm:inline',
                  active ? 'font-medium text-foreground' : 'text-muted-foreground',
                )}
              >
                {step.label}
              </span>
            </button>
            {index < IMPORT_STEPS.length - 1 && (
              <span
                aria-hidden
                className={cn('h-px flex-1', done ? 'bg-primary' : 'bg-border')}
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}
