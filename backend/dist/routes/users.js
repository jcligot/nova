import { Router } from 'express';
import { z } from 'zod';
import { ROLES } from '@annumica/shared';
import { authMiddleware, requireRoles } from '../auth/index.js';
import * as kcAdmin from '../services/keycloak-admin.js';
import { logger } from '../lib/logger.js';
const router = Router();
/**
 * Wraps every admin route so that Keycloak admin errors are translated
 * into the closest HTTP equivalent for the SPA — duplicates → 409,
 * validation issues from KC → 400, missing entity → 404, anything else
 * → 502 (bad gateway, since the upstream IdP failed us).
 */
function handleKeycloakError(res, err) {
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
                message: "L'application n'a pas les droits requis sur l'IdP. " +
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
function toUserDto(u) {
    return {
        id: u.sub,
        username: u.username,
        email: u.email,
        name: u.name,
        roles: u.roles,
    };
}
/**
 * GET /api/users/me — portable, derives the response from the JWT only.
 * MUST remain provider-agnostic so the SPA can rely on it whether the
 * deployment uses Keycloak or another OIDC IdP.
 */
router.get('/me', authMiddleware, (req, res) => {
    res.json(toUserDto(req.user));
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
});
router.get('/', authMiddleware, requireRoles(ROLES.ADMIN), async (req, res) => {
    try {
        const q = listQuerySchema.parse(req.query);
        const result = await kcAdmin.listUsers(q);
        res.json(result);
    }
    catch (err) {
        if (err instanceof z.ZodError) {
            res.status(400).json({ message: 'Paramètres invalides', details: err.flatten() });
            return;
        }
        handleKeycloakError(res, err);
    }
});
router.get('/groups', authMiddleware, requireRoles(ROLES.ADMIN), async (_req, res) => {
    try {
        res.json({ groups: await kcAdmin.listAvailableGroupNames() });
    }
    catch (err) {
        handleKeycloakError(res, err);
    }
});
router.get('/:id', authMiddleware, requireRoles(ROLES.ADMIN), async (req, res) => {
    try {
        res.json(await kcAdmin.getUser(req.params.id));
    }
    catch (err) {
        handleKeycloakError(res, err);
    }
});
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
router.post('/', authMiddleware, requireRoles(ROLES.ADMIN), async (req, res) => {
    try {
        const input = createSchema.parse(req.body);
        const created = await kcAdmin.createUser(input);
        res.status(201).json(created);
    }
    catch (err) {
        if (err instanceof z.ZodError) {
            res.status(400).json({ message: 'Données invalides', details: err.flatten() });
            return;
        }
        handleKeycloakError(res, err);
    }
});
const updateSchema = z.object({
    email: z.string().email().optional(),
    firstName: z.string().max(255).optional(),
    lastName: z.string().max(255).optional(),
    enabled: z.boolean().optional(),
    groups: z.array(z.string()).optional(),
});
router.put('/:id', authMiddleware, requireRoles(ROLES.ADMIN), async (req, res) => {
    try {
        const input = updateSchema.parse(req.body);
        const updated = await kcAdmin.updateUser(req.params.id, input);
        res.json(updated);
    }
    catch (err) {
        if (err instanceof z.ZodError) {
            res.status(400).json({ message: 'Données invalides', details: err.flatten() });
            return;
        }
        handleKeycloakError(res, err);
    }
});
router.delete('/:id', authMiddleware, requireRoles(ROLES.ADMIN), async (req, res) => {
    try {
        await kcAdmin.deleteUser(req.params.id);
        res.status(204).end();
    }
    catch (err) {
        handleKeycloakError(res, err);
    }
});
const passwordSchema = z.object({
    password: z.string().min(4),
    temporary: z.boolean().default(false),
});
router.post('/:id/password', authMiddleware, requireRoles(ROLES.ADMIN), async (req, res) => {
    try {
        const { password, temporary } = passwordSchema.parse(req.body);
        await kcAdmin.setUserPassword(req.params.id, password, temporary);
        res.status(204).end();
    }
    catch (err) {
        if (err instanceof z.ZodError) {
            res.status(400).json({ message: 'Données invalides', details: err.flatten() });
            return;
        }
        handleKeycloakError(res, err);
    }
});
export default router;
//# sourceMappingURL=users.js.map