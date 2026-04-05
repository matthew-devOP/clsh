import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  generateBootstrapToken,
  hashToken,
  createSessionJWT,
  verifyJWT,
} from '../auth.js';

describe('generateBootstrapToken', () => {
  it('returns a base64url string of expected length', () => {
    const token = generateBootstrapToken();
    assert.ok(token.length >= 40, 'Token should be at least 40 chars');
    assert.ok(/^[A-Za-z0-9_-]+$/.test(token), 'Token should be base64url');
  });

  it('generates unique tokens', () => {
    const a = generateBootstrapToken();
    const b = generateBootstrapToken();
    assert.notEqual(a, b, 'Two tokens should not be identical');
  });
});

describe('hashToken', () => {
  it('returns a hex SHA-256 digest', () => {
    const hash = hashToken('test-token');
    assert.equal(hash.length, 64, 'SHA-256 hex should be 64 chars');
    assert.ok(/^[0-9a-f]+$/.test(hash), 'Hash should be hex');
  });

  it('is deterministic', () => {
    const a = hashToken('same-input');
    const b = hashToken('same-input');
    assert.equal(a, b);
  });

  it('differs for different inputs', () => {
    const a = hashToken('input-a');
    const b = hashToken('input-b');
    assert.notEqual(a, b);
  });
});

describe('JWT creation and verification', () => {
  const secret = 'test-secret-key-for-unit-tests-only';

  it('creates and verifies a valid JWT', async () => {
    const token = await createSessionJWT(
      { authMethod: 'bootstrap' },
      secret,
    );
    assert.ok(token.length > 50, 'JWT should be a long string');

    const { payload } = await verifyJWT(token, secret);
    assert.equal(payload.authMethod, 'bootstrap');
    assert.equal(payload.iss, 'mtwsh-agent');
    assert.ok(payload.jti, 'JWT should have a JTI');
    assert.ok(payload.exp, 'JWT should have expiry');
  });

  it('rejects a JWT with wrong secret', async () => {
    const token = await createSessionJWT(
      { authMethod: 'password' },
      secret,
    );

    await assert.rejects(
      () => verifyJWT(token, 'wrong-secret'),
      'Should reject with wrong secret',
    );
  });

  it('rejects a revoked JWT', async () => {
    const token = await createSessionJWT(
      { authMethod: 'bootstrap' },
      secret,
    );

    const { payload } = await verifyJWT(token, secret);
    const revokedJtis = new Set([payload.jti!]);

    await assert.rejects(
      () => verifyJWT(token, secret, (jti) => revokedJtis.has(jti)),
      /revoked/i,
      'Should reject revoked tokens',
    );
  });

  it('accepts a non-revoked JWT with revocation check', async () => {
    const token = await createSessionJWT(
      { authMethod: 'password' },
      secret,
    );

    const emptyRevokeList = () => false;
    const { payload } = await verifyJWT(token, secret, emptyRevokeList);
    assert.equal(payload.authMethod, 'password');
  });

  it('sets 7-day expiry', async () => {
    const token = await createSessionJWT(
      { authMethod: 'bootstrap' },
      secret,
    );

    const { payload } = await verifyJWT(token, secret);
    const now = Math.floor(Date.now() / 1000);
    const sevenDays = 7 * 24 * 60 * 60;
    // Expiry should be ~7 days from now (allow 60s tolerance)
    assert.ok(
      payload.exp! >= now + sevenDays - 60 && payload.exp! <= now + sevenDays + 60,
      `Expiry should be ~7 days from now, got ${payload.exp! - now}s`,
    );
  });
});
