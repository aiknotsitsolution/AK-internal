import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  AutomationEngine,
  resolveTemplate,
} from '../../src/core/automation-engine/automationEngine.js';

function createFakeAdapter(overrides = {}) {
  const calls = [];
  return {
    calls,
    async navigate(url) {
      calls.push(['navigate', url]);
      if (overrides.navigate) await overrides.navigate(url);
    },
    async click(selector) {
      calls.push(['click', selector]);
      if (overrides.click) await overrides.click(selector);
    },
    async fill(selector, value) {
      calls.push(['fill', selector, value]);
      if (overrides.fill) await overrides.fill(selector, value);
    },
    async waitForSelector(selector, timeoutMs) {
      calls.push(['waitForSelector', selector, timeoutMs]);
      if (overrides.waitForSelector) await overrides.waitForSelector(selector, timeoutMs);
    },
    async textContent(selector) {
      calls.push(['textContent', selector]);
      return overrides.textContent ? overrides.textContent(selector) : 'sample text';
    },
    async screenshot() {
      calls.push(['screenshot']);
      return Buffer.from('fake-png-bytes');
    },
  };
}

function createFakeTaskManager(steps, { validateError = null } = {}) {
  const finished = [];
  return {
    finished,
    getTask: (taskId) => ({ id: taskId, name: 'Fake task', steps }),
    validateTask: () => ({ valid: !validateError, error: validateError }),
    startRun: () => ({ id: 'run_fake_1', startedAt: new Date().toISOString() }),
    finishRun: (runId, input) => {
      finished.push({ runId, ...input });
      return { id: runId, ...input };
    },
  };
}

const waitUntil = async (predicate, timeoutMs = 3000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return predicate();
};

describe('AutomationEngine', () => {
  let tempRoot;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-engine-'));
  });

  afterEach(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('runs ordered steps and substitutes variables', async () => {
    const adapter = createFakeAdapter({
      textContent: (selector) => (selector === '#greeting' ? 'Hello AK' : 'other'),
    });
    const taskManager = createFakeTaskManager([
      { id: 's1', type: 'navigate', config: { url: '${base}/login' } },
      { id: 's2', type: 'fill', config: { selector: '#user', value: '${user}' } },
      { id: 's3', type: 'extractText', config: { selector: '#greeting', variable: 'greeting' } },
      { id: 's4', type: 'assertText', config: { selector: '#greeting', expected: '${greeting}' } },
    ]);
    const engine = new AutomationEngine({
      taskManager,
      resolveAdapter: async () => adapter,
    });

    const started = await engine.runTask('task_1', {
      sessionId: 'sess_1',
      variables: { base: 'http://127.0.0.1:9', user: 'alice' },
    });
    expect(started.status).toBe('running');
    await engine._activeRuns.get(started.runId).promise;

    expect(adapter.calls).toEqual([
      ['navigate', 'http://127.0.0.1:9/login'],
      ['fill', '#user', 'alice'],
      ['textContent', '#greeting'],
      ['textContent', '#greeting'],
    ]);
    const final = taskManager.finished[0];
    expect(final.status).toBe('completed');
    expect(final.error).toBe(null);
    expect(final.result.variables.greeting).toBe('Hello AK');
    expect(final.result.steps).toHaveLength(4);
  });

  it('fails with the step number when a selector is missing', async () => {
    const adapter = createFakeAdapter({
      textContent: () => {
        throw new Error('Element not found: #missing');
      },
    });
    const taskManager = createFakeTaskManager([
      { id: 's1', type: 'click', config: { selector: '#ok' } },
      { id: 's2', type: 'extractText', config: { selector: '#missing', variable: 'x' } },
    ]);
    const engine = new AutomationEngine({ taskManager, resolveAdapter: async () => adapter });

    const started = await engine.runTask('task_1', { sessionId: 'sess_1' });
    await engine._activeRuns.get(started.runId).promise;

    const final = taskManager.finished[0];
    expect(final.status).toBe('failed');
    expect(final.error).toMatch(/Step 2 \(extractText\)/);
    expect(final.error).toMatch(/Element not found/);
  });

  it('rejects an unresolved variable instead of sending the placeholder', async () => {
    const adapter = createFakeAdapter();
    const taskManager = createFakeTaskManager([
      { id: 's1', type: 'navigate', config: { url: '${missing}/x' } },
    ]);
    const engine = new AutomationEngine({ taskManager, resolveAdapter: async () => adapter });
    const started = await engine.runTask('task_1', { sessionId: 'sess_1' });
    await engine._activeRuns.get(started.runId).promise;

    expect(adapter.calls).toEqual([]);
    expect(taskManager.finished[0].status).toBe('failed');
    expect(taskManager.finished[0].error).toMatch(/Unresolved variable/);
  });

  it('cancels a running wait step within two seconds', async () => {
    const adapter = createFakeAdapter();
    const taskManager = createFakeTaskManager([
      { id: 's1', type: 'wait', config: { ms: 60_000 } },
      { id: 's2', type: 'click', config: { selector: '#never' } },
    ]);
    const engine = new AutomationEngine({ taskManager, resolveAdapter: async () => adapter });

    const started = await engine.runTask('task_1', { sessionId: 'sess_1' });
    const state = engine._activeRuns.get(started.runId);
    expect(await waitUntil(() => state.currentStepIndex === 0)).toBe(true);

    const cancelStartedAt = Date.now();
    engine.cancelRun(started.runId);
    await state.promise;
    const elapsed = Date.now() - cancelStartedAt;

    expect(elapsed).toBeLessThan(2000);
    expect(taskManager.finished[0].status).toBe('cancelled');
    // The step after the cancelled wait never ran.
    expect(adapter.calls).toEqual([]);
  });

  it('enforces a step timeout', async () => {
    const adapter = createFakeAdapter({
      click: () => new Promise(() => {}), // never settles
    });
    const taskManager = createFakeTaskManager([
      { id: 's1', type: 'click', config: { selector: '#hang' } },
    ]);
    const engine = new AutomationEngine({
      taskManager,
      resolveAdapter: async () => adapter,
      stepTimeoutMs: 60,
    });

    const started = await engine.runTask('task_1', { sessionId: 'sess_1' });
    await engine._activeRuns.get(started.runId).promise;

    expect(taskManager.finished[0].status).toBe('failed');
    expect(taskManager.finished[0].error).toMatch(/timed out/i);
  });

  it('allows only one run per session at a time', async () => {
    const adapter = createFakeAdapter();
    const taskManager = createFakeTaskManager([{ id: 's1', type: 'wait', config: { ms: 500 } }]);
    const engine = new AutomationEngine({ taskManager, resolveAdapter: async () => adapter });

    const first = await engine.runTask('task_1', { sessionId: 'sess_1' });
    await expect(engine.runTask('task_1', { sessionId: 'sess_1' })).rejects.toThrow(
      /already running/i
    );
    engine.cancelRun(first.runId);
    await engine._activeRuns.get(first.runId)?.promise;
  });

  it('saves a screenshot to disk and reports its path', async () => {
    const adapter = createFakeAdapter();
    const taskManager = createFakeTaskManager([
      { id: 's1', type: 'screenshot', config: { name: 'after login' } },
    ]);
    const engine = new AutomationEngine({
      taskManager,
      resolveAdapter: async () => adapter,
      screenshotDir: path.join(tempRoot, 'screenshots'),
    });

    const started = await engine.runTask('task_1', { sessionId: 'sess_1' });
    await engine._activeRuns.get(started.runId).promise;

    const final = taskManager.finished[0];
    const shotPath = final.result.steps[0].screenshotPath;
    expect(shotPath).toContain('01-after-login.png');
    expect(fs.readFileSync(shotPath, 'utf8')).toBe('fake-png-bytes');
    expect(final.result.screenshots).toEqual([{ stepIndex: 0, path: shotPath }]);
  });

  it('refuses to start an invalid task or without an adapter', async () => {
    const taskManager = createFakeTaskManager([], { validateError: 'A task requires at least one step.' });
    const engine = new AutomationEngine({ taskManager, resolveAdapter: async () => createFakeAdapter() });
    await expect(engine.runTask('task_1', { sessionId: 'sess_1' })).rejects.toThrow(/invalid/i);

    const goodTasks = createFakeTaskManager([{ id: 's1', type: 'wait', config: { ms: 10 } }]);
    const noAdapter = new AutomationEngine({
      taskManager: goodTasks,
      resolveAdapter: async () => {
        throw new Error('Session is not running.');
      },
    });
    await expect(noAdapter.runTask('task_1', { sessionId: 'sess_x' })).rejects.toThrow(
      /not running/i
    );
  });

  it('resolves templates and rejects unknown names', () => {
    expect(resolveTemplate('http://${host}/x', { host: '127.0.0.1' })).toBe('http://127.0.0.1/x');
    expect(resolveTemplate('plain', {})).toBe('plain');
    expect(() => resolveTemplate('${nope}', {})).toThrow(/Unresolved variable/);
  });
});
