import { Router } from 'express';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { ALLOWED_LOGO_MIME_TYPES, MAX_LOGO_BYTES, ROLES, } from '@annumica/shared';
import { db } from '../db/index.js';
import { appSettings } from '../db/schema.js';
import { authMiddleware, requireRoles } from '../auth/index.js';
import { logger } from '../lib/logger.js';
const router = Router();
/**
 * Lazily creates and returns the singleton row in `app_settings`. Safe
 * against concurrent first-request inserts via ON CONFLICT DO NOTHING.
 */
async function getOrInitSettings() {
    await db
        .insert(appSettings)
        .values({ id: 1, displayName: 'Annumica' })
        .onConflictDoNothing({ target: appSettings.id });
    const [row] = await db.select().from(appSettings).where(eq(appSettings.id, 1));
    if (!row) {
        // Should be unreachable, but be explicit.
        throw new Error('Failed to initialise app_settings singleton');
    }
    return row;
}
function toBrandingDto(row) {
    const logoUrl = row.logoUpdatedAt ? `/branding/logo?v=${row.logoUpdatedAt.getTime()}` : null;
    return { displayName: row.displayName, logoUrl };
}
const updateBrandingSchema = z.object({
    displayName: z.string().min(1, 'displayName cannot be empty').max(255),
});
const uploadLogoSchema = z.object({
    data: z.string().min(1),
    mimeType: z.enum(ALLOWED_LOGO_MIME_TYPES),
});
/** GET /api/branding — public (read-only metadata). */
router.get('/', async (_req, res) => {
    try {
        const row = await getOrInitSettings();
        res.json(toBrandingDto(row));
    }
    catch (err) {
        logger.error({ err }, 'Failed to load branding');
        res.status(500).json({ message: 'Failed to load branding' });
    }
});
/** GET /api/branding/logo — public (streams the binary). */
router.get('/logo', async (_req, res) => {
    try {
        const row = await getOrInitSettings();
        if (!row.logoData || !row.logoMimeType) {
            res.status(404).end();
            return;
        }
        const binary = Buffer.from(row.logoData, 'base64');
        res.setHeader('Content-Type', row.logoMimeType);
        res.setHeader('Content-Length', binary.length);
        // 1h browser cache — invalidated by the `?v=` timestamp on the URL.
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.send(binary);
    }
    catch (err) {
        logger.error({ err }, 'Failed to stream logo');
        res.status(500).end();
    }
});
/** PUT /api/branding — admin (updates the display name). */
router.put('/', authMiddleware, requireRoles(ROLES.ADMIN), async (req, res) => {
    try {
        const data = updateBrandingSchema.parse(req.body);
        await getOrInitSettings();
        const [updated] = await db
            .update(appSettings)
            .set({ displayName: data.displayName, updatedAt: new Date() })
            .where(eq(appSettings.id, 1))
            .returning();
        res.json(toBrandingDto(updated));
    }
    catch (err) {
        if (err instanceof z.ZodError) {
            res.status(400).json({ message: 'Validation error', details: err.flatten().fieldErrors });
            return;
        }
        logger.error({ err }, 'Failed to update branding');
        res.status(500).json({ message: 'Failed to update branding' });
    }
});
/** POST /api/branding/logo — admin (replaces the logo). */
router.post('/logo', authMiddleware, requireRoles(ROLES.ADMIN), async (req, res) => {
    try {
        const body = uploadLogoSchema.parse(req.body);
        // Strip the optional "data:image/png;base64," prefix so we always
        // store a clean base64 payload.
        const base64 = body.data.replace(/^data:[^;,]+;base64,/, '');
        const binary = Buffer.from(base64, 'base64');
        if (binary.length === 0) {
            res.status(400).json({ message: 'Empty file payload' });
            return;
        }
        if (binary.length > MAX_LOGO_BYTES) {
            res
                .status(413)
                .json({ message: `Logo too large — max ${Math.round(MAX_LOGO_BYTES / 1024)} KiB` });
            return;
        }
        if (!isMagicNumberValid(binary, body.mimeType)) {
            res.status(400).json({
                message: `File contents do not match the declared MIME type (${body.mimeType})`,
            });
            return;
        }
        await getOrInitSettings();
        const now = new Date();
        const [updated] = await db
            .update(appSettings)
            .set({
            logoData: base64,
            logoMimeType: body.mimeType,
            logoUpdatedAt: now,
            updatedAt: now,
        })
            .where(eq(appSettings.id, 1))
            .returning();
        logger.info({ size: binary.length, mimeType: body.mimeType }, 'Logo updated');
        res.json(toBrandingDto(updated));
    }
    catch (err) {
        if (err instanceof z.ZodError) {
            res.status(400).json({ message: 'Validation error', details: err.flatten().fieldErrors });
            return;
        }
        logger.error({ err }, 'Failed to upload logo');
        res.status(500).json({ message: 'Failed to upload logo' });
    }
});
/** DELETE /api/branding/logo — admin (removes the logo). */
router.delete('/logo', authMiddleware, requireRoles(ROLES.ADMIN), async (_req, res) => {
    try {
        await getOrInitSettings();
        const [updated] = await db
            .update(appSettings)
            .set({
            logoData: null,
            logoMimeType: null,
            logoUpdatedAt: null,
            updatedAt: new Date(),
        })
            .where(eq(appSettings.id, 1))
            .returning();
        res.json(toBrandingDto(updated));
    }
    catch (err) {
        logger.error({ err }, 'Failed to remove logo');
        res.status(500).json({ message: 'Failed to remove logo' });
    }
});
// ---------------------------------------------------------------------------
// Magic-number validation. Cheap sanity check ON TOP of the declared MIME
// to refuse "image/png" uploads that are not actually PNGs.
// ---------------------------------------------------------------------------
function isMagicNumberValid(buf, mime) {
    switch (mime) {
        case 'image/png':
            return isPng(buf);
        case 'image/jpeg':
            return isJpeg(buf);
        case 'image/svg+xml':
            return isSvg(buf);
        default:
            return false;
    }
}
function isPng(buf) {
    return (buf.length >= 8 &&
        buf[0] === 0x89 &&
        buf[1] === 0x50 &&
        buf[2] === 0x4e &&
        buf[3] === 0x47 &&
        buf[4] === 0x0d &&
        buf[5] === 0x0a &&
        buf[6] === 0x1a &&
        buf[7] === 0x0a);
}
function isJpeg(buf) {
    return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
}
function isSvg(buf) {
    // Inspect the first kilobyte for an <svg> opening tag. Tolerant to BOM /
    // leading whitespace / XML declaration.
    const head = buf.subarray(0, Math.min(1024, buf.length)).toString('utf8');
    return /<svg[\s>]/i.test(head);
}
export default router;
//# sourceMappingURL=branding.js.map