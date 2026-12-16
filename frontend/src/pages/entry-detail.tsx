import { useEffect, useState } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Edit, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Separator } from '@/components/ui/separator';
import { DynamicField } from '@/components/dynamic-field';
import { ContactEditor } from '@/components/contact-editor';
import { entriesApi, fieldsApi, categoriesApi } from '@/lib/api';
import { useAnnumicaUser } from '@/auth';
import { useToast } from '@/hooks/use-toast';
import type { FieldDefinition, EntryWithValues, Category } from '@annumica/shared';
import { ROLES } from '@annumica/shared';

export function EntryDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [entry, setEntry] = useState<EntryWithValues | null>(null);
  const [fields, setFields] = useState<FieldDefinition[]>([]);
  const [category, setCategory] = useState<Category | null>(null);
  const [loading, setLoading] = useState(true);
  const { hasRole } = useAnnumicaUser();
  const { toast } = useToast();

  useEffect(() => {
    const load = async () => {
      try {
        const e = await entriesApi.get(Number(id));
        setEntry(e);
        const [flds, cat] = await Promise.all([
          fieldsApi.list(e.categoryId),
          categoriesApi.get(e.categoryId),
        ]);
        setFields(flds);
        setCategory(cat);
      } catch (err: any) {
        toast({ title: 'Erreur', description: err.message, variant: 'destructive' });
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [id]);

  const handleDelete = async () => {
    if (!confirm('Supprimer cette entrée ?')) return;
    try {
      await entriesApi.delete(Number(id));
      toast({ title: 'Entrée supprimée' });
      navigate('/');
    } catch (err: any) {
      toast({ title: 'Erreur', description: err.message, variant: 'destructive' });
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (!entry) {
    return <p className="text-muted-foreground">Entrée introuvable.</p>;
  }

  const visibleFields = fields.filter((f) => f.visible);

  return (
    <div className="space-y-6 max-w-3xl">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <Link to="/"><Button variant="ghost" size="icon"><ArrowLeft className="h-4 w-4" /></Button></Link>
          <div>
            <h1 className="text-3xl font-bold">Détails de l'entrée</h1>
            {category && (
              <Badge variant="outline" className="mt-1 flex items-center gap-1 w-fit">
                {category.color && <div className="h-2 w-2 rounded-full" style={{ backgroundColor: category.color }} />}
                {category.label}
              </Badge>
            )}
          </div>
        </div>
        <div className="flex gap-2">
          {(hasRole(ROLES.ADMIN) || hasRole(ROLES.EDITOR)) && (
            <Link to={`/entries/${id}/edit`}>
              <Button variant="outline"><Edit className="mr-2 h-4 w-4" /> Modifier</Button>
            </Link>
          )}
          {hasRole(ROLES.ADMIN) && (
            <Button variant="destructive" onClick={handleDelete}>
              <Trash2 className="mr-2 h-4 w-4" /> Supprimer
            </Button>
          )}
        </div>
      </div>

      <Card>
        <CardHeader><CardTitle>Informations</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          {visibleFields.map((field) => (
            <div key={field.id}>
              <p className="text-sm font-medium text-muted-foreground mb-1">{field.label}</p>
              <DynamicField field={field} value={entry.values[field.id] || ''} onChange={() => {}} readOnly />
              <Separator className="mt-4" />
            </div>
          ))}
          <div className="text-xs text-muted-foreground pt-2">
            Créé le {new Date(entry.createdAt).toLocaleDateString('fr-FR')} ·
            Mis à jour le {new Date(entry.updatedAt).toLocaleDateString('fr-FR')}
          </div>
        </CardContent>
      </Card>

      {/* Contacts */}
      <ContactEditor contacts={entry.contacts || []} onChange={() => {}} readOnly />
    </div>
  );
}
