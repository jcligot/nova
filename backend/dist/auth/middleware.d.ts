import type { NextFunction, Request, Response } from 'express';
import { type NormalizedUser } from './claims.extractor.js';
declare global {
    namespace Express {
        interface Request {
            user?: NormalizedUser;
        }
    }
}
/**
 * Express middleware that:
 *  1. Extracts the bearer token from the `Authorization` header.
 *  2. Verifies it via the cached JWKS (RS256 only, iss + aud checked).
 *  3. Normalises the token claims into `req.user: NormalizedUser`.
 *
 * Any failure short-circuits with a 401. Provider-agnostic: relies entirely
 * on the configuration loaded at boot.
 */
export declare function authMiddleware(req: Request, res: Response, next: NextFunction): Promise<void>;
//# sourceMappingURL=middleware.d.ts.map