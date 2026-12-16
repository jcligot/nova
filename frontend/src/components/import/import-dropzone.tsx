import { useCallback, useRef, useState } from 'react';
import { FileSpreadsheet, Loader2, Upload } from 'lucide-react';
import { IMPORT_SIZE_LIMITS } from '@annumica/shared';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface ImportDropzoneProps {
  onFile: (file: File) => void;
  uploading?: boolean;
  disabled?: boolean;
}

const ACCEPTED_EXTENSIONS = ['.csv', '.xlsx'] as const;

function formatBytes(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(mb < 10 ? 1 : 0)} Mo`;
}

/**
 * Vérifie l'extension et la taille AVANT de lancer l'upload.
 *
 * Ce contrôle client ne remplace pas celui du serveur (qui inspecte les
 * octets réels) : il évite simplement de faire monter 20 Mo sur le réseau
 * pour se voir refuser, ce qui est la différence entre un retour instantané
 * et une minute d'attente sur une liaison lente.
 */
function localValidationError(file: File): string | null {
  const extension = file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
  if (!ACCEPTED_EXTENSIONS.includes(extension as (typeof ACCEPTED_EXTENSIONS)[number])) {
    return `Format non supporté (${extension || 'sans extension'}). Fichiers acceptés : .csv et .xlsx.`;
  }
  const limit = extension === '.csv' ? IMPORT_SIZE_LIMITS.csv : IMPORT_SIZE_LIMITS.xlsx;
  if (file.size > limit) {
    return `Fichier trop volumineux (${formatBytes(file.size)}). Limite : ${formatBytes(limit)} pour un ${extension.slice(1).toUpperCase()}.`;
  }
  if (file.size === 0) return 'Le fichier est vide.';
  return null;
}

/** Zone de dépôt glisser-déposer, doublée d'un sélecteur classique. */
export function ImportDropzone({ onFile, uploading = false, disabled = false }: ImportDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const accept = useCallback(
    (file: File | undefined) => {
      if (!file) return;
      const message = localValidationError(file);
      setError(message);
      if (!message) onFile(file);
    },
    [onFile],
  );

  const busy = uploading || disabled;

  return (
    <div className="space-y-2">
      <div
        onDragOver={(event) => {
          event.preventDefault();
          if (!busy) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          if (!busy) accept(event.dataTransfer.files[0]);
        }}
        className={cn(
          'flex flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed p-10 text-center transition-colors',
          dragging ? 'border-primary bg-primary/5' : 'border-muted-foreground/25',
          busy && 'opacity-60',
        )}
      >
        {uploading ? (
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        ) : (
          <FileSpreadsheet className="h-8 w-8 text-muted-foreground" />
        )}

        <div>
          <p className="font-medium">
            {uploading ? 'Analyse du fichier…' : 'Glissez votre fichier ici'}
          </p>
          <p className="text-sm text-muted-foreground">
            CSV jusqu'à {formatBytes(IMPORT_SIZE_LIMITS.csv)}, Excel .xlsx jusqu'à{' '}
            {formatBytes(IMPORT_SIZE_LIMITS.xlsx)}
          </p>
        </div>

        <input
          ref={inputRef}
          type="file"
          className="hidden"
          accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={(event) => {
            accept(event.target.files?.[0]);
            // Réinitialisé pour que redéposer le MÊME fichier redéclenche
            // l'événement (sinon `change` ne part pas une seconde fois).
            event.target.value = '';
          }}
        />
        <Button type="button" variant="outline" disabled={busy} onClick={() => inputRef.current?.click()}>
          <Upload className="mr-2 h-4 w-4" />
          Parcourir…
        </Button>
      </div>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
