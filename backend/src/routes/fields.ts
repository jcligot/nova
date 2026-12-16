import { Router, Request, Response } from 'express';
import { db } from '../db/index.js';
import { fieldDefinitions } from '../db/schema.js';
import { eq, asc, and, inArray } from 'drizzle-orm';
import { authMiddleware, requireRoles } from '../auth/index.js';
import { getCategoryScope, scopeAllows, scopeToIds } from '../permissions/index.js';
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
router.get('/', authMiddleware, async (req: Request, res: Response) => {
  try {
    const categoryId = req.query.categoryId ? parseInt(req.query.categoryId as string) : undefined;
    const scope = await getCategoryScope(req.user);

    // Une definition de champ decrit la forme d'une categorie : la servir hors
    // perimetre reviendrait a decrire ce que l'on vient de masquer.
    if (categoryId !== undefined && !scopeAllows(scope, categoryId)) {
      res.json([]);
      return;
    }

    const allowed = scopeToIds(scope);
    if (allowed !== null && allowed.length === 0) {
      res.json([]);
      return;
    }

    const conditions = [];
    if (categoryId) conditions.push(eq(fieldDefinitions.categoryId, categoryId));
    if (allowed !== null) conditions.push(inArray(fieldDefinitions.categoryId, allowed));

    const fields = await db
      .select()
      .from(fieldDefinitions)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(asc(fieldDefinitions.order));
    res.json(fields);
  } catch (error) {
    res.status(500).json({ message: 'Failed to fetch fields' });
  }
});

// POST /api/fields — create field (admin only)
router.post('/', authMiddleware, requireRoles(ROLES.ADMIN), async (req: Request, res: Response) => {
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
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ message: 'Validation error', details: error.flatten().fieldErrors });
      return;
    }
    res.status(500).json({ message: 'Failed to create field' });
  }
});

// PUT /api/fields/reorder — reorder fields within a category (admin only)
//
// DOIT rester declare AVANT `PUT /:id`. Express essaie les routes dans leur
// ordre de declaration : place apres, `/reorder` est capture par `/:id` avec
// `id = "reorder"`, ce qui donne `parseInt(...) = NaN`, un corps vide apres
// validation Zod (`fieldIds` est une cle inconnue du schema partiel, donc
// supprimee) et finalement un 500 « Failed to update field » qui ne dit rien
// de la vraie cause.
router.put('/reorder', authMiddleware, requireRoles(ROLES.ADMIN), async (req: Request, res: Response) => {
  try {
    const { fieldIds } = req.body as { fieldIds: unknown };

    if (!Array.isArray(fieldIds) || !fieldIds.every((id) => Number.isInteger(id))) {
      res.status(400).json({ message: 'fieldIds must be an array of integers' });
      return;
    }

    // Transaction plutot que `Promise.all` : un reordonnancement est une
    // permutation, pas N ecritures independantes. Si la moitie des `order`
    // passe et l'autre non, la categorie se retrouve avec des positions en
    // double et un ordre d'affichage arbitraire, sans que personne ne le
    // sache. Ici c'est tout ou rien.
    await db.transaction(async (tx) => {
      for (const [index, id] of fieldIds.entries()) {
        await tx.update(fieldDefinitions).set({ order: index }).where(eq(fieldDefinitions.id, id));
      }
    });

    const fields = await db.select().from(fieldDefinitions).orderBy(asc(fieldDefinitions.order));
    res.json(fields);
  } catch (error) {
    res.status(500).json({ message: 'Failed to reorder fields' });
  }
});

// PUT /api/fields/:id — update field (admin only)
router.put('/:id', authMiddleware, requireRoles(ROLES.ADMIN), async (req: Request, res: Response) => {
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
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ message: 'Validation error', details: error.flatten().fieldErrors });
      return;
    }
    res.status(500).json({ message: 'Failed to update field' });
  }
});

// DELETE /api/fields/:id — delete field (admin only)
router.delete('/:id', authMiddleware, requireRoles(ROLES.ADMIN), async (req: Request, res: Response) => {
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
  } catch (error) {
    res.status(500).json({ message: 'Failed to delete field' });
  }
});

export default router;
