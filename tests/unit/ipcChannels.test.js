import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import channels from '../../src/shared/constants/ipcChannels.json' with { type: 'json' };

// The sandboxed preload cannot import local files, so it mirrors the channel
// names. This test guarantees the mirror stays in sync with the shared JSON.
const preloadSource = readFileSync(fileURLToPath(new URL('../../src/preload/index.cjs', import.meta.url)), 'utf8');

describe('IPC channel constants', () => {
  it('preload mirrors every shared channel name and value', () => {
    for (const [name, value] of Object.entries(channels)) {
      expect(preloadSource).toContain(`${name}: '${value}'`);
    }
  });
});
