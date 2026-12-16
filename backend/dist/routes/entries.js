import { Router } from 'express';
import { db } from '../db/index.js';
import { entries, entryValues, entryContacts, fieldDefinitions } from '../db/schema.js';
import { eq, asc, desc, sql, and } from 'drizzle-orm';
import { authMiddleware, requireRoles } from '../auth/index.js';
import { ROLES } from '@annumica/shared';
const router = Router();
// Helper: save contacts for an entry (delete old + insert new)
async function saveContacts(entryId, contacts) {
    await db.delete(entryContacts).where(eq(entryContacts.entryId, entryId));
    if (contacts && contacts.length > 0) {
        const rows = contacts.map((c, i) => ({
            entryId,
            channel: c.channel,
            label: c.label,
            value: c.value,
            order: c.order ?? i,
        }));
        await db.insert(entryContacts).values(rows);
    }
}
// Helper: load contacts for entries
async function loadContacts(entryIds) {
    if (entryIds.length === 0)
        return new Map();
    const rows = await db
        .select()
        .from(entryContacts)
        .where(sql `${entryContacts.entryId} IN ${entryIds}`)
        .orderBy(asc(entryContacts.order));
    const map = new Map();
    for (const r of rows) {
        if (!map.has(r.entryId))
            map.set(r.entryId, []);
        map.get(r.entryId).push({
            id: r.id,
            channel: r.channel,
            label: r.label,
            value: r.value,
            order: r.order,
        });
    }
    return map;
}
// GET /api/entries?categoryId=X
router.get('/', async (req, res) => {
    try {
        const page = Math.max(1, parseInt(req.query.page) || 1);
        const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize) || 20));
        const search = req.query.search || '';
        const sortOrder = req.query.sortOrder === 'asc' ? 'asc' : 'desc';
        const categoryId = req.query.categoryId ? parseInt(req.query.categoryId) : undefined;
        const offset = (page - 1) * pageSize;
        const filterConditions = [];
        if (categoryId) {
            filterConditions.push(eq(entries.categoryId, categoryId));
        }
        for (const [key, value] of Object.entries(req.query)) {
            if (key.startsWith('filter_') && value) {
                const fieldId = parseInt(key.replace('filter_', ''));
                if (!isNaN(fieldId)) {
                    filterConditions.push(sql `EXISTS (
              SELECT 1 FROM entry_values ev
              WHERE ev.entry_id = entries.id
              AND ev.field_id = ${fieldId}
              AND ev.value ILIKE ${'%' + value + '%'}
            )`);
                }
            }
        }
        if (search) {
            // Search in field values AND contacts
            filterConditions.push(sql `(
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
        )`);
        }
        const whereClause = filterConditions.length > 0 ? and(...filterConditions) : undefined;
        const [countResult] = await db
            .select({ count: sql `count(*)` })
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
        const entryIds = rows.map((r) => r.id);
        // Fetch values + contacts in parallel
        const [valuesRows, contactsMap] = await Promise.all([
            entryIds.length > 0
                ? db.select({ entryId: entryValues.entryId, fieldId: entryValues.fieldId, value: entryValues.value })
                    .from(entryValues)
                    .where(sql `${entryValues.entryId} IN ${entryIds}`)
                : Promise.resolve([]),
            loadContacts(entryIds),
        ]);
        const valuesByEntry = new Map();
        for (const v of valuesRows) {
            if (!valuesByEntry.has(v.entryId))
                valuesByEntry.set(v.entryId, {});
            valuesByEntry.get(v.entryId)[v.fieldId] = v.value;
        }
        const data = rows.map((entry) => ({
            ...entry,
            values: valuesByEntry.get(entry.id) || {},
            contacts: contactsMap.get(entry.id) || [],
        }));
        res.json({ data, total, page, pageSize, totalPages: Math.ceil(total / pageSize) });
    }
    catch (error) {
        console.error('Failed to fetch entries:', error);
        res.status(500).json({ message: 'Failed to fetch entries' });
    }
});
// GET /api/entries/:id
router.get('/:id', async (req, res) => {
    try {
        const id = parseInt(req.params.id);
        const [entry] = await db.select().from(entries).where(eq(entries.id, id));
        if (!entry) {
            res.status(404).json({ message: 'Entry not found' });
            return;
        }
        const [values, contactsMap] = await Promise.all([
            db.select({ fieldId: entryValues.fieldId, value: entryValues.value })
                .from(entryValues)
                .where(eq(entryValues.entryId, id)),
            loadContacts([id]),
        ]);
        const valuesMap = {};
        for (const v of values)
            valuesMap[v.fieldId] = v.value;
        res.json({ ...entry, values: valuesMap, contacts: contactsMap.get(id) || [] });
    }
    catch (error) {
        res.status(500).json({ message: 'Failed to fetch entry' });
    }
});
// POST /api/entries
router.post('/', authMiddleware, requireRoles(ROLES.ADMIN, ROLES.EDITOR), async (req, res) => {
    try {
        const { categoryId, values, contacts } = req.body;
        if (!categoryId) {
            res.status(400).json({ message: 'categoryId is required' });
            return;
        }
        if (!values || typeof values !== 'object') {
            res.status(400).json({ message: 'values is required' });
            return;
        }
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
            .values({ categoryId, createdBy: req.user.sub })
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
        res.status(201).json({ ...entry, values, contacts: savedContacts });
    }
    catch (error) {
        console.error('Failed to create entry:', error);
        res.status(500).json({ message: 'Failed to create entry' });
    }
});
// PUT /api/entries/:id
router.put('/:id', authMiddleware, requireRoles(ROLES.ADMIN, ROLES.EDITOR), async (req, res) => {
    try {
        const id = parseInt(req.params.id);
        const { values, contacts } = req.body;
        const [entry] = await db.select().from(entries).where(eq(entries.id, id));
        if (!entry) {
            res.status(404).json({ message: 'Entry not found' });
            return;
        }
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
        res.json({ ...entry, values, contacts: savedContacts });
    }
    catch (error) {
        res.status(500).json({ message: 'Failed to update entry' });
    }
});
// DELETE /api/entries/:id
router.delete('/:id', authMiddleware, requireRoles(ROLES.ADMIN), async (req, res) => {
    try {
        const id = parseInt(req.params.id);
        const [entry] = await db.delete(entries).where(eq(entries.id, id)).returning();
        if (!entry) {
            res.status(404).json({ message: 'Entry not found' });
            return;
        }
        res.json({ message: 'Entry deleted' });
    }
    catch (error) {
        res.status(500).json({ message: 'Failed to delete entry' });
    }
});
export default router;
//# sourceMappingURL=entries.js.map