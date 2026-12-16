import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type {
  AdminUserSummary,
  Category,
  CreateAdminUserInput,
  UpdateAdminUserInput,
} from '@annumica/shared';
import { ROLES } from '@annumica/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { UserCategoryPermissions } from '@/components/user-category-permissions';
import { useToast } from '@/hooks/use-toast';
import { categoriesApi, usersApi } from '@/lib/api';

export interface UserFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Existing user to edit; pass null for "create mode". */
  user: AdminUserSummary | null;
  availableGroups: string[];
  onSaved: (user: AdminUserSummary) => void;
}

interface FormState {
  username: string;
  email: string;
  firstName: string;
  lastName: string;
  enabled: boolean;
  groups: string[];
  password: string;
  temporaryPassword: boolean;
}

const emptyForm: FormState = {
  username: '',
  email: '',
  firstName: '',
  lastName: '',
  enabled: true,
  groups: [],
  password: '',
  temporaryPassword: false,
};

export function UserFormDialog({
  open,
  onOpenChange,
  user,
  availableGroups,
  onSaved,
}: UserFormDialogProps) {
  const isEdit = user !== null;
  const { toast } = useToast();
  const [form, setForm] = useState<FormState>(emptyForm);
  const [saving, setSaving] = useState(false);

  // Périmètre de catégories — n'a de sens que pour un compte `annumica-user`.
  const [categories, setCategories] = useState<Category[]>([]);
  const [categoriesLoading, setCategoriesLoading] = useState(false);
  const [allowedCategories, setAllowedCategories] = useState<number[]>([]);
  const [scopeTouched, setScopeTouched] = useState(false);

  const isScopedRole = form.groups.includes(ROLES.USER) && !form.groups.includes(ROLES.ADMIN);

  // Sync form state when the dialog opens or the target user changes.
  useEffect(() => {
    if (open) {
      setForm(
        user
          ? {
              username: user.username,
              email: user.email,
              firstName: user.firstName,
              lastName: user.lastName,
              enabled: user.enabled,
              groups: [...user.groups].filter((g) => availableGroups.includes(g)),
              password: '',
              temporaryPassword: false,
            }
          : emptyForm,
      );
      setScopeTouched(false);
      setAllowedCategories([]);
    }
  }, [open, user, availableGroups]);

  // Les catégories sont chargées à l'ouverture, et non au moment où le rôle
  // est coché : ce sont deux appels réseau que l'on préfère payer pendant que
  // l'administrateur remplit l'identité plutôt que de faire apparaître un bloc
  // vide qui se remplit une seconde plus tard.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setCategoriesLoading(true);

    const permissions = user
      ? usersApi.getCategories(user.id).then((p) => p.categoryIds)
      : Promise.resolve<number[]>([]);

    Promise.all([categoriesApi.list(), permissions])
      .then(([list, granted]) => {
        if (cancelled) return;
        setCategories(list);
        setAllowedCategories(granted);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        toast({
          title: 'Périmètre indisponible',
          description: err instanceof Error ? err.message : String(err),
          variant: 'destructive',
        });
      })
      .finally(() => {
        if (!cancelled) setCategoriesLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, user]);

  const toggleGroup = (group: string) => {
    setForm((prev) => ({
      ...prev,
      groups: prev.groups.includes(group)
        ? prev.groups.filter((g) => g !== group)
        : [...prev.groups, group],
    }));
  };

  const handleSubmit = async () => {
    // Exigence 3 : la sélection vide bloque la soumission et affiche l'erreur,
    // plutôt que de laisser partir un compte au périmètre vide — c'est-à-dire
    // un compte qui ne verrait rien, sans que personne l'ait voulu.
    if (isScopedRole && allowedCategories.length === 0) {
      setScopeTouched(true);
      return;
    }

    setSaving(true);
    try {
      let result: AdminUserSummary;
      if (isEdit && user) {
        const patch: UpdateAdminUserInput = {
          email: form.email,
          firstName: form.firstName,
          lastName: form.lastName,
          enabled: form.enabled,
          groups: form.groups,
        };
        result = await usersApi.update(user.id, patch);
        if (form.password) {
          await usersApi.setPassword(user.id, {
            password: form.password,
            temporary: form.temporaryPassword,
          });
        }
        if (isScopedRole) {
          await usersApi.setCategories(result.id, { categoryIds: allowedCategories });
        }
        toast({ title: 'Utilisateur mis à jour' });
      } else {
        const payload: CreateAdminUserInput = {
          username: form.username.trim(),
          email: form.email.trim(),
          firstName: form.firstName,
          lastName: form.lastName,
          enabled: form.enabled,
          groups: form.groups,
          password: form.password || undefined,
          temporaryPassword: form.temporaryPassword,
        };
        result = await usersApi.create(payload);
        // Après la création seulement : l'identifiant du compte n'existe pas
        // avant que l'IdP ne l'ait attribué.
        if (isScopedRole) {
          await usersApi.setCategories(result.id, { categoryIds: allowedCategories });
        }
        toast({ title: 'Utilisateur créé' });
      }
      onSaved(result);
      onOpenChange(false);
    } catch (err) {
      toast({
        title: 'Erreur',
        description: err instanceof Error ? err.message : String(err),
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  const submitDisabled =
    saving ||
    !form.username.trim() ||
    !form.email.trim() ||
    (!isEdit && form.password.length > 0 && form.password.length < 4);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/*
        Formulaire long (identite, mot de passe, groupes) : un clic a cote ne
        doit pas le faire disparaitre avec la saisie en cours. Fermeture par la
        croix, par Annuler ou par Echap.
      */}
      <DialogContent className="max-w-lg" dismissOnOutsideClick={false}>
        <DialogHeader>
          <DialogTitle>{isEdit ? 'Modifier un utilisateur' : 'Nouvel utilisateur'}</DialogTitle>
          <DialogDescription>
            {isEdit
              ? 'Les modifications sont propagées à Keycloak via l\'Admin API.'
              : 'Un compte sera créé directement dans Keycloak.'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label htmlFor="user-firstname">Prénom</Label>
              <Input
                id="user-firstname"
                value={form.firstName}
                onChange={(e) => setForm((p) => ({ ...p, firstName: e.target.value }))}
                placeholder="Alice"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="user-lastname">Nom</Label>
              <Input
                id="user-lastname"
                value={form.lastName}
                onChange={(e) => setForm((p) => ({ ...p, lastName: e.target.value }))}
                placeholder="Dupont"
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="user-username">Identifiant</Label>
            <Input
              id="user-username"
              value={form.username}
              onChange={(e) => setForm((p) => ({ ...p, username: e.target.value }))}
              placeholder="alice.dupont"
              disabled={isEdit}
              autoComplete="off"
            />
            {isEdit && (
              <p className="text-xs text-muted-foreground">
                L'identifiant ne peut pas être modifié après création.
              </p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="user-email">Email</Label>
            <Input
              id="user-email"
              type="email"
              value={form.email}
              onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))}
              placeholder="alice.dupont@example.com"
              autoComplete="off"
            />
          </div>

          <div className="flex items-center justify-between rounded-md border p-3">
            <div>
              <Label htmlFor="user-enabled" className="text-sm font-medium">
                Compte actif
              </Label>
              <p className="text-xs text-muted-foreground">
                Désactiver bloque la connexion de l'utilisateur dans Keycloak.
              </p>
            </div>
            <Switch
              id="user-enabled"
              checked={form.enabled}
              onCheckedChange={(v) => setForm((p) => ({ ...p, enabled: v }))}
            />
          </div>

          <div className="space-y-2">
            <Label>Groupes (rôles Annumica)</Label>
            <div className="space-y-2 rounded-md border p-3">
              {availableGroups.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  Aucun groupe disponible. Vérifie que les groupes
                  <code className="mx-1">annumica-*</code> existent dans le realm.
                </p>
              ) : (
                availableGroups.map((group) => (
                  <label
                    key={group}
                    className="flex cursor-pointer items-center gap-2 text-sm"
                  >
                    <Checkbox
                      checked={form.groups.includes(group)}
                      onCheckedChange={() => toggleGroup(group)}
                    />
                    <span className="font-mono">{group}</span>
                  </label>
                ))
              )}
            </div>
          </div>

          {isScopedRole && (
            <UserCategoryPermissions
              categories={categories}
              selected={allowedCategories}
              onChange={(ids) => {
                setAllowedCategories(ids);
                if (ids.length > 0) setScopeTouched(false);
              }}
              loading={categoriesLoading}
              showError={scopeTouched}
              disabled={saving}
            />
          )}

          <div className="space-y-2 rounded-md border p-3">
            <Label htmlFor="user-password" className="text-sm font-medium">
              {isEdit ? 'Nouveau mot de passe (optionnel)' : 'Mot de passe (optionnel)'}
            </Label>
            <Input
              id="user-password"
              type="password"
              value={form.password}
              onChange={(e) => setForm((p) => ({ ...p, password: e.target.value }))}
              placeholder={isEdit ? 'Laisser vide pour conserver' : 'Min. 4 caractères'}
              autoComplete="new-password"
            />
            <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
              <Checkbox
                checked={form.temporaryPassword}
                onCheckedChange={(v) =>
                  setForm((p) => ({ ...p, temporaryPassword: v === true }))
                }
              />
              Demander un changement à la prochaine connexion
            </label>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            Annuler
          </Button>
          <Button onClick={handleSubmit} disabled={submitDisabled}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {isEdit ? 'Enregistrer' : 'Créer'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
