import { useEffect, useState, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Plus, Eye, Edit, Trash2, ChevronLeft, ChevronRight, FileSpreadsheet, FileText, Loader2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Skeleton } from '@/components/ui/skeleton';
import { Badge } from '@/components/ui/badge';
import { SearchAutocomplete } from '@/components/search-autocomplete';
import { Highlight } from '@/components/highlight';
import { getIconByName } from '@/components/icon-picker';
import { useEntryHighlights } from '@/hooks/use-entry-fuzzy';
import { entriesApi, fieldsApi, categoriesApi } from '@/lib/api';
import { saveBlob } from '@/lib/download';
import { useAnnumicaUser } from '@/auth';
import { useToast } from '@/hooks/use-toast';
import type { FieldDefinition, EntryWithValues, PaginatedResponse, Category } from '@annumica/shared';
import { ROLES } from '@annumica/shared';
import { cn } from '@/lib/utils';

export function DirectoryPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [categories, setCategories] = useState<Category[]>([]);
  const [fields, setFields] = useState<FieldDefinition[]>([]);
  const [allFields, setAllFields] = useState<Map<number, FieldDefinition[]>>(new Map());
  const [data, setData] = useState<PaginatedResponse<EntryWithValues> | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState<'csv' | 'pdf' | null>(null);
  const { hasRole } = useAnnumicaUser();
  const { toast } = useToast();

  // Exigence 1 — l'export n'est proposé qu'aux rôles autorisés. Ce test est
  // une commodité d'affichage : la vraie barrière est le `requireRoles` du
  // backend, qui refuse la requête même si quelqu'un rejoue l'URL à la main.
  const canExport = hasRole(ROLES.ADMIN) || hasRole(ROLES.EDITOR);

  const page = parseInt(searchParams.get('page') || '1');
  const categoryId = searchParams.get('categoryId') ? parseInt(searchParams.get('categoryId')!) : undefined;
  const searchQuery = searchParams.get('search') || '';

  // Highlights only — the server already ranked and paginated this page, so
  // the local pass must not reorder it. Memoised on `data` so the Fuse index
  // is not rebuilt on every unrelated re-render.
  const pageEntries = useMemo(() => data?.data ?? [], [data]);
  const highlights = useEntryHighlights(pageEntries, searchQuery);

  // Load categories once
  useEffect(() => {
    categoriesApi.list().then(setCategories).catch(console.error);
  }, []);

  // Load fields for selected category, or all categories
  useEffect(() => {
    if (categoryId) {
      fieldsApi.list(categoryId).then(setFields).catch(console.error);
    } else {
      // Load fields for all visible categories
      categoriesApi.list().then(async (cats) => {
        const map = new Map<number, FieldDefinition[]>();
        await Promise.all(
          cats.filter((c) => c.visible).map(async (cat) => {
            const f = await fieldsApi.list(cat.id);
            map.set(cat.id, f);
          }),
        );
        setAllFields(map);
      }).catch(console.error);
    }
  }, [categoryId]);

  // Load entries
  useEffect(() => {
    setLoading(true);
    entriesApi
      .list({
        page,
        pageSize: 50,
        search: searchParams.get('search') || '',
        categoryId,
      })
      .then(setData)
      .catch((err) => toast({ title: 'Erreur', description: err.message, variant: 'destructive' }))
      .finally(() => setLoading(false));
  }, [page, searchParams]);

  const handleSearchSubmit = (value: string) => {
    const params = new URLSearchParams(searchParams);
    if (value) {
      params.set('search', value);
    } else {
      params.delete('search');
    }
    params.set('page', '1');
    setSearchParams(params);
  };

  const handleCategoryFilter = (catId: number | null) => {
    const params = new URLSearchParams(searchParams);
    if (catId === null) {
      params.delete('categoryId');
    } else {
      params.set('categoryId', String(catId));
    }
    params.set('page', '1');
    setSearchParams(params);
  };

  const handleExport = async (format: 'csv' | 'pdf') => {
    if (categoryId === undefined) return;
    setExporting(format);
    try {
      const blob =
        format === 'csv'
          ? await categoriesApi.exportCsv(categoryId)
          : await categoriesApi.exportPdf(categoryId);
      const label = categoryMap.get(categoryId)?.label ?? `categorie-${categoryId}`;
      const slug = label
        .normalize('NFD')
        .replace(/\p{Diacritic}/gu, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
      saveBlob(blob, `annumica-${slug || categoryId}.${format}`);
    } catch (err: any) {
      toast({ title: "Échec de l'export", description: err.message, variant: 'destructive' });
    } finally {
      setExporting(null);
    }
  };

  const handleDelete = async (id: number) => {
    if (!confirm('Supprimer cette entrée ?')) return;
    try {
      await entriesApi.delete(id);
      toast({ title: 'Entrée supprimée' });
      const res = await entriesApi.list({ page, pageSize: 50, search: searchParams.get('search') || '', categoryId });
      setData(res);
    } catch (err: any) {
      toast({ title: 'Erreur', description: err.message, variant: 'destructive' });
    }
  };

  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const visibleCategories = useMemo(() => categories.filter((c) => c.visible), [categories]);

  // Group entries by category when viewing all
  const entriesByCategory = useMemo(() => {
    if (!data || categoryId) return null;
    const grouped = new Map<number, EntryWithValues[]>();
    for (const entry of data.data) {
      const list = grouped.get(entry.categoryId) || [];
      list.push(entry);
      grouped.set(entry.categoryId, list);
    }
    return grouped;
  }, [data, categoryId]);

  // Visible fields for single-category view
  const visibleFields = fields.filter((f) => f.visible).slice(0, 5);

  // Get a display value for an entry (first 2-3 visible fields)
  const getEntryPreview = (entry: EntryWithValues, catFields: FieldDefinition[]) => {
    const visible = catFields.filter((f) => f.visible).slice(0, 3);
    return visible.map((f) => {
      const val = entry.values[f.id];
      if (!val) return null;
      if (f.type === 'pavillon') {
        const parts = val.split('|');
        if (parts.length === 2) {
          const flag = [...parts[0].toUpperCase()]
            .map((c) => String.fromCodePoint(0x1f1e6 - 65 + c.charCodeAt(0)))
            .join('');
          return { label: f.label, value: `${flag} ${parts[1]}` };
        }
      }
      if (f.type === 'boolean') return { label: f.label, value: val === 'true' ? 'Oui' : 'Non' };
      return { label: f.label, value: val };
    }).filter(Boolean) as { label: string; value: string }[];
  };

  // Get the "title" of an entry (first visible text field value)
  const getEntryTitle = (entry: EntryWithValues, catFields: FieldDefinition[]) => {
    const titleField = catFields.find((f) => f.visible && ['text', 'select'].includes(f.type));
    if (titleField) return entry.values[titleField.id] || `Entrée #${entry.id}`;
    return `Entrée #${entry.id}`;
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold">Annuaire</h1>
          <p className="text-muted-foreground">Répertoire des entrées</p>
        </div>
        <div className="flex items-center gap-2">
          {/*
            Exigence 2 — deux boutons distincts. Ils n'apparaissent que sur une
            catégorie sélectionnée : « exporter » n'a pas de sens sur la vue
            toutes catégories, qui n'affiche qu'un extrait de chacune.
          */}
          {canExport && categoryId !== undefined && (
            <>
              <Button
                variant="outline"
                onClick={() => void handleExport('csv')}
                disabled={exporting !== null}
              >
                {exporting === 'csv' ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <FileSpreadsheet className="mr-2 h-4 w-4" />
                )}
                Exporter en CSV
              </Button>
              <Button
                variant="outline"
                onClick={() => void handleExport('pdf')}
                disabled={exporting !== null}
              >
                {exporting === 'pdf' ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <FileText className="mr-2 h-4 w-4" />
                )}
                Exporter en PDF
              </Button>
            </>
          )}
          {(hasRole(ROLES.ADMIN) || hasRole(ROLES.EDITOR)) && (
            <Link to="/entries/new">
              <Button><Plus className="mr-2 h-4 w-4" /> Nouvelle entrée</Button>
            </Link>
          )}
        </div>
      </div>

      {/* Search bar (autocomplete) */}
      <SearchAutocomplete
        defaultValue={searchParams.get('search') ?? ''}
        onSubmit={handleSearchSubmit}
        categoryId={categoryId}
      />


      {/* Category filter pills */}
      <div className="flex flex-wrap gap-2">
        <button
          onClick={() => handleCategoryFilter(null)}
          className={cn(
            'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-medium transition-colors border',
            !categoryId
              ? 'bg-primary text-primary-foreground border-primary'
              : 'bg-background hover:bg-accent border-border text-foreground',
          )}
        >
          Toutes les catégories
          {data && !categoryId && (
            <span className="ml-1 text-xs opacity-75">({data.total})</span>
          )}
        </button>
        {visibleCategories.map((cat) => {
          const Icon = getIconByName(cat.icon);
          const isActive = categoryId === cat.id;
          return (
            <button
              key={cat.id}
              onClick={() => handleCategoryFilter(cat.id)}
              className={cn(
                'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-medium transition-colors border',
                isActive
                  ? 'text-white border-transparent'
                  : 'bg-background hover:bg-accent border-border text-foreground',
              )}
              style={isActive ? { backgroundColor: cat.color || 'hsl(var(--primary))' } : undefined}
            >
              {Icon ? (
                <Icon
                  className="h-3.5 w-3.5 shrink-0"
                  style={!isActive && cat.color ? { color: cat.color } : undefined}
                />
              ) : (
                cat.color &&
                !isActive && (
                  <div
                    className="h-2.5 w-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: cat.color }}
                  />
                )
              )}
              {cat.label}
            </button>
          );
        })}
      </div>

      {/* Content */}
      {loading ? (
        <div className="space-y-3">
          {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-16 w-full" />)}
        </div>
      ) : !data || data.data.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <p className="text-lg text-muted-foreground">Aucune entrée trouvée</p>
          {searchParams.get('search') && (
            <p className="text-sm text-muted-foreground mt-1">
              Essayez de modifier votre recherche
            </p>
          )}
          {(hasRole(ROLES.ADMIN) || hasRole(ROLES.EDITOR)) && (
            <Link to="/entries/new" className="mt-4">
              <Button><Plus className="mr-2 h-4 w-4" /> Créer la première entrée</Button>
            </Link>
          )}
        </div>
      ) : categoryId ? (
        /* ====== Single category view: table ====== */
        <>
          <Table>
            <TableHeader>
              <TableRow>
                {visibleFields.map((f) => <TableHead key={f.id}>{f.label}</TableHead>)}
                <TableHead className="w-[100px]">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.data.map((entry) => (
                <TableRow key={entry.id}>
                  {visibleFields.map((f) => (
                    <TableCell key={f.id}>
                      {f.type === 'boolean' ? (
                        <Badge variant={entry.values[f.id] === 'true' ? 'default' : 'secondary'}>
                          {entry.values[f.id] === 'true' ? 'Oui' : 'Non'}
                        </Badge>
                      ) : f.type === 'pavillon' && entry.values[f.id] ? (
                        (() => {
                          const parts = entry.values[f.id].split('|');
                          if (parts.length === 2) {
                            const flag = [...parts[0].toUpperCase()]
                              .map((c) => String.fromCodePoint(0x1f1e6 - 65 + c.charCodeAt(0)))
                              .join('');
                            return <span>{flag} {parts[1]}</span>;
                          }
                          return <span>{entry.values[f.id]}</span>;
                        })()
                      ) : entry.values[f.id] ? (
                        <Highlight
                          text={entry.values[f.id]}
                          ranges={highlights.get(entry.id)}
                          className="truncate max-w-[200px] block"
                        />
                      ) : (
                        <span className="truncate max-w-[200px] block">—</span>
                      )}
                    </TableCell>
                  ))}
                  <TableCell>
                    <div className="flex gap-1">
                      <Link to={`/entries/${entry.id}`}>
                        <Button variant="ghost" size="icon"><Eye className="h-4 w-4" /></Button>
                      </Link>
                      {(hasRole(ROLES.ADMIN) || hasRole(ROLES.EDITOR)) && (
                        <Link to={`/entries/${entry.id}/edit`}>
                          <Button variant="ghost" size="icon"><Edit className="h-4 w-4" /></Button>
                        </Link>
                      )}
                      {hasRole(ROLES.ADMIN) && (
                        <Button variant="ghost" size="icon" onClick={() => handleDelete(entry.id)}>
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>

          {data.totalPages > 1 && (
            <Pagination data={data} page={page} searchParams={searchParams} setSearchParams={setSearchParams} />
          )}
        </>
      ) : (
        /* ====== All categories view: grouped cards ====== */
        <>
          {visibleCategories.map((cat) => {
            const entries = entriesByCategory?.get(cat.id);
            if (!entries || entries.length === 0) return null;
            const catFields = allFields.get(cat.id) || [];
            const Icon = getIconByName(cat.icon);

            return (
              <div key={cat.id} className="space-y-3">
                {/* Category header */}
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    {Icon ? (
                      <span
                        className="flex h-7 w-7 items-center justify-center rounded-md text-white shrink-0"
                        style={{ backgroundColor: cat.color || 'hsl(var(--primary))' }}
                        aria-hidden="true"
                      >
                        <Icon className="h-4 w-4" />
                      </span>
                    ) : (
                      cat.color && (
                        <div className="h-3 w-3 rounded-full" style={{ backgroundColor: cat.color }} />
                      )
                    )}
                    <h2 className="text-lg font-semibold">{cat.label}</h2>
                    <Badge variant="secondary" className="text-xs">{entries.length}</Badge>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => handleCategoryFilter(cat.id)}
                    className="text-muted-foreground hover:text-foreground"
                  >
                    Voir tout
                  </Button>
                </div>

                {/* Entry cards grid */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {entries.slice(0, 6).map((entry) => {
                    const title = getEntryTitle(entry, catFields);
                    const preview = getEntryPreview(entry, catFields);

                    return (
                      <Card key={entry.id} className="hover:shadow-md transition-shadow group">
                        <CardContent className="p-4">
                          <div className="flex items-start justify-between">
                            <div className="flex-1 min-w-0">
                              <Link
                                to={`/entries/${entry.id}`}
                                className="font-medium hover:underline truncate block"
                              >
                                <Highlight text={title} ranges={highlights.get(entry.id)} />
                              </Link>
                              <div className="mt-1 space-y-0.5">
                                {preview.slice(1).map((p, i) => (
                                  <p key={i} className="text-sm text-muted-foreground truncate">
                                    <Highlight text={p.value} ranges={highlights.get(entry.id)} />
                                  </p>
                                ))}
                              </div>
                            </div>
                            <div className="flex gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0 ml-2">
                              <Link to={`/entries/${entry.id}`}>
                                <Button variant="ghost" size="icon" className="h-7 w-7">
                                  <Eye className="h-3.5 w-3.5" />
                                </Button>
                              </Link>
                              {(hasRole(ROLES.ADMIN) || hasRole(ROLES.EDITOR)) && (
                                <Link to={`/entries/${entry.id}/edit`}>
                                  <Button variant="ghost" size="icon" className="h-7 w-7">
                                    <Edit className="h-3.5 w-3.5" />
                                  </Button>
                                </Link>
                              )}
                              {hasRole(ROLES.ADMIN) && (
                                <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => handleDelete(entry.id)}>
                                  <Trash2 className="h-3.5 w-3.5 text-destructive" />
                                </Button>
                              )}
                            </div>
                          </div>
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>

                {entries.length > 6 && (
                  <p className="text-sm text-muted-foreground text-center">
                    et {entries.length - 6} autre{entries.length - 6 > 1 ? 's' : ''}...{' '}
                    <button
                      onClick={() => handleCategoryFilter(cat.id)}
                      className="text-primary hover:underline"
                    >
                      Voir tout
                    </button>
                  </p>
                )}
              </div>
            );
          })}

          {data.totalPages > 1 && (
            <Pagination data={data} page={page} searchParams={searchParams} setSearchParams={setSearchParams} />
          )}
        </>
      )}
    </div>
  );
}

function Pagination({
  data,
  page,
  searchParams,
  setSearchParams,
}: {
  data: PaginatedResponse<EntryWithValues>;
  page: number;
  searchParams: URLSearchParams;
  setSearchParams: (params: URLSearchParams) => void;
}) {
  return (
    <div className="flex items-center justify-between">
      <p className="text-sm text-muted-foreground">
        Page {data.page} sur {data.totalPages} ({data.total} résultats)
      </p>
      <div className="flex gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={page <= 1}
          onClick={() => {
            const p = new URLSearchParams(searchParams);
            p.set('page', String(page - 1));
            setSearchParams(p);
          }}
        >
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={page >= data.totalPages}
          onClick={() => {
            const p = new URLSearchParams(searchParams);
            p.set('page', String(page + 1));
            setSearchParams(p);
          }}
        >
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}
