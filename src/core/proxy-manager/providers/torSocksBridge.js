// Loopback-only per-session HTTP-CONNECT-to-SOCKS5h bridge.
// Lets Embedded WebContentsView and Playwright Chromium authenticate over standard
// HTTP Proxy-Authorization while forwarding requests (including domain ATYP 0x03)
// into a Shared Tor SOCKS5 listener using session-specific RFC 1929 SOCKS5 credentials.

import crypto from 'node:crypto';
import http from 'node:http';
import { openSocks5Tunnel } from '../verification/proxyTransport.js';

function parseHostPort(authority, defaultPort) {
  const raw = String(authority || '').trim();
  if (!raw) return null;
  if (raw.startsWith('[')) {
    const closeIdx = raw.indexOf(']');
    if (closeIdx === -1) return null;
    const host = raw.slice(1, closeIdx);
    const portPart = raw.slice(closeIdx + 1);
    const port = portPart.startsWith(':') ? Number(portPart.slice(1)) : defaultPort;
    return Number.isInteger(port) && port > 0 && port <= 65535 ? { host, port } : null;
  }
  const lastColon = raw.lastIndexOf(':');
  if (lastColon === -1) {
    return { host: raw, port: defaultPort };
  }
  const host = raw.slice(0, lastColon);
  const port = Number(raw.slice(lastColon + 1));
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host, port };
}

function checkBridgeAuth(reqHeaders, expectedUser, expectedPass) {
  const header = reqHeaders['proxy-authorization'];
  if (!header || !header.startsWith('Basic ')) return false;
  try {
    const decoded = Buffer.from(header.slice(6).trim(), 'base64').toString('utf8');
    const sep = decoded.indexOf(':');
    if (sep === -1) return false;
    const user = decoded.slice(0, sep);
    const pass = decoded.slice(sep + 1);
    return user === expectedUser && pass === expectedPass;
  } catch {
    return false;
  }
}

export class TorSocksBridge {
  /**
   * @param {{
   *   socksHost?: string,
   *   socksPort: number,
   *   socksCredentials: { username: string, password: string },
   *   timeoutMs?: number
   * }} options
   */
  constructor({ socksHost = '127.0.0.1', socksPort, socksCredentials, timeoutMs = 15000 }) {
    this._socksHost = socksHost;
    this._socksPort = socksPort;
    this._socksCredentials = socksCredentials;
    this._timeoutMs = timeoutMs;
    this._bridgeUser = `akb_${crypto.randomBytes(6).toString('hex')}`;
    this._bridgePass = crypto.randomBytes(12).toString('hex');
    this._server = null;
    this._port = null;
    this._sockets = new Set();
  }

  getProxyOptions() {
    if (!this._port) return null;
    return {
      server: `http://127.0.0.1:${this._port}`,
      username: this._bridgeUser,
      password: this._bridgePass,
      bypass: '',
    };
  }

  updateCredentials(nextCredentials) {
    this._socksCredentials = nextCredentials;
  }

  async start() {
    if (this._server && this._port) {
      return this.getProxyOptions();
    }

    const server = http.createServer(async (req, res) => {
      if (!checkBridgeAuth(req.headers, this._bridgeUser, this._bridgePass)) {
        res.writeHead(407, { 'Proxy-Authenticate': 'Basic realm="AK-Tor-Bridge"' });
        res.end();
        return;
      }

      let target;
      try {
        target = new URL(req.url);
      } catch {
        res.writeHead(400);
        res.end('Invalid proxy URL');
        return;
      }

      const targetHost = target.hostname;
      const targetPort = target.port ? Number(target.port) : target.protocol === 'https:' ? 443 : 80;

      try {
        const upstream = await openSocks5Tunnel({
          proxyHost: this._socksHost,
          proxyPort: this._socksPort,
          credentials: this._socksCredentials,
          targetHost,
          targetPort,
          timeoutMs: this._timeoutMs,
        });
        this._sockets.add(upstream);
        upstream.once('close', () => this._sockets.delete(upstream));

        const cleanHeaders = { ...req.headers };
        delete cleanHeaders['proxy-authorization'];
        delete cleanHeaders['proxy-connection'];
        cleanHeaders.host = target.host;
        cleanHeaders.connection = 'close';

        const proxyReq = http.request(
          {
            agent: false,
            hostname: target.hostname,
            port: targetPort,
            method: req.method,
            path: `${target.pathname || '/'}${target.search || ''}`,
            headers: cleanHeaders,
            createConnection: () => upstream,
          },
          (proxyRes) => {
            res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
            proxyRes.pipe(res);
          }
        );

        proxyReq.on('error', () => {
          if (!res.headersSent) {
            res.writeHead(502);
            res.end('Upstream Tor SOCKS5 failure');
          } else {
            res.destroy();
          }
        });
        req.pipe(proxyReq);
      } catch {
        if (!res.headersSent) {
          res.writeHead(502);
          res.end('Upstream Tor SOCKS5 failure');
        }
      }
    });

    server.on('connect', async (req, clientSocket, head) => {
      this._sockets.add(clientSocket);
      clientSocket.once('close', () => this._sockets.delete(clientSocket));

      if (!checkBridgeAuth(req.headers, this._bridgeUser, this._bridgePass)) {
        clientSocket.write(
          'HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="AK-Tor-Bridge"\r\nConnection: close\r\n\r\n'
        );
        clientSocket.destroy();
        return;
      }

      const target = parseHostPort(req.url, 443);
      if (!target) {
        clientSocket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
        clientSocket.destroy();
        return;
      }

      try {
        const upstream = await openSocks5Tunnel({
          proxyHost: this._socksHost,
          proxyPort: this._socksPort,
          credentials: this._socksCredentials,
          targetHost: target.host,
          targetPort: target.port,
          timeoutMs: this._timeoutMs,
        });
        this._sockets.add(upstream);
        upstream.once('close', () => this._sockets.delete(upstream));

        clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head && head.length > 0) {
          upstream.write(head);
        }
        upstream.pipe(clientSocket);
        clientSocket.pipe(upstream);

        const cleanup = () => {
          upstream.destroy();
          clientSocket.destroy();
        };
        upstream.once('error', cleanup);
        clientSocket.once('error', cleanup);
      } catch {
        if (!clientSocket.destroyed) {
          clientSocket.write('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
          clientSocket.destroy();
        }
      }
    });

    server.on('connection', (sock) => {
      this._sockets.add(sock);
      sock.once('close', () => this._sockets.delete(sock));
    });

    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        server.removeListener('error', reject);
        resolve();
      });
    });

    this._server = server;
    this._port = server.address().port;
    return this.getProxyOptions();
  }

  async close() {
    for (const sock of this._sockets) {
      try {
        sock.destroy();
      } catch {
        // Ignore socket teardown errors.
      }
    }
    this._sockets.clear();

    const server = this._server;
    this._server = null;
    this._port = null;
    if (!server) return;

    await new Promise((resolve) => {
      server.closeAllConnections?.();
      server.close(() => resolve());
    });
  }
}
