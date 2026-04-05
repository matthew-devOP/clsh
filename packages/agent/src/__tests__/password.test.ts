import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, verifyPassword, MIN_PASSWORD_LENGTH } from '../password.js';

describe('password hashing', () => {
  it('hashes in scrypt format', () => {
    const hash = hashPassword('testpassword');
    assert.ok(hash.startsWith('scrypt$'), 'Hash should start with scrypt$');
    const parts = hash.split('$');
    assert.equal(parts.length, 3, 'Hash should have 3 parts: scrypt$salt$key');
    assert.equal(parts[1].length, 32, 'Salt should be 16 bytes = 32 hex chars');
    assert.equal(parts[2].length, 128, 'Key should be 64 bytes = 128 hex chars');
  });

  it('generates different hashes for same password (random salt)', () => {
    const a = hashPassword('samepassword');
    const b = hashPassword('samepassword');
    assert.notEqual(a, b, 'Same password should produce different hashes');
  });

  it('verifies correct password', () => {
    const hash = hashPassword('correcthorse');
    assert.ok(verifyPassword('correcthorse', hash));
  });

  it('rejects wrong password', () => {
    const hash = hashPassword('correcthorse');
    assert.ok(!verifyPassword('wronghorse', hash));
  });

  it('rejects invalid hash format', () => {
    assert.ok(!verifyPassword('any', 'not-a-valid-hash'));
    assert.ok(!verifyPassword('any', 'scrypt$short$key'));
    assert.ok(!verifyPassword('any', ''));
  });

  it('minimum password length is 8', () => {
    assert.equal(MIN_PASSWORD_LENGTH, 8, 'Minimum should be 8 per NIST');
  });
});
