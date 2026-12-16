import { useEffect, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { ArrowLeft, Save, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { DynamicField } from '@/components/dynamic-field';
import { ContactEditor } from '@/components/contact-editor';
import { entriesApi, fieldsApi, categoriesApi } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';
import type { FieldDefinition, Category, EntryContact } from '@annumica/shared';
import { validateContacts } from '@annumica/shared';

export function EntryFormPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const isEdit = !!id;
  const [categories, setCategories] = useState<Category[]>([]);
  const [selectedCategoryId, setSelectedCategoryId] = useState<number | null>(null);
  const [fields, setFields] = useState<FieldDefinition[]>([]);
  const [values, setValues] = useState<Record<number, string>>({});
  const [contacts, setContacts] = useState<EntryContact[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const { toast } = useToast();

  useEffect(() => {
    const load = async () => {
      try {
        const cats = await categoriesApi.list();
        setCategories(cats.filter((c) => c.visible));

        if (isEdit) {
          const entry = await entriesApi.get(Number(id));
          setSelectedCategoryId(entry.categoryId);
          setValues(entry.values);
          setContacts(entry.contacts || []);
          const flds = await fieldsApi.list(entry.categoryId);
          setFields(flds);
        }
      } catch (err: any) {
        toast({ title: 'Erreur', description: err.message, variant: 'destructive' });
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [id]);

  const handleCategoryChange = async (catId: string) => {
    const cid = parseInt(catId);
    setSelectedCategoryId(cid);
    try {
      const flds = await fieldsApi.list(cid);
      setFields(flds);
      const initial: Record<number, string> = {};
      flds.forEach((f) => { initial[f.id] = f.type === 'boolean' ? 'false' : ''; });
      setValues(initial);
      setContacts([]);
    } catch (err: any) {
      toast({ title: 'Erreur', description: err.message, variant: 'destructive' });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCategoryId) return;
    setSaving(true);
    try {
      // Filter out empty contacts
      const validContacts = contacts.filter((c) => c.value.trim() !== '');

      // Mêmes règles que l'API (paquet partagé) : bloquer ici évite un
      // aller-retour qui se solderait par un 400 après coup.
      const issues = validateContacts(validContacts);
      if (issues.length > 0) {
        toast({ title: 'Coordonnées invalides', description: issues[0]!.message, variant: 'destructive' });
        setSaving(false);
        return;
      }
      if (isEdit) {
        await entriesApi.update(Number(id), values, validContacts);
        toast({ title: 'Entrée mise à jour' });
      } else {
        await entriesApi.create(selectedCategoryId, values, validContacts);
        toast({ title: 'Entrée créée' });
      }
      navigate('/');
    } catch (err: any) {
      toast({ title: 'Erreur', description: err.message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4 max-w-2xl">
        <Skeleton className="h-8 w-48" />
        {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-16 w-full" />)}
      </div>
    );
  }

  const visibleFields = fields.filter((f) => f.visible);
  const selectedCategory = categories.find((c) => c.id === selectedCategoryId);

  return (
    <div className="max-w-2xl space-y-6">
      <div className="flex items-center gap-4">
        <Link to="/"><Button variant="ghost" size="icon"><ArrowLeft className="h-4 w-4" /></Button></Link>
        <h1 className="text-3xl font-bold">{isEdit ? "Modifier l'entrée" : 'Nouvelle entrée'}</h1>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{isEdit ? 'Modification' : 'Création'}</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-6">
            {/* Category selector */}
            <div className="space-y-2">
              <Label>Catégorie <span className="text-destructive">*</span></Label>
              {isEdit ? (
                <div className="flex items-center gap-2 h-10 px-3 rounded-md border bg-muted">
                  {selectedCategory?.color && (
                    <div className="h-3 w-3 rounded-full" style={{ backgroundColor: selectedCategory.color }} />
                  )}
                  <span>{selectedCategory?.label}</span>
                </div>
              ) : (
                <Select value={selectedCategoryId?.toString() || ''} onValueChange={handleCategoryChange}>
                  <SelectTrigger>
                    <SelectValue placeholder="Sélectionner une catégorie..." />
                  </SelectTrigger>
                  <SelectContent>
                    {categories.map((cat) => (
                      <SelectItem key={cat.id} value={cat.id.toString()}>
                        <div className="flex items-center gap-2">
                          {cat.color && <div className="h-3 w-3 rounded-full" style={{ backgroundColor: cat.color }} />}
                          {cat.label}
                        </div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>

            {/* Dynamic fields */}
            {selectedCategoryId && visibleFields.length === 0 && (
              <p className="text-sm text-muted-foreground py-4">
                Aucun champ défini pour cette catégorie.
              </p>
            )}

            {visibleFields.map((field) => (
              <div key={field.id} className="space-y-2">
                <Label>
                  {field.label}
                  {field.required && <span className="text-destructive ml-1">*</span>}
                </Label>
                <DynamicField
                  field={field}
                  value={values[field.id] || ''}
                  onChange={(v) => setValues((prev) => ({ ...prev, [field.id]: v }))}
                />
              </div>
            ))}

            {/* Contacts section — always shown once category is selected */}
            {selectedCategoryId && (
              <ContactEditor contacts={contacts} onChange={setContacts} />
            )}

            <div className="flex gap-2 pt-4">
              <Button type="submit" disabled={saving || !selectedCategoryId}>
                {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                {isEdit ? 'Enregistrer' : 'Créer'}
              </Button>
              <Link to="/"><Button type="button" variant="outline">Annuler</Button></Link>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
