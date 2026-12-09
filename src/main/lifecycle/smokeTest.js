// Foundation smoke test (development tooling, not product logic).
// Usage: npx electron . --smoke-test
// Loads the production renderer build, verifies the preload bridge and the
// app:info IPC round-trip, checks that Node.js is NOT exposed to the renderer,
// writes the result to a JSON file and exits with code 0 (pass) or 1 (fail).
import { app } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TIMEOUT_MS = 30_000;

export function isSmokeTest() {
  return process.argv.includes('--smoke-test');
}

export function smokeResultFile() {
  return path.join(os.tmpdir(), 'ak-internal-smoke.json');
}

function writeResult(result) {
  try {
    fs.writeFileSync(smokeResultFile(), JSON.stringify(result, null, 2));
  } catch {
    // If the result cannot be written the exit code still reports the outcome.
  }
  app.exit(result.ok ? 0 : 1);
}

export function attachSmokeTest(win) {
  if (!isSmokeTest()) return;

  const timer = setTimeout(() => {
    writeResult({ ok: false, error: `Smoke test timed out after ${TIMEOUT_MS} ms` });
  }, TIMEOUT_MS);

  // No isLoading()/event dance: executeJavaScript queues the script in the
  // renderer and resolves once it has run, so it is race-free by design.
  win.webContents
    .executeJavaScript(
      `(async () => {
        const hasApi = typeof window.api === 'object' && window.api !== null;
        const info = hasApi ? await window.api.getAppInfo() : null;
        return {
          hasApi,
          info,
          nodeExposed: typeof process !== 'undefined',
          requireExposed: typeof require !== 'undefined',
          readyState: document.readyState,
          title: document.title,
          bodyText: document.body ? document.body.innerText.slice(0, 300) : ''
        };
      })()`,
      true
    )
    .then((result) => {
      result.ok = Boolean(result.hasApi && result.info && !result.nodeExposed && !result.requireExposed);
      clearTimeout(timer);
      writeResult(result);
    })
    .catch((err) => {
      clearTimeout(timer);
      writeResult({ ok: false, error: String((err && err.message) || err) });
    });
}
