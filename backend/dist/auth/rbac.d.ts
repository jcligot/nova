import type { RequestHandler } from 'express';
/**
 * Role-based access control middleware factory.
 *
 * Returns an Express middleware that:
 *  - Responds with 401 when no `req.user` is attached (auth missing).
 *  - Responds with 403 when the user lacks ALL of the required roles.
 *  - Calls `next()` otherwise.
 *
 * Uses OR-logic: the user is granted access if they hold AT LEAST ONE of
 * the supplied roles.
 */
export declare function requireRoles(...required: string[]): RequestHandler;
//# sourceMappingURL=rbac.d.ts.map