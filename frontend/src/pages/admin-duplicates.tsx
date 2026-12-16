import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CopyCheck, Eye, Loader2, Pencil, Search, Trash2, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ConfirmDeleteDialog } from '@/components/confirm-delete-dialog';
import { categoriesApi, duplicatesApi, entriesApi, fieldsApi } from '@/lib/api';
import { useAnnumicaUser } from '@/auth';
import { useToast } from '@/hooks/use-toast';
import { ROLES, DUPLICATE_THRESHOLD_PRESETS } from '@annumica/shared';
import type {
  Category,
  DuplicateEntrySummary,
  DuplicateGroup,
  DuplicateScanResult,
  FieldDefinition,
} from '@annumica/shared';

/**
 * Rapport de quasi-doublons, catégorie par catégorie.
 *
 * L'écran ne décide rien : il rapproche des entrées et affiche côte à côte ce
 * qui les rapproche, à charge pour l'opérateur de trancher. C'est délibéré —
 * une fusion automatique sur un score de ressemblance détruirait des données
 * qu'aucun `Ctrl+Z` ne rendrait, et deux entrées très proches sont parfois deux
 * entrées légitimes (deux navires jumeaux, un couple à la même adresse).
 *
 * Le scan n'est jamais lancé au chargement de la page : il coûte une lecture de
 * toute la catégorie. C'est l'opérateur qui le déclenche, et qui choisit la
 * sévérité du seuil.
 */

const DEFAULT_THRESHOLD =
  DUPLICATE_THRESHOLD_PRESETS.find((preset) => preset.label === 'Équilibré')?.value ?? 0.8;

/** `0.923` -> `92 %`. Un score au centième n'aide personne à décider. */
function formatScore(score: number): string {
  return `${Math.round(score * 100)} %`;
}

function formatDuration(ms: number): string {
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}

/**
 * Met une valeur brute sous la forme affichée par le reste de l'interface.
 * Un `true` ou un `FR|France` bruts obligeraient le lecteur à connaître les
 * conventions de stockage pour comparer deux fiches.
 */
function displayValue(field: FieldDefinition, raw: string | undefined): string {
  if (!raw) return '';
  if (field.type === 'boolean') return raw === 'true' ? 'Oui' : 'Non';
  if (field.type === 'pavillon') {
    const [code, label] = raw.split('|');
    if (code && label) return `${label} (${code.toUpperCase()})`;
  }
  return raw;
}

function contactLine(entry: DuplicateEntrySummary): string {
  return entry.contacts.map((contact) => contact.value).join(' · ');
}

/**
 * Retire une entrée supprimée du rapport en mémoire.
 *
 * Alternative écartée : relancer le scan après chaque suppression. Il coûte une
 * relecture complète de la catégorie et, surtout, il ferait sauter la liste
 * sous le curseur au milieu d'une session de nettoyage. Les scores des paires
 * restantes ne dépendent pas de l'entrée retirée, ils restent donc exacts.
 */
function dropEntry(result: DuplicateScanResult, entryId: number): DuplicateScanResult {
  const groups = result.groups
    .map((group): DuplicateGroup => {
      const entries = group.entries.filter((entry) => entry.id !== entryId);
      const pairs = group.pairs.filter((pair) => pair.left !== entryId && pair.right !== entryId);
      return { ...group, entries, pairs, score: pairs[0]?.score ?? group.score };
    })
    // Un groupe qui n'a plus de paire n'est plus un groupe de doublons.
    .filter((group) => group.pairs.length > 0 && group.entries.length > 1);

  return { ...result, groups, scannedEntries: Math.max(0, result.scannedEntries - 1) };
}

export function AdminDuplicatesPage() {
  const [categories, setCategories] = useState<Category[]>([]);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [threshold, setThreshold] = useState<number>(DEFAULT_THRESHOLD);
  const [fields, setFields] = useState<FieldDefinition[]>([]);
  const [result, setResult] = useState<DuplicateScanResult | null>(null);
  const [scanning, setScanning] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<DuplicateEntrySummary | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const { hasRole } = useAnnumicaUser();
  const { toast } = useToast();
  const canDelete = hasRole(ROLES.ADMIN);

  useEffect(() => {
    categoriesApi
      .list()
      .then(setCategories)
      .catch((err: Error) =>
        toast({ title: 'Erreur', description: err.message, variant: 'destructive' })
      );
  }, []);

  const fieldsById = useMemo(() => new Map(fields.map((field) => [field.id, field])), [fields]);

  const runScan = async (targetCategoryId: number, targetThreshold: number) => {
    setScanning(true);
    try {
      // Les définitions de champs viennent de `/fields` et non du rapport : le
      // rapport dit quels champs il a comparés et avec quel poids, mais c'est
      // `type` et `options` qui permettent d'AFFICHER une valeur correctement.
      const [scan, definitions] = await Promise.all([
        duplicatesApi.scan(targetCategoryId, targetThreshold),
        fieldsApi.list(targetCategoryId),
      ]);
      setFields(definitions);
      setResult(scan);
    } catch (err) {
      setResult(null);
      toast({
        title: 'Erreur',
        description: err instanceof Error ? err.message : String(err),
        variant: 'destructive',
      });
    } finally {
      setScanning(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    try {
      await entriesApi.delete(target.id);
      setResult((previous) => (previous ? dropEntry(previous, target.id) : previous));
      toast({ title: `Entrée #${target.id} supprimée` });
    } catch (err) {
      toast({
        title: 'Erreur',
        description: err instanceof Error ? err.message : String(err),
        variant: 'destructive',
      });
      // Relancé pour que le dialogue reste ouvert à côté du message d'erreur.
      throw err;
    }
  };

  const selectedCategory = categories.find((category) => category.id === categoryId);

  /** Champs comparés qui portent au moins une valeur dans le groupe affiché. */
  const informativeFields = (group: DuplicateGroup): FieldDefinition[] => {
    if (!result) return [];
    return result.comparedFields
      .map((compared) => fieldsById.get(compared.fieldId))
      .filter((field): field is FieldDefinition => field !== undefined)
      .filter((field) => group.entries.some((entry) => (entry.values[field.id] ?? '') !== ''));
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-3xl font-bold">
          <CopyCheck className="h-7 w-7" aria-hidden="true" />
          Doublons
        </h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          Recherche les entrées qui se ressemblent au sein d'une même catégorie — fautes de
          frappe, abréviations, mots intervertis, coordonnées communes. Le rapport ne modifie
          rien : il propose des rapprochements, vous décidez.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Analyse</CardTitle>
          <CardDescription>
            La comparaison se fait catégorie par catégorie : deux entrées de catégories
            différentes n'ont ni les mêmes champs ni le même sens.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap items-end gap-4">
            <div className="min-w-[16rem] space-y-2">
              <Label>Catégorie</Label>
              <Select
                value={categoryId?.toString() ?? ''}
                onValueChange={(value) => {
                  setCategoryId(Number(value));
                  setResult(null);
                }}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Sélectionner une catégorie..." />
                </SelectTrigger>
                <SelectContent>
                  {categories.map((category) => (
                    <SelectItem key={category.id} value={category.id.toString()}>
                      <div className="flex items-center gap-2">
                        {category.color && (
                          <div
                            className="h-3 w-3 rounded-full"
                            style={{ backgroundColor: category.color }}
                          />
                        )}
                        {category.label}
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="min-w-[14rem] space-y-2">
              <Label>Sévérité</Label>
              <Select
                value={String(threshold)}
                onValueChange={(value) => setThreshold(Number(value))}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DUPLICATE_THRESHOLD_PRESETS.map((preset) => (
                    <SelectItem key={preset.value} value={String(preset.value)}>
                      {preset.label} — {preset.hint}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <Button
              disabled={categoryId === null || scanning}
              onClick={() => categoryId !== null && void runScan(categoryId, threshold)}
            >
              {scanning ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Search className="mr-2 h-4 w-4" />
              )}
              {result ? 'Relancer l’analyse' : 'Analyser'}
            </Button>
          </div>
        </CardContent>
      </Card>

      {result && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
            <span>
              <strong className="text-foreground">{result.scannedEntries}</strong> entrée(s)
              analysée(s)
            </span>
            <span>
              <strong className="text-foreground">{result.comparedPairs}</strong> paire(s) comparée(s)
            </span>
            <span>
              <strong className="text-foreground">{result.groups.length}</strong> groupe(s)
            </span>
            <span>seuil {formatScore(result.threshold)}</span>
            <span>{formatDuration(result.durationMs)}</span>
          </div>

          {result.skipped && (
            <Card className="border-destructive/40 bg-destructive/5">
              <CardContent className="flex items-start gap-3 py-4 text-sm">
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
                <p>
                  La catégorie « {result.categoryLabel} » dépasse le plafond d'entrées analysables
                  ({result.scannedEntries}). Aucun rapprochement n'a été calculé : un rapport
                  partiel donnerait l'illusion d'un examen complet. Relevez
                  <code className="mx-1 rounded bg-muted px-1">DUPLICATES_MAX_ENTRIES</code>
                  côté backend si cette taille est normale pour votre annuaire.
                </p>
              </CardContent>
            </Card>
          )}

          {(result.truncated || result.omittedGroups > 0) && !result.skipped && (
            <Card className="border-amber-500/40 bg-amber-500/5">
              <CardContent className="flex items-start gap-3 py-4 text-sm">
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
                <p>
                  {result.truncated && (
                    <>Le plafond de paires comparées a été atteint : ce rapport est exact mais
                      peut être incomplet. </>
                  )}
                  {result.omittedGroups > 0 && (
                    <>
                      {result.omittedGroups} groupe(s) supplémentaire(s) ne sont pas affichés.
                      Traitez ceux-ci puis relancez l'analyse.
                    </>
                  )}
                </p>
              </CardContent>
            </Card>
          )}

          {!result.skipped && result.groups.length === 0 && (
            <Card>
              <CardContent className="py-8 text-center text-muted-foreground">
                Aucun doublon détecté dans « {result.categoryLabel} » au seuil{' '}
                {formatScore(result.threshold)}.
                <br />
                Un seuil plus large en révélera peut-être, au prix de faux positifs à relire.
              </CardContent>
            </Card>
          )}

          {result.groups.map((group, index) => {
            const groupFields = informativeFields(group);
            const hasContacts = group.entries.some((entry) => entry.contacts.length > 0);

            return (
              <Card key={group.id}>
                <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
                  <CardTitle className="text-base">
                    Groupe {index + 1}
                    <span className="ml-2 font-normal text-muted-foreground">
                      {group.entries.length} entrées
                    </span>
                  </CardTitle>
                  <Badge variant={group.score >= 0.95 ? 'destructive' : 'secondary'}>
                    ressemblance {formatScore(group.score)}
                  </Badge>
                </CardHeader>

                <CardContent className="space-y-4">
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="w-[12rem]">Champ</TableHead>
                          {group.entries.map((entry) => (
                            <TableHead key={entry.id} className="min-w-[14rem]">
                              <div className="space-y-1 py-1">
                                <div className="font-semibold text-foreground">#{entry.id}</div>
                                <div className="text-xs font-normal text-muted-foreground">
                                  {new Date(entry.createdAt).toLocaleDateString('fr-FR')}
                                  {entry.importJobId ? ' · importée' : ' · saisie manuelle'}
                                </div>
                                <div className="flex gap-1 pt-1">
                                  <Link to={`/entries/${entry.id}`}>
                                    <Button variant="ghost" size="icon" title="Voir">
                                      <Eye className="h-4 w-4" />
                                    </Button>
                                  </Link>
                                  <Link to={`/entries/${entry.id}/edit`}>
                                    <Button variant="ghost" size="icon" title="Modifier">
                                      <Pencil className="h-4 w-4" />
                                    </Button>
                                  </Link>
                                  {canDelete && (
                                    <Button
                                      variant="ghost"
                                      size="icon"
                                      title="Supprimer"
                                      onClick={() => {
                                        setDeleteTarget(entry);
                                        setDeleteOpen(true);
                                      }}
                                    >
                                      <Trash2 className="h-4 w-4 text-destructive" />
                                    </Button>
                                  )}
                                </div>
                              </div>
                            </TableHead>
                          ))}
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {groupFields.map((field) => {
                          const values = group.entries.map((entry) =>
                            displayValue(field, entry.values[field.id])
                          );
                          // Une ligne dont toutes les cellules sont égales est
                          // ce qui rapproche les entrées ; une ligne où elles
                          // diffèrent est exactement ce qu'il faut arbitrer.
                          const identical = new Set(values).size === 1;
                          return (
                            <TableRow key={field.id}>
                              <TableCell className="align-top font-medium">
                                {field.label}
                                {field.unique && (
                                  <Badge variant="outline" className="ml-2 text-xs">
                                    unique
                                  </Badge>
                                )}
                              </TableCell>
                              {values.map((value, column) => (
                                <TableCell
                                  key={group.entries[column]!.id}
                                  className={
                                    identical
                                      ? 'align-top text-muted-foreground'
                                      : 'align-top font-medium text-amber-700 dark:text-amber-400'
                                  }
                                >
                                  {value || <span className="text-muted-foreground">—</span>}
                                </TableCell>
                              ))}
                            </TableRow>
                          );
                        })}
                        {hasContacts && (
                          <TableRow>
                            <TableCell className="align-top font-medium">Coordonnées</TableCell>
                            {group.entries.map((entry) => (
                              <TableCell key={entry.id} className="align-top text-muted-foreground">
                                {contactLine(entry) || <span>—</span>}
                              </TableCell>
                            ))}
                          </TableRow>
                        )}
                      </TableBody>
                    </Table>
                  </div>

                  {/*
                    Le détail des paires est ce qui rend le groupe défendable :
                    la ressemblance n'est pas transitive, et un groupe de trois
                    entrées peut n'être qu'une chaîne A~B~C où A et C n'ont
                    rien à voir.
                  */}
                  <ul className="space-y-1 border-t pt-3 text-xs text-muted-foreground">
                    {group.pairs.map((pair) => (
                      <li key={`${pair.left}-${pair.right}`}>
                        <span className="font-medium text-foreground">
                          #{pair.left} ↔ #{pair.right} · {formatScore(pair.score)}
                        </span>
                        {pair.fields.length > 0 && (
                          <>
                            {' — '}
                            {pair.fields
                              .slice(0, 4)
                              .map(
                                (match) =>
                                  `${fieldsById.get(match.fieldId)?.label ?? `#${match.fieldId}`} ${formatScore(match.score)}`
                              )
                              .join(', ')}
                          </>
                        )}
                        {pair.sharedContacts.length > 0 && (
                          <> · coordonnée commune : {pair.sharedContacts.join(', ')}</>
                        )}
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <ConfirmDeleteDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={`Supprimer l'entrée #${deleteTarget?.id ?? ''}`}
        description={
          selectedCategory
            ? `Catégorie « ${selectedCategory.label} ». Cette suppression est définitive.`
            : 'Cette suppression est définitive.'
        }
        expected={String(deleteTarget?.id ?? '')}
        impact={
          deleteTarget
            ? 'Les valeurs de champs et les coordonnées de cette entrée seront supprimées avec elle.'
            : undefined
        }
        onConfirm={handleDelete}
      />
    </div>
  );
}
