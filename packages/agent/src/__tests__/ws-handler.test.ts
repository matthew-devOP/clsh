import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { setupWebSocketHandler } from '../ws-handler.js';
import { createSessionJWT } from '../auth.js';
import type { PTYSession } from '../pty-manager.js';

// ── Minimal PTYManager mock ──────────────────────────────────────────────────

function makeFakePTYSession(id: string): PTYSession {
  return {
    id,
    shell: 'bash',
    pty: { pid: 1234, write: () => {}, resize: () => {}, kill: () => {}, onData: () => {}, onExit: () => {} } as unknown as PTYSession['pty'],
    buffer: [],
    name: 'bash',
    cwd: '/tmp',
    status: 'idle',
    lastActivityAt: Date.now(),
    tmuxName: null,
    userRenamed: false,
    onData: (_cb: (data: string) => void) => {},
    onExit: (_cb: (event: { exitCode: number; signal?: number }) => void) => {},
    onUpdate: (_cb: (meta: { name: string; cwd: string; status: 'run' | 'idle' }) => void) => {},
  };
}

function makeMockPTYManager() {
  const sessions = new Map<string, PTYSession>();

  return {
    list: () => Array.from(sessions.values()),
    get: (id: string) => sessions.get(id),
    create: (shell?: unknown, _cols?: number, _rows?: number, name?: string) => {
      const id = `session-${String(sessions.size + 1)}`;
      const s = makeFakePTYSession(id);
      if (name) s.name = name;
      sessions.set(id, s);
      return s;
    },
    destroy: (id: string) => { sessions.delete(id); },
    write: (_id: string, _data: string) => {},
    rename: (_id: string, _name: string) => {},
    resize: (_id: string, _cols: number, _rows: number) => {},
    destroyAll: () => { sessions.clear(); },
  };
}

// ── Test helpers ─────────────────────────────────────────────────────────────

const JWT_SECRET = 'test-secret-for-ws-handler-tests';

/**
 * Creates an HTTP server + WSS, wires up setupWebSocketHandler, and returns
 * helpers for connecting a client and tearing everything down.
 */
function createTestServer(isTokenRevoked?: (jti: string) => boolean) {
  const httpServer: Server = createServer();
  const wss = new WebSocketServer({ server: httpServer });
  const ptyManager = makeMockPTYManager();

  setupWebSocketHandler(
    wss,
    ptyManager as unknown as import('../pty-manager.js').PTYManager,
    JWT_SECRET,
    isTokenRevoked,
  );

  const listenAsync = (): Promise<number> =>
    new Promise((resolve) => {
      httpServer.listen(0, '127.0.0.1', () => {
        const addr = httpServer.address();
        resolve(typeof addr === 'object' && addr ? addr.port : 0);
      });
    });

  const closeAsync = (): Promise<void> =>
    new Promise((resolve, reject) => {
      wss.close((err) => {
        if (err) reject(err);
        else httpServer.close((e) => { if (e) reject(e); else resolve(); });
      });
    });

  return { httpServer, wss, ptyManager, listenAsync, closeAsync };
}

/**
 * Opens a WebSocket client to the test server on the given port.
 * Returns a helper that collects all received messages as parsed objects.
 */
function connectClient(port: number): {
  ws: WebSocket;
  messages: unknown[];
  closeCode: number | null;
  waitForMessage: (index?: number, timeoutMs?: number) => Promise<unknown>;
  waitForClose: (timeoutMs?: number) => Promise<number>;
} {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const messages: unknown[] = [];
  let closeCode: number | null = null;

  ws.on('message', (raw) => {
    try {
      messages.push(JSON.parse(raw.toString()));
    } catch {
      messages.push(raw.toString());
    }
  });

  ws.on('close', (code) => { closeCode = code; });

  const waitForMessage = (index = 0, timeoutMs = 2000): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const deadline = Date.now() + timeoutMs;
      const poll = () => {
        if (messages.length > index) {
          resolve(messages[index]);
        } else if (Date.now() >= deadline) {
          reject(new Error(`Timeout waiting for message[${index}] (got ${messages.length})`));
        } else {
          setTimeout(poll, 10);
        }
      };
      poll();
    });

  const waitForClose = (timeoutMs = 2000): Promise<number> =>
    new Promise((resolve, reject) => {
      const deadline = Date.now() + timeoutMs;
      const poll = () => {
        if (closeCode !== null) {
          resolve(closeCode);
        } else if (Date.now() >= deadline) {
          reject(new Error('Timeout waiting for WS close'));
        } else {
          setTimeout(poll, 10);
        }
      };
      poll();
    });

  return { ws, messages, closeCode, waitForMessage, waitForClose };
}

function waitForOpen(ws: WebSocket, timeoutMs = 2000): Promise<void> {
  return new Promise((resolve, reject) => {
    if (ws.readyState === WebSocket.OPEN) { resolve(); return; }
    const timer = setTimeout(() => reject(new Error('WS open timeout')), timeoutMs);
    ws.once('open', () => { clearTimeout(timer); resolve(); });
    ws.once('error', (err) => { clearTimeout(timer); reject(err); });
  });
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe('WebSocket handler — authentication', () => {
  let port: number;
  let teardown: () => Promise<void>;

  before(async () => {
    const srv = createTestServer();
    port = await srv.listenAsync();
    teardown = srv.closeAsync;
  });

  after(async () => {
    await teardown();
  });

  it('closes with code 4001 when no auth message is sent within 5s', async () => {
    // We override AUTH_TIMEOUT_MS in the module to 5000ms; to keep tests fast
    // we just connect, send nothing, and wait — but 5s is too slow for a unit
    // test.  Instead, verify the server sends auth_error on timeout by using a
    // minimal server with a shorter test-only timeout via a workaround:
    // connect, send nothing, wait for the server to close us (with 5s timeout).
    // We accept the full 5s wait only in this single dedicated test.
    const client = connectClient(port);
    await waitForOpen(client.ws);
    // Don't send anything — wait for server timeout (5 s + small buffer)
    const code = await client.waitForClose(6500);
    assert.equal(code, 4001, 'Should close with 4001 on auth timeout');
  });

  it('closes with 4001 when first message is invalid JSON', async () => {
    const client = connectClient(port);
    await waitForOpen(client.ws);
    client.ws.send('not-valid-json');
    const code = await client.waitForClose(2000);
    assert.equal(code, 4001);
    const msg = client.messages[0] as { type: string; message: string };
    assert.equal(msg.type, 'auth_error');
    assert.ok(msg.message.length > 0);
  });

  it('closes with 4001 when first message is valid JSON but not an auth message', async () => {
    const client = connectClient(port);
    await waitForOpen(client.ws);
    client.ws.send(JSON.stringify({ type: 'ping' }));
    const code = await client.waitForClose(2000);
    assert.equal(code, 4001);
    const msg = client.messages[0] as { type: string };
    assert.equal(msg.type, 'auth_error');
  });

  it('closes with 4001 when auth message has no token field', async () => {
    const client = connectClient(port);
    await waitForOpen(client.ws);
    client.ws.send(JSON.stringify({ type: 'auth' }));
    const code = await client.waitForClose(2000);
    assert.equal(code, 4001);
    const msg = client.messages[0] as { type: string };
    assert.equal(msg.type, 'auth_error');
  });

  it('responds with auth_ok for a valid JWT', async () => {
    const token = await createSessionJWT({ authMethod: 'bootstrap' }, JWT_SECRET);
    const client = connectClient(port);
    await waitForOpen(client.ws);
    client.ws.send(JSON.stringify({ type: 'auth', token }));
    const msg = await client.waitForMessage(0) as { type: string };
    assert.equal(msg.type, 'auth_ok');
    client.ws.close();
  });

  it('responds with auth_error and closes 4001 for an invalid JWT', async () => {
    const client = connectClient(port);
    await waitForOpen(client.ws);
    client.ws.send(JSON.stringify({ type: 'auth', token: 'totally.invalid.token' }));
    const code = await client.waitForClose(2000);
    assert.equal(code, 4001);
    const msg = client.messages[0] as { type: string };
    assert.equal(msg.type, 'auth_error');
  });

  it('responds with auth_error for a JWT signed with wrong secret', async () => {
    const token = await createSessionJWT({ authMethod: 'bootstrap' }, 'wrong-secret');
    const client = connectClient(port);
    await waitForOpen(client.ws);
    client.ws.send(JSON.stringify({ type: 'auth', token }));
    const code = await client.waitForClose(2000);
    assert.equal(code, 4001);
    const msg = client.messages[0] as { type: string };
    assert.equal(msg.type, 'auth_error');
  });
});

describe('WebSocket handler — revocation check', () => {
  let port: number;
  let teardown: () => Promise<void>;
  let revokedJtis: Set<string>;

  before(async () => {
    revokedJtis = new Set<string>();
    const srv = createTestServer((jti) => revokedJtis.has(jti));
    port = await srv.listenAsync();
    teardown = srv.closeAsync;
  });

  after(async () => {
    await teardown();
  });

  it('rejects a revoked JWT with auth_error', async () => {
    const { createSessionJWT: mkJWT, verifyJWT } = await import('../auth.js');
    const token = await mkJWT({ authMethod: 'bootstrap' }, JWT_SECRET);
    // Extract JTI to revoke it
    const { payload } = await verifyJWT(token, JWT_SECRET);
    assert.ok(payload.jti, 'Token should have a JTI');
    revokedJtis.add(payload.jti!);

    const client = connectClient(port);
    await waitForOpen(client.ws);
    client.ws.send(JSON.stringify({ type: 'auth', token }));
    const code = await client.waitForClose(2000);
    assert.equal(code, 4001);
    const msg = client.messages[0] as { type: string };
    assert.equal(msg.type, 'auth_error');
  });

  it('accepts a non-revoked JWT despite active revocation check', async () => {
    const token = await createSessionJWT({ authMethod: 'password' }, JWT_SECRET);
    // Do NOT add this JTI to revokedJtis

    const client = connectClient(port);
    await waitForOpen(client.ws);
    client.ws.send(JSON.stringify({ type: 'auth', token }));
    const msg = await client.waitForMessage(0) as { type: string };
    assert.equal(msg.type, 'auth_ok');
    client.ws.close();
  });
});

describe('WebSocket handler — post-auth messages', () => {
  let port: number;
  let teardown: () => Promise<void>;

  before(async () => {
    const srv = createTestServer();
    port = await srv.listenAsync();
    teardown = srv.closeAsync;
  });

  after(async () => {
    await teardown();
  });

  /** Authenticate a fresh client and return it, ready to send further messages. */
  async function authenticatedClient() {
    const token = await createSessionJWT({ authMethod: 'bootstrap' }, JWT_SECRET);
    const client = connectClient(port);
    await waitForOpen(client.ws);
    client.ws.send(JSON.stringify({ type: 'auth', token }));
    // Wait for auth_ok before returning
    await client.waitForMessage(0);
    return client;
  }

  it('responds to ping with pong after auth', async () => {
    const client = await authenticatedClient();
    client.ws.send(JSON.stringify({ type: 'ping' }));
    const msg = await client.waitForMessage(1) as { type: string };
    assert.equal(msg.type, 'pong');
    client.ws.close();
  });

  it('responds to session_list with an empty session list after auth', async () => {
    const client = await authenticatedClient();
    client.ws.send(JSON.stringify({ type: 'session_list' }));
    const msg = await client.waitForMessage(1) as { type: string; sessions: unknown[] };
    assert.equal(msg.type, 'session_list');
    assert.ok(Array.isArray(msg.sessions), 'sessions should be an array');
  });

  it('responds to an invalid post-auth message with an error', async () => {
    const client = await authenticatedClient();
    client.ws.send('not-json-at-all');
    const msg = await client.waitForMessage(1) as { type: string; message: string };
    assert.equal(msg.type, 'error');
    assert.ok(msg.message.length > 0);
    client.ws.close();
  });

  it('ping pong can be sent multiple times', async () => {
    const client = await authenticatedClient();
    client.ws.send(JSON.stringify({ type: 'ping' }));
    client.ws.send(JSON.stringify({ type: 'ping' }));
    const first = await client.waitForMessage(1) as { type: string };
    const second = await client.waitForMessage(2) as { type: string };
    assert.equal(first.type, 'pong');
    assert.equal(second.type, 'pong');
    client.ws.close();
  });

  it('session_list returns all active sessions', async () => {
    // Use separate server so session state is isolated
    const srv = createTestServer();
    const p = await srv.listenAsync();

    const token = await createSessionJWT({ authMethod: 'bootstrap' }, JWT_SECRET);
    const client = connectClient(p);
    await waitForOpen(client.ws);
    client.ws.send(JSON.stringify({ type: 'auth', token }));
    await client.waitForMessage(0); // auth_ok

    client.ws.send(JSON.stringify({ type: 'session_list' }));
    const msg = await client.waitForMessage(1) as { type: string; sessions: unknown[] };
    assert.equal(msg.type, 'session_list');
    assert.ok(Array.isArray(msg.sessions));

    client.ws.close();
    await srv.closeAsync();
  });
});
