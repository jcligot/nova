import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import {
  DndContext, closestCenter, KeyboardSensor, PointerSensor,
  useSensor, useSensors, type DragEndEvent,
} from '@dnd-kit/core';
import {
  arrayMove, SortableContext, sortableKeyboardCoordinates,
  useSortable, verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical, Plus, Edit, Trash2, EyeOff, Loader2, ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { fieldsApi, categoriesApi } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';
import type { FieldDefinition, Category, FieldType } from '@annumica/shared';
import { FIELD_TYPES } from '@annumica/shared';

interface FieldForm {
  name: string;
  label: string;
  type: FieldType;
  required: boolean;
  unique: boolean;
  placeholder: string;
  options: string[];
  visible: boolean;
}

const emptyField: FieldForm = {
  name: '', label: '', type: 'text', required: false, unique: false,
  placeholder: '', options: [], visible: true,
};

function SortableFieldItem({
  field, onEdit, onDelete,
}: {
  field: FieldDefinition; onEdit: () => void; onDelete: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id: field.id });
  const style = { transform: CSS.Transform.toString(transform), transition };

  return (
    <div ref={setNodeRef} style={style} className="flex items-center gap-3 rounded-lg border bg-card p-3 shadow-sm">
      <button {...attributes} {...listeners} className="cursor-grab text-muted-foreground hover:text-foreground">
        <GripVertical className="h-5 w-5" />
      </button>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="font-medium">{field.label}</span>
          <Badge variant="outline" className="text-xs">{field.type}</Badge>
          {field.required && <Badge variant="destructive" className="text-xs">Requis</Badge>}
          {field.unique && <Badge variant="outline" className="text-xs">Unique</Badge>}
          {!field.visible && (
            <Badge variant="secondary" className="text-xs"><EyeOff className="mr-1 h-3 w-3" /> Masqué</Badge>
          )}
        </div>
        <p className="text-xs text-muted-foreground">{field.name}</p>
      </div>
      <div className="flex gap-1">
        <Button variant="ghost" size="icon" onClick={onEdit}><Edit className="h-4 w-4" /></Button>
        <Button variant="ghost" size="icon" onClick={onDelete}><Trash2 className="h-4 w-4 text-destructive" /></Button>
      </div>
    </div>
  );
}

export function AdminFieldsPage() {
  const { categoryId } = useParams<{ categoryId: string }>();
  const catId = parseInt(categoryId!);
  const [category, setCategory] = useState<Category | null>(null);
  const [fields, setFields] = useState<FieldDefinition[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingField, setEditingField] = useState<FieldDefinition | null>(null);
  const [form, setForm] = useState<FieldForm>(emptyField);
  const [optionsInput, setOptionsInput] = useState('');
  const [saving, setSaving] = useState(false);
  const { toast } = useToast();

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  useEffect(() => {
    Promise.all([
      categoriesApi.get(catId),
      fieldsApi.list(catId),
    ])
      .then(([cat, flds]) => {
        setCategory(cat);
        setFields(flds);
      })
      .catch((err) => toast({ title: 'Erreur', description: err.message, variant: 'destructive' }))
      .finally(() => setLoading(false));
  }, [catId]);

  const openCreate = () => {
    setEditingField(null);
    setForm(emptyField);
    setOptionsInput('');
    setDialogOpen(true);
  };

  const openEdit = (field: FieldDefinition) => {
    setEditingField(field);
    setForm({
      name: field.name, label: field.label, type: field.type,
      required: field.required, unique: field.unique,
      placeholder: field.placeholder || '',
      options: field.options || [], visible: field.visible,
    });
    setOptionsInput((field.options || []).join(', '));
    setDialogOpen(true);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const opts = ['select', 'multiselect'].includes(form.type)
        ? optionsInput.split(',').map((s) => s.trim()).filter(Boolean)
        : undefined;

      if (editingField) {
        const updated = await fieldsApi.update(editingField.id, { ...form, options: opts });
        setFields((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
        toast({ title: 'Champ mis à jour' });
      } else {
        const created = await fieldsApi.create({ ...form, categoryId: catId, options: opts } as any);
        setFields((prev) => [...prev, created]);
        toast({ title: 'Champ créé' });
      }
      setDialogOpen(false);
    } catch (err: any) {
      toast({ title: 'Erreur', description: err.message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: number) => {
    if (!confirm('Supprimer ce champ ?')) return;
    try {
      await fieldsApi.delete(id);
      setFields((prev) => prev.filter((f) => f.id !== id));
      toast({ title: 'Champ supprimé' });
    } catch (err: any) {
      toast({ title: 'Erreur', description: err.message, variant: 'destructive' });
    }
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = fields.findIndex((f) => f.id === active.id);
    const newIndex = fields.findIndex((f) => f.id === over.id);
    const reordered = arrayMove(fields, oldIndex, newIndex);
    setFields(reordered);
    try {
      await fieldsApi.reorder(reordered.map((f) => f.id));
    } catch (err: any) {
      toast({ title: 'Erreur', description: err.message, variant: 'destructive' });
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-48" />
        {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-16 w-full" />)}
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-3xl">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <Link to="/admin/categories">
            <Button variant="ghost" size="icon"><ArrowLeft className="h-4 w-4" /></Button>
          </Link>
          <div>
            <h1 className="text-3xl font-bold">
              Champs : {category?.label}
            </h1>
            <p className="text-muted-foreground">
              Définissez les champs du formulaire. Glissez pour réorganiser.
            </p>
          </div>
        </div>
        <Button onClick={openCreate}>
          <Plus className="mr-2 h-4 w-4" /> Ajouter un champ
        </Button>
      </div>

      {fields.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-16">
            <p className="text-lg text-muted-foreground">Aucun champ défini pour cette catégorie</p>
            <Button onClick={openCreate} className="mt-4">
              <Plus className="mr-2 h-4 w-4" /> Créer le premier champ
            </Button>
          </CardContent>
        </Card>
      ) : (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
          <SortableContext items={fields.map((f) => f.id)} strategy={verticalListSortingStrategy}>
            <div className="space-y-2">
              {fields.map((field) => (
                <SortableFieldItem key={field.id} field={field} onEdit={() => openEdit(field)} onDelete={() => handleDelete(field.id)} />
              ))}
            </div>
          </SortableContext>
        </DndContext>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{editingField ? 'Modifier le champ' : 'Nouveau champ'}</DialogTitle>
            <DialogDescription>
              {editingField ? 'Modifiez les propriétés du champ.' : 'Définissez un nouveau champ pour cette catégorie.'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Nom (identifiant)</Label>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="ex: nom" />
            </div>
            <div className="space-y-2">
              <Label>Libellé</Label>
              <Input value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} placeholder="ex: Nom de famille" />
            </div>
            <div className="space-y-2">
              <Label>Type</Label>
              <Select value={form.type} onValueChange={(v) => setForm({ ...form, type: v as FieldType })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {FIELD_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            {['select', 'multiselect'].includes(form.type) && (
              <div className="space-y-2">
                <Label>Options (séparées par des virgules)</Label>
                <Input value={optionsInput} onChange={(e) => setOptionsInput(e.target.value)} placeholder="Option 1, Option 2" />
              </div>
            )}
            <div className="space-y-2">
              <Label>Placeholder</Label>
              <Input value={form.placeholder} onChange={(e) => setForm({ ...form, placeholder: e.target.value })} />
            </div>
            <div className="flex items-center justify-between">
              <Label>Requis</Label>
              <Switch checked={form.required} onCheckedChange={(v) => setForm({ ...form, required: v })} />
            </div>
            <div className="flex items-center justify-between gap-4">
              <div>
                <Label>Valeur unique</Label>
                <p className="text-xs text-muted-foreground">
                  Deux entrées de la catégorie ne pourront pas partager la même valeur.
                  Sert de clé de détection des doublons à l'import.
                </p>
              </div>
              <Switch checked={form.unique} onCheckedChange={(v) => setForm({ ...form, unique: v })} />
            </div>
            <div className="flex items-center justify-between">
              <Label>Visible</Label>
              <Switch checked={form.visible} onCheckedChange={(v) => setForm({ ...form, visible: v })} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Annuler</Button>
            <Button onClick={handleSave} disabled={saving || !form.name || !form.label}>
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {editingField ? 'Enregistrer' : 'Créer'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
