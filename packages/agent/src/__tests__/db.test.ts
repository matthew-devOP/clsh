import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { initDatabase } from '../db.js';
import type { DbContext } from '../db.js';

describe('initDatabase', () => {
  let ctx: DbContext;

  beforeEach(() => {
    ctx = initDatabase(':memory:');
  });

  afterEach(() => {
    ctx.db.close();
  });

  // -------------------------------------------------------------------------
  // Schema / table existence
  // -------------------------------------------------------------------------

  describe('schema creation', () => {
    const expectedTables = [
      'bootstrap_tokens',
      'sessions',
      'pty_sessions',
      'user_password',
      'lock_biometric',
      'lock_client_hash',
      'revoked_tokens',
    ];

    for (const tableName of expectedTables) {
      it(`creates table: ${tableName}`, () => {
        const row = ctx.db
          .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?")
          .get(tableName);
        assert.ok(row, `Table ${tableName} should exist`);
      });
    }

    it('enables WAL mode', () => {
      const result = ctx.db.pragma('journal_mode', { simple: true });
      assert.equal(result, 'wal', 'journal_mode should be wal');
    });

    it('enables foreign keys', () => {
      const result = ctx.db.pragma('foreign_keys', { simple: true });
      assert.equal(result, 1, 'foreign_keys should be ON');
    });
  });

  // -------------------------------------------------------------------------
  // Prepared statements are present
  // -------------------------------------------------------------------------

  describe('prepared statements exist', () => {
    const expectedStatements: Array<keyof DbContext['statements']> = [
      'insertBootstrapToken',
      'getBootstrapToken',
      'deleteBootstrapToken',
      'insertSession',
      'updateSessionLastSeen',
      'getSession',
      'insertPtySession',
      'getPtySession',
      'listPtySessions',
      'updatePtySession',
      'deletePtySession',
      'deleteAllPtySessions',
      'getPassword',
      'upsertPassword',
      'deletePassword',
      'getBiometric',
      'upsertBiometric',
      'deleteBiometric',
      'getClientHash',
      'upsertClientHash',
      'revokeToken',
      'isTokenRevoked',
      'revokeAllTokens',
      'cleanupExpiredRevocations',
    ];

    for (const name of expectedStatements) {
      it(`has statement: ${name}`, () => {
        assert.ok(ctx.statements[name], `statements.${name} should be defined`);
      });
    }
  });

  // -------------------------------------------------------------------------
  // Bootstrap token CRUD
  // -------------------------------------------------------------------------

  describe('bootstrap_tokens CRUD', () => {
    it('inserts and retrieves a bootstrap token by hash', () => {
      const { insertBootstrapToken, getBootstrapToken } = ctx.statements;
      insertBootstrapToken.run('token-id-1', 'hash-abc');

      const row = getBootstrapToken.get('hash-abc');
      assert.ok(row, 'Should retrieve inserted token');
      assert.equal(row!.id, 'token-id-1');
      assert.equal(row!.hash, 'hash-abc');
      assert.ok(row!.created_at, 'created_at should be set');
    });

    it('returns undefined for non-existent hash', () => {
      const row = ctx.statements.getBootstrapToken.get('no-such-hash');
      assert.equal(row, undefined);
    });

    it('deletes a bootstrap token by hash', () => {
      const { insertBootstrapToken, getBootstrapToken, deleteBootstrapToken } = ctx.statements;
      insertBootstrapToken.run('token-id-2', 'hash-del');

      deleteBootstrapToken.run('hash-del');

      const row = getBootstrapToken.get('hash-del');
      assert.equal(row, undefined, 'Token should be gone after delete');
    });

    it('does not delete a token with a different hash', () => {
      const { insertBootstrapToken, getBootstrapToken, deleteBootstrapToken } = ctx.statements;
      insertBootstrapToken.run('token-id-3', 'hash-keep');
      insertBootstrapToken.run('token-id-4', 'hash-remove');

      deleteBootstrapToken.run('hash-remove');

      const kept = getBootstrapToken.get('hash-keep');
      assert.ok(kept, 'Other token should still exist');
    });

    it('rejects duplicate id (PRIMARY KEY constraint)', () => {
      const { insertBootstrapToken } = ctx.statements;
      insertBootstrapToken.run('dup-id', 'hash-1');
      assert.throws(
        () => insertBootstrapToken.run('dup-id', 'hash-2'),
        'Should throw on duplicate id',
      );
    });

    it('rejects duplicate hash (UNIQUE constraint)', () => {
      const { insertBootstrapToken } = ctx.statements;
      insertBootstrapToken.run('id-a', 'same-hash');
      assert.throws(
        () => insertBootstrapToken.run('id-b', 'same-hash'),
        'Should throw on duplicate hash',
      );
    });
  });

  // -------------------------------------------------------------------------
  // Sessions CRUD
  // -------------------------------------------------------------------------

  describe('sessions CRUD', () => {
    it('inserts and retrieves a session', () => {
      const { insertSession, getSession } = ctx.statements;
      insertSession.run('sess-1', 'jwt-id-1', 'user@example.com');

      const row = getSession.get('sess-1');
      assert.ok(row, 'Should retrieve inserted session');
      assert.equal(row!.id, 'sess-1');
      assert.equal(row!.jwt_id, 'jwt-id-1');
      assert.equal(row!.email, 'user@example.com');
      assert.ok(row!.created_at);
      assert.ok(row!.last_seen);
    });

    it('returns undefined for non-existent session', () => {
      const row = ctx.statements.getSession.get('no-such-session');
      assert.equal(row, undefined);
    });

    it('updates last_seen timestamp', () => {
      const { insertSession, updateSessionLastSeen, getSession } = ctx.statements;
      insertSession.run('sess-2', 'jwt-id-2', 'a@b.com');

      const before = getSession.get('sess-2')!;
      // Small delay is not guaranteed in same-second tests; just confirm no throw
      updateSessionLastSeen.run('sess-2');

      const after = getSession.get('sess-2')!;
      assert.ok(after.last_seen, 'last_seen should still be set after update');
      assert.equal(after.id, before.id, 'id should not change');
    });

    it('stores empty string as default email when not provided explicitly', () => {
      // The schema default is '' — use a direct insert with empty string
      const { insertSession, getSession } = ctx.statements;
      insertSession.run('sess-3', 'jwt-id-3', '');

      const row = getSession.get('sess-3')!;
      assert.equal(row.email, '');
    });
  });

  // -------------------------------------------------------------------------
  // PTY sessions CRUD
  // -------------------------------------------------------------------------

  describe('pty_sessions CRUD', () => {
    const samplePty = {
      id: 'pty-1',
      tmuxName: 'tmux-name-1',
      shell: 'zsh',
      name: 'My Terminal',
      cwd: '/home/user',
    };

    it('inserts and retrieves a pty session', () => {
      const { insertPtySession, getPtySession } = ctx.statements;
      insertPtySession.run(samplePty.id, samplePty.tmuxName, samplePty.shell, samplePty.name, samplePty.cwd);

      const row = getPtySession.get(samplePty.id);
      assert.ok(row, 'Should retrieve pty session');
      assert.equal(row!.id, samplePty.id);
      assert.equal(row!.tmux_name, samplePty.tmuxName);
      assert.equal(row!.shell, samplePty.shell);
      assert.equal(row!.name, samplePty.name);
      assert.equal(row!.cwd, samplePty.cwd);
      assert.ok(row!.created_at);
    });

    it('returns undefined for non-existent pty session', () => {
      const row = ctx.statements.getPtySession.get('no-such-pty');
      assert.equal(row, undefined);
    });

    it('lists all pty sessions', () => {
      const { insertPtySession, listPtySessions } = ctx.statements;
      insertPtySession.run('pty-a', 'tmux-a', 'bash', 'Session A', '/tmp/a');
      insertPtySession.run('pty-b', 'tmux-b', 'zsh', 'Session B', '/tmp/b');

      const rows = listPtySessions.all();
      assert.equal(rows.length, 2);
    });

    it('returns empty array when no pty sessions exist', () => {
      const rows = ctx.statements.listPtySessions.all();
      assert.equal(rows.length, 0);
    });

    it('updates name and cwd of a pty session', () => {
      const { insertPtySession, updatePtySession, getPtySession } = ctx.statements;
      insertPtySession.run('pty-upd', 'tmux-upd', 'zsh', 'Old Name', '/old/cwd');

      updatePtySession.run('New Name', '/new/cwd', 'pty-upd');

      const row = getPtySession.get('pty-upd')!;
      assert.equal(row.name, 'New Name');
      assert.equal(row.cwd, '/new/cwd');
    });

    it('deletes a pty session by id', () => {
      const { insertPtySession, deletePtySession, getPtySession } = ctx.statements;
      insertPtySession.run('pty-del', 'tmux-del', 'zsh', 'Delete Me', '/del');

      deletePtySession.run('pty-del');

      const row = getPtySession.get('pty-del');
      assert.equal(row, undefined);
    });

    it('deleteAllPtySessions removes every row', () => {
      const { insertPtySession, deleteAllPtySessions, listPtySessions } = ctx.statements;
      insertPtySession.run('pty-x', 'tmux-x', 'zsh', 'X', '/x');
      insertPtySession.run('pty-y', 'tmux-y', 'zsh', 'Y', '/y');

      deleteAllPtySessions.run();

      const rows = listPtySessions.all();
      assert.equal(rows.length, 0);
    });

    it('rejects duplicate tmux_name (UNIQUE constraint)', () => {
      const { insertPtySession } = ctx.statements;
      insertPtySession.run('pty-dup1', 'same-tmux', 'zsh', 'A', '/a');
      assert.throws(
        () => insertPtySession.run('pty-dup2', 'same-tmux', 'zsh', 'B', '/b'),
        'Should throw on duplicate tmux_name',
      );
    });
  });

  // -------------------------------------------------------------------------
  // Password upsert and retrieval
  // -------------------------------------------------------------------------

  describe('user_password upsert and retrieval', () => {
    it('returns undefined when no password is set', () => {
      const row = ctx.statements.getPassword.get();
      assert.equal(row, undefined);
    });

    it('inserts a password on first upsert', () => {
      ctx.statements.upsertPassword.run('hash-v1');

      const row = ctx.statements.getPassword.get();
      assert.ok(row, 'Should have a password row');
      assert.equal(row!.id, 1);
      assert.equal(row!.hash, 'hash-v1');
      assert.ok(row!.created_at);
      assert.ok(row!.updated_at);
    });

    it('updates password on second upsert (same singleton id)', () => {
      ctx.statements.upsertPassword.run('hash-v1');
      ctx.statements.upsertPassword.run('hash-v2');

      const row = ctx.statements.getPassword.get();
      assert.equal(row!.hash, 'hash-v2', 'Should reflect the latest hash');

      // Confirm only one row
      const count = ctx.db
        .prepare('SELECT COUNT(*) as n FROM user_password')
        .get() as { n: number };
      assert.equal(count.n, 1);
    });

    it('deletes the password row', () => {
      ctx.statements.upsertPassword.run('to-delete');
      ctx.statements.deletePassword.run();

      const row = ctx.statements.getPassword.get();
      assert.equal(row, undefined);
    });
  });

  // -------------------------------------------------------------------------
  // Biometric upsert and retrieval
  // -------------------------------------------------------------------------

  describe('lock_biometric upsert and retrieval', () => {
    it('returns undefined when no biometric is set', () => {
      const row = ctx.statements.getBiometric.get();
      assert.equal(row, undefined);
    });

    it('inserts biometric on first upsert', () => {
      ctx.statements.upsertBiometric.run('cred-id-1', 'user-id-1');

      const row = ctx.statements.getBiometric.get();
      assert.ok(row);
      assert.equal(row!.credential_id, 'cred-id-1');
      assert.equal(row!.user_id, 'user-id-1');
      assert.ok(row!.created_at);
    });

    it('updates biometric on second upsert', () => {
      ctx.statements.upsertBiometric.run('cred-id-1', 'user-id-1');
      ctx.statements.upsertBiometric.run('cred-id-2', 'user-id-2');

      const row = ctx.statements.getBiometric.get();
      assert.equal(row!.credential_id, 'cred-id-2');
      assert.equal(row!.user_id, 'user-id-2');

      const count = ctx.db
        .prepare('SELECT COUNT(*) as n FROM lock_biometric')
        .get() as { n: number };
      assert.equal(count.n, 1);
    });

    it('deletes the biometric row', () => {
      ctx.statements.upsertBiometric.run('cred-id-x', 'user-id-x');
      ctx.statements.deleteBiometric.run();

      const row = ctx.statements.getBiometric.get();
      assert.equal(row, undefined);
    });
  });

  // -------------------------------------------------------------------------
  // Client hash upsert and retrieval
  // -------------------------------------------------------------------------

  describe('lock_client_hash upsert and retrieval', () => {
    it('returns undefined when no client hash is set', () => {
      const row = ctx.statements.getClientHash.get();
      assert.equal(row, undefined);
    });

    it('inserts client hash on first upsert', () => {
      ctx.statements.upsertClientHash.run('client-hash-abc');

      const row = ctx.statements.getClientHash.get();
      assert.ok(row);
      assert.equal(row!.hash, 'client-hash-abc');
      assert.equal(row!.id, 1);
    });

    it('updates client hash on second upsert', () => {
      ctx.statements.upsertClientHash.run('hash-v1');
      ctx.statements.upsertClientHash.run('hash-v2');

      const row = ctx.statements.getClientHash.get();
      assert.equal(row!.hash, 'hash-v2');

      const count = ctx.db
        .prepare('SELECT COUNT(*) as n FROM lock_client_hash')
        .get() as { n: number };
      assert.equal(count.n, 1);
    });
  });

  // -------------------------------------------------------------------------
  // Token revocation
  // -------------------------------------------------------------------------

  describe('token revocation', () => {
    it('marks a token as revoked and detects it', () => {
      ctx.statements.revokeToken.run('jti-1');

      const found = ctx.statements.isTokenRevoked.get('jti-1');
      assert.ok(found, 'Should find revoked token');
      assert.equal(found!.jti, 'jti-1');
    });

    it('returns undefined for non-revoked token', () => {
      const found = ctx.statements.isTokenRevoked.get('jti-not-revoked');
      assert.equal(found, undefined);
    });

    it('INSERT OR IGNORE does not throw on duplicate jti', () => {
      ctx.statements.revokeToken.run('jti-dup');
      // Should not throw
      assert.doesNotThrow(() => ctx.statements.revokeToken.run('jti-dup'));

      const count = ctx.db
        .prepare("SELECT COUNT(*) as n FROM revoked_tokens WHERE jti='jti-dup'")
        .get() as { n: number };
      assert.equal(count.n, 1, 'Should still be only one row');
    });

    it('revokeAllTokens clears the table', () => {
      ctx.statements.revokeToken.run('jti-a');
      ctx.statements.revokeToken.run('jti-b');

      ctx.statements.revokeAllTokens.run();

      const count = ctx.db
        .prepare('SELECT COUNT(*) as n FROM revoked_tokens')
        .get() as { n: number };
      assert.equal(count.n, 0);
    });

    it('cleanupExpiredRevocations runs without error', () => {
      ctx.statements.revokeToken.run('jti-old');
      // Manually backdate the row so cleanup would target it
      ctx.db
        .prepare("UPDATE revoked_tokens SET revoked_at = datetime('now', '-8 days') WHERE jti = ?")
        .run('jti-old');

      assert.doesNotThrow(() => ctx.statements.cleanupExpiredRevocations.run());

      // The old token should have been deleted
      const found = ctx.statements.isTokenRevoked.get('jti-old');
      assert.equal(found, undefined, 'Backdated revocation should be cleaned up');
    });

    it('cleanupExpiredRevocations preserves recent revocations', () => {
      ctx.statements.revokeToken.run('jti-recent');

      ctx.statements.cleanupExpiredRevocations.run();

      const found = ctx.statements.isTokenRevoked.get('jti-recent');
      assert.ok(found, 'Recent revocation should be preserved');
    });
  });
});
