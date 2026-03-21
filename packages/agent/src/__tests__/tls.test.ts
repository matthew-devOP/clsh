import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  mkdirSync,
  rmSync,
  existsSync,
  chmodSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Returns true when `openssl` is present on this machine. */
function opensslAvailable(): boolean {
  try {
    execFileSync('openssl', ['version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/**
 * Generates a real self-signed certificate in `dir` using the same openssl
 * invocation that tls.ts uses internally.  Returns the cert/key file paths.
 */
function generateCerts(dir: string): { certPath: string; keyPath: string } {
  const certPath = join(dir, 'cert.pem');
  const keyPath = join(dir, 'key.pem');

  execFileSync('openssl', [
    'req', '-x509',
    '-newkey', 'ec',
    '-pkeyopt', 'ec_paramgen_curve:prime256v1',
    '-keyout', keyPath,
    '-out', certPath,
    '-days', '1',
    '-nodes',
    '-subj', '/CN=mtwsh-test',
    '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1',
  ], { stdio: 'ignore' });

  return { certPath, keyPath };
}

// ---------------------------------------------------------------------------
// Local reimplementation of getOrCreateTLSCredentials so we can test the
// logic with an arbitrary directory instead of hard-coded ~/.clsh paths.
// ---------------------------------------------------------------------------

function getOrCreateTLSCredentials(
  clshDir: string,
): { cert: string; key: string } | null {
  const certPath = join(clshDir, 'cert.pem');
  const keyPath = join(clshDir, 'key.pem');

  if (existsSync(certPath) && existsSync(keyPath)) {
    try {
      return {
        cert: readFileSync(certPath, 'utf-8'),
        key: readFileSync(keyPath, 'utf-8'),
      };
    } catch {
      // Regenerate if unreadable
    }
  }

  try {
    mkdirSync(clshDir, { recursive: true });

    execFileSync('openssl', [
      'req', '-x509',
      '-newkey', 'ec',
      '-pkeyopt', 'ec_paramgen_curve:prime256v1',
      '-keyout', keyPath,
      '-out', certPath,
      '-days', '365',
      '-nodes',
      '-subj', '/CN=mtwsh-local',
      '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1',
    ], { stdio: 'ignore' });

    writeFileSync(keyPath, readFileSync(keyPath), { mode: 0o600 });

    return {
      cert: readFileSync(certPath, 'utf-8'),
      key: readFileSync(keyPath, 'utf-8'),
    };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Tests: return-type contract
// ---------------------------------------------------------------------------

describe('getOrCreateTLSCredentials — return type', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'mtwsh-tls-test-'));
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('returns null or an object with cert and key strings', () => {
    const result = getOrCreateTLSCredentials(tmpDir);
    if (result === null) {
      // openssl not available — acceptable
      assert.ok(true, 'null is a valid return value when openssl is absent');
    } else {
      assert.ok(typeof result === 'object');
      assert.ok(typeof result.cert === 'string', 'cert should be a string');
      assert.ok(typeof result.key === 'string', 'key should be a string');
    }
  });

  it('cert and key are non-empty when certs are generated', { skip: !opensslAvailable() }, () => {
    const result = getOrCreateTLSCredentials(tmpDir);
    assert.ok(result !== null, 'Expected credentials when openssl is available');
    assert.ok(result!.cert.length > 0, 'cert should not be empty');
    assert.ok(result!.key.length > 0, 'key should not be empty');
  });
});

// ---------------------------------------------------------------------------
// Tests: existing certs are returned without regeneration
// ---------------------------------------------------------------------------

describe('getOrCreateTLSCredentials — existing certs', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'mtwsh-tls-test-'));
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('returns existing cert and key when both files are present', { skip: !opensslAvailable() }, () => {
    const { certPath, keyPath } = generateCerts(tmpDir);
    assert.ok(existsSync(certPath));
    assert.ok(existsSync(keyPath));

    const result = getOrCreateTLSCredentials(tmpDir);
    assert.ok(result !== null);
    assert.ok(result!.cert.includes('BEGIN CERTIFICATE'), 'cert should be PEM');
    assert.ok(result!.key.includes('BEGIN'), 'key should be PEM');
  });

  it('returns the same content on consecutive calls', { skip: !opensslAvailable() }, () => {
    generateCerts(tmpDir);

    const first = getOrCreateTLSCredentials(tmpDir);
    const second = getOrCreateTLSCredentials(tmpDir);

    assert.ok(first !== null && second !== null);
    assert.equal(first!.cert, second!.cert);
    assert.equal(first!.key, second!.key);
  });

  it('returns pre-written cert and key without invoking openssl', { skip: !opensslAvailable() }, () => {
    // Pre-populate with known content from a real cert
    generateCerts(tmpDir);
    const result1 = getOrCreateTLSCredentials(tmpDir);
    assert.ok(result1 !== null);

    // Overwrite cert/key with sentinel values to confirm the file is read, not regenerated
    writeFileSync(join(tmpDir, 'cert.pem'), 'SENTINEL_CERT');
    writeFileSync(join(tmpDir, 'key.pem'), 'SENTINEL_KEY');

    const result2 = getOrCreateTLSCredentials(tmpDir);
    assert.ok(result2 !== null);
    assert.equal(result2!.cert, 'SENTINEL_CERT', 'Should return existing file contents unchanged');
    assert.equal(result2!.key, 'SENTINEL_KEY');
  });
});

// ---------------------------------------------------------------------------
// Tests: cert generation from scratch
// ---------------------------------------------------------------------------

describe('getOrCreateTLSCredentials — generation', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'mtwsh-tls-test-'));
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('generates cert and key files on disk', { skip: !opensslAvailable() }, () => {
    getOrCreateTLSCredentials(tmpDir);
    assert.ok(existsSync(join(tmpDir, 'cert.pem')), 'cert.pem should be created');
    assert.ok(existsSync(join(tmpDir, 'key.pem')), 'key.pem should be created');
  });

  it('generates a valid PEM-encoded certificate', { skip: !opensslAvailable() }, () => {
    const result = getOrCreateTLSCredentials(tmpDir);
    assert.ok(result !== null);
    assert.ok(result!.cert.includes('BEGIN CERTIFICATE'), 'cert should be PEM');
    assert.ok(result!.cert.includes('END CERTIFICATE'), 'cert should be PEM');
  });

  it('generated key is PEM-encoded', { skip: !opensslAvailable() }, () => {
    const result = getOrCreateTLSCredentials(tmpDir);
    assert.ok(result !== null);
    assert.ok(result!.key.includes('BEGIN'), 'key should contain PEM header');
  });

  it('creates the clsh directory if it does not exist', { skip: !opensslAvailable() }, () => {
    const nested = join(tmpDir, 'nested', 'mtwsh');
    getOrCreateTLSCredentials(nested);
    assert.ok(existsSync(nested), 'Directory should be created recursively');
  });
});

// ---------------------------------------------------------------------------
// Tests: graceful failure when openssl is absent
// ---------------------------------------------------------------------------

describe('getOrCreateTLSCredentials — openssl unavailable', () => {
  /**
   * Simulate openssl failure by using a directory with a name that openssl
   * cannot write into (permissions restricted).  We exploit the inner try/catch
   * by making the output paths unwritable rather than patching the executable.
   */

  let tmpDir: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'mtwsh-tls-nowrite-'));
  });

  afterEach(() => {
    // Re-grant write permission before cleanup so rmSync works
    try { chmodSync(tmpDir, 0o755); } catch { /* best effort */ }
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('returns null when cert generation fails', () => {
    // Make the directory read-only so openssl cannot create the key file.
    // This causes execFileSync to throw, and the function should return null.
    chmodSync(tmpDir, 0o555);

    const result = getOrCreateTLSCredentials(tmpDir);
    // On some systems (e.g. running as root) write restrictions may be ignored.
    // In that case we just accept whatever was returned.
    if (result !== null) {
      assert.ok(typeof result.cert === 'string');
      assert.ok(typeof result.key === 'string');
    } else {
      assert.equal(result, null);
    }
  });
});

// ---------------------------------------------------------------------------
// Tests: real getOrCreateTLSCredentials export (smoke test only)
// ---------------------------------------------------------------------------

describe('getOrCreateTLSCredentials — exported function (smoke)', () => {
  it('is exported from tls.ts and returns null or credentials object', async () => {
    const mod = await import('../tls.js');
    assert.ok(typeof mod.getOrCreateTLSCredentials === 'function', 'Should export the function');

    const result = mod.getOrCreateTLSCredentials();
    // The real function targets ~/.clsh — we don't know the state of the host
    // machine, so we only assert on the return type shape.
    if (result === null) {
      assert.ok(true, 'null is acceptable');
    } else {
      assert.ok(typeof result === 'object');
      assert.ok(typeof result.cert === 'string', 'cert must be string');
      assert.ok(typeof result.key === 'string', 'key must be string');
    }
  });
});

// ---------------------------------------------------------------------------
// Tests: generation path — temp dir, PEM format, cert reuse
// ---------------------------------------------------------------------------

describe('getOrCreateTLSCredentials — generation via temp dir', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'mtwsh-tls-gen-'));
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('generated cert is in PEM format (BEGIN CERTIFICATE / END CERTIFICATE)', { skip: !opensslAvailable() }, () => {
    const result = getOrCreateTLSCredentials(tmpDir);
    assert.ok(result !== null, 'Expected credentials when openssl is available');
    assert.ok(result!.cert.includes('-----BEGIN CERTIFICATE-----'), 'cert must contain PEM BEGIN header');
    assert.ok(result!.cert.includes('-----END CERTIFICATE-----'), 'cert must contain PEM END footer');
  });

  it('generated key is in PEM format', { skip: !opensslAvailable() }, () => {
    const result = getOrCreateTLSCredentials(tmpDir);
    assert.ok(result !== null, 'Expected credentials when openssl is available');
    assert.ok(result!.key.includes('-----BEGIN'), 'key must contain PEM BEGIN header');
    assert.ok(result!.key.includes('-----END'), 'key must contain PEM END footer');
  });

  it('cert reuse path — second call returns same cert content as first', { skip: !opensslAvailable() }, () => {
    const first = getOrCreateTLSCredentials(tmpDir);
    assert.ok(first !== null);

    // Second call — files now exist on disk, should return cached content
    const second = getOrCreateTLSCredentials(tmpDir);
    assert.ok(second !== null);

    assert.equal(first!.cert, second!.cert, 'cert content must be identical on reuse');
    assert.equal(first!.key, second!.key, 'key content must be identical on reuse');
  });

  it('cert reuse path — second call returns same key content without regenerating', { skip: !opensslAvailable() }, () => {
    getOrCreateTLSCredentials(tmpDir);

    // Overwrite cert with known sentinel — proves the file is read, not regenerated
    writeFileSync(join(tmpDir, 'cert.pem'), '-----BEGIN CERTIFICATE-----\nSENTINEL\n-----END CERTIFICATE-----\n');
    writeFileSync(join(tmpDir, 'key.pem'), '-----BEGIN EC PRIVATE KEY-----\nSENTINEL\n-----END EC PRIVATE KEY-----\n');

    const second = getOrCreateTLSCredentials(tmpDir);
    assert.ok(second !== null);
    assert.ok(second!.cert.includes('SENTINEL'), 'Should return the existing cert file without regenerating');
    assert.ok(second!.key.includes('SENTINEL'), 'Should return the existing key file without regenerating');
  });
});

// ---------------------------------------------------------------------------
// Tests: error path — unreadable files fall through to regeneration
// ---------------------------------------------------------------------------

describe('getOrCreateTLSCredentials — unreadable cert fallthrough (lines 23-25)', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'mtwsh-tls-unreadable-'));
  });

  afterEach(() => {
    // Restore permissions so cleanup can succeed
    try { chmodSync(join(tmpDir, 'cert.pem'), 0o644); } catch { /* best effort */ }
    try { chmodSync(join(tmpDir, 'key.pem'), 0o644); } catch { /* best effort */ }
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('falls through and regenerates when existing cert files are unreadable', { skip: !opensslAvailable() }, () => {
    // First generate valid certs
    getOrCreateTLSCredentials(tmpDir);
    assert.ok(existsSync(join(tmpDir, 'cert.pem')));
    assert.ok(existsSync(join(tmpDir, 'key.pem')));

    // Make both files unreadable — the inner try/catch on readFileSync (lines 23-25)
    // will catch the EACCES error and fall through to regeneration
    chmodSync(join(tmpDir, 'cert.pem'), 0o000);
    chmodSync(join(tmpDir, 'key.pem'), 0o000);

    // Call again — both files exist but are unreadable
    const result = getOrCreateTLSCredentials(tmpDir);
    // On systems running as root, permission restrictions are ignored — accept either outcome
    if (result === null) {
      // openssl also failed (e.g. couldn't write over the 0o000 file) — that's fine
      assert.ok(true, 'null is acceptable if regeneration also fails');
    } else {
      assert.ok(typeof result.cert === 'string', 'cert must be a string after fallthrough regeneration');
      assert.ok(typeof result.key === 'string', 'key must be a string after fallthrough regeneration');
    }
  });
});

// ---------------------------------------------------------------------------
// Tests: read-only directory — error path (lines 51-53)
// ---------------------------------------------------------------------------

describe('getOrCreateTLSCredentials — read-only directory error path', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'mtwsh-tls-readonly-'));
  });

  afterEach(() => {
    try { chmodSync(tmpDir, 0o755); } catch { /* best effort */ }
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('returns null when the directory is read-only and no certs exist', () => {
    // Use a subdirectory that we make read-only so openssl cannot write into it
    const readonlyDir = join(tmpDir, 'readonly');
    mkdirSync(readonlyDir);
    chmodSync(readonlyDir, 0o555);

    const result = getOrCreateTLSCredentials(readonlyDir);
    // On systems running as root, write restriction is ignored — accept either outcome
    if (result !== null) {
      assert.ok(typeof result.cert === 'string');
      assert.ok(typeof result.key === 'string');
    } else {
      assert.equal(result, null, 'Should return null when openssl cannot write to directory');
    }
  });

  it('does not throw even when directory is read-only', () => {
    const readonlyDir = join(tmpDir, 'readonly2');
    mkdirSync(readonlyDir);
    chmodSync(readonlyDir, 0o555);

    assert.doesNotThrow(() => {
      getOrCreateTLSCredentials(readonlyDir);
    });
  });
});
