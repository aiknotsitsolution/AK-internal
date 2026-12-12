import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { initializeStorage } from '../../src/core/storage/index.js';
import { TaskManager } from '../../src/core/task-manager/taskManager.js';

const STEPS = [
  { type: 'navigate', config: { url: 'http://127.0.0.1:9/' } },
  { type: 'fill', config: { selector: '#q', value: 'ak' } },
  { type: 'click', config: { selector: '#go' } },
];

describe('Task lifecycle integration (SQLite schema v6)', () => {
  let tempRoot;
  let dbPath;
  let storage;
  let manager;

  function openStack() {
    storage = initializeStorage({ dbPath, profilesDir: path.join(tempRoot, 'profiles') });
    manager = new TaskManager({ taskRepository: storage.tasks });
  }

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-tasks-int-'));
    dbPath = path.join(tempRoot, 'ak-internal.db');
    openStack();
  });

  afterEach(() => {
    storage.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('applies schema v6 with tasks, ordered steps and run history tables', () => {
    expect(storage.schema.currentVersion).toBeGreaterThanOrEqual(6);
    for (const table of ['tasks', 'task_steps', 'task_runs']) {
      const row = storage.db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
        .get(table);
      expect(row, table).toBeTruthy();
    }
  });

  it('creates, reads, searches and updates a task with ordered steps', () => {
    const created = manager.createTask({ name: 'Login flow', description: 'demo', steps: STEPS });
    expect(created.id).toMatch(/^task_/);
    expect(created.steps).toHaveLength(3);
    expect(created.steps.map((s) => s.position)).toEqual([0, 1, 2]);
    expect(created.steps.map((s) => s.type)).toEqual(['navigate', 'fill', 'click']);
    expect(created.steps[0].id).toMatch(/^step_/);
    expect(created.stepCount).toBe(3);

    expect(manager.listTasks({ search: 'Login' }).map((t) => t.id)).toEqual([created.id]);
    expect(manager.listTasks({ search: 'nothing-matches' })).toEqual([]);

    const updated = manager.updateTask(created.id, {
      name: 'Login flow v2',
      description: 'updated',
      steps: [STEPS[0], { ...STEPS[2], id: created.steps[2].id }],
    });
    expect(updated.name).toBe('Login flow v2');
    expect(updated.steps).toHaveLength(2);
    // An existing valid step ID is preserved.
    expect(updated.steps[1].id).toBe(created.steps[2].id);
  });

  it('rejects invalid tasks and unknown step fields', () => {
    expect(() => manager.createTask({ name: '', steps: STEPS })).toThrow(/name/i);
    expect(() => manager.createTask({ name: 'X', steps: [] })).toThrow(/at least one step/i);
    expect(() =>
      manager.createTask({
        name: 'Injected',
        steps: [{ type: 'click', config: { selector: '#a', code: 'alert(1)' } }],
      })
    ).toThrow(/unsupported field/i);
    expect(() => manager.getTask('task_missing')).toThrow(/not found/i);
  });

  it('validates a stored task without running it', () => {
    const task = manager.createTask({ name: 'Validated', steps: STEPS });
    expect(manager.validateTask(task.id)).toEqual({
      taskId: task.id,
      valid: true,
      error: null,
      stepCount: 3,
    });
  });

  it('duplicates a task as an independent copy', () => {
    const source = manager.createTask({ name: 'Original', steps: STEPS });
    const copy = manager.duplicateTask(source.id);
    expect(copy.id).not.toBe(source.id);
    expect(copy.name).toBe('Original (copy)');
    expect(copy.steps.map((s) => s.type)).toEqual(source.steps.map((s) => s.type));
    expect(copy.steps[0].id).not.toBe(source.steps[0].id);
  });

  it('records run history and keeps it after the task is deleted', () => {
    const task = manager.createTask({ name: 'Runnable', steps: STEPS });
    const run = manager.recordRun({
      taskId: task.id,
      sessionId: 'sess_1',
      status: 'completed',
      startedAt: '2026-12-11T10:00:00.000Z',
      finishedAt: '2026-12-11T10:00:02.500Z',
      result: { extracted: { title: 'AK' } },
    });
    expect(run.id).toMatch(/^run_/);
    expect(run.durationMs).toBe(2500);
    expect(run.taskName).toBe('Runnable');
    expect(run.result).toEqual({ extracted: { title: 'AK' } });

    manager.recordRun({ taskId: task.id, status: 'failed', error: 'boom' });
    expect(manager.listRuns({ taskId: task.id })).toHaveLength(2);
    expect(manager.listRuns({ taskId: task.id })[0].status).toBe('failed');

    const deleted = manager.deleteTask(task.id);
    expect(deleted.runsPreserved).toBe(2);
    expect(storage.tasks.listRuns({ taskId: task.id })).toHaveLength(2);
    expect(storage.tasks.listSteps(task.id)).toEqual([]);
  });

  it('persists tasks and history across a storage restart', () => {
    const task = manager.createTask({ name: 'Persisted', steps: STEPS });
    manager.recordRun({ taskId: task.id, status: 'cancelled' });
    storage.close();

    openStack();
    const reloaded = manager.getTask(task.id);
    expect(reloaded.name).toBe('Persisted');
    expect(reloaded.steps).toHaveLength(3);
    expect(manager.listRuns({ taskId: task.id })[0].status).toBe('cancelled');
  });
});
