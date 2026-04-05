import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { initAuditLog, audit } from '../audit.js';

describe('audit logging', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = new Database(':memory:');
    db.pragma('journal_mode = WAL');
  });

  afterEach(() => {
    db.close();
  });

  it('creates audit_log table', () => {
    const statements = initAuditLog(db);
    assert.ok(statements.insertAudit, 'Should have insertAudit statement');
    assert.ok(statements.recentAudits, 'Should have recentAudits statement');

    // Table should exist
    const row = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='audit_log'").get();
    assert.ok(row, 'audit_log table should exist');
  });

  it('logs and retrieves audit events', () => {
    const statements = initAuditLog(db);

    audit(statements, 'auth_bootstrap_success', '1.2.3.4');
    audit(statements, 'auth_password_fail', '5.6.7.8', 'bad attempt');

    const entries = statements.recentAudits.all(10);
    assert.equal(entries.length, 2);
    assert.equal(entries[0].action, 'auth_password_fail'); // Most recent first
    assert.equal(entries[0].ip, '5.6.7.8');
    assert.equal(entries[0].detail, 'bad attempt');
    assert.equal(entries[1].action, 'auth_bootstrap_success');
    assert.equal(entries[1].ip, '1.2.3.4');
  });

  it('handles null IP and detail gracefully', () => {
    const statements = initAuditLog(db);
    audit(statements, 'logout');

    const entries = statements.recentAudits.all(10);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].ip, null);
    assert.equal(entries[0].detail, null);
  });
});
