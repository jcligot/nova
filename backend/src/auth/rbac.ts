import type { NextFunction, Request, RequestHandler, Response } from 'express';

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
export function requireRoles(...required: string[]): RequestHandler {
  if (required.length === 0) {
    throw new Error('requireRoles() must be called with at least one role');
  }
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ message: 'Not authenticated' });
      return;
    }
    const granted = required.some((role) => req.user!.roles.includes(role));
    if (!granted) {
      res.status(403).json({ message: 'Insufficient permissions' });
      return;
    }
    next();
  };
}
