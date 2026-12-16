import { Router } from 'express';
import { db } from '../db/index.js';
import { categories, fieldDefinitions } from '../db/schema.js';
import { eq, asc } from 'drizzle-orm';
import { authMiddleware, requireRoles } from '../auth/index.js';
import { ROLES } from '@annumica/shared';
import { z } from 'zod';
const router = Router();
const createCategorySchema = z.object({
    name: z.string().min(1).max(255),
    label: z.string().min(1).max(255),
    description: z.string().optional(),
    icon: z.string().max(100).optional(),
    color: z.string().max(50).optional(),
    order: z.number().int().optional(),
    visible: z.boolean().optional().default(true),
});
const updateCategorySchema = createCategorySchema.partial();
// GET /api/categories — list all categories
router.get('/', async (_req, res) => {
    try {
        const result = await db
            .select()
            .from(categories)
            .orderBy(asc(categories.order));
        res.json(result);
    }
    catch (error) {
        res.status(500).json({ message: 'Failed to fetch categories' });
    }
});
// GET /api/categories/:id — get category with its fields
router.get('/:id', async (req, res) => {
    try {
        const id = parseInt(req.params.id);
        const [category] = await db.select().from(categories).where(eq(categories.id, id));
        if (!category) {
            res.status(404).json({ message: 'Category not found' });
            return;
        }
        const fields = await db
            .select()
            .from(fieldDefinitions)
            .where(eq(fieldDefinitions.categoryId, id))
            .orderBy(asc(fieldDefinitions.order));
        res.json({ ...category, fields });
    }
    catch (error) {
        res.status(500).json({ message: 'Failed to fetch category' });
    }
});
// POST /api/categories — create category (admin only)
router.post('/', authMiddleware, requireRoles(ROLES.ADMIN), async (req, res) => {
    try {
        const data = createCategorySchema.parse(req.body);
        if (data.order === undefined) {
            const existing = await db.select().from(categories);
            data.order = existing.length;
        }
        const [category] = await db.insert(categories).values(data).returning();
        res.status(201).json(category);
    }
    catch (error) {
        if (error instanceof z.ZodError) {
            res.status(400).json({ message: 'Validation error', details: error.flatten().fieldErrors });
            return;
        }
        res.status(500).json({ message: 'Failed to create category' });
    }
});
// PUT /api/categories/:id — update category (admin only)
router.put('/:id', authMiddleware, requireRoles(ROLES.ADMIN), async (req, res) => {
    try {
        const id = parseInt(req.params.id);
        const data = updateCategorySchema.parse(req.body);
        const [category] = await db
            .update(categories)
            .set({ ...data, updatedAt: new Date() })
            .where(eq(categories.id, id))
            .returning();
        if (!category) {
            res.status(404).json({ message: 'Category not found' });
            return;
        }
        res.json(category);
    }
    catch (error) {
        if (error instanceof z.ZodError) {
            res.status(400).json({ message: 'Validation error', details: error.flatten().fieldErrors });
            return;
        }
        res.status(500).json({ message: 'Failed to update category' });
    }
});
// DELETE /api/categories/:id — delete category and all its fields/entries (admin only)
router.delete('/:id', authMiddleware, requireRoles(ROLES.ADMIN), async (req, res) => {
    try {
        const id = parseInt(req.params.id);
        const [category] = await db
            .delete(categories)
            .where(eq(categories.id, id))
            .returning();
        if (!category) {
            res.status(404).json({ message: 'Category not found' });
            return;
        }
        res.json({ message: 'Category deleted' });
    }
    catch (error) {
        res.status(500).json({ message: 'Failed to delete category' });
    }
});
export default router;
//# sourceMappingURL=categories.js.map