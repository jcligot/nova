import { Router, type Request, type Response } from 'express';
import { ROLES } from '@annumica/shared';
import { authMiddleware, requireRoles } from '../auth/index.js';
import { scanCategoryDuplicates } from '../duplicates/index.js';
import { logger } from '../lib/logger.js';
import { getCategoryScope, scopeAllows } from '../permissions/index.js';

const router = Router();

/**
 * GET /api/duplicates?categoryId=1&threshold=0.8
 *
 * Rapport de quasi-doublons d'une categorie. Lecture seule : rien n'est
 * modifie, fusionne ni supprime — le nettoyage reste une action explicite de
 * l'operateur sur chaque entree.
 *
 * Reserve a `annumica-admin` et `annumica-editor`. Un lecteur n'a rien a faire
 * ici : le rapport rapproche des entrees et expose donc, cote a cote, des
 * fiches qu'il n'aurait sinon aucune raison de comparer. Le perimetre par
 * categorie s'applique ensuite et repond 404 — jamais 403 — sur une categorie
 * hors perimetre, pour ne pas confirmer son existence.
 *
 * Le scan porte sur UNE categorie a la fois. Un balayage global n'aurait pas de
 * sens : les `fieldId` d'une categorie n'existent pas dans une autre, et deux
 * entrees de categories differentes ne decrivent pas le meme objet.
 */
router.get(
  '/',
  authMiddleware,
  requireRoles(ROLES.ADMIN, ROLES.EDITOR),
  async (req: Request, res: Response) => {
    const categoryId = Number.parseInt(String(req.query.categoryId ?? ''), 10);
    if (Number.isNaN(categoryId)) {
      res.status(400).json({ message: 'categoryId est requis' });
      return;
    }

    try {
      const scope = await getCategoryScope(req.user);
      if (!scopeAllows(scope, categoryId)) {
        res.status(404).json({ message: 'Category not found' });
        return;
      }

      const result = await scanCategoryDuplicates(categoryId, req.query.threshold);
      if (!result) {
        res.status(404).json({ message: 'Category not found' });
        return;
      }

      res.json(result);
    } catch (error) {
      logger.error({ err: error, categoryId }, 'Duplicate scan failed');
      res.status(500).json({ message: 'Échec de la recherche de doublons' });
    }
  }
);

export default router;
