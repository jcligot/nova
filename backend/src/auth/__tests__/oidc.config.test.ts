import { describe, it, expect } from 'vitest';
import { loadOidcConfigFromEnv } from '../oidc.config.js';

const baseEnv = {
  OIDC_ISSUER_URL: 'https://idp.example.com/realms/annumica',
  OIDC_CLIENT_ID: 'annumica-backend',
  OIDC_CLIENT_SECRET: 'shhh',
} as NodeJS.ProcessEnv;

describe('loadOidcConfigFromEnv', () => {
  it('accepts a valid configuration and applies all defaults', () => {
    const cfg = loadOidcConfigFromEnv(baseEnv);
    expect(cfg.issuerUrl).toBe(baseEnv.OIDC_ISSUER_URL);
    expect(cfg.clientId).toBe('annumica-backend');
    expect(cfg.clientSecret).toBe('shhh');
    expect(cfg.audience).toBe('annumica-backend');
    expect(cfg.claimRoles).toBe('groups');
    expect(cfg.claimUsername).toBe('preferred_username');
    expect(cfg.claimEmail).toBe('email');
    expect(cfg.claimName).toBe('name');
    expect(cfg.provider).toBeUndefined();
  });

  it('respects an overridden audience', () => {
    const cfg = loadOidcConfigFromEnv({ ...baseEnv, OIDC_AUDIENCE: 'custom-aud' });
    expect(cfg.audience).toBe('custom-aud');
  });

  it('honours overridden claim mappings', () => {
    const cfg = loadOidcConfigFromEnv({
      ...baseEnv,
      OIDC_CLAIM_ROLES: 'realm_access.roles',
      OIDC_CLAIM_USERNAME: 'preferred_username',
      OIDC_CLAIM_EMAIL: 'mail',
      OIDC_CLAIM_NAME: 'display_name',
    });
    expect(cfg.claimRoles).toBe('realm_access.roles');
    expect(cfg.claimEmail).toBe('mail');
    expect(cfg.claimName).toBe('display_name');
  });

  it('rejects when the issuer URL is invalid', () => {
    expect(() =>
      loadOidcConfigFromEnv({ ...baseEnv, OIDC_ISSUER_URL: 'not-a-url' }),
    ).toThrow(/Invalid OIDC configuration/i);
  });

  it('rejects when OIDC_CLIENT_ID is missing', () => {
    const env = { ...baseEnv } as Record<string, string | undefined>;
    delete env.OIDC_CLIENT_ID;
    expect(() => loadOidcConfigFromEnv(env as NodeJS.ProcessEnv)).toThrow(
      /Invalid OIDC configuration/i,
    );
  });

  it('rejects when OIDC_CLIENT_SECRET is missing', () => {
    const env = { ...baseEnv } as Record<string, string | undefined>;
    delete env.OIDC_CLIENT_SECRET;
    expect(() => loadOidcConfigFromEnv(env as NodeJS.ProcessEnv)).toThrow(
      /Invalid OIDC configuration/i,
    );
  });

  it('rejects when OIDC_ISSUER_URL is missing', () => {
    const env = { ...baseEnv } as Record<string, string | undefined>;
    delete env.OIDC_ISSUER_URL;
    expect(() => loadOidcConfigFromEnv(env as NodeJS.ProcessEnv)).toThrow(
      /Invalid OIDC configuration/i,
    );
  });

  it('passes through OIDC_PROVIDER for diagnostics only', () => {
    const cfg = loadOidcConfigFromEnv({ ...baseEnv, OIDC_PROVIDER: 'keycloak' });
    expect(cfg.provider).toBe('keycloak');
  });
});
