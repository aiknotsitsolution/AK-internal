# Storage Layer (`src/core/storage`)

Status: **Implemented using Node built-in `node:sqlite` (`DatabaseSync`)** (verified in Electron 45.6.2 / Node 24.23.0).

## Layout

```text
src/core/storage/
├── database.js                         SQLite open, WAL/foreign-keys PRAGMAs, integrity check, transactions
├── schema.js                           Versioned DDL definitions (sessions, settings, schema_migrations, app_metadata)
├── migrations.js                       Ordered schema migrations + idempotent legacy sessions.json importer
├── index.js                            initializeStorage() facade
└── repositories/
    ├── sessionRepository.js            Parameterized session CRUD, startup state reconciliation, active-delete guard
    └── settingsRepository.js           Validated settings persistence with defaults
```

## Rules

- Database file lives outside the repository at `%APPDATA%\AK Internal\ak-internal.db` (`$XDG_CONFIG_HOME/AK Internal/ak-internal.db` on Linux).
- Parameterized SQL statements and explicit transactions are used for all mutations.
- No plaintext proxy passwords or authentication secrets are ever stored in SQLite (`safeStorage` remains the credential store).
- This module remains Electron-independent (Node.js APIs only).
