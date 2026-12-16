import { describe, it, expect } from 'vitest';
import { extractUser, getNestedClaim } from '../claims.extractor.js';
const MAPPING_NORMALISED = {
    username: 'preferred_username',
    email: 'email',
    name: 'name',
    roles: 'groups',
};
const MAPPING_LEGACY_KEYCLOAK = {
    username: 'preferred_username',
    email: 'email',
    name: 'name',
    roles: 'realm_access.roles',
};
describe('getNestedClaim', () => {
    it('reads top-level keys', () => {
        expect(getNestedClaim({ a: 1 }, 'a')).toBe(1);
    });
    it('reads dotted paths', () => {
        expect(getNestedClaim({ a: { b: { c: 'x' } } }, 'a.b.c')).toBe('x');
    });
    it('returns undefined when path is missing', () => {
        expect(getNestedClaim({ a: { b: 1 } }, 'a.c')).toBeUndefined();
    });
    it('returns undefined when traversal hits a non-object', () => {
        expect(getNestedClaim({ a: 'leaf' }, 'a.b')).toBeUndefined();
    });
    it('returns undefined for null/non-object input', () => {
        expect(getNestedClaim(null, 'a')).toBeUndefined();
        expect(getNestedClaim(42, 'a')).toBeUndefined();
        expect(getNestedClaim(undefined, 'a')).toBeUndefined();
    });
});
describe('extractUser', () => {
    it('extracts a flat groups claim', () => {
        const user = extractUser({
            sub: 'user-1',
            preferred_username: 'alice',
            email: 'alice@example.com',
            name: 'Alice Anderson',
            groups: ['annumica-admin', 'annumica-editor'],
        }, MAPPING_NORMALISED);
        expect(user).toEqual({
            sub: 'user-1',
            username: 'alice',
            email: 'alice@example.com',
            name: 'Alice Anderson',
            roles: ['annumica-admin', 'annumica-editor'],
        });
    });
    it('reads dotted realm_access.roles for legacy Keycloak deployments', () => {
        const user = extractUser({
            sub: 'user-2',
            preferred_username: 'bob',
            email: 'bob@example.com',
            name: 'Bob Brown',
            realm_access: { roles: ['annumica-editor'] },
        }, MAPPING_LEGACY_KEYCLOAK);
        expect(user.roles).toEqual(['annumica-editor']);
    });
    it('returns an empty roles array when the claim is missing', () => {
        const user = extractUser({ sub: 'user-3', preferred_username: 'carol' }, MAPPING_NORMALISED);
        expect(user.roles).toEqual([]);
    });
    it('returns an empty roles array when the claim is not an array', () => {
        const user = extractUser({ sub: 'user-4', preferred_username: 'dan', groups: 'annumica-admin' }, MAPPING_NORMALISED);
        expect(user.roles).toEqual([]);
    });
    it('drops non-string entries from the roles array', () => {
        const user = extractUser({
            sub: 'user-5',
            preferred_username: 'eve',
            groups: ['annumica-admin', 42, null, 'annumica-user'],
        }, MAPPING_NORMALISED);
        expect(user.roles).toEqual(['annumica-admin', 'annumica-user']);
    });
    it('falls back to sub when username claim missing', () => {
        const user = extractUser({ sub: 'user-6' }, MAPPING_NORMALISED);
        expect(user.username).toBe('user-6');
    });
    it('falls back to username when name claim missing', () => {
        const user = extractUser({ sub: 'user-7', preferred_username: 'frank' }, MAPPING_NORMALISED);
        expect(user.name).toBe('frank');
    });
    it('returns empty email when missing rather than throwing', () => {
        const user = extractUser({ sub: 'user-8' }, MAPPING_NORMALISED);
        expect(user.email).toBe('');
    });
});
//# sourceMappingURL=claims.extractor.test.js.map