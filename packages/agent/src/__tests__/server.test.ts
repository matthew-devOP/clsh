import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Server as HttpServer } from 'node:http';
import { initDatabase } from '../db.js';
import { initAuditLog } from '../audit.js';
import { createAppServer, updateAllowedOrigins } from '../server.js';
import { generateBootstrapToken, hashToken, createSessionJWT } from '../auth.js';
import { hashPassword } from '../password.js';
import type { AgentConfig } from '../config.js';
import type { DbStatements } from '../db.js';
import type Database from 'better-sqlite3';

// Minimal config for testing — no ngrok, predictable JWT secret
const TEST_CONFIG: AgentConfig = {
  port: 0,
  webPort: 0,
  jwtSecret: 'test-secret-key-for-server-tests-only-do-not-use-in-prod',
  ngrokAuthtoken: undefined,
  ngrokStaticDomain: undefined,
  tunnelMethod: undefined,
  dbPath: ':memory:',
  tmuxDisabled: true,
  defaultShell: 'zsh',
};

interface TestContext {
  db: Database.Database;
  statements: DbStatements;
  httpServer: HttpServer;
  baseUrl: string;
}

function makeTestContext(): TestContext {
  const { db, statements } = initDatabase(':memory:');
  const auditStatements = initAuditLog(db);
  const { httpServer } = createAppServer(TEST_CONFIG, statements, null, auditStatements);

  return { db, statements, httpServer, baseUrl: '' };
}

async function startTestServer(ctx: TestContext): Promise<void> {
  await new Promise<void>((resolve) => {
    ctx.httpServer.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = ctx.httpServer.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Unexpected server address');
  }
  ctx.baseUrl = `http://127.0.0.1:${addr.port}`;

  // Allow localhost origin for CORS tests
  updateAllowedOrigins(addr.port);
}

async function closeTestServer(ctx: TestContext): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    ctx.httpServer.close((err) => (err ? reject(err) : resolve()));
  });
  ctx.db.close();
}

// ---------------------------------------------------------------------------
// GET /api/health
// ---------------------------------------------------------------------------
describe('GET /api/health', () => {
  let ctx: TestContext;

  beforeEach(async () => {
    ctx = makeTestContext();
    await startTestServer(ctx);
  });

  afterEach(async () => {
    await closeTestServer(ctx);
  });

  it('returns 200 with status ok', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = await res.json() as { status: string; timestamp: string };
    assert.equal(body.status, 'ok');
    assert.ok(typeof body.timestamp === 'string', 'timestamp should be a string');
  });

  it('timestamp is a valid ISO 8601 date', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/health`);
    const body = await res.json() as { status: string; timestamp: string };
    const date = new Date(body.timestamp);
    assert.ok(!Number.isNaN(date.getTime()), 'timestamp should parse as a valid date');
  });
});

// ---------------------------------------------------------------------------
// Security headers
// ---------------------------------------------------------------------------
describe('security headers', () => {
  let ctx: TestContext;

  beforeEach(async () => {
    ctx = makeTestContext();
    await startTestServer(ctx);
  });

  afterEach(async () => {
    await closeTestServer(ctx);
  });

  it('sets X-Frame-Options: DENY', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/health`);
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
  });

  it('sets X-Content-Type-Options: nosniff', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/health`);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  });

  it('sets Referrer-Policy', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/health`);
    assert.ok(
      res.headers.get('referrer-policy'),
      'Referrer-Policy header should be present',
    );
  });

  it('sets Content-Security-Policy', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/health`);
    assert.ok(
      res.headers.get('content-security-policy'),
      'Content-Security-Policy header should be present',
    );
  });
});

// ---------------------------------------------------------------------------
// CORS
// ---------------------------------------------------------------------------
describe('CORS', () => {
  let ctx: TestContext;

  beforeEach(async () => {
    ctx = makeTestContext();
    await startTestServer(ctx);
  });

  afterEach(async () => {
    await closeTestServer(ctx);
  });

  it('does not echo ACAO header for an unknown origin', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/health`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    // The server must not reflect the unknown origin
    assert.notEqual(
      res.headers.get('access-control-allow-origin'),
      'https://evil.example.com',
    );
  });

  it('reflects allowed localhost origin', async () => {
    const addr = ctx.httpServer.address();
    assert.ok(addr && typeof addr !== 'string');
    const allowedOrigin = `http://localhost:${addr.port}`;
    // updateAllowedOrigins was called with this port in startTestServer
    const res = await fetch(`${ctx.baseUrl}/api/health`, {
      headers: { Origin: allowedOrigin },
    });
    assert.equal(res.headers.get('access-control-allow-origin'), allowedOrigin);
  });

  it('responds to OPTIONS preflight with 204', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/health`, { method: 'OPTIONS' });
    assert.equal(res.status, 204);
  });
});

// ---------------------------------------------------------------------------
// POST /api/auth/bootstrap
// ---------------------------------------------------------------------------
describe('POST /api/auth/bootstrap', () => {
  let ctx: TestContext;

  beforeEach(async () => {
    ctx = makeTestContext();
    await startTestServer(ctx);
  });

  afterEach(async () => {
    await closeTestServer(ctx);
  });

  it('returns 400 when no token is provided', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/auth/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(res.status, 400);
    const body = await res.json() as { error: string };
    assert.ok(body.error);
  });

  it('returns 401 for an invalid bootstrap token', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/auth/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'not-a-real-token' }),
    });
    assert.equal(res.status, 401);
    const body = await res.json() as { error: string };
    assert.ok(body.error, 'Should include an error message');
  });

  it('returns a JWT for a valid bootstrap token', async () => {
    // Generate and store a valid token
    const token = generateBootstrapToken();
    const hash = hashToken(token);
    ctx.statements.insertBootstrapToken.run('test-id', hash);

    const res = await fetch(`${ctx.baseUrl}/api/auth/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    });
    assert.equal(res.status, 200);
    const body = await res.json() as { token: string };
    assert.ok(typeof body.token === 'string' && body.token.length > 0, 'Should return a JWT');
  });

  it('token is one-time use — second use returns 401', async () => {
    const token = generateBootstrapToken();
    const hash = hashToken(token);
    ctx.statements.insertBootstrapToken.run('test-id-2', hash);

    const payload = JSON.stringify({ token });
    const headers = { 'Content-Type': 'application/json' };

    const first = await fetch(`${ctx.baseUrl}/api/auth/bootstrap`, {
      method: 'POST', headers, body: payload,
    });
    assert.equal(first.status, 200);

    const second = await fetch(`${ctx.baseUrl}/api/auth/bootstrap`, {
      method: 'POST', headers, body: payload,
    });
    assert.equal(second.status, 401);
  });
});

// ---------------------------------------------------------------------------
// GET /api/auth/password/status
// ---------------------------------------------------------------------------
describe('GET /api/auth/password/status', () => {
  let ctx: TestContext;

  beforeEach(async () => {
    ctx = makeTestContext();
    await startTestServer(ctx);
  });

  afterEach(async () => {
    await closeTestServer(ctx);
  });

  it('returns configured: false when no password set', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/auth/password/status`);
    assert.equal(res.status, 200);
    const body = await res.json() as { configured: boolean; biometricConfigured: boolean };
    assert.equal(body.configured, false);
    assert.equal(body.biometricConfigured, false);
  });

  it('returns configured: true after a password is set', async () => {
    ctx.statements.upsertPassword.run(hashPassword('correct-horse-battery-staple'));

    const res = await fetch(`${ctx.baseUrl}/api/auth/password/status`);
    assert.equal(res.status, 200);
    const body = await res.json() as { configured: boolean; biometricConfigured: boolean };
    assert.equal(body.configured, true);
  });

  it('does NOT expose credentialId in the response', async () => {
    ctx.statements.upsertBiometric.run('cred-abc-123', 'user-xyz');

    const res = await fetch(`${ctx.baseUrl}/api/auth/password/status`);
    const body = await res.json() as Record<string, unknown>;
    assert.ok(!('credentialId' in body), 'credentialId must not appear in status response');
  });
});

// ---------------------------------------------------------------------------
// POST /api/auth/password
// ---------------------------------------------------------------------------
describe('POST /api/auth/password', () => {
  let ctx: TestContext;

  beforeEach(async () => {
    ctx = makeTestContext();
    await startTestServer(ctx);
    // Store a known password
    ctx.statements.upsertPassword.run(hashPassword('TestPassword1!'));
  });

  afterEach(async () => {
    await closeTestServer(ctx);
  });

  it('returns a JWT for a correct password', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/auth/password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'TestPassword1!' }),
    });
    assert.equal(res.status, 200);
    const body = await res.json() as { token: string };
    assert.ok(typeof body.token === 'string' && body.token.length > 0, 'Should return a JWT');
  });

  it('returns 401 for a wrong password', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/auth/password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'wrong-password' }),
    });
    assert.equal(res.status, 401);
    const body = await res.json() as { error: string };
    assert.ok(body.error);
  });

  it('returns 400 when no password field is sent', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/auth/password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(res.status, 400);
  });

  it('returns 401 when no password is stored in the database', async () => {
    ctx.statements.deletePassword.run();

    const res = await fetch(`${ctx.baseUrl}/api/auth/password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'TestPassword1!' }),
    });
    assert.equal(res.status, 401);
  });
});

// ---------------------------------------------------------------------------
// POST /api/auth/password/setup
// ---------------------------------------------------------------------------
describe('POST /api/auth/password/setup', () => {
  let ctx: TestContext;
  let jwt: string;

  beforeEach(async () => {
    ctx = makeTestContext();
    await startTestServer(ctx);
    jwt = await createSessionJWT({ authMethod: 'bootstrap' }, TEST_CONFIG.jwtSecret);
  });

  afterEach(async () => {
    await closeTestServer(ctx);
  });

  it('returns 401 when no Authorization header is sent', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/auth/password/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'NewPassword1!' }),
    });
    assert.equal(res.status, 401);
  });

  it('returns 401 for an invalid JWT', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/auth/password/setup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer not.a.real.jwt',
      },
      body: JSON.stringify({ password: 'NewPassword1!' }),
    });
    assert.equal(res.status, 401);
  });

  it('returns 400 when the password is too short', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/auth/password/setup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${jwt}`,
      },
      body: JSON.stringify({ password: 'short' }),
    });
    assert.equal(res.status, 400);
    const body = await res.json() as { error: string };
    assert.ok(body.error.includes('characters'), 'Error should mention character requirement');
  });

  it('sets the password successfully with a valid JWT', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/auth/password/setup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${jwt}`,
      },
      body: JSON.stringify({ password: 'NewSecurePassword1!' }),
    });
    assert.equal(res.status, 200);
    const body = await res.json() as { ok: boolean };
    assert.equal(body.ok, true);

    // Verify the password is actually stored
    const stored = ctx.statements.getPassword.get();
    assert.ok(stored, 'Password should be stored in the database');
  });

  it('returns 401 for a revoked JWT', async () => {
    // Revoke the token in the DB
    const { payload } = await import('../auth.js').then((m) =>
      m.verifyJWT(jwt, TEST_CONFIG.jwtSecret),
    );
    if (payload.jti) {
      ctx.statements.revokeToken.run(payload.jti);
    }

    const res = await fetch(`${ctx.baseUrl}/api/auth/password/setup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${jwt}`,
      },
      body: JSON.stringify({ password: 'NewSecurePassword1!' }),
    });
    assert.equal(res.status, 401);
  });
});

// ---------------------------------------------------------------------------
// POST /api/auth/logout
// ---------------------------------------------------------------------------
describe('POST /api/auth/logout', () => {
  let ctx: TestContext;
  let jwt: string;

  beforeEach(async () => {
    ctx = makeTestContext();
    await startTestServer(ctx);
    jwt = await createSessionJWT({ authMethod: 'bootstrap' }, TEST_CONFIG.jwtSecret);
  });

  afterEach(async () => {
    await closeTestServer(ctx);
  });

  it('returns 401 when no Authorization header is provided', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/auth/logout`, { method: 'POST' });
    assert.equal(res.status, 401);
  });

  it('returns 401 for an invalid JWT', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: 'Bearer not.a.valid.jwt' },
    });
    assert.equal(res.status, 401);
  });

  it('returns 200 and revokes a valid JWT', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}` },
    });
    assert.equal(res.status, 200);
    const body = await res.json() as { ok: boolean };
    assert.equal(body.ok, true);
  });

  it('prevents re-use of the JWT after logout', async () => {
    // Logout first
    await fetch(`${ctx.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}` },
    });

    // Attempt to use the same token for a protected endpoint
    const res = await fetch(`${ctx.baseUrl}/api/auth/password/setup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${jwt}`,
      },
      body: JSON.stringify({ password: 'NewPassword1!' }),
    });
    assert.equal(res.status, 401, 'Revoked token should be rejected');
  });
});

// ---------------------------------------------------------------------------
// Rate limiting middleware presence
// ---------------------------------------------------------------------------
describe('rate limiting', () => {
  let ctx: TestContext;

  beforeEach(async () => {
    ctx = makeTestContext();
    await startTestServer(ctx);
  });

  afterEach(async () => {
    await closeTestServer(ctx);
  });

  it('auth endpoints return RateLimit headers', async () => {
    // express-rate-limit with standardHeaders: true adds RateLimit-* headers
    const res = await fetch(`${ctx.baseUrl}/api/auth/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'dummy' }),
    });
    // The response should include standard rate-limit headers or x-ratelimit headers
    const hasRateLimitHeader =
      res.headers.has('ratelimit-limit') ||
      res.headers.has('x-ratelimit-limit') ||
      res.headers.has('ratelimit-remaining') ||
      res.headers.has('retry-after');
    assert.ok(hasRateLimitHeader, 'Rate-limit headers should be present on auth endpoints');
  });

  it('password endpoint also applies rate limiting headers', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/auth/password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'any' }),
    });
    const hasRateLimitHeader =
      res.headers.has('ratelimit-limit') ||
      res.headers.has('x-ratelimit-limit') ||
      res.headers.has('ratelimit-remaining') ||
      res.headers.has('retry-after');
    assert.ok(hasRateLimitHeader, 'Rate-limit headers should be present on the password endpoint');
  });
});

// ---------------------------------------------------------------------------
// POST /api/auth/revoke-all
// ---------------------------------------------------------------------------
describe('POST /api/auth/revoke-all', () => {
  let ctx: TestContext;
  let jwt: string;

  beforeEach(async () => {
    ctx = makeTestContext();
    await startTestServer(ctx);
    jwt = await createSessionJWT({ authMethod: 'bootstrap' }, TEST_CONFIG.jwtSecret);
  });

  afterEach(async () => {
    await closeTestServer(ctx);
  });

  it('returns 401 without Authorization', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/auth/revoke-all`, { method: 'POST' });
    assert.equal(res.status, 401);
  });

  it('returns 200 and revokes all tokens with a valid JWT', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/auth/revoke-all`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}` },
    });
    assert.equal(res.status, 200);
    const body = await res.json() as { ok: boolean; message: string };
    assert.equal(body.ok, true);
    assert.ok(typeof body.message === 'string' && body.message.length > 0);
  });
});

// ---------------------------------------------------------------------------
// GET /api/auth/lock/state
// ---------------------------------------------------------------------------
describe('GET /api/auth/lock/state', () => {
  let ctx: TestContext;
  let jwt: string;

  beforeEach(async () => {
    ctx = makeTestContext();
    await startTestServer(ctx);
    jwt = await createSessionJWT({ authMethod: 'bootstrap' }, TEST_CONFIG.jwtSecret);
  });

  afterEach(async () => {
    await closeTestServer(ctx);
  });

  it('returns 401 without Authorization', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/auth/lock/state`);
    assert.equal(res.status, 401);
  });

  it('returns lock state when authenticated', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/auth/lock/state`, {
      headers: { Authorization: `Bearer ${jwt}` },
    });
    assert.equal(res.status, 200);
    const body = await res.json() as {
      passwordConfigured: boolean;
      biometricConfigured: boolean;
      credentialId: string | null;
      userId: string | null;
      clientPwdHash: string | null;
    };
    assert.ok(typeof body.passwordConfigured === 'boolean');
    assert.ok(typeof body.biometricConfigured === 'boolean');
    assert.equal(body.credentialId, null);
    assert.equal(body.userId, null);
    assert.equal(body.clientPwdHash, null);
  });

  it('returns biometric data when a credential is stored', async () => {
    ctx.statements.upsertBiometric.run('cred-id-xyz', 'user-id-abc');
    const res = await fetch(`${ctx.baseUrl}/api/auth/lock/state`, {
      headers: { Authorization: `Bearer ${jwt}` },
    });
    const body = await res.json() as { credentialId: string; userId: string };
    assert.equal(body.credentialId, 'cred-id-xyz');
    assert.equal(body.userId, 'user-id-abc');
  });
});
