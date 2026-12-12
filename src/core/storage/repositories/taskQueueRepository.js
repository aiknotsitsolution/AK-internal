// Parameterized SQLite repositories for the persistent task queue and schedules.

const QUEUE_STATUSES = new Set([
  'queued',
  'running',
  'completed',
  'failed',
  'cancelled',
  'paused',
]);

function mapQueueRow(row) {
  if (!row) return null;
  return {
    dbId: row.id,
    id: row.queue_id,
    taskId: row.task_id,
    taskName: row.task_name || '',
    sessionId: row.session_id,
    accountId: row.account_id || null,
    status: row.status,
    priority: row.priority,
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    source: row.source,
    scheduleId: row.schedule_id || null,
    runId: row.run_id || null,
    nextRunAt: row.next_run_at || null,
    lastError: row.last_error || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    startedAt: row.started_at || null,
    finishedAt: row.finished_at || null,
  };
}

function mapScheduleRow(row) {
  if (!row) return null;
  return {
    dbId: row.id,
    id: row.schedule_id,
    taskId: row.task_id,
    taskName: row.task_name || '',
    sessionId: row.session_id,
    kind: row.kind,
    runAt: row.run_at || null,
    intervalMinutes: row.interval_minutes ?? null,
    cronExpression: row.cron_expression || null,
    enabled: row.enabled === 1,
    lastRunAt: row.last_run_at || null,
    nextRunAt: row.next_run_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function createTaskQueueRepository(db) {
  function getById(queueId) {
    return mapQueueRow(db.prepare('SELECT * FROM task_queue WHERE queue_id = ?').get(queueId));
  }

  return {
    create(record) {
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO task_queue (
          queue_id, task_id, task_name, session_id, account_id, status, priority,
          attempts, max_attempts, source, schedule_id, run_id, next_run_at,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        record.id,
        record.taskId,
        record.taskName || '',
        record.sessionId,
        record.accountId || null,
        record.status || 'queued',
        record.priority || 0,
        record.attempts || 0,
        record.maxAttempts || 1,
        record.source || 'manual',
        record.scheduleId || null,
        record.runId || null,
        record.nextRunAt || now,
        record.createdAt || now,
        now
      );
      return getById(record.id);
    },

    getById,

    list({ status = '', limit = 100 } = {}) {
      const capped = Math.min(Math.max(Number(limit) || 100, 1), 500);
      if (status) {
        return db
          .prepare(
            'SELECT * FROM task_queue WHERE status = ? ORDER BY created_at DESC, id DESC LIMIT ?'
          )
          .all(status, capped)
          .map(mapQueueRow);
      }
      return db
        .prepare('SELECT * FROM task_queue ORDER BY created_at DESC, id DESC LIMIT ?')
        .all(capped)
        .map(mapQueueRow);
    },

    findNextReady(nowIso) {
      return mapQueueRow(
        db
          .prepare(
            `SELECT * FROM task_queue
             WHERE status = 'queued' AND (next_run_at IS NULL OR next_run_at <= ?)
             ORDER BY priority DESC, created_at ASC, id ASC
             LIMIT 1`
          )
          .get(nowIso)
      );
    },

    listRunning() {
      return db
        .prepare("SELECT * FROM task_queue WHERE status = 'running' ORDER BY id ASC")
        .all()
        .map(mapQueueRow);
    },

    hasPendingForSchedule(scheduleId) {
      const row = db
        .prepare(
          `SELECT 1 FROM task_queue
           WHERE schedule_id = ? AND status IN ('queued', 'running', 'paused')
           LIMIT 1`
        )
        .get(scheduleId);
      return Boolean(row);
    },

    update(queueId, patch = {}) {
      const existing = getById(queueId);
      if (!existing) return null;

      const status =
        patch.status !== undefined && QUEUE_STATUSES.has(patch.status)
          ? patch.status
          : existing.status;
      db.prepare(
        `UPDATE task_queue
         SET status = ?, priority = ?, attempts = ?, max_attempts = ?, run_id = ?,
             next_run_at = ?, last_error = ?, started_at = ?, finished_at = ?, updated_at = ?
         WHERE queue_id = ?`
      ).run(
        status,
        patch.priority !== undefined ? patch.priority : existing.priority,
        patch.attempts !== undefined ? patch.attempts : existing.attempts,
        patch.maxAttempts !== undefined ? patch.maxAttempts : existing.maxAttempts,
        patch.runId !== undefined ? patch.runId : existing.runId,
        patch.nextRunAt !== undefined ? patch.nextRunAt : existing.nextRunAt,
        patch.lastError !== undefined ? patch.lastError : existing.lastError,
        patch.startedAt !== undefined ? patch.startedAt : existing.startedAt,
        patch.finishedAt !== undefined ? patch.finishedAt : existing.finishedAt,
        new Date().toISOString(),
        queueId
      );
      return getById(queueId);
    },

    countByStatus(status) {
      const row = db.prepare('SELECT COUNT(*) AS total FROM task_queue WHERE status = ?').get(status);
      return Number(row?.total || 0);
    },
  };
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function createScheduleRepository(db) {
  function getById(scheduleId) {
    return mapScheduleRow(db.prepare('SELECT * FROM schedules WHERE schedule_id = ?').get(scheduleId));
  }

  return {
    create(record) {
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO schedules (
          schedule_id, task_id, task_name, session_id, kind, run_at, interval_minutes,
          cron_expression, enabled, last_run_at, next_run_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        record.id,
        record.taskId,
        record.taskName || '',
        record.sessionId,
        record.kind,
        record.runAt || null,
        record.intervalMinutes ?? null,
        record.cronExpression || null,
        record.enabled === false ? 0 : 1,
        record.lastRunAt || null,
        record.nextRunAt || null,
        record.createdAt || now,
        now
      );
      return getById(record.id);
    },

    getById,

    listAll() {
      return db
        .prepare('SELECT * FROM schedules ORDER BY created_at DESC, id DESC')
        .all()
        .map(mapScheduleRow);
    },

    listEnabledDue(nowIso) {
      return db
        .prepare(
          `SELECT * FROM schedules
           WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ?
           ORDER BY next_run_at ASC, id ASC`
        )
        .all(nowIso)
        .map(mapScheduleRow);
    },

    update(scheduleId, patch = {}) {
      const existing = getById(scheduleId);
      if (!existing) return null;
      db.prepare(
        `UPDATE schedules
         SET enabled = ?, last_run_at = ?, next_run_at = ?, updated_at = ?
         WHERE schedule_id = ?`
      ).run(
        patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : existing.enabled ? 1 : 0,
        patch.lastRunAt !== undefined ? patch.lastRunAt : existing.lastRunAt,
        patch.nextRunAt !== undefined ? patch.nextRunAt : existing.nextRunAt,
        new Date().toISOString(),
        scheduleId
      );
      return getById(scheduleId);
    },

    deleteById(scheduleId) {
      const result = db.prepare('DELETE FROM schedules WHERE schedule_id = ?').run(scheduleId);
      return Number(result?.changes || 0) > 0;
    },
  };
}
