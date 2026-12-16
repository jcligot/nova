import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Edit, Trash2, Settings, Loader2, FolderOpen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { IconPicker, getIconByName } from '@/components/icon-picker';
import { ConfirmDeleteDialog } from '@/components/confirm-delete-dialog';
import { categoriesApi, entriesApi, fieldsApi } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';
import type { Category, CreateCategory } from '@annumica/shared';

const emptyCategory: CreateCategory = {
  name: '',
  label: '',
  description: '',
  icon: '',
  color: '#3b82f6',
  visible: true,
};

export function AdminCategoriesPage() {
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Category | null>(null);
  const [form, setForm] = useState<CreateCategory>(emptyCategory);
  const [saving, setSaving] = useState(false);
  // Cible et ouverture sont deux etats distincts : Radix garde le contenu
  // monte pendant l'animation de fermeture, et vider la cible en meme temps
  // que l'ouverture ferait clignoter le nom en blanc pendant la sortie.
  const [deleteTarget, setDeleteTarget] = useState<Category | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [impact, setImpact] = useState<{ fields: number; entries: number } | null>(null);
  const { toast } = useToast();

  useEffect(() => {
    categoriesApi
      .list()
      .then(setCategories)
      .catch((err) => toast({ title: 'Erreur', description: err.message, variant: 'destructive' }))
      .finally(() => setLoading(false));
  }, []);

  const openCreate = () => {
    setEditing(null);
    setForm(emptyCategory);
    setDialogOpen(true);
  };

  const openEdit = (cat: Category) => {
    setEditing(cat);
    setForm({
      name: cat.name,
      label: cat.label,
      description: cat.description || '',
      icon: cat.icon || '',
      color: cat.color || '#3b82f6',
      visible: cat.visible,
    });
    setDialogOpen(true);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      if (editing) {
        const updated = await categoriesApi.update(editing.id, form);
        setCategories((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
        toast({ title: 'Catégorie mise à jour' });
      } else {
        const created = await categoriesApi.create(form);
        setCategories((prev) => [...prev, created]);
        toast({ title: 'Catégorie créée' });
      }
      setDialogOpen(false);
    } catch (err: any) {
      toast({ title: 'Erreur', description: err.message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const openDelete = (cat: Category) => {
    setDeleteTarget(cat);
    setDeleteOpen(true);
    // Chiffrer la casse avant de la demander : « et toutes ses entrées »
    // ne veut rien dire tant qu'on ne sait pas s'il y en a 0 ou 4 000.
    // Deux endpoints existants, aucun ajout côté API ; en cas d'échec on
    // laisse `impact` à null et le dialogue retombe sur un avertissement
    // qualitatif plutôt que d'afficher un chiffre faux.
    setImpact(null);
    Promise.all([
      fieldsApi.list(cat.id),
      entriesApi.list({ categoryId: cat.id, pageSize: 1 }),
    ])
      .then(([fields, entries]) => setImpact({ fields: fields.length, entries: entries.total }))
      .catch(() => setImpact(null));
  };

  const handleDelete = async (cat: Category) => {
    try {
      await categoriesApi.delete(cat.id);
      setCategories((prev) => prev.filter((c) => c.id !== cat.id));
      toast({ title: 'Catégorie supprimée', description: cat.label });
    } catch (err: any) {
      toast({ title: 'Erreur', description: err.message, variant: 'destructive' });
      throw err;
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-48" />
        {Array.from({ length: 3 }).map((_, i) => (
          <Skeleton key={i} className="h-24 w-full" />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold">Catégories</h1>
          <p className="text-muted-foreground">
            Chaque catégorie définit son propre formulaire avec des champs personnalisés.
          </p>
        </div>
        <Button onClick={openCreate}>
          <Plus className="mr-2 h-4 w-4" /> Nouvelle catégorie
        </Button>
      </div>

      {categories.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-16">
            <FolderOpen className="h-12 w-12 text-muted-foreground mb-4" />
            <p className="text-lg text-muted-foreground">Aucune catégorie</p>
            <p className="text-sm text-muted-foreground mb-4">
              Créez votre première catégorie pour commencer à ajouter des entrées.
            </p>
            <Button onClick={openCreate}>
              <Plus className="mr-2 h-4 w-4" /> Créer une catégorie
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {categories.map((cat) => {
            const Icon = getIconByName(cat.icon);
            return (
            <Card key={cat.id}>
              <CardHeader className="pb-3">
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-2">
                    {Icon ? (
                      <span
                        className="flex h-7 w-7 items-center justify-center rounded-md text-white"
                        style={{ backgroundColor: cat.color || 'hsl(var(--primary))' }}
                        aria-hidden="true"
                      >
                        <Icon className="h-4 w-4" />
                      </span>
                    ) : cat.color ? (
                      <div
                        className="h-4 w-4 rounded-full"
                        style={{ backgroundColor: cat.color }}
                      />
                    ) : null}
                    <CardTitle className="text-lg">{cat.label}</CardTitle>
                  </div>
                  {!cat.visible && <Badge variant="secondary">Masqué</Badge>}
                </div>
                {cat.description && (
                  <CardDescription>{cat.description}</CardDescription>
                )}
              </CardHeader>
              <CardContent>
                <div className="flex gap-2">
                  <Link to={`/admin/categories/${cat.id}/fields`} className="flex-1">
                    <Button variant="outline" className="w-full" size="sm">
                      <Settings className="mr-2 h-4 w-4" /> Champs
                    </Button>
                  </Link>
                  <Button variant="ghost" size="icon" onClick={() => openEdit(cat)}>
                    <Edit className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => openDelete(cat)}
                    aria-label={`Supprimer la catégorie ${cat.label}`}
                  >
                    <Trash2 className="h-4 w-4 text-destructive" />
                  </Button>
                </div>
              </CardContent>
            </Card>
            );
          })}
        </div>
      )}

      <ConfirmDeleteDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Supprimer la catégorie"
        description="Cette action est irréversible."
        expected={deleteTarget?.label ?? ''}
        impact={
          impact ? (
            <>
              La suppression entraînera celle de{' '}
              <strong>
                {impact.fields} champ{impact.fields > 1 ? 's' : ''}
              </strong>{' '}
              et de{' '}
              <strong>
                {impact.entries} entrée{impact.entries > 1 ? 's' : ''}
              </strong>
              , sans possibilité de restauration.
            </>
          ) : (
            <>
              La suppression entraînera celle de tous les champs et de toutes les entrées de
              cette catégorie, sans possibilité de restauration.
            </>
          )
        }
        onConfirm={async () => {
          if (deleteTarget) await handleDelete(deleteTarget);
        }}
      />

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{editing ? 'Modifier la catégorie' : 'Nouvelle catégorie'}</DialogTitle>
            <DialogDescription>
              {editing
                ? 'Modifiez les propriétés de la catégorie.'
                : 'Définissez une nouvelle catégorie d\'entrées.'}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Nom (identifiant)</Label>
              <Input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Nom de l'annuaire"
              />
            </div>

            <div className="space-y-2">
              <Label>Libellé</Label>
              <Input
                value={form.label}
                onChange={(e) => setForm({ ...form, label: e.target.value })}
                placeholder="Nom de l'annuaire"
              />
            </div>

            <div className="space-y-2">
              <Label>Description</Label>
              <Textarea
                value={form.description || ''}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="Description de la catégorie..."
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Icône</Label>
                <IconPicker
                  value={form.icon || ''}
                  onChange={(name) => setForm({ ...form, icon: name })}
                />
              </div>
              <div className="space-y-2">
                <Label>Couleur</Label>
                <div className="flex gap-2">
                  <input
                    type="color"
                    value={form.color || '#3b82f6'}
                    onChange={(e) => setForm({ ...form, color: e.target.value })}
                    className="h-10 w-12 rounded border cursor-pointer"
                  />
                  <Input
                    value={form.color || ''}
                    onChange={(e) => setForm({ ...form, color: e.target.value })}
                    placeholder="#3b82f6"
                    className="flex-1"
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between">
              <Label>Visible</Label>
              <Switch
                checked={form.visible}
                onCheckedChange={(v) => setForm({ ...form, visible: v })}
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Annuler</Button>
            <Button onClick={handleSave} disabled={saving || !form.name || !form.label}>
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {editing ? 'Enregistrer' : 'Créer'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
