// Parameterized SQLite repository for task definitions, ordered steps and run
// history. Step configs and run results are structured JSON only.

import { runInTransaction } from '../database.js';

function safeJsonParse(raw, fallback) {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function mapTask(row) {
  if (!row) return null;
  return {
    dbId: row.id,
    id: row.task_id,
    name: row.name,
    description: row.description || '',
    stepCount: row.step_count !== undefined ? Number(row.step_count) : undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapStep(row) {
  if (!row) return null;
  return {
    dbId: row.id,
    id: row.step_id,
    taskId: row.task_id,
    position: row.position,
    type: row.step_type,
    config: safeJsonParse(row.config_json, {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapRun(row) {
  if (!row) return null;
  return {
    dbId: row.id,
    id: row.run_id,
    taskId: row.task_id,
    taskName: row.task_name || '',
    sessionId: row.session_id || null,
    accountId: row.account_id || null,
    status: row.status,
    startedAt: row.started_at,
    finishedAt: row.finished_at || null,
    durationMs: row.duration_ms ?? null,
    error: row.error || null,
    result: safeJsonParse(row.result_json, null),
    createdAt: row.created_at,
  };
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function createTaskRepository(db) {
  function getTask(taskId) {
    return mapTask(
      db
        .prepare(
          `SELECT tasks.*, (SELECT COUNT(*) FROM task_steps WHERE task_id = tasks.task_id) AS step_count
           FROM tasks WHERE task_id = ?`
        )
        .get(taskId)
    );
  }

  return {
    createTask(record) {
      const now = new Date().toISOString();
      try {
        db.prepare(
          `INSERT INTO tasks (task_id, name, description, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?)`
        ).run(record.id, record.name, record.description || '', record.createdAt || now, now);
      } catch (err) {
        const msg = String((err && err.message) || err);
        if (msg.includes('UNIQUE constraint failed')) {
          throw new Error(`Task "${record.id}" already exists.`);
        }
        throw err;
      }
      return getTask(record.id);
    },

    getTask,

    listTasks({ search = '' } = {}) {
      const select = `SELECT tasks.*, (SELECT COUNT(*) FROM task_steps WHERE task_id = tasks.task_id) AS step_count FROM tasks`;
      const term = String(search || '').trim();
      if (!term) {
        return db.prepare(`${select} ORDER BY updated_at DESC, id DESC`).all().map(mapTask);
      }
      const like = `%${term.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      return db
        .prepare(
          `${select}
           WHERE name LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\'
           ORDER BY updated_at DESC, id DESC`
        )
        .all(like, like)
        .map(mapTask);
    },

    updateTask(taskId, patch) {
      const existing = getTask(taskId);
      if (!existing) return null;
      db.prepare('UPDATE tasks SET name = ?, description = ?, updated_at = ? WHERE task_id = ?').run(
        patch.name !== undefined ? patch.name : existing.name,
        patch.description !== undefined ? patch.description : existing.description,
        new Date().toISOString(),
        taskId
      );
      return getTask(taskId);
    },

    deleteTask(taskId) {
      return runInTransaction(db, (txDb) => {
        txDb.prepare('DELETE FROM task_steps WHERE task_id = ?').run(taskId);
        const result = txDb.prepare('DELETE FROM tasks WHERE task_id = ?').run(taskId);
        // Run history is intentionally kept for audit after task deletion.
        return Number(result?.changes || 0) > 0;
      });
    },

    replaceSteps(taskId, steps) {
      const now = new Date().toISOString();
      return runInTransaction(db, (txDb) => {
        txDb.prepare('DELETE FROM task_steps WHERE task_id = ?').run(taskId);
        const insert = txDb.prepare(
          `INSERT INTO task_steps (step_id, task_id, position, step_type, config_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        );
        steps.forEach((step, index) => {
          insert.run(
            step.id,
            taskId,
            index,
            step.type,
            JSON.stringify(step.config || {}),
            now,
            now
          );
        });
        return steps.length;
      });
    },

    listSteps(taskId) {
      return db
        .prepare('SELECT * FROM task_steps WHERE task_id = ? ORDER BY position ASC, id ASC')
        .all(taskId)
        .map(mapStep);
    },

    createRun(record) {
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO task_runs (
          run_id, task_id, task_name, session_id, account_id, status,
          started_at, finished_at, duration_ms, error, result_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        record.id,
        record.taskId,
        record.taskName || '',
        record.sessionId || null,
        record.accountId || null,
        record.status || 'queued',
        record.startedAt || now,
        record.finishedAt || null,
        record.durationMs ?? null,
        record.error || null,
        record.result ? JSON.stringify(record.result) : null,
        now
      );
      return this.getRun(record.id);
    },

    getRun(runId) {
      return mapRun(db.prepare('SELECT * FROM task_runs WHERE run_id = ?').get(runId));
    },

    updateRun(runId, patch = {}) {
      const existing = this.getRun(runId);
      if (!existing) return null;
      db.prepare(
        `UPDATE task_runs
         SET status = ?, finished_at = ?, duration_ms = ?, error = ?, result_json = ?
         WHERE run_id = ?`
      ).run(
        patch.status !== undefined ? patch.status : existing.status,
        patch.finishedAt !== undefined ? patch.finishedAt : existing.finishedAt,
        patch.durationMs !== undefined ? patch.durationMs : existing.durationMs,
        patch.error !== undefined ? patch.error : existing.error,
        patch.result !== undefined
          ? patch.result === null
            ? null
            : JSON.stringify(patch.result)
          : existing.result
            ? JSON.stringify(existing.result)
            : null,
        runId
      );
      return this.getRun(runId);
    },

    listRuns({ taskId = '', limit = 50 } = {}) {
      const capped = Math.min(Math.max(Number(limit) || 50, 1), 200);
      if (taskId) {
        return db
          .prepare(
            'SELECT * FROM task_runs WHERE task_id = ? ORDER BY started_at DESC, id DESC LIMIT ?'
          )
          .all(taskId, capped)
          .map(mapRun);
      }
      return db
        .prepare('SELECT * FROM task_runs ORDER BY started_at DESC, id DESC LIMIT ?')
        .all(capped)
        .map(mapRun);
    },

    countRuns(taskId) {
      const row = db.prepare('SELECT COUNT(*) AS total FROM task_runs WHERE task_id = ?').get(taskId);
      return Number(row?.total || 0);
    },
  };
}
