import { useEffect, useState, type ReactNode } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from '@/components/ui/dialog';

interface ConfirmDeleteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  /**
   * Texte exact que l'utilisateur doit ressaisir. Affiché tel quel dans le
   * dialogue : le garde-fou vise la faute d'attention, pas la mémoire.
   */
  expected: string;
  /** Ce qui sera détruit en cascade — chiffré si possible. */
  impact?: ReactNode;
  confirmLabel?: string;
  onConfirm: () => Promise<void>;
}

/**
 * Suppression irréversible protégée par une ressaisie du nom.
 *
 * Le `window.confirm()` natif qu'il remplace était validable d'un Entrée
 * réflexe, sans que rien dans la boîte ne dise *quelle* catégorie allait
 * partir. Ici le bouton reste inerte tant que le nom exact n'est pas retapé :
 * l'action demande de lire l'écran, ce qu'un clic de trop ne fait pas.
 *
 * La comparaison est stricte à la casse et aux accents près — c'est le
 * frottement recherché. Seuls les espaces de tête et de fin sont ignorés, un
 * copier-coller en attrape souvent un et il n'ouvre sur aucun autre nom.
 */
export function ConfirmDeleteDialog({
  open,
  onOpenChange,
  title,
  description,
  expected,
  impact,
  confirmLabel = 'Supprimer définitivement',
  onConfirm,
}: ConfirmDeleteDialogProps) {
  const [typed, setTyped] = useState('');
  const [pending, setPending] = useState(false);

  // Repartir d'un champ vide à chaque ouverture : une saisie laissée par une
  // tentative précédente rendrait le bouton actif d'emblée, ce qui annulerait
  // exactement la protection recherchée.
  useEffect(() => {
    if (open) {
      setTyped('');
      setPending(false);
    }
  }, [open]);

  const matches = typed.trim() === expected;

  const submit = async () => {
    if (!matches || pending) return;
    setPending(true);
    try {
      await onConfirm();
      onOpenChange(false);
    } finally {
      // Le dialogue reste ouvert en cas d'échec pour que le message d'erreur
      // du toast soit lisible à côté de ce qu'on essayait de supprimer.
      setPending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-destructive" aria-hidden="true" />
            {title}
          </DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>

        {impact && (
          <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">
            {impact}
          </div>
        )}

        <div className="space-y-2">
          <Label htmlFor="confirm-delete-input">
            Pour confirmer, saisissez{' '}
            <span className="font-mono font-semibold text-foreground">{expected}</span>
          </Label>
          <Input
            id="confirm-delete-input"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void submit();
              }
            }}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
            aria-invalid={typed.length > 0 && !matches}
            placeholder={expected}
          />
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Annuler
          </Button>
          <Button variant="destructive" onClick={submit} disabled={!matches || pending}>
            {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
