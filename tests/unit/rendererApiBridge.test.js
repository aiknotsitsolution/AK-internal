import { describe, it, expect } from 'vitest';

// The renderer API client is the only module allowed to touch window.api.
// This test pins argument forwarding: dropping an options object here would
// silently disable confirmation, purge or tab actions in the UI.
const calls = [];
const bridge = new Proxy(
  {},
  {
    get: (_target, name) => (...args) => {
      calls.push([String(name), ...args]);
      return Promise.resolve({ name: String(name), args });
    },
  }
);
globalThis.window = { api: bridge };

const { api } = await import('../../src/renderer/services/api.js');

const lastCall = () => calls[calls.length - 1];

describe('Renderer API bridge forwarding', () => {
  it('forwards start and delete options unchanged', async () => {
    await api.startSession('sess_1', { confirmDirect: true, headless: true });
    expect(lastCall()).toEqual(['startSession', 'sess_1', { confirmDirect: true, headless: true }]);

    await api.deleteSession('sess_1', { purgeProfile: true, archiveProfile: true });
    expect(lastCall()).toEqual([
      'deleteSession',
      'sess_1',
      { purgeProfile: true, archiveProfile: true },
    ]);
  });

  it('exposes the embedded tab and runtime health methods', async () => {
    await api.openEmbeddedTab('sess_1');
    expect(lastCall()).toEqual(['openEmbeddedTab', 'sess_1', undefined]);

    await api.selectEmbeddedTab('sess_1', 'tab-2');
    expect(lastCall()).toEqual(['selectEmbeddedTab', 'sess_1', 'tab-2']);

    await api.closeEmbeddedTab('sess_1', 'tab-2');
    expect(lastCall()).toEqual(['closeEmbeddedTab', 'sess_1', 'tab-2']);

    await api.getSessionHealth('sess_1');
    expect(lastCall()).toEqual(['getSessionHealth', 'sess_1']);
  });

  it('forwards the embedded open options', async () => {
    await api.openEmbedded('sess_1', { confirmDirect: true, bounds: { x: 0, y: 0, width: 10, height: 10 } });
    expect(lastCall()).toEqual([
      'openEmbedded',
      'sess_1',
      { confirmDirect: true, bounds: { x: 0, y: 0, width: 10, height: 10 } },
    ]);
  });

  it('exposes the profile management methods with their arguments', async () => {
    await api.inspectProfile('sess_1');
    expect(lastCall()).toEqual(['inspectProfile', 'sess_1']);

    await api.getProfileStorageSummary();
    expect(lastCall()).toEqual(['getProfileStorageSummary']);

    await api.exportProfile('sess_1', 'C:/exports');
    expect(lastCall()).toEqual(['exportProfile', 'sess_1', 'C:/exports']);

    await api.importProfile('C:/exports/bundle');
    expect(lastCall()).toEqual(['importProfile', 'C:/exports/bundle']);

    await api.previewProfileRetention({ olderThanDays: 30 });
    expect(lastCall()).toEqual(['previewProfileRetention', { olderThanDays: 30 }]);

    await api.applyProfileRetention({ olderThanDays: 30, mode: 'archive', confirm: true });
    expect(lastCall()).toEqual([
      'applyProfileRetention',
      { olderThanDays: 30, mode: 'archive', confirm: true },
    ]);
  });
});
