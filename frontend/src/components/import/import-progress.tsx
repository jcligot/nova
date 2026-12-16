import { AlertCircle, Ban, CheckCircle2, Copy, Download, Loader2, XCircle } from 'lucide-react';
import type { ImportProgress } from '@annumica/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';

const STATUS_META: Record<
  ImportProgress['status'],
  { label: string; icon: typeof CheckCircle2; className: string }
> = {
  PENDING: { label: 'En attente', icon: Loader2, className: 'text-muted-foreground' },
  RUNNING: { label: 'Import en cours', icon: Loader2, className: 'text-primary' },
  SUCCESS: { label: 'Import terminé', icon: CheckCircle2, className: 'text-emerald-600 dark:text-emerald-400' },
  FAILED: { label: 'Import échoué', icon: XCircle, className: 'text-destructive' },
  CANCELLED: { label: 'Import annulé', icon: Ban, className: 'text-amber-600 dark:text-amber-400' },
};

interface ImportProgressPanelProps {
  job: ImportProgress;
  onCancel: () => void;
  onDownloadErrors: () => void;
  cancelling?: boolean;
  downloading?: boolean;
}

function Counter({ label, value, className }: { label: string; value: number; className?: string }) {
  return (
    <div className="rounded-lg border p-3">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className={cn('mt-1 text-2xl font-semibold tabular-nums', className)}>
        {value.toLocaleString('fr-FR')}
      </p>
    </div>
  );
}

export function ImportProgressPanel({
  job,
  onCancel,
  onDownloadErrors,
  cancelling = false,
  downloading = false,
}: ImportProgressPanelProps) {
  const meta = STATUS_META[job.status];
  const Icon = meta.icon;
  const running = job.status === 'PENDING' || job.status === 'RUNNING';
  const hasErrors = job.errorRows > 0 || job.skippedRows > 0;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <Icon className={cn('h-5 w-5', meta.className, running && 'animate-spin')} />
          <span className="font-medium">{meta.label}</span>
          <Badge variant="secondary" className="tabular-nums">
            {job.percent} %
          </Badge>
        </div>

        {running && (
          <Button variant="outline" size="sm" onClick={onCancel} disabled={cancelling}>
            {cancelling ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Ban className="mr-2 h-4 w-4" />}
            Annuler
          </Button>
        )}
      </div>

      {/*
        `PENDING` n'a pas encore de total connu : une barre à 0 % laisserait
        croire à un blocage, d'où le mode indéterminé.
      */}
      <Progress value={job.percent} indeterminate={job.status === 'PENDING'} />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Counter label="Total" value={job.totalRows} />
        <Counter
          label="Importées"
          value={job.importedRows}
          className="text-emerald-600 dark:text-emerald-400"
        />
        <Counter
          label="Ignorées (doublons)"
          value={job.skippedRows}
          className="text-amber-600 dark:text-amber-400"
        />
        <Counter label="En erreur" value={job.errorRows} className="text-destructive" />
      </div>

      {job.error && (
        <div
          role="alert"
          className={cn(
            'flex items-start gap-2 rounded-md border p-3 text-sm',
            job.status === 'FAILED'
              ? 'border-destructive/40 bg-destructive/10'
              : 'border-amber-500/40 bg-amber-500/10',
          )}
        >
          {job.status === 'FAILED' ? (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
          ) : (
            <Copy className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          )}
          <p>{job.error}</p>
        </div>
      )}

      {hasErrors && !running && (
        <Button variant="outline" onClick={onDownloadErrors} disabled={downloading}>
          {downloading ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Download className="mr-2 h-4 w-4" />
          )}
          Télécharger le rapport d'erreurs (CSV)
        </Button>
      )}
    </div>
  );
}
