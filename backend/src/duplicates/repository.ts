import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { ContactChannel, ContactLabel, DuplicateEntrySummary } from '@annumica/shared';
import { db } from '../db/index.js';
import { categories, entries, entryContacts, entryValues, fieldDefinitions } from '../db/schema.js';
import type { ScanField } from './detector.js';

/**
 * Lectures du scan de doublons.
 *
 * Le scan est un travail EN MEMOIRE : il compare chaque entree a ses voisines,
 * ce que SQL ne sait pas faire sans un produit cartesien. On charge donc la
 * categorie entiere en trois requetes plutot que d'aller-retourner par entree
 * (20 000 entrees = 20 000 requetes, soit plusieurs minutes de latence reseau
 * pour un travail qui prend une seconde une fois les donnees la).
 *
 * Le plafond `DUPLICATES_MAX_ENTRIES` est verifie AVANT le chargement, par un
 * `count(*)` : c'est ce qui garantit qu'une categorie hors gabarit ne se
 * traduit pas par une empreinte memoire hors gabarit.
 */

export interface CategoryRef {
  id: number;
  label: string;
}

/** Categorie visee, ou `null` si elle n'existe pas. */
export async function findCategory(categoryId: number): Promise<CategoryRef | null> {
  const [row] = await db
    .select({ id: categories.id, label: categories.label })
    .from(categories)
    .where(eq(categories.id, categoryId));
  return row ?? null;
}

/**
 * Champs comparables : les champs VISIBLES de la categorie, dans l'ordre
 * d'affichage. Voir `weighFields` pour la raison d'exclure les champs masques.
 */
export async function loadComparableFields(categoryId: number): Promise<ScanField[]> {
  const rows = await db
    .select({
      id: fieldDefinitions.id,
      label: fieldDefinitions.label,
      type: fieldDefinitions.type,
      unique: fieldDefinitions.unique,
    })
    .from(fieldDefinitions)
    .where(and(eq(fieldDefinitions.categoryId, categoryId), eq(fieldDefinitions.visible, true)))
    .orderBy(asc(fieldDefinitions.order));
  return rows;
}

export async function countCategoryEntries(categoryId: number): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)` })
    .from(entries)
    .where(eq(entries.categoryId, categoryId));
  return Number(row?.count ?? 0);
}

/** Entrees de la categorie, sous la forme exacte attendue par le rapport. */
export async function loadCategoryEntries(categoryId: number): Promise<DuplicateEntrySummary[]> {
  const entryRows = await db
    .select()
    .from(entries)
    .where(eq(entries.categoryId, categoryId))
    .orderBy(asc(entries.id));

  const entryIds = entryRows.map((row) => row.id);
  if (entryIds.length === 0) return [];

  const [valueRows, contactRows] = await Promise.all([
    db
      .select({
        entryId: entryValues.entryId,
        fieldId: entryValues.fieldId,
        value: entryValues.value,
      })
      .from(entryValues)
      .where(inArray(entryValues.entryId, entryIds)),
    db
      .select({
        entryId: entryContacts.entryId,
        id: entryContacts.id,
        channel: entryContacts.channel,
        label: entryContacts.label,
        keyword: entryContacts.keyword,
        value: entryContacts.value,
        order: entryContacts.order,
      })
      .from(entryContacts)
      .where(inArray(entryContacts.entryId, entryIds))
      .orderBy(asc(entryContacts.order)),
  ]);

  const summaries = new Map<number, DuplicateEntrySummary>();
  for (const row of entryRows) {
    summaries.set(row.id, {
      id: row.id,
      values: {},
      contacts: [],
      createdBy: row.createdBy,
      // Les dates partent en ISO des ici : le DTO est un contrat JSON, et
      // laisser filtrer des `Date` obligerait chaque consommateur a deviner
      // laquelle des deux formes il tient.
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      importJobId: row.importJobId,
    });
  }

  for (const row of valueRows) {
    const summary = summaries.get(row.entryId);
    if (summary) summary.values[row.fieldId] = row.value;
  }
  for (const row of contactRows) {
    const summary = summaries.get(row.entryId);
    if (!summary) continue;
    summary.contacts.push({
      id: row.id,
      channel: row.channel as ContactChannel,
      label: row.label as ContactLabel,
      keyword: row.keyword,
      value: row.value,
      order: row.order,
    });
  }

  return [...summaries.values()];
}
