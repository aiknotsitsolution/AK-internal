// Shared Tor Service manager (Mode A: single loopback Tor daemon with IsolateSOCKSAuth).
// Never modifies system PATH, registry, firewall, or downloads binaries automatically.
// Never exposes Tor ControlPort (always ControlPort 0).

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { DEFAULT_TOR_SOCKS_PORT } from '../../../shared/validation/settings.js';
import { redactString } from '../../logging/redact.js';

const DEFAULT_STARTUP_TIMEOUT_MS = 12000;

export function probeLoopbackTcp(host, port, timeoutMs = 450) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    let done = false;
    const finish = (open) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

function defaultTorCandidatePaths(runtimeDir) {
  const candidates = [];
  if (runtimeDir) {
    candidates.push(path.join(runtimeDir, 'tor', process.platform === 'win32' ? 'tor.exe' : 'tor'));
  }
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || '';
    const userProfile = process.env.USERPROFILE || '';
    candidates.push(
      path.join(localAppData, 'Tor Browser', 'Browser', 'TorBrowser', 'Tor', 'tor.exe'),
      path.join(userProfile, 'Desktop', 'Tor Browser', 'Browser', 'TorBrowser', 'Tor', 'tor.exe'),
      'C:\\Program Files\\Tor Browser\\Browser\\TorBrowser\\Tor\\tor.exe',
      'C:\\Program Files\\Tor\\tor.exe',
      'C:\\tor\\tor.exe'
    );
  } else {
    candidates.push('/usr/bin/tor', '/usr/local/bin/tor');
  }
  return candidates.filter(Boolean);
}

export class TorService {
  /**
   * @param {{
   *   runtimeDir?: string | null,
   *   getSettings?: () => object,
   *   spawnFn?: Function,
   *   probePortFn?: (host: string, port: number) => Promise<boolean>,
   *   terminateProcessTree?: (pid: number) => Promise<void>,
   *   logger?: { info?: Function, warn?: Function, error?: Function }
   * }} [options]
   */
  constructor(options = {}) {
    this._runtimeDir = options.runtimeDir || null;
    this._getSettings = options.getSettings || (() => ({}));
    this._spawn = options.spawnFn || spawn;
    this._probePort = options.probePortFn || probeLoopbackTcp;
    this._terminateProcessTree = options.terminateProcessTree || null;
    this._logger = options.logger || null;

    this._consumers = new Set();
    this._child = null;
    this._externalDaemon = false;
    this._activePort = null;
    this._lastError = null;
    this._startPromise = null;
  }

  resolveExecutablePath() {
    const settings = this._getSettings() || {};
    const configured =
      typeof settings.torExecutablePath === 'string' ? settings.torExecutablePath.trim() : '';
    if (configured) {
      return {
        executablePath: configured,
        exists: fs.existsSync(configured),
        source: 'settings',
      };
    }

    for (const candidate of defaultTorCandidatePaths(this._runtimeDir)) {
      if (fs.existsSync(candidate)) {
        return {
          executablePath: candidate,
          exists: true,
          source: 'detected',
        };
      }
    }

    return { executablePath: null, exists: false, source: 'missing' };
  }

  getConfiguredPort() {
    const settings = this._getSettings() || {};
    const port = Number(settings.torSocksPort);
    return Number.isInteger(port) && port >= 1024 && port <= 65535
      ? port
      : DEFAULT_TOR_SOCKS_PORT;
  }

  async getStatus() {
    const port = this._activePort || this.getConfiguredPort();
    const resolved = this.resolveExecutablePath();
    const portOpen = await this._probePort('127.0.0.1', port).catch(() => false);

    let state = 'stopped';
    if (this._child && portOpen) {
      state = 'running';
    } else if (portOpen) {
      state = 'external';
    } else if (this._lastError) {
      state = 'error';
    } else if (!resolved.exists) {
      state = 'not_installed';
    }

    return {
      state,
      mode: 'shared',
      socksHost: '127.0.0.1',
      socksPort: port,
      controlPortExposed: false,
      isolateSocksAuth: true,
      executableDetected: resolved.exists,
      executableSource: resolved.source,
      executablePath: resolved.executablePath || null,
      activeConsumers: Array.from(this._consumers),
      error: this._lastError,
      limitations: [
        'Tor exit IPs are volunteer onion exit relays, not residential IPs.',
        'IsolateSOCKSAuth isolates circuits per session, but separate circuits do not guarantee distinct exit IP addresses.',
      ],
    };
  }

  async acquireConsumer(sessionId) {
    this._consumers.add(sessionId);
    try {
      return await this._ensureStarted();
    } catch (err) {
      this._consumers.delete(sessionId);
      throw err;
    }
  }

  async releaseConsumer(sessionId) {
    this._consumers.delete(sessionId);
    // Reference-counted lifecycle: never stop Shared Tor while another session depends on it.
    if (this._consumers.size === 0 && this._child) {
      await this.shutdown();
    }
  }

  async _ensureStarted() {
    if (this._startPromise) {
      return this._startPromise;
    }

    this._startPromise = (async () => {
      const port = this.getConfiguredPort();
      const alreadyListening = await this._probePort('127.0.0.1', port).catch(() => false);
      if (alreadyListening) {
        this._activePort = port;
        this._externalDaemon = !this._child;
        this._lastError = null;
        return {
          mode: 'shared',
          socksHost: '127.0.0.1',
          socksPort: port,
          externalDaemon: this._externalDaemon,
        };
      }

      const resolved = this.resolveExecutablePath();
      if (!resolved.exists || !resolved.executablePath) {
        const msg =
          `Tor runtime not found (socks5://127.0.0.1:${port} is unreachable and no Tor binary is configured). ` +
          'Install Tor Expert Bundle or set Tor Executable Path in Settings, or start a local Tor daemon on 127.0.0.1.';
        this._lastError = msg;
        const err = new Error(msg);
        err.code = 'TOR_BINARY_MISSING';
        throw err;
      }

      const runtimeRoot = this._runtimeDir || process.cwd();
      const torWorkDir = path.join(runtimeRoot, 'tor-runtime', 'shared');
      const dataDir = path.join(torWorkDir, 'data');
      const torrcPath = path.join(torWorkDir, 'torrc');
      fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });

      // Never expose Tor ControlPort; strictly loopback SOCKS5 with stream isolation.
      const torrcContent = [
        `SocksPort 127.0.0.1:${port} IsolateSOCKSAuth`,
        'ControlPort 0',
        'CookieAuthentication 0',
        `DataDirectory ${dataDir}`,
      ].join('\n');
      fs.writeFileSync(torrcPath, `${torrcContent}\n`, { encoding: 'utf8', mode: 0o600 });

      const child = this._spawn(resolved.executablePath, ['-f', torrcPath], {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });

      this._child = child;
      this._externalDaemon = false;
      this._activePort = port;
      this._lastError = null;

      let stderrTail = '';
      child.stderr?.on('data', (chunk) => {
        stderrTail = (stderrTail + String(chunk)).slice(-500);
      });
      child.once('exit', (code) => {
        if (this._child === child) {
          this._child = null;
          this._activePort = null;
          if (this._consumers.size > 0 && code !== 0) {
            this._lastError = redactString(`Managed Tor daemon exited unexpectedly (code ${code}).`);
          }
        }
      });

      const deadline = Date.now() + DEFAULT_STARTUP_TIMEOUT_MS;
      while (Date.now() < deadline) {
        if (!this._child) {
          const msg = redactString(
            `Tor daemon exited before becoming ready${stderrTail ? `: ${stderrTail.trim()}` : '.'}`
          );
          this._lastError = msg;
          throw new Error(msg);
        }
        const ready = await this._probePort('127.0.0.1', port).catch(() => false);
        if (ready) {
          this._logger?.info?.('Shared Tor service ready', { socksHost: '127.0.0.1', socksPort: port });
          return {
            mode: 'shared',
            socksHost: '127.0.0.1',
            socksPort: port,
            externalDaemon: false,
          };
        }
        await new Promise((r) => setTimeout(r, 200));
      }

      await this.shutdown();
      const timeoutMsg = `Timed out waiting for Tor daemon SOCKS listener on 127.0.0.1:${port}.`;
      this._lastError = timeoutMsg;
      throw new Error(timeoutMsg);
    })().finally(() => {
      this._startPromise = null;
    });

    return this._startPromise;
  }

  async shutdown() {
    this._consumers.clear();
    const child = this._child;
    this._child = null;
    this._activePort = null;
    if (!child) return;

    const pid = child.pid;
    try {
      child.kill('SIGTERM');
    } catch {
      // Ignore already exited child.
    }

    if (pid && this._terminateProcessTree) {
      await this._terminateProcessTree(pid).catch(() => {});
    }
  }
}
