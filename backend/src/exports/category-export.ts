import { asc, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.js';
import { categories, entries, entryContacts, entryValues, fieldDefinitions } from '../db/schema.js';
import { buildCsv } from '../imports/csv-writer.js';
import { stripAccents } from '../imports/text.js';

/**
 * Extraction d'une categorie vers un fichier telechargeable.
 *
 * Deux formats, deux usages assumes :
 *  - **CSV** : le format de DONNEES. Complet, reimportable, une colonne par
 *    champ visible. C'est lui qui fait foi.
 *  - **PDF** : le format de PRESENTATION. Lisible, imprimable, mis en page —
 *    et volontairement plafonne, un annuaire de 20 000 lignes ne produit pas
 *    un document que quelqu'un lira.
 *
 * Le CSV passe par `buildCsv` (voir `imports/csv-writer.ts`) : c'est le seul
 * point du backend qui produit du CSV, et il neutralise l'injection de
 * formules. Reexporter des donnees importees sans cette neutralisation
 * rouvrirait exactement le trou que l'import ferme.
 */

/**
 * Plafond du PDF. Au-dela le document est tronque, avec une mention explicite
 * en tete : une troncature muette ferait croire a un export complet, ce qui
 * est pire que pas d'export du tout.
 */
export const PDF_MAX_ROWS = 2_000;

/**
 * L'export travaille sur les LIGNES de base, pas sur les DTO d'API : ces
 * derniers serialisent les dates en `string` (forme JSON), alors qu'ici on
 * lit directement Drizzle, qui rend des `Date`. Emprunter les DTO obligerait
 * a un cast mensonger.
 */
type CategoryRow = typeof categories.$inferSelect;
type FieldRow = typeof fieldDefinitions.$inferSelect;

export interface CategoryExportRow {
  /** Une cellule par champ visible, dans l'ordre de `fields`. */
  values: string[];
  /** Coordonnees aplaties, une par ligne. */
  contacts: string;
}

export interface CategoryExportData {
  category: CategoryRow;
  /** Champs visibles, dans l'ordre d'affichage. */
  fields: FieldRow[];
  rows: CategoryExportRow[];
  generatedAt: Date;
  generatedBy: string;
}

/**
 * Met une valeur brute sous la forme affichee par l'interface.
 *
 * Un export qui ne ressemble pas a l'ecran oblige le lecteur a connaitre les
 * conventions de stockage (`true`, `FR|France`) — ce sont des details
 * internes, ils n'ont rien a faire dans un fichier remis a un tiers.
 */
export function formatFieldValue(field: Pick<FieldRow, 'type'>, raw: string | undefined): string {
  if (!raw) return '';
  if (field.type === 'boolean') return raw === 'true' ? 'Oui' : 'Non';
  if (field.type === 'pavillon') {
    const [code, label] = raw.split('|');
    // Le drapeau emoji de l'interface est volontairement omis : Excel et la
    // plupart des polices PDF ne savent pas le rendre.
    if (code && label) return `${label} (${code.toUpperCase()})`;
  }
  return raw;
}

/** Charge tout ce qu'il faut pour produire un export, en 4 requetes. */
export async function loadCategoryExport(
  categoryId: number,
  generatedBy: string
): Promise<CategoryExportData | null> {
  const [category] = await db.select().from(categories).where(eq(categories.id, categoryId));
  if (!category) return null;

  const fields = await db
    .select()
    .from(fieldDefinitions)
    .where(eq(fieldDefinitions.categoryId, categoryId))
    .orderBy(asc(fieldDefinitions.order));
  const visibleFields = fields.filter((f) => f.visible);

  const entryRows = await db
    .select()
    .from(entries)
    .where(eq(entries.categoryId, categoryId))
    .orderBy(asc(entries.id));
  const entryIds = entryRows.map((r) => r.id);

  const [valueRows, contactRows] = await Promise.all([
    entryIds.length > 0
      ? db
          .select({
            entryId: entryValues.entryId,
            fieldId: entryValues.fieldId,
            value: entryValues.value,
          })
          .from(entryValues)
          .where(inArray(entryValues.entryId, entryIds))
      : Promise.resolve([]),
    entryIds.length > 0
      ? db
          .select({
            entryId: entryContacts.entryId,
            channel: entryContacts.channel,
            label: entryContacts.label,
            keyword: entryContacts.keyword,
            value: entryContacts.value,
            order: entryContacts.order,
          })
          .from(entryContacts)
          .where(inArray(entryContacts.entryId, entryIds))
          .orderBy(asc(entryContacts.order))
      : Promise.resolve([]),
  ]);

  const valuesByEntry = new Map<number, Record<number, string>>();
  for (const v of valueRows) {
    if (!valuesByEntry.has(v.entryId)) valuesByEntry.set(v.entryId, {});
    valuesByEntry.get(v.entryId)![v.fieldId] = v.value;
  }

  const contactsByEntry = new Map<number, string[]>();
  for (const c of contactRows) {
    const list = contactsByEntry.get(c.entryId) ?? [];
    // Pour le type `autre`, c'est le mot-cle qui porte le sens : exporter
    // « autre : 06 12 … » perdrait la seule information utile de la ligne.
    list.push(`${c.keyword?.trim() || c.label} : ${c.value}`);
    contactsByEntry.set(c.entryId, list);
  }

  const rows: CategoryExportRow[] = entryRows.map((entry) => {
    const values = valuesByEntry.get(entry.id) ?? {};
    return {
      values: visibleFields.map((field) => formatFieldValue(field, values[field.id])),
      contacts: (contactsByEntry.get(entry.id) ?? []).join('\n'),
    };
  });

  return {
    category,
    fields: visibleFields,
    rows,
    generatedAt: new Date(),
    generatedBy,
  };
}

/** En-tetes de colonnes, communs aux deux formats. */
export function exportHeader(data: CategoryExportData): string[] {
  return [...data.fields.map((f) => f.label), 'Coordonnées'];
}

/** Export CSV complet — aucune troncature. */
export function buildCategoryCsv(data: CategoryExportData): string {
  return buildCsv(
    exportHeader(data),
    data.rows.map((row) => [...row.values, row.contacts])
  );
}

/**
 * Nom de fichier sur : lettres, chiffres, tirets.
 *
 * `Content-Disposition` n'accepte pas n'importe quoi — un guillemet dans le
 * libelle de la categorie casserait l'en-tete, et un accent serait rendu
 * differemment selon les navigateurs. On produit donc un ASCII strict, et la
 * route ajoute un `filename*` UTF-8 pour les clients qui le supportent.
 */
export function exportFilename(data: CategoryExportData, extension: 'csv' | 'pdf'): string {
  const slug =
    stripAccents(data.category.label)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'categorie';
  const day = data.generatedAt.toISOString().slice(0, 10);
  return `annumica-${slug}-${day}.${extension}`;
}
