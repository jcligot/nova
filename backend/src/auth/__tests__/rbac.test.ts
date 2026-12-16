import { describe, expect, it, vi } from 'vitest';
import type { NextFunction, Request, Response } from 'express';
import { requireRoles } from '../rbac.js';
import type { NormalizedUser } from '../claims.extractor.js';

function makeRequest(roles: string[] | null): Request {
  if (roles === null) {
    return {} as Request;
  }
  const user: NormalizedUser = {
    sub: 'sub-1',
    username: 'user',
    email: 'user@example.com',
    name: 'User',
    roles,
  };
  return { user } as unknown as Request;
}

interface MockResponse extends Response {
  _status?: number;
  _body?: unknown;
}

function makeResponse(): MockResponse {
  const res = {} as MockResponse;
  res.status = vi.fn((code: number) => {
    res._status = code;
    return res;
  }) as unknown as Response['status'];
  res.json = vi.fn((body: unknown) => {
    res._body = body;
    return res;
  }) as unknown as Response['json'];
  return res;
}

describe('requireRoles', () => {
  it('throws when called with no roles', () => {
    expect(() => requireRoles()).toThrow();
  });

  it('responds 401 when no user is attached', () => {
    const next = vi.fn() as unknown as NextFunction;
    const res = makeResponse();
    requireRoles('annumica-admin')(makeRequest(null), res, next);
    expect(res._status).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('responds 403 when user lacks every required role', () => {
    const next = vi.fn() as unknown as NextFunction;
    const res = makeResponse();
    requireRoles('annumica-admin', 'annumica-editor')(
      makeRequest(['annumica-readonly']),
      res,
      next,
    );
    expect(res._status).toBe(403);
    expect(next).not.toHaveBeenCalled();
  });

  it('grants access when user holds at least one required role (OR logic)', () => {
    const next = vi.fn() as unknown as NextFunction;
    const res = makeResponse();
    requireRoles('annumica-admin', 'annumica-editor')(
      makeRequest(['annumica-editor']),
      res,
      next,
    );
    expect(next).toHaveBeenCalledTimes(1);
    expect(res._status).toBeUndefined();
  });

  it('grants access when user holds the only required role', () => {
    const next = vi.fn() as unknown as NextFunction;
    const res = makeResponse();
    requireRoles('annumica-admin')(makeRequest(['annumica-admin']), res, next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('does not grant access on empty user roles array', () => {
    const next = vi.fn() as unknown as NextFunction;
    const res = makeResponse();
    requireRoles('annumica-admin')(makeRequest([]), res, next);
    expect(res._status).toBe(403);
    expect(next).not.toHaveBeenCalled();
  });
});
