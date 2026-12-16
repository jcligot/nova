import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Loader2, Save, Trash2, Upload, ImageIcon, AlertCircle } from 'lucide-react';
import {
  ALLOWED_LOGO_MIME_TYPES,
  MAX_LOGO_BYTES,
  PROTECTION_LEVELS,
  PROTECTION_LEVEL_VALUES,
  isProtectionLevel,
  type LogoMimeType,
  type ProtectionLevel,
} from '@annumica/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useBranding } from '@/contexts/branding-context';
import { useToast } from '@/hooks/use-toast';
import { brandingApi } from '@/lib/api';
import { cn } from '@/lib/utils';

const ACCEPT_ATTR = ALLOWED_LOGO_MIME_TYPES.join(',');
const MAX_KIB = Math.round(MAX_LOGO_BYTES / 1024);

function isAllowedMime(value: string): value is LogoMimeType {
  return (ALLOWED_LOGO_MIME_TYPES as readonly string[]).includes(value);
}

/**
 * Reads a File into a base64 string (without the `data:…;base64,` prefix).
 */
function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error('FileReader failed'));
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== 'string') {
        reject(new Error('FileReader did not return a string'));
        return;
      }
      const commaIndex = result.indexOf(',');
      resolve(commaIndex === -1 ? result : result.slice(commaIndex + 1));
    };
    reader.readAsDataURL(file);
  });
}

export function AdminBrandingPage() {
  const { displayName, logoUrl, protectionLevel, isLoading, setBranding, setProtectionLevel } =
    useBranding();
  const { toast } = useToast();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [nameDraft, setNameDraft] = useState(displayName);
  const [savingLevel, setSavingLevel] = useState(false);
  const [savingName, setSavingName] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [deletingLogo, setDeletingLogo] = useState(false);
  const [previewDataUrl, setPreviewDataUrl] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);

  // Keep the draft input in sync if the branding gets refreshed elsewhere.
  useEffect(() => {
    setNameDraft(displayName);
  }, [displayName]);

  const handleSaveName = async () => {
    const trimmed = nameDraft.trim();
    if (!trimmed) {
      toast({ title: 'Le nom ne peut pas être vide', variant: 'destructive' });
      return;
    }
    setSavingName(true);
    try {
      const updated = await brandingApi.updateName(trimmed);
      setBranding(updated);
      toast({ title: 'Nom mis à jour' });
    } catch (err) {
      toast({
        title: 'Erreur',
        description: err instanceof Error ? err.message : String(err),
        variant: 'destructive',
      });
    } finally {
      setSavingName(false);
    }
  };

  /**
   * Enregistre le niveau de protection.
   *
   * Le contexte est mis à jour AVANT l'aller-retour réseau : le bandeau doit
   * suivre le geste, pas la latence. En cas d'échec on remet la valeur
   * précédente — laisser un affichage optimiste sur une écriture refusée
   * ferait croire à une classification qui n'est pas celle enregistrée, ce
   * qui est plus grave qu'un simple raté d'interface.
   */
  const handleProtectionLevelChange = async (raw: string) => {
    if (!isProtectionLevel(raw) || raw === protectionLevel) return;
    const previous = protectionLevel;

    setProtectionLevel(raw);
    setSavingLevel(true);
    try {
      const updated = await brandingApi.updateProtectionLevel(raw);
      setBranding(updated);
      toast({ title: 'Niveau de protection mis à jour', description: PROTECTION_LEVELS[raw].label });
    } catch (err) {
      setProtectionLevel(previous);
      toast({
        title: 'Erreur',
        description: err instanceof Error ? err.message : String(err),
        variant: 'destructive',
      });
    } finally {
      setSavingLevel(false);
    }
  };

  const handleFileSelected = (event: ChangeEvent<HTMLInputElement>) => {
    setFileError(null);
    const file = event.target.files?.[0];
    if (!file) {
      setPreviewFile(null);
      setPreviewDataUrl(null);
      return;
    }
    if (!isAllowedMime(file.type)) {
      setFileError(
        `Format non supporté (${file.type || 'inconnu'}). Acceptés : PNG, JPEG, SVG.`,
      );
      setPreviewFile(null);
      setPreviewDataUrl(null);
      return;
    }
    if (file.size > MAX_LOGO_BYTES) {
      setFileError(
        `Fichier trop volumineux (${Math.round(file.size / 1024)} KiB) — limite ${MAX_KIB} KiB.`,
      );
      setPreviewFile(null);
      setPreviewDataUrl(null);
      return;
    }
    setPreviewFile(file);
    const reader = new FileReader();
    reader.onload = () => {
      setPreviewDataUrl(typeof reader.result === 'string' ? reader.result : null);
    };
    reader.readAsDataURL(file);
  };

  const handleUploadLogo = async () => {
    if (!previewFile) return;
    setUploadingLogo(true);
    try {
      const mimeType = previewFile.type;
      if (!isAllowedMime(mimeType)) {
        throw new Error(`Format ${mimeType} non supporté`);
      }
      const base64 = await fileToBase64(previewFile);
      const updated = await brandingApi.uploadLogo(base64, mimeType);
      setBranding(updated);
      setPreviewFile(null);
      setPreviewDataUrl(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      toast({ title: 'Logo mis à jour' });
    } catch (err) {
      toast({
        title: 'Erreur',
        description: err instanceof Error ? err.message : String(err),
        variant: 'destructive',
      });
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleCancelPreview = () => {
    setPreviewFile(null);
    setPreviewDataUrl(null);
    setFileError(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleDeleteLogo = async () => {
    if (!confirm('Supprimer le logo actuel ?')) return;
    setDeletingLogo(true);
    try {
      const updated = await brandingApi.deleteLogo();
      setBranding(updated);
      toast({ title: 'Logo supprimé' });
    } catch (err) {
      toast({
        title: 'Erreur',
        description: err instanceof Error ? err.message : String(err),
        variant: 'destructive',
      });
    } finally {
      setDeletingLogo(false);
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-48 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const nameChanged = nameDraft.trim() !== displayName;

  return (
    <div className="space-y-6 max-w-2xl">
      <div>
        <h1 className="text-3xl font-bold">Personnalisation</h1>
        <p className="text-muted-foreground">
          Définissez le nom et le logo affichés dans l'interface de cet annuaire.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Nom de l'annuaire</CardTitle>
          <CardDescription>
            Affiché dans la barre latérale et le titre des pages. Modifiable à tout moment, prise
            en compte immédiate côté interface.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-2">
            <Label htmlFor="display-name">Nom affiché</Label>
            <Input
              id="display-name"
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              maxLength={255}
              placeholder="ex: Annuaire des partenaires"
            />
          </div>
          <div className="flex gap-2">
            <Button
              onClick={handleSaveName}
              disabled={savingName || !nameChanged || !nameDraft.trim()}
            >
              {savingName ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Save className="mr-2 h-4 w-4" />
              )}
              Enregistrer
            </Button>
            {nameChanged && (
              <Button
                variant="ghost"
                onClick={() => setNameDraft(displayName)}
                disabled={savingName}
              >
                Annuler
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Logo</CardTitle>
          <CardDescription>
            PNG, JPEG ou SVG, jusqu'à {MAX_KIB} KiB. Le téléversement remplace immédiatement le
            logo actuel.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Current logo */}
          <div className="flex items-center gap-4 rounded-lg border bg-muted/30 p-4">
            <div className="flex h-20 w-20 items-center justify-center rounded-md border bg-background">
              {logoUrl ? (
                // eslint-disable-next-line jsx-a11y/alt-text
                <img
                  src={logoUrl}
                  alt={`Logo de ${displayName}`}
                  className="h-full w-full object-contain p-1"
                />
              ) : (
                <ImageIcon className="h-8 w-8 text-muted-foreground" aria-hidden="true" />
              )}
            </div>
            <div className="flex-1">
              <p className="text-sm font-medium">
                {logoUrl ? 'Logo actuel' : 'Aucun logo défini'}
              </p>
              <p className="text-xs text-muted-foreground">
                {logoUrl
                  ? 'Servi depuis l\'API avec un cache HTTP de 1 h ; invalidation automatique à chaque mise à jour.'
                  : 'Téléversez un fichier ci-dessous pour ajouter un logo.'}
              </p>
            </div>
            {logoUrl && (
              <Button
                variant="ghost"
                size="icon"
                onClick={handleDeleteLogo}
                disabled={deletingLogo}
                aria-label="Supprimer le logo"
              >
                {deletingLogo ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Trash2 className="h-4 w-4 text-destructive" />
                )}
              </Button>
            )}
          </div>

          {/* File picker + preview */}
          <div className="space-y-2">
            <Label htmlFor="logo-file">Nouveau fichier</Label>
            <Input
              id="logo-file"
              ref={fileInputRef}
              type="file"
              accept={ACCEPT_ATTR}
              onChange={handleFileSelected}
              disabled={uploadingLogo}
              className="cursor-pointer"
            />
            <p className="text-xs text-muted-foreground">
              Formats : PNG, JPEG, SVG. Taille max : {MAX_KIB} KiB.
            </p>
          </div>

          {fileError && (
            <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{fileError}</span>
            </div>
          )}

          {previewDataUrl && previewFile && (
            <div className="space-y-3 rounded-lg border bg-background p-4">
              <p className="text-sm font-medium">Prévisualisation</p>
              <div className="flex items-center gap-4">
                <div className="flex h-24 w-24 items-center justify-center rounded-md border bg-muted/30">
                  <img
                    src={previewDataUrl}
                    alt="Prévisualisation du logo"
                    className="h-full w-full object-contain p-1"
                  />
                </div>
                <div className="flex-1 text-sm">
                  <div className="font-medium">{previewFile.name}</div>
                  <div className="text-muted-foreground">
                    {previewFile.type} · {Math.round(previewFile.size / 1024)} KiB
                  </div>
                </div>
              </div>
              <div className="flex gap-2">
                <Button onClick={handleUploadLogo} disabled={uploadingLogo}>
                  {uploadingLogo ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Upload className="mr-2 h-4 w-4" />
                  )}
                  Valider et remplacer
                </Button>
                <Button variant="ghost" onClick={handleCancelPreview} disabled={uploadingLogo}>
                  Annuler
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Niveau de protection</CardTitle>
          <CardDescription>
            Classification affichée en bandeau en haut de chaque page. Prise en compte immédiate,
            sans rechargement.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-2">
            <Label htmlFor="protection-level">Niveau</Label>
            <Select
              value={protectionLevel}
              onValueChange={(value) => void handleProtectionLevelChange(value)}
              disabled={savingLevel || isLoading}
            >
              {/* `id` sur le déclencheur : Radix le porte sur le bouton, ce qui
                  rend le `htmlFor` du Label effectif. */}
              <SelectTrigger id="protection-level" className="sm:max-w-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PROTECTION_LEVEL_VALUES.map((level) => (
                  <SelectItem key={level} value={level}>
                    <span className={PROTECTION_LEVELS[level].className}>
                      {PROTECTION_LEVELS[level].label}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            {savingLevel && <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />}
            Aperçu&nbsp;:{' '}
            <span className={cn('font-semibold uppercase', PROTECTION_LEVELS[protectionLevel].className)}>
              {PROTECTION_LEVELS[protectionLevel].label}
            </span>
          </p>
        </CardContent>
      </Card>

      <div className={cn('rounded-md border bg-muted/20 p-3 text-xs text-muted-foreground')}>
        <strong>Bon à savoir.</strong> Le nom, le logo et le niveau de protection sont stockés
        dans la table <code>app_settings</code> en base — c'est un réglage d'instance, commun à
        tous les utilisateurs, et non une préférence personnelle. La modification s'applique pour
        les autres au prochain chargement de page, et immédiatement sur ce navigateur.
      </div>
    </div>
  );
}
