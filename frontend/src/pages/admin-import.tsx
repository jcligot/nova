import { useCallback, useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, FileSpreadsheet, Loader2, RotateCcw, Upload } from 'lucide-react';
import type {
  Category,
  CategoryWithFields,
  ImportContactMapping,
  ImportDuplicateStrategy,
  ImportMapping,
  ImportUploadResponse,
} from '@annumica/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { ImportDropzone } from '@/components/import/import-dropzone';
import {
  ImportMappingTable,
  MissingRequiredAlert,
} from '@/components/import/import-mapping';
import {
  ImportErrorList,
  ImportPreviewStats,
  ImportPreviewTable,
} from '@/components/import/import-preview';
import { ImportProgressPanel } from '@/components/import/import-progress';
import { ImportStepper } from '@/components/import/import-stepper';
import { useToast } from '@/hooks/use-toast';
import { categoriesApi, importsApi } from '@/lib/api';

/**
 * Assistant d'import CSV / Excel en quatre étapes.
 *
 * L'état de l'assistant (catégorie, fichier, mapping, job) vit ici en état
 * local ; tout ce qui vient du serveur passe par TanStack Query. La frontière
 * est nette : ce composant ne conserve JAMAIS une copie de la prévisualisation
 * ou de la progression — elles sont toujours relues depuis le cache de requête,
 * ce qui évite de raisonner sur deux vérités divergentes.
 */

const STEP_CATEGORY = 0;
const STEP_UPLOAD = 1;
const STEP_MAPPING = 2;
const STEP_RUN = 3;

/** Cadence du polling de progression. */
const PROGRESS_POLL_MS = 1000;

export function AdminImportPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [step, setStep] = useState(STEP_CATEGORY);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [file, setFile] = useState<ImportUploadResponse | null>(null);
  const [mapping, setMapping] = useState<ImportMapping | null>(null);
  // Solidaire de `mapping` : dès que le client prend la main sur l'un, il doit
  // fournir l'autre, sinon le serveur re-proposerait des coordonnées que
  // l'utilisateur vient de détacher.
  const [contactMapping, setContactMapping] = useState<ImportContactMapping>({});
  const [jobId, setJobId] = useState<string | null>(null);
  const [onDuplicate, setOnDuplicate] = useState<ImportDuplicateStrategy>('skip');
  const [skipInvalidRows, setSkipInvalidRows] = useState(true);
  const [downloading, setDownloading] = useState(false);

  const notifyError = useCallback(
    (error: unknown, title: string) => {
      toast({
        title,
        description: error instanceof Error ? error.message : 'Erreur inconnue',
        variant: 'destructive',
      });
    },
    [toast],
  );

  // --- Étape 1 : catégorie -------------------------------------------------

  const categoriesQuery = useQuery({
    queryKey: ['categories'],
    queryFn: () => categoriesApi.list(),
  });

  const categoryQuery = useQuery({
    queryKey: ['category', categoryId],
    queryFn: () => categoriesApi.get(categoryId!),
    enabled: categoryId !== null,
  });

  // --- Étape 2 : upload ----------------------------------------------------

  const uploadMutation = useMutation({
    mutationFn: (selected: File) => importsApi.upload(selected),
    onSuccess: (response) => {
      setFile(response);
      setMapping(null);
      setContactMapping({});
      setStep(STEP_MAPPING);
      toast({
        title: 'Fichier analysé',
        description: `${response.rowCount.toLocaleString('fr-FR')} ligne(s), ${response.columns.length} colonne(s).`,
      });
    },
    onError: (error) => notifyError(error, "Échec de l'analyse du fichier"),
  });

  // --- Étape 3 : mapping + prévisualisation --------------------------------

  const previewQuery = useQuery({
    queryKey: ['import-preview', file?.fileId, categoryId, mapping, contactMapping],
    queryFn: () =>
      importsApi.preview({
        fileId: file!.fileId,
        categoryId: categoryId!,
        // `undefined` au premier appel : le serveur renvoie alors le mapping
        // qu'il a déduit, que l'on adopte comme point de départ.
        ...(mapping ? { mapping, contactMapping } : {}),
      }),
    enabled: step === STEP_MAPPING && file !== null && categoryId !== null,
    // Le fichier est immuable une fois déposé : re-valider au retour d'onglet
    // ferait re-parser 10 000 lignes serveur pour un résultat identique.
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
    // Chaque modification du mapping change la clé de requête et déclenche une
    // re-validation complète du fichier — c'est ce qui garde les compteurs
    // exacts. Sans `keepPreviousData`, la table de correspondance disparaîtrait
    // au profit d'un squelette à chaque choix dans une liste déroulante, et
    // l'utilisateur perdrait le fil de ce qu'il était en train de régler.
    placeholderData: keepPreviousData,
  });

  const preview = previewQuery.data;

  // Adopte le mapping déduit par le serveur au premier passage. `mapping`
  // devient alors la source de vérité, et l'utilisateur peut le corriger.
  useEffect(() => {
    if (mapping === null && preview) {
      setMapping(preview.mapping);
      setContactMapping(preview.contactMapping);
    }
  }, [mapping, preview]);

  useEffect(() => {
    if (previewQuery.error) notifyError(previewQuery.error, 'Prévisualisation impossible');
  }, [previewQuery.error, notifyError]);

  // --- Étape 4 : exécution -------------------------------------------------

  const executeMutation = useMutation({
    mutationFn: () =>
      importsApi.execute({
        fileId: file!.fileId,
        categoryId: categoryId!,
        mapping: mapping ?? {},
        contactMapping,
        options: { onDuplicate, skipInvalidRows },
      }),
    onSuccess: (job) => {
      setJobId(job.id);
      setStep(STEP_RUN);
    },
    onError: (error) => notifyError(error, "L'import n'a pas pu démarrer"),
  });

  const progressQuery = useQuery({
    queryKey: ['import-progress', jobId],
    queryFn: () => importsApi.progress(jobId!),
    enabled: jobId !== null,
    // Le polling s'arrête de lui-même dès que le job atteint un statut
    // terminal : `refetchInterval` renvoie `false` et la requête se fige.
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === 'PENDING' || status === 'RUNNING' ? PROGRESS_POLL_MS : false;
    },
  });

  const job = progressQuery.data;

  // Notification unique à la bascule vers un statut terminal.
  const [notifiedJobId, setNotifiedJobId] = useState<string | null>(null);
  useEffect(() => {
    if (!job || job.status === 'PENDING' || job.status === 'RUNNING') return;
    if (notifiedJobId === job.id) return;
    setNotifiedJobId(job.id);

    if (job.status === 'SUCCESS') {
      toast({
        title: 'Import terminé',
        description: `${job.importedRows.toLocaleString('fr-FR')} ligne(s) importée(s), ${job.skippedRows} ignorée(s), ${job.errorRows} en erreur.`,
      });
      // Les entrées de la catégorie ont changé : le cache correspondant n'est
      // plus valide.
      void queryClient.invalidateQueries({ queryKey: ['entries'] });
    } else if (job.status === 'FAILED') {
      toast({
        title: 'Import échoué',
        description: job.error ?? 'Erreur inconnue',
        variant: 'destructive',
      });
    } else {
      toast({ title: 'Import annulé', description: job.error ?? undefined });
    }
  }, [job, notifiedJobId, queryClient, toast]);

  const cancelMutation = useMutation({
    mutationFn: () => importsApi.cancel(jobId!),
    onSuccess: () => toast({ title: 'Annulation demandée', description: "L'import s'arrêtera au prochain lot." }),
    onError: (error) => notifyError(error, "L'annulation a échoué"),
  });

  const downloadErrors = async () => {
    if (!jobId) return;
    setDownloading(true);
    try {
      const blob = await importsApi.errorCsv(jobId);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `erreurs-import-${jobId}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      notifyError(error, 'Téléchargement impossible');
    } finally {
      setDownloading(false);
    }
  };

  // --- Navigation ----------------------------------------------------------

  const fields = (categoryQuery.data as CategoryWithFields | undefined)?.fields ?? [];
  const canLeaveMapping =
    preview !== undefined &&
    preview.missingRequiredFields.length === 0 &&
    preview.validRows > 0;

  const reset = () => {
    setStep(STEP_CATEGORY);
    setFile(null);
    setMapping(null);
    setContactMapping({});
    setJobId(null);
    setNotifiedJobId(null);
  };

  const goTo = (index: number) => {
    // Revenir en arrière depuis un import lancé n'aurait pas de sens : le job
    // continue côté serveur. On repart d'un assistant vierge.
    if (jobId !== null) return;
    setStep(index);
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold">
            <Upload className="h-6 w-6" />
            Import de données
          </h1>
          <p className="text-muted-foreground">
            Alimentez une catégorie à partir d'un fichier CSV ou Excel.
          </p>
        </div>
        {jobId !== null && (
          <Button variant="outline" onClick={reset}>
            <RotateCcw className="mr-2 h-4 w-4" />
            Nouvel import
          </Button>
        )}
      </div>

      <ImportStepper current={step} onGoTo={jobId === null ? goTo : undefined} />

      {/* --- Étape 1 : catégorie --- */}
      {step === STEP_CATEGORY && (
        <Card>
          <CardHeader>
            <CardTitle>Choisir la catégorie à alimenter</CardTitle>
            <CardDescription>
              Les colonnes du fichier seront associées aux champs de cette catégorie.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {categoriesQuery.isLoading ? (
              <Skeleton className="h-10 w-full" />
            ) : (
              <div className="space-y-2">
                <Label htmlFor="category">Catégorie</Label>
                <Select
                  value={categoryId === null ? undefined : String(categoryId)}
                  onValueChange={(value) => {
                    setCategoryId(Number(value));
                    setMapping(null);
                  }}
                >
                  <SelectTrigger id="category">
                    <SelectValue placeholder="Sélectionner une catégorie…" />
                  </SelectTrigger>
                  <SelectContent>
                    {(categoriesQuery.data ?? []).map((category: Category) => (
                      <SelectItem key={category.id} value={String(category.id)}>
                        {category.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {categoryQuery.data && (
              <div className="space-y-2">
                <p className="text-sm text-muted-foreground">
                  {fields.length} champ(s) disponible(s) :
                </p>
                <div className="flex flex-wrap gap-1">
                  {fields.map((field) => (
                    <Badge key={field.id} variant={field.required ? 'default' : 'secondary'}>
                      {field.label}
                      {field.required && ' *'}
                    </Badge>
                  ))}
                </div>
              </div>
            )}

            <div className="flex justify-end">
              <Button disabled={categoryId === null || fields.length === 0} onClick={() => setStep(STEP_UPLOAD)}>
                Continuer
                <ArrowRight className="ml-2 h-4 w-4" />
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* --- Étape 2 : fichier --- */}
      {step === STEP_UPLOAD && (
        <Card>
          <CardHeader>
            <CardTitle>Déposer le fichier</CardTitle>
            <CardDescription>
              La première ligne doit contenir les en-têtes de colonnes.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <ImportDropzone
              onFile={(selected) => uploadMutation.mutate(selected)}
              uploading={uploadMutation.isPending}
            />
            <div className="flex justify-between">
              <Button variant="outline" onClick={() => setStep(STEP_CATEGORY)}>
                <ArrowLeft className="mr-2 h-4 w-4" />
                Retour
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* --- Étape 3 : correspondance --- */}
      {step === STEP_MAPPING && file && (
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <FileSpreadsheet className="h-5 w-5" />
                {file.filename}
              </CardTitle>
              <CardDescription>
                {file.rowCount.toLocaleString('fr-FR')} ligne(s) · {file.columns.length} colonne(s)
                {file.delimiter && ` · séparateur « ${file.delimiter === '\t' ? 'tabulation' : file.delimiter} »`}
                {file.sheetName && ` · feuille « ${file.sheetName} »`}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {preview === undefined ? (
                <Skeleton className="h-64 w-full" />
              ) : (
                <div
                  className={
                    previewQuery.isFetching ? 'space-y-4 opacity-60 transition-opacity' : 'space-y-4'
                  }
                >
                  <MissingRequiredAlert missing={preview.missingRequiredFields} />
                  <ImportMappingTable
                    columns={preview.columns}
                    fields={fields}
                    mapping={mapping ?? preview.mapping}
                    contactMapping={contactMapping}
                    suggestions={preview.suggestions}
                    contactSuggestions={preview.contactSuggestions}
                    sampleRow={preview.sampleRows[0]}
                    onChange={(nextMapping, nextContacts) => {
                      setMapping(nextMapping);
                      setContactMapping(nextContacts);
                    }}
                  />
                </div>
              )}
            </CardContent>
          </Card>

          {preview && (
            <Card>
              <CardHeader>
                <CardTitle>Prévisualisation</CardTitle>
                <CardDescription>
                  Valeurs telles qu'elles seront enregistrées, après conversion des types.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <ImportPreviewStats preview={preview} />
                <ImportPreviewTable preview={preview} fields={fields} />
                <ImportErrorList preview={preview} />

                <div className="space-y-3 rounded-md border p-4">
                  <p className="text-sm font-medium">Options d'import</p>

                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <Label htmlFor="skip-invalid">Ignorer les lignes invalides</Label>
                      <p className="text-xs text-muted-foreground">
                        Désactivé, la première ligne invalide annule tout l'import.
                      </p>
                    </div>
                    <Switch
                      id="skip-invalid"
                      checked={skipInvalidRows}
                      onCheckedChange={setSkipInvalidRows}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <Label htmlFor="on-duplicate">Ignorer les doublons</Label>
                      <p className="text-xs text-muted-foreground">
                        Désactivé, un doublon fait échouer l'import entier.
                      </p>
                    </div>
                    <Switch
                      id="on-duplicate"
                      checked={onDuplicate === 'skip'}
                      onCheckedChange={(checked) => setOnDuplicate(checked ? 'skip' : 'fail')}
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between">
                  <Button variant="outline" onClick={() => setStep(STEP_UPLOAD)}>
                    <ArrowLeft className="mr-2 h-4 w-4" />
                    Changer de fichier
                  </Button>
                  <Button
                    disabled={!canLeaveMapping || executeMutation.isPending}
                    onClick={() => executeMutation.mutate()}
                  >
                    {executeMutation.isPending ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <Upload className="mr-2 h-4 w-4" />
                    )}
                    Importer {preview.validRows.toLocaleString('fr-FR')} ligne(s)
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* --- Étape 4 : exécution --- */}
      {step === STEP_RUN && (
        <Card>
          <CardHeader>
            <CardTitle>Import en cours</CardTitle>
            <CardDescription>{file?.filename}</CardDescription>
          </CardHeader>
          <CardContent>
            {job ? (
              <ImportProgressPanel
                job={job}
                onCancel={() => cancelMutation.mutate()}
                onDownloadErrors={() => void downloadErrors()}
                cancelling={cancelMutation.isPending}
                downloading={downloading}
              />
            ) : (
              <Skeleton className="h-40 w-full" />
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
