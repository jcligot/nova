import type { ReactNode } from 'react';
import { AlertTriangle, Contact, Wand2 } from 'lucide-react';
import type {
  ContactChannel,
  ContactLabel,
  FieldDefinition,
  ImportContactMapping,
  ImportContactSuggestion,
  ImportContactTarget,
  ImportMapping,
  ImportMappingSuggestion,
} from '@annumica/shared';
import { CONTACT_CHANNELS, labelsForChannel } from '@annumica/shared';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

/**
 * `<Select>` de Radix refuse une valeur vide (elle est réservée à l'état
 * « aucune sélection » interne). D'où cette sentinelle pour représenter
 * explicitement « colonne ignorée ».
 */
const UNMAPPED = '__unmapped__';

/**
 * Les deux cibles possibles d'une colonne cohabitent dans une seule liste
 * déroulante — c'est un choix unique du point de vue de l'utilisateur — mais
 * restent deux structures distinctes dans l'API. D'où cet encodage
 * `contact:<canal>:<libellé>`, décodé au moment du choix.
 */
const CONTACT_PREFIX = 'contact:';

const CHANNEL_LABELS: Record<ContactChannel, string> = {
  phone: 'Téléphone',
  email: 'Email',
};

const CONTACT_LABEL_LABELS: Record<ContactLabel, string> = {
  professionnel: 'professionnel',
  personnel: 'personnel',
  autre: 'autre',
  urgent: 'urgent',
  pnia: 'PNIA',
};

function encodeContact(target: ImportContactTarget): string {
  return `${CONTACT_PREFIX}${target.channel}:${target.label}`;
}

function decodeContact(value: string): ImportContactTarget | null {
  if (!value.startsWith(CONTACT_PREFIX)) return null;
  const [channel, label] = value.slice(CONTACT_PREFIX.length).split(':');
  if (!CONTACT_CHANNELS.includes(channel as ContactChannel)) return null;
  if (!labelsForChannel(channel as ContactChannel).includes(label as ContactLabel)) return null;
  return { channel: channel as ContactChannel, label: label as ContactLabel };
}

export function describeContact(target: ImportContactTarget): string {
  return `${CHANNEL_LABELS[target.channel]} ${CONTACT_LABEL_LABELS[target.label]}`;
}

/** Toutes les cibles Coordonnées proposables, canal par canal. */
const CONTACT_TARGETS: ImportContactTarget[] = CONTACT_CHANNELS.flatMap((channel) =>
  // Par canal, et non le produit cartesien : `urgent` et `pnia` n'ont pas de
  // sens pour un email.
  labelsForChannel(channel).map((label) => ({ channel, label })),
);

const STRATEGY_LABELS: Record<ImportMappingSuggestion['strategy'], string> = {
  exact: 'correspondance exacte',
  case: 'casse ignorée',
  normalized: 'accents et espaces ignorés',
  slug: 'nom technique rapproché',
};

interface ImportMappingTableProps {
  columns: string[];
  fields: FieldDefinition[];
  mapping: ImportMapping;
  contactMapping: ImportContactMapping;
  suggestions: ImportMappingSuggestion[];
  contactSuggestions: ImportContactSuggestion[];
  /** Aperçu de la première ligne de données, pour donner à voir le contenu réel. */
  sampleRow?: string[];
  onChange: (mapping: ImportMapping, contactMapping: ImportContactMapping) => void;
}

export function ImportMappingTable({
  columns,
  fields,
  mapping,
  contactMapping,
  suggestions,
  contactSuggestions,
  sampleRow,
  onChange,
}: ImportMappingTableProps) {
  const suggestionByColumn = new Map(suggestions.map((item) => [item.column, item]));
  const contactSuggestionByColumn = new Map(
    contactSuggestions.map((item) => [item.column, item]),
  );
  const usedFieldIds = new Set(Object.values(mapping));

  const setColumn = (column: string, value: string) => {
    const nextMapping: ImportMapping = { ...mapping };
    const nextContacts: ImportContactMapping = { ...contactMapping };

    // Une colonne ne vise qu'une chose : on la retire des deux structures avant
    // de la réaffecter, sinon un changement de cible en laisserait une trace.
    delete nextMapping[column];
    delete nextContacts[column];

    const contactTarget = decodeContact(value);
    if (contactTarget) {
      // Pas d'exclusivité ici, contrairement aux champs : plusieurs colonnes
      // peuvent alimenter la même cible (« Tél 1 » et « Tél 2 »).
      //
      // Le mot-clé ne fait pas partie de la valeur du menu (l'encodage ne porte
      // que canal + libellé) : on le reprend de la cible précédente tant qu'on
      // reste sur Téléphone/autre, et on l'abandonne sinon. Sans cela, ouvrir
      // la liste et re-choisir la même destination effacerait en silence le
      // mot-clé déduit de l'en-tête.
      const previousKeyword = contactMapping[column]?.keyword;
      nextContacts[column] =
        contactTarget.channel === 'phone' && contactTarget.label === 'autre' && previousKeyword
          ? { ...contactTarget, keyword: previousKeyword }
          : contactTarget;
    } else if (value !== UNMAPPED) {
      const fieldId = Number(value);
      for (const [otherColumn, otherFieldId] of Object.entries(nextMapping)) {
        if (otherFieldId === fieldId) delete nextMapping[otherColumn];
      }
      nextMapping[column] = fieldId;
    }

    onChange(nextMapping, nextContacts);
  };

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-[28%]">Colonne du fichier</TableHead>
          <TableHead className="w-[28%]">Exemple</TableHead>
          <TableHead>Destination</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {columns.map((column, index) => {
          const selectedField = mapping[column];
          const selectedContact = contactMapping[column];
          const suggestion = suggestionByColumn.get(column);
          const contactSuggestion = contactSuggestionByColumn.get(column);

          const autoApplied =
            (suggestion !== undefined && suggestion.fieldId === selectedField) ||
            (contactSuggestion !== undefined &&
              selectedContact !== undefined &&
              contactSuggestion.target.channel === selectedContact.channel &&
              contactSuggestion.target.label === selectedContact.label);

          const autoTitle = suggestion
            ? `Proposé automatiquement — ${STRATEGY_LABELS[suggestion.strategy]}`
            : contactSuggestion
              ? contactSuggestion.matched === 'channel+label'
                ? 'Proposé automatiquement — canal et libellé reconnus'
                : 'Proposé automatiquement — canal reconnu, libellé par défaut'
              : undefined;

          const value =
            selectedContact !== undefined
              ? encodeContact(selectedContact)
              : selectedField !== undefined
                ? String(selectedField)
                : UNMAPPED;

          return (
            <TableRow key={column}>
              <TableCell className="font-medium">
                <div className="flex items-center gap-2">
                  <span className="truncate" title={column}>
                    {column}
                  </span>
                  {autoApplied && (
                    <Badge variant="secondary" className="shrink-0 gap-1" title={autoTitle}>
                      <Wand2 className="h-3 w-3" />
                      auto
                    </Badge>
                  )}
                  {/*
                    Le mot-clé est décidé à partir de l'en-tête et finit dans la
                    fiche : le montrer ici est le seul moment où l'opérateur peut
                    constater qu'il ne correspond pas à ce qu'il voulait.
                  */}
                  {selectedContact?.keyword && (
                    <Badge
                      variant="outline"
                      className="shrink-0"
                      title={`Mot-clé du numéro : ${selectedContact.keyword}`}
                    >
                      {selectedContact.keyword}
                    </Badge>
                  )}
                </div>
              </TableCell>

              <TableCell className="max-w-0 truncate text-muted-foreground" title={sampleRow?.[index]}>
                {sampleRow?.[index] || <span className="italic">vide</span>}
              </TableCell>

              <TableCell>
                <Select value={value} onValueChange={(next) => setColumn(column, next)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={UNMAPPED}>
                      <span className="text-muted-foreground">— Ignorer cette colonne —</span>
                    </SelectItem>

                    <SelectGroupLabel>Champs de la catégorie</SelectGroupLabel>
                    {fields.map((field) => {
                      const takenElsewhere =
                        usedFieldIds.has(field.id) && field.id !== selectedField;
                      return (
                        <SelectItem key={field.id} value={String(field.id)} disabled={takenElsewhere}>
                          <span className="flex items-center gap-2">
                            {field.label}
                            {field.required && <span className="text-destructive">*</span>}
                            <span className="text-xs text-muted-foreground">({field.type})</span>
                            {field.unique && (
                              <span className="text-xs text-muted-foreground">unique</span>
                            )}
                          </span>
                        </SelectItem>
                      );
                    })}

                    <SelectGroupLabel>Coordonnées</SelectGroupLabel>
                    {CONTACT_TARGETS.map((target) => (
                      <SelectItem key={encodeContact(target)} value={encodeContact(target)}>
                        <span className="flex items-center gap-2">
                          <Contact className="h-3 w-3 text-muted-foreground" />
                          {describeContact(target)}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

/**
 * Séparateur de section dans la liste déroulante. Rendu comme un simple libellé
 * non sélectionnable — `SelectGroup` de Radix n'est pas exporté par le wrapper
 * `ui/select` du projet, et un en-tête statique suffit ici.
 */
function SelectGroupLabel({ children }: { children: ReactNode }) {
  return (
    <div className="px-2 py-1.5 text-xs font-semibold text-muted-foreground">{children}</div>
  );
}

interface MissingRequiredAlertProps {
  missing: { fieldId: number; label: string }[];
}

/** Bandeau bloquant : l'import reste interdit tant qu'il est affiché. */
export function MissingRequiredAlert({ missing }: MissingRequiredAlertProps) {
  if (missing.length === 0) return null;
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm"
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
      <div>
        <p className="font-medium text-destructive">Correspondance incomplète</p>
        <p className="text-muted-foreground">
          {missing.length === 1 ? 'Le champ obligatoire' : 'Les champs obligatoires'}{' '}
          {missing.map((field) => `« ${field.label} »`).join(', ')}{' '}
          {missing.length === 1 ? "n'est alimenté" : 'ne sont alimentés'} par aucune colonne.
        </p>
      </div>
    </div>
  );
}
