import { AlertCircle, CheckCircle2, Copy, FileWarning, Mail, Phone } from 'lucide-react';
import type { FieldDefinition, ImportPreviewResponse } from '@annumica/shared';
import { IMPORT_PREVIEW_ROWS } from '@annumica/shared';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';

interface StatTileProps {
  label: string;
  value: number;
  icon: typeof CheckCircle2;
  tone: 'neutral' | 'positive' | 'warning' | 'negative';
}

const TONE_CLASSES: Record<StatTileProps['tone'], string> = {
  neutral: 'text-foreground',
  positive: 'text-emerald-600 dark:text-emerald-400',
  warning: 'text-amber-600 dark:text-amber-400',
  negative: 'text-destructive',
};

function StatTile({ label, value, icon: Icon, tone }: StatTileProps) {
  return (
    <div className="rounded-lg border p-3">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Icon className={cn('h-4 w-4', TONE_CLASSES[tone])} />
        {label}
      </div>
      <p className={cn('mt-1 text-2xl font-semibold tabular-nums', TONE_CLASSES[tone])}>
        {value.toLocaleString('fr-FR')}
      </p>
    </div>
  );
}

/** Compteurs de la prévisualisation : total, valides, doublons, erreurs. */
export function ImportPreviewStats({ preview }: { preview: ImportPreviewResponse }) {
  // Les doublons sont un sous-ensemble des lignes invalides : les afficher tels
  // quels donnerait un total supérieur à 100 %. On isole donc les « autres »
  // erreurs pour que les quatre tuiles s'additionnent exactement au total.
  const otherErrors = preview.invalidRows - preview.duplicateRows;

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <StatTile label="Lignes lues" value={preview.totalRows} icon={FileWarning} tone="neutral" />
      <StatTile label="Valides" value={preview.validRows} icon={CheckCircle2} tone="positive" />
      <StatTile label="Doublons" value={preview.duplicateRows} icon={Copy} tone="warning" />
      <StatTile label="En erreur" value={otherErrors} icon={AlertCircle} tone="negative" />
    </div>
  );
}

interface ImportPreviewTableProps {
  preview: ImportPreviewResponse;
  fields: FieldDefinition[];
}

/**
 * Aperçu des premières lignes APRÈS coercition : ce que l'utilisateur voit ici
 * est exactement ce qui sera écrit en base, pas le contenu brut du fichier.
 */
export function ImportPreviewTable({ preview, fields }: ImportPreviewTableProps) {
  const mappedFieldIds = Object.values(preview.mapping);
  const mappedFields = fields.filter((field) => mappedFieldIds.includes(field.id));
  const hasContacts = Object.keys(preview.contactMapping).length > 0;

  if (mappedFields.length === 0 && !hasContacts) {
    return (
      <p className="text-sm text-muted-foreground">
        Aucune colonne associée : rien à prévisualiser.
      </p>
    );
  }

  return (
    <div className="space-y-2">
      <div className="overflow-x-auto rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-16">Ligne</TableHead>
              {mappedFields.map((field) => (
                <TableHead key={field.id}>{field.label}</TableHead>
              ))}
              {hasContacts && <TableHead>Coordonnées</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {preview.rows.map((row) => {
              const errorFields = new Set(row.errors.map((error) => error.field));
              return (
                <TableRow key={row.line} className={cn(row.errors.length > 0 && 'bg-destructive/5')}>
                  <TableCell className="text-muted-foreground tabular-nums">{row.line}</TableCell>
                  {mappedFields.map((field) => {
                    const invalid = errorFields.has(field.name);
                    const value = row.values[field.id];
                    return (
                      <TableCell
                        key={field.id}
                        className={cn('max-w-[16rem] truncate', invalid && 'text-destructive')}
                        title={
                          invalid
                            ? row.errors.find((error) => error.field === field.name)?.error
                            : value
                        }
                      >
                        {invalid ? (
                          <span className="inline-flex items-center gap-1">
                            <AlertCircle className="h-3 w-3 shrink-0" />
                            {row.errors.find((error) => error.field === field.name)?.value || '—'}
                          </span>
                        ) : (
                          value || <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                    );
                  })}
                  {hasContacts && (
                    <TableCell className="max-w-[18rem]">
                      {row.contacts.length === 0 ? (
                        <span className="text-muted-foreground">—</span>
                      ) : (
                        <div className="flex flex-wrap gap-1">
                          {row.contacts.map((contact, index) => (
                            <Badge
                              key={`${contact.channel}-${contact.label}-${index}`}
                              variant="secondary"
                              className="gap-1 font-normal"
                              title={`${contact.channel === 'phone' ? 'Téléphone' : 'Email'} ${contact.label}`}
                            >
                              {contact.channel === 'phone' ? (
                                <Phone className="h-3 w-3" />
                              ) : (
                                <Mail className="h-3 w-3" />
                              )}
                              {contact.value}
                            </Badge>
                          ))}
                        </div>
                      )}
                    </TableCell>
                  )}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      {preview.totalRows > preview.rows.length && (
        <p className="text-xs text-muted-foreground">
          {IMPORT_PREVIEW_ROWS} premières lignes affichées sur{' '}
          {preview.totalRows.toLocaleString('fr-FR')}. Les compteurs ci-dessus portent sur le
          fichier entier.
        </p>
      )}
    </div>
  );
}

/** Liste détaillée des erreurs détectées, plafonnée côté serveur. */
export function ImportErrorList({ preview }: { preview: ImportPreviewResponse }) {
  if (preview.errors.length === 0) return null;

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-medium">Erreurs détectées</h3>
        <Badge variant="secondary">{preview.invalidRows.toLocaleString('fr-FR')}</Badge>
      </div>
      <div className="max-h-64 overflow-y-auto rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-16">Ligne</TableHead>
              <TableHead className="w-32">Champ</TableHead>
              <TableHead className="w-40">Valeur</TableHead>
              <TableHead>Erreur</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {preview.errors.map((error, index) => (
              <TableRow key={`${error.line}-${error.field}-${index}`}>
                <TableCell className="tabular-nums">{error.line}</TableCell>
                <TableCell className="text-muted-foreground">{error.field ?? '—'}</TableCell>
                <TableCell className="max-w-[10rem] truncate" title={error.value}>
                  {error.value || '—'}
                </TableCell>
                <TableCell className="text-destructive">{error.error}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {preview.errorsTruncated && (
        <p className="text-xs text-muted-foreground">
          Liste tronquée. Le rapport complet sera téléchargeable après l'import.
        </p>
      )}
    </div>
  );
}
