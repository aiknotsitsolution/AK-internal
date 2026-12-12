// SQLite database schema definitions and ordered versioned migrations.
// Uses parameterized SQL and never stores plaintext proxy passwords or secrets.

export const CURRENT_SCHEMA_VERSION = 8;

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
  {
    version: 2,
    name: '002_phase4_proxy_isolation',
    statements: [
      `CREATE TABLE IF NOT EXISTS proxy_allocations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        allocation_id TEXT NOT NULL UNIQUE,
        session_id TEXT NOT NULL UNIQUE,
        provider_id TEXT NOT NULL DEFAULT 'manual',
        proxy_type TEXT NOT NULL DEFAULT 'unknown',
        protocol TEXT NOT NULL,
        server TEXT NOT NULL,
        bypass TEXT NOT NULL DEFAULT '',
        has_auth INTEGER NOT NULL DEFAULT 0,
        sticky_session INTEGER NOT NULL DEFAULT 0,
        shared_allowed INTEGER NOT NULL DEFAULT 0,
        policy_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'configured',
        health_status TEXT NOT NULL DEFAULT 'unknown',
        last_verified_ip TEXT,
        last_verified_at TEXT,
        last_verification_result TEXT,
        last_error_category TEXT,
        leak_summary_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_proxy_allocations_session_id ON proxy_allocations(session_id)`,
      `CREATE INDEX IF NOT EXISTS idx_proxy_allocations_server ON proxy_allocations(server)`,
      `CREATE INDEX IF NOT EXISTS idx_proxy_allocations_status ON proxy_allocations(status)`,
    ],
  },
  {
    version: 3,
    name: '003_phase4c_privacy_profiles',
    statements: [
      `CREATE TABLE IF NOT EXISTS privacy_profiles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL UNIQUE,
        policy_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'configured',
        last_audit_json TEXT,
        last_audit_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_privacy_profiles_session_id ON privacy_profiles(session_id)`,
    ],
  },
  {
    version: 4,
    name: '004_account_manager',
    statements: [
      // Account metadata only. Credentials live in the OS-encrypted secret
      // store; has_credential is a status flag, never a secret value.
      `CREATE TABLE IF NOT EXISTS accounts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        account_id TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        username TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        group_name TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        has_credential INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'active'
          CHECK (status IN ('active', 'disabled')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_accounts_account_id ON accounts(account_id)`,
      `CREATE INDEX IF NOT EXISTS idx_accounts_group_name ON accounts(group_name)`,
      // A session can be linked to at most one account.
      `ALTER TABLE sessions ADD COLUMN account_id TEXT`,
      `CREATE INDEX IF NOT EXISTS idx_sessions_account_id ON sessions(account_id)`,
    ],
  },
  {
    version: 5,
    name: '005_proxy_library',
    statements: [
      // Reusable proxy endpoints (labels + metadata). Credentials stay in the
      // OS-encrypted secret store; has_auth is a status flag only.
      `CREATE TABLE IF NOT EXISTS proxy_profiles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        library_id TEXT NOT NULL UNIQUE,
        label TEXT NOT NULL,
        proxy_type TEXT NOT NULL DEFAULT 'unknown',
        protocol TEXT NOT NULL,
        server TEXT NOT NULL,
        bypass TEXT NOT NULL DEFAULT '',
        has_auth INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_proxy_profiles_library_id ON proxy_profiles(library_id)`,
      `CREATE INDEX IF NOT EXISTS idx_proxy_profiles_server ON proxy_profiles(server)`,
    ],
  },
  {
    version: 6,
    name: '006_task_manager',
    statements: [
      // Task definitions, ordered steps and run history. Step configs are
      // structured JSON from a fixed catalog - never arbitrary code.
      `CREATE TABLE IF NOT EXISTS tasks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        task_id TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_tasks_task_id ON tasks(task_id)`,
      `CREATE TABLE IF NOT EXISTS task_steps (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        step_id TEXT NOT NULL UNIQUE,
        task_id TEXT NOT NULL,
        position INTEGER NOT NULL,
        step_type TEXT NOT NULL,
        config_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_task_steps_task_id ON task_steps(task_id, position)`,
      `CREATE TABLE IF NOT EXISTS task_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id TEXT NOT NULL UNIQUE,
        task_id TEXT NOT NULL,
        task_name TEXT NOT NULL DEFAULT '',
        session_id TEXT,
        account_id TEXT,
        status TEXT NOT NULL DEFAULT 'queued',
        started_at TEXT NOT NULL,
        finished_at TEXT,
        duration_ms INTEGER,
        error TEXT,
        result_json TEXT,
        created_at TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_task_runs_task_id ON task_runs(task_id, started_at)`,
      `CREATE INDEX IF NOT EXISTS idx_task_runs_status ON task_runs(status)`,
    ],
  },
  {
    version: 7,
    name: '007_task_queue_scheduler',
    statements: [
      `CREATE TABLE IF NOT EXISTS task_queue (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        queue_id TEXT NOT NULL UNIQUE,
        task_id TEXT NOT NULL,
        task_name TEXT NOT NULL DEFAULT '',
        session_id TEXT NOT NULL,
        account_id TEXT,
        status TEXT NOT NULL DEFAULT 'queued'
          CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled', 'paused')),
        priority INTEGER NOT NULL DEFAULT 0,
        attempts INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 1,
        source TEXT NOT NULL DEFAULT 'manual',
        schedule_id TEXT,
        run_id TEXT,
        next_run_at TEXT,
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        started_at TEXT,
        finished_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_task_queue_status ON task_queue(status, next_run_at)`,
      `CREATE INDEX IF NOT EXISTS idx_task_queue_schedule ON task_queue(schedule_id)`,
      `CREATE TABLE IF NOT EXISTS schedules (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        schedule_id TEXT NOT NULL UNIQUE,
        task_id TEXT NOT NULL,
        task_name TEXT NOT NULL DEFAULT '',
        session_id TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('once', 'interval', 'cron')),
        run_at TEXT,
        interval_minutes INTEGER,
        cron_expression TEXT,
        enabled INTEGER NOT NULL DEFAULT 1,
        last_run_at TEXT,
        next_run_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_schedules_enabled ON schedules(enabled, next_run_at)`,
    ],
  },
  {
    version: 8,
    name: '008_monitoring_samples',
    statements: [
      // Measured values only. When a value cannot be measured it is NULL and
      // the source/note explain why - never a fabricated number.
      `CREATE TABLE IF NOT EXISTS resource_samples (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sample_id TEXT NOT NULL UNIQUE,
        session_id TEXT NOT NULL,
        sampled_at TEXT NOT NULL,
        cpu_percent REAL,
        memory_bytes INTEGER,
        process_count INTEGER,
        source TEXT NOT NULL,
        note TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_resource_samples_session ON resource_samples(session_id, sampled_at)`,
      `CREATE INDEX IF NOT EXISTS idx_resource_samples_time ON resource_samples(sampled_at)`,
      `CREATE TABLE IF NOT EXISTS session_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id TEXT NOT NULL UNIQUE,
        session_id TEXT,
        event_type TEXT NOT NULL,
        severity TEXT NOT NULL DEFAULT 'info',
        message TEXT NOT NULL,
        created_at TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_session_events_time ON session_events(created_at)`,
    ],
  },
]);
