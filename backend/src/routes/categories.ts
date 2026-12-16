import { Router, Request, Response } from 'express';
import { db } from '../db/index.js';
import { categories, fieldDefinitions } from '../db/schema.js';
import { eq, asc, inArray, and } from 'drizzle-orm';
import { authMiddleware, requireRoles } from '../auth/index.js';
import { getCategoryScope, scopeAllows, scopeToIds } from '../permissions/index.js';
import {
  buildCategoryCsv,
  exportFilename,
  loadCategoryExport,
} from '../exports/category-export.js';
import { buildCategoryPdf } from '../exports/category-pdf.js';
import { logger } from '../lib/logger.js';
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

// GET /api/categories — list the categories visible to the caller
//
// `authMiddleware` est desormais obligatoire ici : le filtrage par perimetre
// n'a de sens que si l'on sait qui appelle, et une route de lecture anonyme
// serait un contournement trivial (il suffirait d'omettre l'en-tete).
router.get('/', authMiddleware, async (req: Request, res: Response) => {
  try {
    const allowed = scopeToIds(await getCategoryScope(req.user));
    // Perimetre vide : reponse vide, sans requete. `inArray(col, [])` produit
    // du SQL degenere selon les versions de Drizzle.
    if (allowed !== null && allowed.length === 0) {
      res.json([]);
      return;
    }

    const result = await db
      .select()
      .from(categories)
      .where(allowed === null ? undefined : inArray(categories.id, allowed))
      .orderBy(asc(categories.order));
    res.json(result);
  } catch (error) {
    res.status(500).json({ message: 'Failed to fetch categories' });
  }
});

// GET /api/categories/:id — get category with its fields
router.get('/:id', authMiddleware, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id);
    const scope = await getCategoryScope(req.user);

    // 404 et non 403 hors perimetre : repondre « interdit » confirmerait
    // l'existence de la categorie, ce que le perimetre est justement cense
    // masquer.
    if (!scopeAllows(scope, id)) {
      res.status(404).json({ message: 'Category not found' });
      return;
    }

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
  } catch (error) {
    res.status(500).json({ message: 'Failed to fetch category' });
  }
});

// ---------------------------------------------------------------------------
// Export d'une catégorie — CSV et PDF
//
// SÉCURITÉ. L'affichage conditionnel des boutons côté SPA est une commodité
// d'interface, jamais une protection : un `curl` avec un jeton `annumica-user`
// contournerait n'importe quel `hasRole()` du navigateur. La seule barrière qui
// compte est cette ligne de middleware, appliquée avant que le handler ne
// touche la base :
//
//   authMiddleware            -> 401 si le jeton est absent, expiré, mal signé
//                                (RS256 vérifié via le JWKS distant)
//   requireRoles(ADMIN, EDITOR) -> 403 si le claim `groups` du jeton ne
//                                contient aucun des deux rôles
//
// Les rôles sont lus DANS LE JETON signé par l'IdP, jamais dans le corps ou
// un paramètre de la requête : un client ne peut donc pas se déclarer editor.
// Le périmètre par catégorie s'applique ensuite (un editor qui porte aussi
// `annumica-user` ne peut pas exporter une catégorie hors de son périmètre) —
// et il renvoie 404, pas 403, pour ne pas confirmer l'existence de ce qui est
// masqué.
// ---------------------------------------------------------------------------
const canExport = [authMiddleware, requireRoles(ROLES.ADMIN, ROLES.EDITOR)] as const;

async function respondWithExport(
  req: Request,
  res: Response,
  format: 'csv' | 'pdf'
): Promise<void> {
  const id = parseInt(req.params.id);
  if (Number.isNaN(id)) {
    res.status(400).json({ message: 'Identifiant de catégorie invalide' });
    return;
  }

  const scope = await getCategoryScope(req.user);
  if (!scopeAllows(scope, id)) {
    res.status(404).json({ message: 'Category not found' });
    return;
  }

  const data = await loadCategoryExport(id, req.user?.username ?? req.user?.sub ?? 'inconnu');
  if (!data) {
    res.status(404).json({ message: 'Category not found' });
    return;
  }

  const filename = exportFilename(data, format);
  // `filename` en ASCII pour tous les clients, `filename*` en UTF-8 pour ceux
  // qui le comprennent (RFC 5987) : un libellé accentué reste lisible sans
  // risquer de casser l'en-tête sur les autres.
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`
  );

  if (format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.send(buildCategoryCsv(data));
    return;
  }

  const pdf = await buildCategoryPdf(data);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Length', String(pdf.length));
  res.send(pdf);
}

// GET /api/categories/:id/export.csv — export complet (admin ou editor)
router.get('/:id/export.csv', ...canExport, async (req: Request, res: Response) => {
  try {
    await respondWithExport(req, res, 'csv');
  } catch (error) {
    logger.error({ err: error, categoryId: req.params.id }, 'CSV export failed');
    res.status(500).json({ message: "Échec de l'export CSV" });
  }
});

// GET /api/categories/:id/export.pdf — export mis en page (admin ou editor)
router.get('/:id/export.pdf', ...canExport, async (req: Request, res: Response) => {
  try {
    await respondWithExport(req, res, 'pdf');
  } catch (error) {
    logger.error({ err: error, categoryId: req.params.id }, 'PDF export failed');
    res.status(500).json({ message: "Échec de l'export PDF" });
  }
});

// POST /api/categories — create category (admin only)
router.post('/', authMiddleware, requireRoles(ROLES.ADMIN), async (req: Request, res: Response) => {
  try {
    const data = createCategorySchema.parse(req.body);

    if (data.order === undefined) {
      const existing = await db.select().from(categories);
      data.order = existing.length;
    }

    const [category] = await db.insert(categories).values(data).returning();
    res.status(201).json(category);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ message: 'Validation error', details: error.flatten().fieldErrors });
      return;
    }
    res.status(500).json({ message: 'Failed to create category' });
  }
});

// PUT /api/categories/:id — update category (admin only)
router.put('/:id', authMiddleware, requireRoles(ROLES.ADMIN), async (req: Request, res: Response) => {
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
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ message: 'Validation error', details: error.flatten().fieldErrors });
      return;
    }
    res.status(500).json({ message: 'Failed to update category' });
  }
});

// DELETE /api/categories/:id — delete category and all its fields/entries (admin only)
router.delete('/:id', authMiddleware, requireRoles(ROLES.ADMIN), async (req: Request, res: Response) => {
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
  } catch (error) {
    res.status(500).json({ message: 'Failed to delete category' });
  }
});

export default router;
