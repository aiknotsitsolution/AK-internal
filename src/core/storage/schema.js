// SQLite database schema definitions and ordered versioned migrations.
// Uses parameterized SQL and never stores plaintext proxy passwords or secrets.

export const CURRENT_SCHEMA_VERSION = 1;

export const MIGRATIONS = Object.freeze([
  {
    version: 1,
    name: '001_initial_schema',
    statements: [
      `CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS app_metadata (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'stopped'
          CHECK (status IN ('stopped', 'starting', 'running', 'stopping', 'error')),
        profile_id TEXT NOT NULL,
        profile_dir TEXT NOT NULL,
        start_url TEXT NOT NULL DEFAULT 'about:blank',
        proxy_config TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_used_at TEXT,
        last_stopped_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_sessions_session_id ON sessions(session_id)`,
      `CREATE INDEX IF NOT EXISTS idx_sessions_status ON sessions(status)`,
      `CREATE INDEX IF NOT EXISTS idx_sessions_profile_id ON sessions(profile_id)`,
      `CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
    ],
  },
]);
