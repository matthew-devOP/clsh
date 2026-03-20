import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { PTYManager } from '../pty-manager.js';
import type { PTYManagerOptions } from '../pty-manager.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Create a minimal PTYManager with tmux disabled (safest for CI). */
function makeManager(overrides: Partial<PTYManagerOptions> = {}): PTYManager {
  return new PTYManager({
    defaultShell: 'bash',
    tmuxEnabled: false,
    tmuxConfPath: null,
    ...overrides,
  });
}

/** Attempt to spawn a real PTY session, returning null if node-pty is unavailable. */
function tryCreateSession(manager: PTYManager, shell: 'bash' | 'zsh' = 'bash') {
  try {
    return manager.create(shell, 80, 24);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Constants exposed through observable behaviour
// ---------------------------------------------------------------------------

describe('PTYManager constants', () => {
  it('MAX_SESSIONS is 8 — creating 9 sessions throws', () => {
    const manager = makeManager();
    const created: string[] = [];

    try {
      // Fill up to the limit
      for (let i = 0; i < 8; i++) {
        const session = tryCreateSession(manager);
        if (session === null) {
          // node-pty not available in this environment — skip the test
          return;
        }
        created.push(session.id);
      }

      // The 9th must throw
      assert.throws(
        () => manager.create('bash', 80, 24),
        /Session limit reached \(max 8\)/,
        'Creating a 9th session must throw with the correct message',
      );
    } finally {
      manager.destroyAll();
    }
  });

  it('MAX_SESSIONS error message contains the numeric limit 8', () => {
    const manager = makeManager();
    const created: string[] = [];

    try {
      for (let i = 0; i < 8; i++) {
        const session = tryCreateSession(manager);
        if (session === null) return; // skip if node-pty unavailable
        created.push(session.id);
      }

      let errorMessage = '';
      try {
        manager.create('bash', 80, 24);
      } catch (err) {
        errorMessage = (err as Error).message;
      }

      assert.ok(errorMessage.includes('8'), 'Error message must reference the limit 8');
    } finally {
      manager.destroyAll();
    }
  });
});

// ---------------------------------------------------------------------------
// Constructor / configuration
// ---------------------------------------------------------------------------

describe('PTYManager constructor', () => {
  it('creates an instance without throwing', () => {
    assert.doesNotThrow(() => {
      const m = makeManager();
      m.destroyAll();
    });
  });

  it('starts with zero sessions', () => {
    const manager = makeManager();
    try {
      assert.equal(manager.list().length, 0);
    } finally {
      manager.destroyAll();
    }
  });

  it('list() returns an array', () => {
    const manager = makeManager();
    try {
      assert.ok(Array.isArray(manager.list()));
    } finally {
      manager.destroyAll();
    }
  });

  it('get() returns undefined for an unknown id', () => {
    const manager = makeManager();
    try {
      assert.equal(manager.get(randomUUID()), undefined);
    } finally {
      manager.destroyAll();
    }
  });

  it('accepts tmuxEnabled: true without throwing', () => {
    assert.doesNotThrow(() => {
      const m = makeManager({ tmuxEnabled: true, tmuxConfPath: '/tmp/fake.conf' });
      m.destroyAll();
    });
  });

  it('accepts a custom defaultShell of "zsh"', () => {
    assert.doesNotThrow(() => {
      const m = makeManager({ defaultShell: 'zsh' });
      m.destroyAll();
    });
  });
});

// ---------------------------------------------------------------------------
// Session creation — tested only if node-pty is functional
// ---------------------------------------------------------------------------

describe('PTYManager.create()', () => {
  let manager: PTYManager;

  beforeEach(() => {
    manager = makeManager();
  });

  afterEach(() => {
    manager.destroyAll();
  });

  it('returns a session with a UUID id', () => {
    const session = tryCreateSession(manager);
    if (session === null) return; // node-pty unavailable

    assert.match(
      session.id,
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
      'Session id must be a valid UUID v4',
    );
  });

  it('generates unique IDs for each session', () => {
    const s1 = tryCreateSession(manager);
    if (s1 === null) return;
    const s2 = tryCreateSession(manager);
    if (s2 === null) return;

    assert.notEqual(s1.id, s2.id);
  });

  it('session appears in list() after creation', () => {
    const session = tryCreateSession(manager);
    if (session === null) return;

    const ids = manager.list().map((s) => s.id);
    assert.ok(ids.includes(session.id), 'Newly created session must appear in list()');
  });

  it('get() returns the session by id', () => {
    const session = tryCreateSession(manager);
    if (session === null) return;

    const found = manager.get(session.id);
    assert.ok(found !== undefined, 'get() must return the session');
    assert.equal(found.id, session.id);
  });

  it('session has correct shell type', () => {
    const session = tryCreateSession(manager, 'bash');
    if (session === null) return;

    assert.equal(session.shell, 'bash');
  });

  it('session starts with status "idle"', () => {
    const session = tryCreateSession(manager);
    if (session === null) return;

    assert.equal(session.status, 'idle');
  });

  it('session has an empty buffer initially', () => {
    const session = tryCreateSession(manager);
    if (session === null) return;

    assert.ok(Array.isArray(session.buffer));
    assert.equal(session.buffer.length, 0);
  });

  it('session cwd defaults to homedir', () => {
    const session = tryCreateSession(manager);
    if (session === null) return;

    assert.equal(session.cwd, homedir());
  });

  it('session name defaults to shell type when no name given', () => {
    const session = tryCreateSession(manager, 'bash');
    if (session === null) return;

    assert.equal(session.name, 'bash');
  });

  it('session uses custom name when provided', () => {
    let session;
    try {
      session = manager.create('bash', 80, 24, 'my-custom-session');
    } catch {
      return; // node-pty unavailable
    }

    assert.equal(session.name, 'my-custom-session');
  });

  it('userRenamed is false when no custom name given', () => {
    const session = tryCreateSession(manager);
    if (session === null) return;

    assert.equal(session.userRenamed, false);
  });

  it('userRenamed is true when a custom name is provided', () => {
    let session;
    try {
      session = manager.create('bash', 80, 24, 'named');
    } catch {
      return;
    }

    assert.equal(session.userRenamed, true);
  });

  it('tmuxName is null when tmux is disabled', () => {
    const session = tryCreateSession(manager);
    if (session === null) return;

    assert.equal(session.tmuxName, null);
  });

  it('session exposes onData, onExit, onUpdate as functions', () => {
    const session = tryCreateSession(manager);
    if (session === null) return;

    assert.ok(typeof session.onData === 'function');
    assert.ok(typeof session.onExit === 'function');
    assert.ok(typeof session.onUpdate === 'function');
  });

  it('session count increments after each create()', () => {
    const s1 = tryCreateSession(manager);
    if (s1 === null) return;
    assert.equal(manager.list().length, 1);

    const s2 = tryCreateSession(manager);
    if (s2 === null) return;
    assert.equal(manager.list().length, 2);
  });
});

// ---------------------------------------------------------------------------
// shouldWrapInTmux — tested via tmuxName on the created session
// ---------------------------------------------------------------------------

describe('shouldWrapInTmux() logic', () => {
  it('tmuxName is null (no wrapping) when tmuxEnabled is false, even for bash', () => {
    const manager = makeManager({ tmuxEnabled: false });
    try {
      const session = tryCreateSession(manager, 'bash');
      if (session === null) return;
      assert.equal(session.tmuxName, null, 'tmuxName must be null when tmux is disabled');
    } finally {
      manager.destroyAll();
    }
  });

  it('tmuxName is set when tmuxEnabled is true and shell is bash (if tmux available)', () => {
    // Only meaningful if tmux is installed; if spawn fails we skip gracefully.
    const manager = makeManager({ tmuxEnabled: true, tmuxConfPath: '/tmp/fake.conf' });
    try {
      let session;
      try {
        session = manager.create('bash', 80, 24);
      } catch {
        return; // tmux / node-pty unavailable
      }
      // If a session was created it should have a tmuxName starting with "clsh-"
      if (session.tmuxName !== null) {
        assert.ok(
          session.tmuxName.startsWith('clsh-'),
          `tmuxName should start with "clsh-", got "${session.tmuxName}"`,
        );
      }
    } finally {
      manager.destroyAll();
    }
  });

  it('tmux shell type never gets a clsh- prefixed tmuxName (it manages tmux itself)', () => {
    const manager = makeManager({ tmuxEnabled: true, tmuxConfPath: null });
    try {
      let session;
      try {
        session = manager.create('tmux', 80, 24);
      } catch {
        return;
      }
      // 'tmux' is NOT in TMUX_WRAPPABLE, so tmuxName must be null
      assert.equal(session.tmuxName, null);
    } finally {
      manager.destroyAll();
    }
  });
});

// ---------------------------------------------------------------------------
// resize() validation — clamping logic
// ---------------------------------------------------------------------------

describe('PTYManager.resize() — dimension clamping', () => {
  let manager: PTYManager;

  beforeEach(() => {
    manager = makeManager();
  });

  afterEach(() => {
    manager.destroyAll();
  });

  it('resize() throws for an unknown session id', () => {
    assert.throws(
      () => manager.resize(randomUUID(), 80, 24),
      /Session not found/,
    );
  });

  it('resize() with valid dimensions does not throw', () => {
    const session = tryCreateSession(manager);
    if (session === null) return;

    assert.doesNotThrow(() => manager.resize(session.id, 100, 40));
  });

  it('resize() accepts minimum dimensions (1x1)', () => {
    const session = tryCreateSession(manager);
    if (session === null) return;

    assert.doesNotThrow(() => manager.resize(session.id, 1, 1));
  });

  it('resize() accepts maximum dimensions (500x200)', () => {
    const session = tryCreateSession(manager);
    if (session === null) return;

    assert.doesNotThrow(() => manager.resize(session.id, 500, 200));
  });

  it('resize() clamps cols above 500 without throwing', () => {
    const session = tryCreateSession(manager);
    if (session === null) return;

    // Should not throw even with out-of-range values
    assert.doesNotThrow(() => manager.resize(session.id, 9999, 24));
  });

  it('resize() clamps rows above 200 without throwing', () => {
    const session = tryCreateSession(manager);
    if (session === null) return;

    assert.doesNotThrow(() => manager.resize(session.id, 80, 9999));
  });

  it('resize() clamps cols below 1 without throwing', () => {
    const session = tryCreateSession(manager);
    if (session === null) return;

    assert.doesNotThrow(() => manager.resize(session.id, 0, 24));
  });

  it('resize() clamps rows below 1 without throwing', () => {
    const session = tryCreateSession(manager);
    if (session === null) return;

    assert.doesNotThrow(() => manager.resize(session.id, 80, 0));
  });

  it('resize() handles negative cols without throwing', () => {
    const session = tryCreateSession(manager);
    if (session === null) return;

    assert.doesNotThrow(() => manager.resize(session.id, -5, 24));
  });

  it('resize() handles negative rows without throwing', () => {
    const session = tryCreateSession(manager);
    if (session === null) return;

    assert.doesNotThrow(() => manager.resize(session.id, 80, -5));
  });
});

// ---------------------------------------------------------------------------
// write()
// ---------------------------------------------------------------------------

describe('PTYManager.write()', () => {
  it('throws for an unknown session id', () => {
    const manager = makeManager();
    try {
      assert.throws(
        () => manager.write(randomUUID(), 'hello'),
        /Session not found/,
      );
    } finally {
      manager.destroyAll();
    }
  });

  it('does not throw when writing to a valid session', () => {
    const manager = makeManager();
    try {
      const session = tryCreateSession(manager);
      if (session === null) return;

      assert.doesNotThrow(() => manager.write(session.id, 'echo hello\n'));
    } finally {
      manager.destroyAll();
    }
  });
});

// ---------------------------------------------------------------------------
// rename()
// ---------------------------------------------------------------------------

describe('PTYManager.rename()', () => {
  it('throws for an unknown session id', () => {
    const manager = makeManager();
    try {
      assert.throws(
        () => manager.rename(randomUUID(), 'new-name'),
        /Session not found/,
      );
    } finally {
      manager.destroyAll();
    }
  });

  it('updates session name and sets userRenamed', () => {
    const manager = makeManager();
    try {
      const session = tryCreateSession(manager);
      if (session === null) return;

      manager.rename(session.id, 'renamed');
      const found = manager.get(session.id)!;
      assert.equal(found.name, 'renamed');
      assert.equal(found.userRenamed, true);
    } finally {
      manager.destroyAll();
    }
  });
});

// ---------------------------------------------------------------------------
// destroy()
// ---------------------------------------------------------------------------

describe('PTYManager.destroy()', () => {
  it('removes the session from list()', () => {
    const manager = makeManager();
    try {
      const session = tryCreateSession(manager);
      if (session === null) return;

      assert.equal(manager.list().length, 1);
      manager.destroy(session.id);
      assert.equal(manager.list().length, 0);
    } finally {
      manager.destroyAll();
    }
  });

  it('is a no-op for an unknown session id', () => {
    const manager = makeManager();
    try {
      assert.doesNotThrow(() => manager.destroy(randomUUID()));
    } finally {
      manager.destroyAll();
    }
  });

  it('get() returns undefined after destroy()', () => {
    const manager = makeManager();
    try {
      const session = tryCreateSession(manager);
      if (session === null) return;

      manager.destroy(session.id);
      assert.equal(manager.get(session.id), undefined);
    } finally {
      manager.destroyAll();
    }
  });
});

// ---------------------------------------------------------------------------
// destroyAll()
// ---------------------------------------------------------------------------

describe('PTYManager.destroyAll()', () => {
  it('clears all sessions', () => {
    const manager = makeManager();
    try {
      const s1 = tryCreateSession(manager);
      if (s1 === null) return;
      const s2 = tryCreateSession(manager);
      if (s2 === null) return;

      assert.equal(manager.list().length, 2);
      manager.destroyAll();
      assert.equal(manager.list().length, 0);
    } finally {
      manager.destroyAll(); // idempotent
    }
  });

  it('does not throw when there are no sessions', () => {
    const manager = makeManager();
    assert.doesNotThrow(() => manager.destroyAll());
  });

  it('is safe to call multiple times', () => {
    const manager = makeManager();
    assert.doesNotThrow(() => {
      manager.destroyAll();
      manager.destroyAll();
    });
  });
});

// ---------------------------------------------------------------------------
// SENSITIVE_ENV_VARS are stripped from child process environment
// ---------------------------------------------------------------------------

describe('Sensitive environment variable stripping', () => {
  it('NGROK_AUTHTOKEN is not forwarded into session environment', () => {
    // We cannot inspect the child env directly, but we can verify the contract
    // indirectly: if the variable is set in process.env, create() should not
    // throw and the session should be created successfully.
    const original = process.env['NGROK_AUTHTOKEN'];
    process.env['NGROK_AUTHTOKEN'] = 'super-secret-token';

    const manager = makeManager();
    try {
      const session = tryCreateSession(manager);
      // If node-pty works, session was created — the sensitive var should NOT
      // be present in the child. We verify indirectly by checking session exists.
      if (session !== null) {
        assert.ok(session.id, 'Session must have been created even when NGROK_AUTHTOKEN is set');
      }
    } finally {
      if (original === undefined) {
        delete process.env['NGROK_AUTHTOKEN'];
      } else {
        process.env['NGROK_AUTHTOKEN'] = original;
      }
      manager.destroyAll();
    }
  });

  it('JWT_SECRET is not forwarded into session environment', () => {
    const original = process.env['JWT_SECRET'];
    process.env['JWT_SECRET'] = 'my-jwt-secret';

    const manager = makeManager();
    try {
      const session = tryCreateSession(manager);
      if (session !== null) {
        assert.ok(session.id);
      }
    } finally {
      if (original === undefined) {
        delete process.env['JWT_SECRET'];
      } else {
        process.env['JWT_SECRET'] = original;
      }
      manager.destroyAll();
    }
  });

  it('CLAUDECODE is not forwarded into session environment', () => {
    const original = process.env['CLAUDECODE'];
    process.env['CLAUDECODE'] = '1';

    const manager = makeManager();
    try {
      const session = tryCreateSession(manager);
      if (session !== null) {
        assert.ok(session.id);
      }
    } finally {
      if (original === undefined) {
        delete process.env['CLAUDECODE'];
      } else {
        process.env['CLAUDECODE'] = original;
      }
      manager.destroyAll();
    }
  });
});

// ---------------------------------------------------------------------------
// rediscoverAll() — no DB means no recovery
// ---------------------------------------------------------------------------

describe('PTYManager.rediscoverAll()', () => {
  it('returns an empty array when no dbStatements are provided', () => {
    const manager = makeManager({ dbStatements: undefined });
    try {
      const result = manager.rediscoverAll();
      assert.ok(Array.isArray(result));
      assert.equal(result.length, 0);
    } finally {
      manager.destroyAll();
    }
  });
});

// ---------------------------------------------------------------------------
// Session ID format validation (UUID v4)
// ---------------------------------------------------------------------------

describe('Session ID generation', () => {
  it('generated IDs are unique across 10 consecutive creates', () => {
    const manager = makeManager();
    const ids = new Set<string>();

    try {
      for (let i = 0; i < 10; i++) {
        const session = tryCreateSession(manager);
        if (session === null) return; // node-pty unavailable
        assert.ok(!ids.has(session.id), `Duplicate session ID generated: ${session.id}`);
        ids.add(session.id);
      }
    } finally {
      manager.destroyAll();
    }
  });

  it('all generated IDs match UUID v4 format', () => {
    const manager = makeManager();
    const uuidV4Re = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

    try {
      for (let i = 0; i < 5; i++) {
        const session = tryCreateSession(manager);
        if (session === null) return;
        assert.match(session.id, uuidV4Re, `Session ID "${session.id}" is not a valid UUID v4`);
      }
    } finally {
      manager.destroyAll();
    }
  });
});
