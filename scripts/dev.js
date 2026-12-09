// Development launcher: starts the Vite dev server in-process, then launches
// Electron pointed at it. Closing the Electron window stops the dev server.
// No extra dependencies (no concurrently / wait-on / cross-env).
import { spawn } from 'node:child_process';
import { createServer } from 'vite';
import electronPath from 'electron';

const server = await createServer();
await server.listen();
server.printUrls();

const child = spawn(electronPath, ['.'], { stdio: 'inherit' });

async function shutdown(code) {
  try {
    await server.close();
  } finally {
    process.exit(code ?? 0);
  }
}

child.on('close', (code) => shutdown(code));
process.on('SIGINT', () => {
  child.kill();
  shutdown(0);
});
