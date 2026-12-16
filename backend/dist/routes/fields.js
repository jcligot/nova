import { Router } from 'express';
import { db } from '../db/index.js';
import { fieldDefinitions } from '../db/schema.js';
import { eq, asc } from 'drizzle-orm';
import { authMiddleware, requireRoles } from '../auth/index.js';
import { ROLES } from '@annumica/shared';
import { z } from 'zod';
const router = Router();
const createFieldSchema = z.object({
    categoryId: z.number().int(),
    name: z.string().min(1).max(255),
    label: z.string().min(1).max(255),
    type: z.enum(['text', 'number', 'email', 'phone', 'url', 'date', 'select', 'multiselect', 'boolean', 'textarea', 'pavillon']),
    required: z.boolean().optional().default(false),
    // Champ discriminant : contrainte purement applicative, verifiee notamment
    // par le pipeline d'import (voir backend/src/imports/validation.ts).
    unique: z.boolean().optional().default(false),
    placeholder: z.string().max(500).optional(),
    options: z.array(z.string()).optional(),
    order: z.number().int().optional(),
    visible: z.boolean().optional().default(true),
});
const updateFieldSchema = createFieldSchema.partial().omit({ categoryId: true });
// GET /api/fields?categoryId=X — list fields, optionally filtered by category
router.get('/', async (req, res) => {
    try {
        const categoryId = req.query.categoryId ? parseInt(req.query.categoryId) : undefined;
        const query = categoryId
            ? db.select().from(fieldDefinitions).where(eq(fieldDefinitions.categoryId, categoryId)).orderBy(asc(fieldDefinitions.order))
            : db.select().from(fieldDefinitions).orderBy(asc(fieldDefinitions.order));
        const fields = await query;
        res.json(fields);
    }
    catch (error) {
        res.status(500).json({ message: 'Failed to fetch fields' });
    }
});
// POST /api/fields — create field (admin only)
router.post('/', authMiddleware, requireRoles(ROLES.ADMIN), async (req, res) => {
    try {
        const data = createFieldSchema.parse(req.body);
        if (data.order === undefined) {
            const existing = await db
                .select()
                .from(fieldDefinitions)
                .where(eq(fieldDefinitions.categoryId, data.categoryId));
            data.order = existing.length;
        }
        const [field] = await db.insert(fieldDefinitions).values(data).returning();
        res.status(201).json(field);
    }
    catch (error) {
        if (error instanceof z.ZodError) {
            res.status(400).json({ message: 'Validation error', details: error.flatten().fieldErrors });
            return;
        }
        res.status(500).json({ message: 'Failed to create field' });
    }
});
// PUT /api/fields/:id — update field (admin only)
router.put('/:id', authMiddleware, requireRoles(ROLES.ADMIN), async (req, res) => {
    try {
        const id = parseInt(req.params.id);
        const data = updateFieldSchema.parse(req.body);
        const [field] = await db
            .update(fieldDefinitions)
            .set(data)
            .where(eq(fieldDefinitions.id, id))
            .returning();
        if (!field) {
            res.status(404).json({ message: 'Field not found' });
            return;
        }
        res.json(field);
    }
    catch (error) {
        if (error instanceof z.ZodError) {
            res.status(400).json({ message: 'Validation error', details: error.flatten().fieldErrors });
            return;
        }
        res.status(500).json({ message: 'Failed to update field' });
    }
});
// DELETE /api/fields/:id — delete field (admin only)
router.delete('/:id', authMiddleware, requireRoles(ROLES.ADMIN), async (req, res) => {
    try {
        const id = parseInt(req.params.id);
        const [field] = await db
            .delete(fieldDefinitions)
            .where(eq(fieldDefinitions.id, id))
            .returning();
        if (!field) {
            res.status(404).json({ message: 'Field not found' });
            return;
        }
        res.json({ message: 'Field deleted' });
    }
    catch (error) {
        res.status(500).json({ message: 'Failed to delete field' });
    }
});
// PUT /api/fields/reorder — reorder fields within a category (admin only)
router.put('/reorder', authMiddleware, requireRoles(ROLES.ADMIN), async (req, res) => {
    try {
        const { fieldIds } = req.body;
        if (!Array.isArray(fieldIds)) {
            res.status(400).json({ message: 'fieldIds must be an array' });
            return;
        }
        await Promise.all(fieldIds.map((id, index) => db.update(fieldDefinitions).set({ order: index }).where(eq(fieldDefinitions.id, id))));
        const fields = await db.select().from(fieldDefinitions).orderBy(asc(fieldDefinitions.order));
        res.json(fields);
    }
    catch (error) {
        res.status(500).json({ message: 'Failed to reorder fields' });
    }
});
export default router;
//# sourceMappingURL=fields.js.map