// Parameterized SQLite repositories for measured resource samples and session events.
// Rows store only measured values; unmeasurable fields stay NULL with a source/note.

function mapSample(row) {
  if (!row) return null;
  return {
    dbId: row.id,
    id: row.sample_id,
    sessionId: row.session_id,
    sampledAt: row.sampled_at,
    cpuPercent: row.cpu_percent ?? null,
    memoryBytes: row.memory_bytes ?? null,
    processCount: row.process_count ?? null,
    source: row.source,
    note: row.note || null,
  };
}

function mapEvent(row) {
  if (!row) return null;
  return {
    dbId: row.id,
    id: row.event_id,
    sessionId: row.session_id || null,
    eventType: row.event_type,
    severity: row.severity,
    message: row.message,
    createdAt: row.created_at,
  };
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function createResourceSampleRepository(db) {
  return {
    insert(record) {
      db.prepare(
        `INSERT INTO resource_samples (
          sample_id, session_id, sampled_at, cpu_percent, memory_bytes,
          process_count, source, note
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        record.id,
        record.sessionId,
        record.sampledAt,
        record.cpuPercent ?? null,
        record.memoryBytes ?? null,
        record.processCount ?? null,
        record.source,
        record.note || null
      );
      return record.id;
    },

    listBySession(sessionId, limit = 100) {
      const capped = Math.min(Math.max(Number(limit) || 100, 1), 1000);
      return db
        .prepare(
          `SELECT * FROM resource_samples
           WHERE session_id = ?
           ORDER BY sampled_at DESC, id DESC
           LIMIT ?`
        )
        .all(sessionId, capped)
        .map(mapSample);
    },

    listRecent(limit = 100) {
      const capped = Math.min(Math.max(Number(limit) || 100, 1), 1000);
      return db
        .prepare('SELECT * FROM resource_samples ORDER BY sampled_at DESC, id DESC LIMIT ?')
        .all(capped)
        .map(mapSample);
    },

    pruneBefore(cutoffIso) {
      const result = db.prepare('DELETE FROM resource_samples WHERE sampled_at < ?').run(cutoffIso);
      return Number(result?.changes || 0);
    },

    pruneToLimitPerSession(maxRows) {
      const limit = Math.max(1, Number(maxRows) || 2000);
      const result = db
        .prepare(
          `DELETE FROM resource_samples WHERE id IN (
             SELECT id FROM (
               SELECT id, ROW_NUMBER() OVER (
                 PARTITION BY session_id ORDER BY sampled_at DESC, id DESC
               ) AS rn
               FROM resource_samples
             ) WHERE rn > ?
           )`
        )
        .run(limit);
      return Number(result?.changes || 0);
    },

    count() {
      const row = db.prepare('SELECT COUNT(*) AS total FROM resource_samples').get();
      return Number(row?.total || 0);
    },
  };
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function createSessionEventRepository(db) {
  return {
    insert(record) {
      db.prepare(
        `INSERT INTO session_events (event_id, session_id, event_type, severity, message, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(
        record.id,
        record.sessionId || null,
        record.eventType,
        record.severity || 'info',
        record.message,
        record.createdAt
      );
      return record.id;
    },

    listRecent(limit = 100) {
      const capped = Math.min(Math.max(Number(limit) || 100, 1), 500);
      return db
        .prepare('SELECT * FROM session_events ORDER BY created_at DESC, id DESC LIMIT ?')
        .all(capped)
        .map(mapEvent);
    },

    pruneBefore(cutoffIso) {
      const result = db.prepare('DELETE FROM session_events WHERE created_at < ?').run(cutoffIso);
      return Number(result?.changes || 0);
    },
  };
}
