import type Database from 'better-sqlite3';

export type AuditAction =
  | 'auth_bootstrap_success'
  | 'auth_bootstrap_fail'
  | 'auth_password_success'
  | 'auth_password_fail'
  | 'auth_ws_success'
  | 'auth_ws_fail'
  | 'auth_ws_timeout'
  | 'logout'
  | 'revoke_all'
  | 'session_create'
  | 'session_close';

export interface AuditEntry {
  id: number;
  action: string;
  ip: string | null;
  detail: string | null;
  created_at: string;
}

export interface AuditStatements {
  insertAudit: Database.Statement<[string, string | null, string | null]>;
  recentAudits: Database.Statement<[number], AuditEntry>;
  cleanupOldAudits: Database.Statement<[]>;
}

/**
 * Creates audit log table and returns prepared statements.
 * Call this after initDatabase to add audit logging.
 */
export function initAuditLog(db: Database.Database): AuditStatements {
  db.exec(`
    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      action TEXT NOT NULL,
      ip TEXT,
      detail TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at);
  `);

  return {
    insertAudit: db.prepare(
      'INSERT INTO audit_log (action, ip, detail) VALUES (?, ?, ?)',
    ),
    recentAudits: db.prepare(
      'SELECT id, action, ip, detail, created_at FROM audit_log ORDER BY id DESC LIMIT ?',
    ),
    cleanupOldAudits: db.prepare(
      // Keep 30 days of audit history
      "DELETE FROM audit_log WHERE created_at < datetime('now', '-30 days')",
    ),
  };
}

/**
 * Log an audit event. Fire-and-forget — never throws.
 */
export function audit(
  statements: AuditStatements,
  action: AuditAction,
  ip?: string | null,
  detail?: string | null,
): void {
  try {
    statements.insertAudit.run(action, ip ?? null, detail ?? null);
  } catch {
    // Audit logging must never crash the server
  }
}
