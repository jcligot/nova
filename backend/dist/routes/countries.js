import { Router } from 'express';
import { db } from '../db/index.js';
import { countries } from '../db/schema.js';
import { asc, ilike } from 'drizzle-orm';
const router = Router();
// GET /api/countries?search=fra — list countries with optional search
router.get('/', async (req, res) => {
    try {
        const search = req.query.search || '';
        const query = search
            ? db.select().from(countries).where(ilike(countries.name, `%${search}%`)).orderBy(asc(countries.name))
            : db.select().from(countries).orderBy(asc(countries.name));
        const result = await query;
        res.json(result);
    }
    catch (error) {
        res.status(500).json({ message: 'Failed to fetch countries' });
    }
});
export default router;
//# sourceMappingURL=countries.js.map