import type { NextFunction, Request, Response } from 'express';
import { logger } from '../lib/logger.js';
import { extractUser, type NormalizedUser } from './claims.extractor.js';
import { verifyToken } from './jwt.verifier.js';
import { getOidcConfig } from './oidc.service.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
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
export async function authMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ message: 'Missing or invalid authorization header' });
    return;
  }

  const token = header.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ message: 'Empty bearer token' });
    return;
  }

  try {
    const payload = await verifyToken(token);
    const { config } = getOidcConfig();
    req.user = extractUser(payload, {
      username: config.claimUsername,
      email: config.claimEmail,
      name: config.claimName,
      roles: config.claimRoles,
    });
    next();
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : err }, 'OIDC token verification failed');
    res.status(401).json({ message: 'Invalid token' });
  }
}
