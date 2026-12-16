import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { ROLES, type User } from '@annumica/shared';
import { authMiddleware, requireRoles, type NormalizedUser } from '../auth/index.js';
import * as kcAdmin from '../services/keycloak-admin.js';
import {
  clearUserCategoryIds,
  listUserCategoryIds,
  setUserCategoryIds,
} from '../permissions/index.js';
import { logger } from '../lib/logger.js';

const router = Router();

/**
 * Wraps every admin route so that Keycloak admin errors are translated
 * into the closest HTTP equivalent for the SPA — duplicates → 409,
 * validation issues from KC → 400, missing entity → 404, anything else
 * → 502 (bad gateway, since the upstream IdP failed us).
 */
function handleKeycloakError(res: Response, err: unknown): void {
  if (err instanceof kcAdmin.KeycloakAdminError) {
    if (err.status === 404) {
      res.status(404).json({ message: 'Utilisateur introuvable' });
      return;
    }
    if (err.status === 409) {
      res.status(409).json({ message: err.message || 'Utilisateur déjà existant' });
      return;
    }
    if (err.status === 400) {
      res.status(400).json({ message: err.message });
      return;
    }
    if (err.status === 401 || err.status === 403) {
      res
        .status(502)
        .json({
          message:
            "L'application n'a pas les droits requis sur l'IdP. " +
            "Activer Service Accounts sur le client annumica-backend " +
            'et assigner les rôles realm-management (manage-users, view-users, query-users, query-groups).',
        });
      return;
    }
    res.status(502).json({ message: `Erreur Keycloak (${err.status}): ${err.message}` });
    return;
  }
  logger.error({ err: err instanceof Error ? err.message : err }, 'Users route handler failed');
  res.status(500).json({ message: err instanceof Error ? err.message : 'Erreur interne' });
}

function toUserDto(u: NormalizedUser): User {
  return {
    id: u.sub,
    username: u.username,
    email: u.email,
    name: u.name,
    roles: u.roles as unknown as User['roles'],
  };
}

/**
 * GET /api/users/me — portable, derives the response from the JWT only.
 * MUST remain provider-agnostic so the SPA can rely on it whether the
 * deployment uses Keycloak or another OIDC IdP.
 */
router.get('/me', authMiddleware, (req: Request, res: Response) => {
  res.json(toUserDto(req.user!));
});

// ---------------------------------------------------------------------------
// Admin endpoints — Keycloak-coupled. They proxy the Keycloak Admin API
// through the kcAdmin service, which centralises all provider-specific
// logic so a future provider adapter can swap it out without touching
// route code.
// ---------------------------------------------------------------------------

const listQuerySchema = z.object({
  search: z.string().trim().optional(),
  first: z.coerce.number().int().min(0).default(0),
  max: z.coerce.number().int().min(1).max(100).default(20),
  /**
   * Filtre actif/desactive. Absent = tous. Enum de chaines plutot que
   * `z.coerce.boolean()` : ce dernier lit `'false'` comme `true`, une chaine
   * non vide etant toujours truthy.
   */
  enabled: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => (value === undefined ? undefined : value === 'true')),
});

router.get('/', authMiddleware, requireRoles(ROLES.ADMIN), async (req: Request, res: Response) => {
  try {
    const q = listQuerySchema.parse(req.query);
    const result = await kcAdmin.listUsers(q);
    res.json(result);
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ message: 'Paramètres invalides', details: err.flatten() });
      return;
    }
    handleKeycloakError(res, err);
  }
});

router.get(
  '/groups',
  authMiddleware,
  requireRoles(ROLES.ADMIN),
  async (_req: Request, res: Response) => {
    try {
      res.json({ groups: await kcAdmin.listAvailableGroupNames() });
    } catch (err) {
      handleKeycloakError(res, err);
    }
  },
);

router.get(
  '/:id',
  authMiddleware,
  requireRoles(ROLES.ADMIN),
  async (req: Request, res: Response) => {
    try {
      res.json(await kcAdmin.getUser(req.params.id));
    } catch (err) {
      handleKeycloakError(res, err);
    }
  },
);

const createSchema = z.object({
  username: z
    .string()
    .min(1, 'Nom utilisateur requis')
    .max(255)
    .regex(/^[a-zA-Z0-9_.@+\-]+$/, 'Caractères autorisés : lettres, chiffres, . _ - @ +'),
  email: z.string().email("Adresse e-mail invalide"),
  firstName: z.string().max(255).default(''),
  lastName: z.string().max(255).default(''),
  enabled: z.boolean().default(true),
  groups: z.array(z.string()).default([]),
  password: z.string().min(4, 'Mot de passe trop court').optional(),
  temporaryPassword: z.boolean().default(false),
});

router.post(
  '/',
  authMiddleware,
  requireRoles(ROLES.ADMIN),
  async (req: Request, res: Response) => {
    try {
      const input = createSchema.parse(req.body);
      const created = await kcAdmin.createUser(input);
      res.status(201).json(created);
    } catch (err) {
      if (err instanceof z.ZodError) {
        res.status(400).json({ message: 'Données invalides', details: err.flatten() });
        return;
      }
      handleKeycloakError(res, err);
    }
  },
);

const updateSchema = z.object({
  email: z.string().email().optional(),
  firstName: z.string().max(255).optional(),
  lastName: z.string().max(255).optional(),
  enabled: z.boolean().optional(),
  groups: z.array(z.string()).optional(),
});

router.put(
  '/:id',
  authMiddleware,
  requireRoles(ROLES.ADMIN),
  async (req: Request, res: Response) => {
    try {
      const input = updateSchema.parse(req.body);
      const updated = await kcAdmin.updateUser(req.params.id, input);
      res.json(updated);
    } catch (err) {
      if (err instanceof z.ZodError) {
        res.status(400).json({ message: 'Données invalides', details: err.flatten() });
        return;
      }
      handleKeycloakError(res, err);
    }
  },
);

router.delete(
  '/:id',
  authMiddleware,
  requireRoles(ROLES.ADMIN),
  async (req: Request, res: Response) => {
    try {
      await kcAdmin.deleteUser(req.params.id);
      // Le perimetre n'a pas de cle etrangere vers le compte (il vit dans
      // l'IdP) : sans ce nettoyage explicite, les lignes survivraient a la
      // suppression.
      await clearUserCategoryIds(req.params.id);
      res.status(204).end();
    } catch (err) {
      handleKeycloakError(res, err);
    }
  },
);

/**
 * Perimetre de categories d'un compte.
 *
 * `min(1)` cote serveur autant que cote formulaire : l'ecran empeche deja de
 * valider une selection vide, mais un perimetre vide signifie « ne voit
 * rien » et doit rester impossible a poser par accident depuis un client
 * tiers. Retirer tout acces se fait en retirant le role, pas en enregistrant
 * une liste vide.
 */
const categoryPermissionsSchema = z.object({
  categoryIds: z
    .array(z.number().int().positive())
    .min(1, 'Sélectionnez au moins une catégorie'),
});

// GET /api/users/:id/categories — perimetre courant (admin only)
router.get(
  '/:id/categories',
  authMiddleware,
  requireRoles(ROLES.ADMIN),
  async (req: Request, res: Response) => {
    try {
      const categoryIds = await listUserCategoryIds(req.params.id);
      res.json({ userId: req.params.id, categoryIds });
    } catch (err) {
      logger.error({ err, userId: req.params.id }, 'Could not read user category permissions');
      res.status(500).json({ message: 'Impossible de lire le périmètre de cet utilisateur' });
    }
  },
);

// PUT /api/users/:id/categories — remplace le perimetre (admin only)
router.put(
  '/:id/categories',
  authMiddleware,
  requireRoles(ROLES.ADMIN),
  async (req: Request, res: Response) => {
    try {
      const { categoryIds } = categoryPermissionsSchema.parse(req.body);
      const saved = await setUserCategoryIds(req.params.id, categoryIds);

      // Toutes les categories demandees ont disparu entre l'affichage du
      // formulaire et sa validation : refuser plutot que d'enregistrer un
      // perimetre vide, qui reviendrait a couper l'acces sans le dire.
      if (saved.length === 0) {
        res.status(400).json({ message: 'Aucune des catégories sélectionnées n\'existe encore' });
        return;
      }

      res.json({ userId: req.params.id, categoryIds: saved });
    } catch (err) {
      if (err instanceof z.ZodError) {
        res.status(400).json({ message: 'Données invalides', details: err.flatten() });
        return;
      }
      logger.error({ err, userId: req.params.id }, 'Could not save user category permissions');
      res.status(500).json({ message: 'Impossible d\'enregistrer le périmètre' });
    }
  },
);

const passwordSchema = z.object({
  password: z.string().min(4),
  temporary: z.boolean().default(false),
});

router.post(
  '/:id/password',
  authMiddleware,
  requireRoles(ROLES.ADMIN),
  async (req: Request, res: Response) => {
    try {
      const { password, temporary } = passwordSchema.parse(req.body);
      await kcAdmin.setUserPassword(req.params.id, password, temporary);
      res.status(204).end();
    } catch (err) {
      if (err instanceof z.ZodError) {
        res.status(400).json({ message: 'Données invalides', details: err.flatten() });
        return;
      }
      handleKeycloakError(res, err);
    }
  },
);

export default router;
