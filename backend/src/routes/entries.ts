import { Router, Request, Response } from 'express';
import { db } from '../db/index.js';
import { entries, entryValues, entryContacts, fieldDefinitions } from '../db/schema.js';
import { eq, asc, desc, sql, and, inArray } from 'drizzle-orm';
import { authMiddleware, requireRoles } from '../auth/index.js';
import { invalidateEntrySearchIndex, searchEntryIds } from '../search/index.js';
import { getCategoryScope, scopeAllows, scopeToIds } from '../permissions/index.js';
import { ROLES, contactRequiresKeyword, validateContacts, type EntryContact } from '@annumica/shared';

const router = Router();

// Helper: save contacts for an entry (delete old + insert new)
async function saveContacts(entryId: number, contacts: any[]) {
  await db.delete(entryContacts).where(eq(entryContacts.entryId, entryId));
  if (contacts && contacts.length > 0) {
    const rows = contacts.map((c, i) => ({
      entryId,
      channel: c.channel,
      label: c.label,
      // Le mot-cle n'a de sens que pour `autre` : le neutraliser ailleurs
      // evite qu'un reliquat survive a un changement de type et ressorte
      // plus tard sur une ligne ou il ne veut plus rien dire.
      keyword: contactRequiresKeyword(c.label) ? (c.keyword?.trim() || null) : null,
      value: c.value,
      order: c.order ?? i,
    }));
    await db.insert(entryContacts).values(rows);
  }
}

/**
 * Refuse les contacts qui enfreignent les deux regles nouvelles (format PNIA,
 * mot-cle obligatoire pour `autre`). Renvoie `null` quand tout va bien.
 *
 * S'appuie sur `validateContacts` du paquet partage, celui-la meme qu'utilise
 * le formulaire : impossible que l'ecran accepte ce que l'API refuse.
 */
function rejectInvalidContacts(res: Response, contacts: any[] | undefined): boolean {
  if (!contacts || contacts.length === 0) return false;
  const issues = validateContacts(contacts as EntryContact[]);
  if (issues.length === 0) return false;
  res.status(400).json({ message: issues[0]!.message });
  return true;
}

// Helper: load contacts for entries
async function loadContacts(entryIds: number[]) {
  if (entryIds.length === 0) return new Map<number, any[]>();
  const rows = await db
    .select()
    .from(entryContacts)
    .where(sql`${entryContacts.entryId} IN ${entryIds}`)
    .orderBy(asc(entryContacts.order));

  const map = new Map<number, any[]>();
  for (const r of rows) {
    if (!map.has(r.entryId)) map.set(r.entryId, []);
    map.get(r.entryId)!.push({
      id: r.id,
      channel: r.channel,
      label: r.label,
      keyword: r.keyword,
      value: r.value,
      order: r.order,
    });
  }
  return map;
}

type EntryRow = typeof entries.$inferSelect;

/**
 * Attaches field values and contacts to a page of entry rows. Shared by the
 * SQL and the fuzzy listing paths so both return identical payloads.
 */
async function hydrateEntries(rows: EntryRow[]) {
  const entryIds = rows.map((r) => r.id);

  // Fetch values + contacts in parallel
  const [valuesRows, contactsMap] = await Promise.all([
    entryIds.length > 0
      ? db.select({ entryId: entryValues.entryId, fieldId: entryValues.fieldId, value: entryValues.value })
          .from(entryValues)
          .where(sql`${entryValues.entryId} IN ${entryIds}`)
      : Promise.resolve([]),
    loadContacts(entryIds),
  ]);

  const valuesByEntry = new Map<number, Record<number, string>>();
  for (const v of valuesRows) {
    if (!valuesByEntry.has(v.entryId)) valuesByEntry.set(v.entryId, {});
    valuesByEntry.get(v.entryId)![v.fieldId] = v.value;
  }

  return rows.map((entry) => ({
    ...entry,
    values: valuesByEntry.get(entry.id) || {},
    contacts: contactsMap.get(entry.id) || [],
  }));
}

/**
 * Serves one page out of a relevance-ordered id list produced by Fuse.
 *
 * Pagination happens in JavaScript rather than with `LIMIT/OFFSET`: the order
 * is a relevance score that does not exist in Postgres, and reproducing it in
 * SQL would mean shipping a `CASE ... WHEN id = ? THEN n` ladder as long as the
 * candidate list. Slicing the id array is both cheaper and exact.
 *
 * `total` is therefore the number of *relevant* matches, capped by
 * `SEARCH_MAX_RESULTS` — unlike the SQL path, where it is the number of rows
 * containing the substring.
 */
async function listRankedEntries(
  rankedIds: number[],
  valueFilterConditions: any[],
  allFilterConditions: any[],
  { pageSize, offset }: { pageSize: number; offset: number }
) {
  if (rankedIds.length === 0) return { rows: [] as Awaited<ReturnType<typeof hydrateEntries>>, total: 0 };

  let orderedIds = rankedIds;

  // `filter_*` clauses live in SQL, so the ranked candidates have to be
  // narrowed by a second pass. Skipped entirely when there is none, which is
  // the common case (the UI only sends `search` and `categoryId`).
  if (valueFilterConditions.length > 0) {
    const allowedRows = await db
      .select({ id: entries.id })
      .from(entries)
      .where(and(...allFilterConditions, inArray(entries.id, rankedIds)));
    const allowed = new Set(allowedRows.map((r) => r.id));
    orderedIds = rankedIds.filter((id) => allowed.has(id));
  }

  const total = orderedIds.length;
  const pageIds = orderedIds.slice(offset, offset + pageSize);
  if (pageIds.length === 0) return { rows: [], total };

  const rows = await db.select().from(entries).where(inArray(entries.id, pageIds));
  // Postgres returns the page in physical order; restore the relevance order.
  const byId = new Map(rows.map((row) => [row.id, row]));
  const ordered = pageIds.map((id) => byId.get(id)).filter((row): row is EntryRow => row !== undefined);

  return { rows: await hydrateEntries(ordered), total };
}

// GET /api/entries?categoryId=X
//
// `authMiddleware` obligatoire : le perimetre par categorie ne peut pas etre
// applique sans savoir qui appelle, et une lecture anonyme le contournerait.
router.get('/', authMiddleware, async (req: Request, res: Response) => {
  try {
    const page = Math.max(1, parseInt(req.query.page as string) || 1);
    const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize as string) || 20));
    const search = (req.query.search as string) || '';
    const sortOrder = (req.query.sortOrder as string) === 'asc' ? 'asc' : 'desc';
    const categoryId = req.query.categoryId ? parseInt(req.query.categoryId as string) : undefined;
    const offset = (page - 1) * pageSize;

    // Perimetre du compte : `null` = aucune restriction.
    const scope = await getCategoryScope(req.user);
    const allowed = scopeToIds(scope);

    // Rien d'autorise, ou categorie demandee hors perimetre : page vide, sans
    // requete. Repondre 403 confirmerait l'existence des entrees masquees.
    if (
      (allowed !== null && allowed.length === 0) ||
      (categoryId !== undefined && !scopeAllows(scope, categoryId))
    ) {
      res.json({ data: [], total: 0, page, pageSize, totalPages: 0 });
      return;
    }

    const filterConditions: any[] = [];
    // `filter_*` narrows on one specific field and stays in SQL in every path:
    // it is an exact-substring filter, not a relevance question.
    const valueFilterConditions: any[] = [];

    if (categoryId) {
      filterConditions.push(eq(entries.categoryId, categoryId));
    }
    if (allowed !== null) {
      filterConditions.push(inArray(entries.categoryId, allowed));
    }

    for (const [key, value] of Object.entries(req.query)) {
      if (key.startsWith('filter_') && value) {
        const fieldId = parseInt(key.replace('filter_', ''));
        if (!isNaN(fieldId)) {
          valueFilterConditions.push(
            sql`EXISTS (
              SELECT 1 FROM entry_values ev
              WHERE ev.entry_id = entries.id
              AND ev.field_id = ${fieldId}
              AND ev.value ILIKE ${'%' + value + '%'}
            )`
          );
        }
      }
    }
    filterConditions.push(...valueFilterConditions);

    // Fuzzy path. `null` means fuzzy search does not apply to this request
    // (disabled, query too short, corpus too large) and the SQL ILIKE branch
    // below takes over; an empty array means it ran and matched nothing.
    const rankedIds = search
      ? await searchEntryIds(search, {
          categoryId,
          allowedCategoryIds: scope ?? undefined,
        })
      : null;

    if (rankedIds) {
      const ranked = await listRankedEntries(rankedIds, valueFilterConditions, filterConditions, {
        pageSize,
        offset,
      });
      res.json({
        data: ranked.rows,
        total: ranked.total,
        page,
        pageSize,
        totalPages: Math.ceil(ranked.total / pageSize),
      });
      return;
    }

    if (search) {
      // Search in field values AND contacts
      filterConditions.push(
        sql`(
          EXISTS (
            SELECT 1 FROM entry_values ev
            WHERE ev.entry_id = entries.id
            AND ev.value ILIKE ${'%' + search + '%'}
          )
          OR EXISTS (
            SELECT 1 FROM entry_contacts ec
            WHERE ec.entry_id = entries.id
            AND ec.value ILIKE ${'%' + search + '%'}
          )
        )`
      );
    }

    const whereClause = filterConditions.length > 0 ? and(...filterConditions) : undefined;

    const [countResult] = await db
      .select({ count: sql<number>`count(*)` })
      .from(entries)
      .where(whereClause);

    const total = Number(countResult.count);

    const rows = await db
      .select()
      .from(entries)
      .where(whereClause)
      .orderBy(sortOrder === 'asc' ? asc(entries.createdAt) : desc(entries.createdAt))
      .limit(pageSize)
      .offset(offset);

    const data = await hydrateEntries(rows);

    res.json({ data, total, page, pageSize, totalPages: Math.ceil(total / pageSize) });
  } catch (error) {
    console.error('Failed to fetch entries:', error);
    res.status(500).json({ message: 'Failed to fetch entries' });
  }
});

// GET /api/entries/:id
router.get('/:id', authMiddleware, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id);
    const [entry] = await db.select().from(entries).where(eq(entries.id, id));

    if (!entry) {
      res.status(404).json({ message: 'Entry not found' });
      return;
    }

    // 404 plutot que 403 : un 403 confirmerait que l'entree existe.
    const scope = await getCategoryScope(req.user);
    if (!scopeAllows(scope, entry.categoryId)) {
      res.status(404).json({ message: 'Entry not found' });
      return;
    }

    const [values, contactsMap] = await Promise.all([
      db.select({ fieldId: entryValues.fieldId, value: entryValues.value })
        .from(entryValues)
        .where(eq(entryValues.entryId, id)),
      loadContacts([id]),
    ]);

    const valuesMap: Record<number, string> = {};
    for (const v of values) valuesMap[v.fieldId] = v.value;

    res.json({ ...entry, values: valuesMap, contacts: contactsMap.get(id) || [] });
  } catch (error) {
    res.status(500).json({ message: 'Failed to fetch entry' });
  }
});

// POST /api/entries
router.post('/', authMiddleware, requireRoles(ROLES.ADMIN, ROLES.EDITOR), async (req: Request, res: Response) => {
  try {
    const { categoryId, values, contacts } = req.body as {
      categoryId: number;
      values: Record<string, string>;
      contacts?: any[];
    };

    if (!categoryId) {
      res.status(400).json({ message: 'categoryId is required' });
      return;
    }
    if (!values || typeof values !== 'object') {
      res.status(400).json({ message: 'values is required' });
      return;
    }
    if (rejectInvalidContacts(res, contacts)) return;

    // Validate required fields
    const fields = await db
      .select()
      .from(fieldDefinitions)
      .where(eq(fieldDefinitions.categoryId, categoryId))
      .orderBy(asc(fieldDefinitions.order));

    for (const field of fields.filter((f) => f.required)) {
      if (!values[field.id] || values[field.id].trim() === '') {
        res.status(400).json({ message: `Le champ "${field.label}" est requis` });
        return;
      }
    }

    const [entry] = await db
      .insert(entries)
      .values({ categoryId, createdBy: req.user!.sub })
      .returning();

    // Save field values
    const valueRows = Object.entries(values)
      .filter(([_, v]) => v !== undefined && v !== '')
      .map(([fieldId, value]) => ({
        entryId: entry.id,
        fieldId: parseInt(fieldId),
        value: String(value),
      }));

    if (valueRows.length > 0) {
      await db.insert(entryValues).values(valueRows);
    }

    // Save contacts
    if (contacts && contacts.length > 0) {
      await saveContacts(entry.id, contacts);
    }

    const savedContacts = (await loadContacts([entry.id])).get(entry.id) || [];
    invalidateEntrySearchIndex();
    res.status(201).json({ ...entry, values, contacts: savedContacts });
  } catch (error) {
    console.error('Failed to create entry:', error);
    res.status(500).json({ message: 'Failed to create entry' });
  }
});

// PUT /api/entries/:id
router.put('/:id', authMiddleware, requireRoles(ROLES.ADMIN, ROLES.EDITOR), async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id);
    const { values, contacts } = req.body as {
      values: Record<string, string>;
      contacts?: any[];
    };

    const [entry] = await db.select().from(entries).where(eq(entries.id, id));
    if (!entry) {
      res.status(404).json({ message: 'Entry not found' });
      return;
    }
    if (rejectInvalidContacts(res, contacts)) return;

    await db.update(entries).set({ updatedAt: new Date() }).where(eq(entries.id, id));

    // Replace field values
    await db.delete(entryValues).where(eq(entryValues.entryId, id));
    const valueRows = Object.entries(values)
      .filter(([_, v]) => v !== undefined && v !== '')
      .map(([fieldId, value]) => ({
        entryId: id,
        fieldId: parseInt(fieldId),
        value: String(value),
      }));
    if (valueRows.length > 0) {
      await db.insert(entryValues).values(valueRows);
    }

    // Replace contacts
    if (contacts !== undefined) {
      await saveContacts(id, contacts);
    }

    const savedContacts = (await loadContacts([id])).get(id) || [];
    invalidateEntrySearchIndex();
    res.json({ ...entry, values, contacts: savedContacts });
  } catch (error) {
    res.status(500).json({ message: 'Failed to update entry' });
  }
});

// DELETE /api/entries/:id
router.delete('/:id', authMiddleware, requireRoles(ROLES.ADMIN), async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id);
    const [entry] = await db.delete(entries).where(eq(entries.id, id)).returning();

    if (!entry) {
      res.status(404).json({ message: 'Entry not found' });
      return;
    }

    invalidateEntrySearchIndex();
    res.json({ message: 'Entry deleted' });
  } catch (error) {
    res.status(500).json({ message: 'Failed to delete entry' });
  }
});

export default router;
