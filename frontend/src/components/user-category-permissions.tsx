import { AlertCircle, Loader2 } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { getIconByName } from '@/components/icon-picker';
import type { Category } from '@annumica/shared';
import { cn } from '@/lib/utils';

export interface UserCategoryPermissionsProps {
  categories: Category[];
  /** Catégories actuellement cochées. */
  selected: number[];
  onChange: (categoryIds: number[]) => void;
  loading?: boolean;
  /** Passe à `true` après une tentative de soumission invalide. */
  showError?: boolean;
  disabled?: boolean;
}

/**
 * Périmètre de catégories d'un compte `annumica-user`.
 *
 * Ce bloc n'apparaît que lorsque le rôle est coché : hors de ce rôle il n'a
 * pas de sens, et l'afficher grisé en permanence encombrerait un formulaire
 * déjà long.
 *
 * La validation « au moins une catégorie » est délibérément un message
 * d'erreur et non un simple bouton grisé : un bouton inerte sans explication
 * laisse l'administrateur chercher ce qui bloque. L'erreur ne s'affiche
 * qu'après une tentative de soumission (`showError`), pour ne pas accueillir
 * un formulaire vierge par un message rouge.
 */
export function UserCategoryPermissions({
  categories,
  selected,
  onChange,
  loading = false,
  showError = false,
  disabled = false,
}: UserCategoryPermissionsProps) {
  const selectedSet = new Set(selected);
  const allSelected = categories.length > 0 && selected.length === categories.length;
  const someSelected = selected.length > 0 && !allSelected;
  const invalid = showError && selected.length === 0;

  const toggle = (categoryId: number) => {
    onChange(
      selectedSet.has(categoryId)
        ? selected.filter((id) => id !== categoryId)
        : [...selected, categoryId],
    );
  };

  const toggleAll = () => {
    // Le cas « partiellement coché » bascule vers tout coché plutôt que vers
    // tout décocher : depuis un état intermédiaire, l'intention d'un clic sur
    // la case globale est d'étendre, jamais de perdre la sélection en cours.
    onChange(allSelected ? [] : categories.map((c) => c.id));
  };

  return (
    <div
      className={cn(
        'space-y-3 rounded-md border p-3',
        invalid && 'border-destructive',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <Label>Catégories accessibles</Label>
          <p className="text-xs text-muted-foreground">
            Ce rôle ne donne accès qu'aux catégories cochées ici.
          </p>
        </div>
        {!loading && categories.length > 0 && (
          <span className="shrink-0 text-xs text-muted-foreground">
            {selected.length} / {categories.length}
          </span>
        )}
      </div>

      {loading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          Chargement des catégories…
        </p>
      ) : categories.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          Aucune catégorie n'existe encore. Créez-en une avant d'attribuer ce rôle.
        </p>
      ) : (
        <>
          <label className="flex cursor-pointer items-center gap-2 border-b pb-2 text-sm font-medium">
            <Checkbox
              checked={allSelected ? true : someSelected ? 'indeterminate' : false}
              onCheckedChange={toggleAll}
              disabled={disabled}
              aria-label="Tout sélectionner"
            />
            Tout sélectionner
          </label>

          <div className="max-h-48 space-y-2 overflow-y-auto">
            {categories.map((cat) => {
              const Icon = getIconByName(cat.icon);
              return (
                <label
                  key={cat.id}
                  className="flex cursor-pointer items-center gap-2 text-sm"
                >
                  <Checkbox
                    checked={selectedSet.has(cat.id)}
                    onCheckedChange={() => toggle(cat.id)}
                    disabled={disabled}
                  />
                  {Icon ? (
                    <span
                      className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-white"
                      style={{ backgroundColor: cat.color || 'hsl(var(--primary))' }}
                      aria-hidden="true"
                    >
                      <Icon className="h-3 w-3" />
                    </span>
                  ) : (
                    <span
                      className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: cat.color || 'hsl(var(--primary))' }}
                      aria-hidden="true"
                    />
                  )}
                  <span className="truncate">{cat.label}</span>
                  {!cat.visible && (
                    <span className="shrink-0 text-xs text-muted-foreground">(masquée)</span>
                  )}
                </label>
              );
            })}
          </div>
        </>
      )}

      {invalid && (
        <p role="alert" className="flex items-center gap-1.5 text-sm text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          Sélectionnez au moins une catégorie.
        </p>
      )}
    </div>
  );
}
