// Low-level proxy & direct HTTP/HTTPS transport for main-process egress verification
// and health checks. Supports HTTP, HTTPS, SOCKS4(a), and SOCKS5 with optional auth.
// Never embeds or exposes credentials in thrown errors.

import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import { redactString } from '../../logging/redact.js';

export class ProxyTransportError extends Error {
  /**
   * @param {string} category 'auth_failed' | 'proxy_unreachable' | 'timeout' | 'endpoint_error'
   * @param {string} message
   */
  constructor(category, message) {
    super(redactString(message));
    this.name = 'ProxyTransportError';
    this.category = category;
  }
}

function defaultTargetPort(parsedUrl) {
  if (parsedUrl.port) return Number(parsedUrl.port);
  return parsedUrl.protocol === 'https:' ? 443 : 80;
}

function defaultProxyPort(parsedProxy) {
  if (parsedProxy.port) return Number(parsedProxy.port);
  if (parsedProxy.protocol === 'https:') return 443;
  if (parsedProxy.protocol === 'socks4:' || parsedProxy.protocol === 'socks5:') return 1080;
  return 8080;
}

function readExactBytes(socket, count, timeoutMs) {
  return new Promise((resolve, reject) => {
    let buffer = Buffer.alloc(0);
    let settled = false;

    socket.pause();

    const cleanup = () => {
      socket.removeListener('readable', tryRead);
      socket.removeListener('error', onError);
      socket.removeListener('close', onClose);
      clearTimeout(timer);
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const timer = setTimeout(() => {
      fail(new ProxyTransportError('timeout', 'Timed out waiting for proxy handshake response.'));
    }, timeoutMs);

    const tryRead = () => {
      if (settled) return;
      while (buffer.length < count) {
        const chunk = socket.read(count - buffer.length) || socket.read();
        if (!chunk) break;
        buffer = Buffer.concat([buffer, chunk]);
      }
      if (buffer.length >= count) {
        settled = true;
        cleanup();
        const result = buffer.subarray(0, count);
        const remainder = buffer.subarray(count);
        if (remainder.length > 0) {
          socket.unshift(remainder);
        }
        resolve(result);
      }
    };

    const onError = (err) =>
      fail(
        new ProxyTransportError(
          'proxy_unreachable',
          `Proxy socket error: ${String((err && err.message) || err)}`
        )
      );

    const onClose = () =>
      fail(new ProxyTransportError('proxy_unreachable', 'Proxy closed connection during handshake.'));

    socket.on('readable', tryRead);
    socket.once('error', onError);
    socket.once('close', onClose);
    tryRead();
  });
}

function connectRawSocket({ host, port, useTls, timeoutMs }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const socket = useTls
      ? tls.connect({ host, port, servername: host })
      : net.connect({ host, port });

    const onConnect = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.removeListener('error', onError);
      resolve(socket);
    };

    const onError = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      reject(
        new ProxyTransportError(
          'proxy_unreachable',
          `Could not reach proxy ${host}:${port} (${err?.code || err?.message || 'error'}).`
        )
      );
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(new ProxyTransportError('timeout', `Timed out connecting to proxy ${host}:${port}.`));
    }, timeoutMs);

    socket.once(useTls ? 'secureConnect' : 'connect', onConnect);
    socket.once('error', onError);
  });
}

async function openHttpConnectTunnel({ proxyHost, proxyPort, useTls, authHeader, targetHost, targetPort, timeoutMs }) {
  const socket = await connectRawSocket({ host: proxyHost, port: proxyPort, useTls, timeoutMs });

  const lines = [
    `CONNECT ${targetHost}:${targetPort} HTTP/1.1`,
    `Host: ${targetHost}:${targetPort}`,
    'Proxy-Connection: Keep-Alive',
  ];
  if (authHeader) {
    lines.push(`Proxy-Authorization: ${authHeader}`);
  }
  lines.push('', '');

  return new Promise((resolve, reject) => {
    let settled = false;
    let rawHeaders = '';

    const cleanup = () => {
      socket.removeListener('data', onData);
      socket.removeListener('error', onError);
      socket.removeListener('close', onClose);
      clearTimeout(timer);
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      socket.destroy();
      reject(err);
    };

    const timer = setTimeout(() => {
      fail(new ProxyTransportError('timeout', 'Timed out waiting for HTTP CONNECT tunnel response.'));
    }, timeoutMs);

    const onData = (chunk) => {
      rawHeaders += chunk.toString('latin1');
      const idx = rawHeaders.indexOf('\r\n\r\n');
      if (idx === -1) {
        if (rawHeaders.length > 16384) {
          fail(new ProxyTransportError('proxy_unreachable', 'Proxy CONNECT header too large.'));
        }
        return;
      }

      settled = true;
      cleanup();

      const headerBlock = rawHeaders.slice(0, idx);
      const statusLine = headerBlock.split('\r\n')[0] || '';
      const codeMatch = statusLine.match(/^HTTP\/\d\.\d\s+(\d{3})/);
      const statusCode = codeMatch ? Number(codeMatch[1]) : 0;

      if (statusCode === 407) {
        socket.destroy();
        reject(new ProxyTransportError('auth_failed', 'Proxy rejected authentication (HTTP 407).'));
        return;
      }
      if (statusCode < 200 || statusCode >= 300) {
        socket.destroy();
        reject(
          new ProxyTransportError(
            'proxy_unreachable',
            `Proxy CONNECT tunnel failed with status ${statusCode || 'unknown'}.`
          )
        );
        return;
      }

      const leftoverBytes = Buffer.byteLength(rawHeaders.slice(idx + 4), 'latin1');
      if (leftoverBytes > 0) {
        socket.unshift(chunk.subarray(chunk.length - leftoverBytes));
      }
      resolve(socket);
    };

    const onError = (err) =>
      fail(
        new ProxyTransportError(
          'proxy_unreachable',
          `Proxy tunnel error: ${String((err && err.message) || err)}`
        )
      );
    const onClose = () =>
      fail(new ProxyTransportError('proxy_unreachable', 'Proxy closed tunnel unexpectedly.'));

    socket.on('data', onData);
    socket.once('error', onError);
    socket.once('close', onClose);
    socket.write(lines.join('\r\n'));
  });
}

export async function openSocks5Tunnel({ proxyHost, proxyPort, credentials, targetHost, targetPort, timeoutMs }) {
  const socket = await connectRawSocket({
    host: proxyHost,
    port: proxyPort,
    useTls: false,
    timeoutMs,
  });

  try {
    const hasAuth = Boolean(credentials && (credentials.username || credentials.password));
    const greeting = hasAuth ? Buffer.from([0x05, 0x02, 0x00, 0x02]) : Buffer.from([0x05, 0x01, 0x00]);
    socket.write(greeting);

    const methodReply = await readExactBytes(socket, 2, timeoutMs);
    if (methodReply[0] !== 0x05 || methodReply[1] === 0xff) {
      throw new ProxyTransportError('proxy_unreachable', 'SOCKS5 proxy rejected authentication methods.');
    }

    if (methodReply[1] === 0x02) {
      if (!hasAuth) {
        throw new ProxyTransportError('auth_failed', 'SOCKS5 proxy requires authentication credentials.');
      }
      const userBuf = Buffer.from(credentials.username || '', 'utf8');
      const passBuf = Buffer.from(credentials.password || '', 'utf8');
      if (userBuf.length > 255 || passBuf.length > 255) {
        throw new ProxyTransportError('auth_failed', 'SOCKS5 credential length exceeds protocol limit.');
      }
      const authPacket = Buffer.concat([
        Buffer.from([0x01, userBuf.length]),
        userBuf,
        Buffer.from([passBuf.length]),
        passBuf,
      ]);
      socket.write(authPacket);
      const authReply = await readExactBytes(socket, 2, timeoutMs);
      if (authReply[1] !== 0x00) {
        throw new ProxyTransportError('auth_failed', 'SOCKS5 proxy authentication failed.');
      }
    }

    const hostBuf = Buffer.from(targetHost, 'utf8');
    const portBuf = Buffer.alloc(2);
    portBuf.writeUInt16BE(targetPort, 0);
    const reqPacket = Buffer.concat([
      Buffer.from([0x05, 0x01, 0x00, 0x03, hostBuf.length]),
      hostBuf,
      portBuf,
    ]);
    socket.write(reqPacket);

    const head = await readExactBytes(socket, 4, timeoutMs);
    if (head[1] !== 0x00) {
      throw new ProxyTransportError(
        'proxy_unreachable',
        `SOCKS5 CONNECT failed with reply code ${head[1]}.`
      );
    }

    const atyp = head[3];
    if (atyp === 0x01) {
      await readExactBytes(socket, 6, timeoutMs);
    } else if (atyp === 0x04) {
      await readExactBytes(socket, 18, timeoutMs);
    } else if (atyp === 0x03) {
      const lenBuf = await readExactBytes(socket, 1, timeoutMs);
      await readExactBytes(socket, lenBuf[0] + 2, timeoutMs);
    }

    return socket;
  } catch (err) {
    socket.destroy();
    throw err;
  }
}

async function openSocks4Tunnel({ proxyHost, proxyPort, targetHost, targetPort, timeoutMs }) {
  const socket = await connectRawSocket({
    host: proxyHost,
    port: proxyPort,
    useTls: false,
    timeoutMs,
  });

  try {
    const portBuf = Buffer.alloc(2);
    portBuf.writeUInt16BE(targetPort, 0);
    const hostBuf = Buffer.from(targetHost, 'utf8');
    // SOCKS4a: DSTIP = 0.0.0.1 so proxy resolves hostname remotely.
    const packet = Buffer.concat([
      Buffer.from([0x04, 0x01]),
      portBuf,
      Buffer.from([0x00, 0x00, 0x00, 0x01, 0x00]),
      hostBuf,
      Buffer.from([0x00]),
    ]);
    socket.write(packet);
    const reply = await readExactBytes(socket, 8, timeoutMs);
    if (reply[1] !== 0x5a) {
      throw new ProxyTransportError(
        'proxy_unreachable',
        `SOCKS4a CONNECT rejected with status ${reply[1]}.`
      );
    }
    return socket;
  } catch (err) {
    socket.destroy();
    throw err;
  }
}

function sendHttpOverSocket(socket, targetUrl, timeoutMs) {
  const isHttps = targetUrl.protocol === 'https:';
  const targetHost = targetUrl.hostname;
  const targetPort = defaultTargetPort(targetUrl);
  const client = isHttps ? https : http;

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) {
        socket.destroy();
        reject(err);
      } else {
        resolve(val);
      }
    };

    const timer = setTimeout(() => {
      finish(new ProxyTransportError('timeout', 'Timed out waiting for egress check response.'));
    }, timeoutMs);

    const conn = isHttps
      ? tls.connect({ socket, servername: targetHost })
      : socket;

    const req = client.request(
      {
        agent: false,
        hostname: targetHost,
        port: targetPort,
        path: `${targetUrl.pathname || '/'}${targetUrl.search || ''}`,
        method: 'GET',
        headers: {
          Host: targetUrl.host,
          Accept: 'application/json, text/plain',
          Connection: 'close',
          'User-Agent': 'AK-Internal-EgressVerifier/1.0',
        },
        createConnection: () => conn,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf8');
          socket.destroy();
          finish(null, { statusCode: res.statusCode || 0, body });
        });
      }
    );

    req.on('error', (err) => {
      finish(
        new ProxyTransportError(
          'endpoint_error',
          `Egress endpoint request failed: ${String((err && err.message) || err)}`
        )
      );
    });
    req.end();
  });
}

function sendPlainHttpViaHttpProxy({
  proxyHost,
  proxyPort,
  useTls,
  authHeader,
  targetUrl,
  timeoutMs,
}) {
  const client = useTls ? https : http;
  const headers = {
    Host: targetUrl.host,
    Accept: 'application/json, text/plain',
    Connection: 'close',
    'User-Agent': 'AK-Internal-EgressVerifier/1.0',
  };
  if (authHeader) {
    headers['Proxy-Authorization'] = authHeader;
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const req = client.request(
      {
        hostname: proxyHost,
        port: proxyPort,
        path: targetUrl.toString(),
        method: 'GET',
        headers,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          if (settled) return;
          settled = true;
          const body = Buffer.concat(chunks).toString('utf8');
          if (res.statusCode === 407) {
            reject(
              new ProxyTransportError('auth_failed', 'Proxy rejected authentication (HTTP 407).')
            );
            return;
          }
          resolve({ statusCode: res.statusCode || 0, body });
        });
      }
    );

    req.on('timeout', () => {
      if (settled) return;
      settled = true;
      req.destroy();
      reject(new ProxyTransportError('timeout', 'Timed out waiting for proxy HTTP response.'));
    });

    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(
        new ProxyTransportError(
          'proxy_unreachable',
          `Proxy request error: ${String((err && err.message) || err)}`
        )
      );
    });

    req.end();
  });
}

/**
 * Execute an HTTP/HTTPS GET through the specified proxy endpoint.
 */
export async function fetchViaProxy({ proxy, credentials = null, targetUrl, timeoutMs = 8000 }) {
  const parsedProxy = new URL(proxy.server);
  const parsedTarget = new URL(targetUrl);
  const proxyHost = parsedProxy.hostname;
  const proxyPort = defaultProxyPort(parsedProxy);

  const authHeader =
    credentials && (credentials.username || credentials.password)
      ? `Basic ${Buffer.from(`${credentials.username || ''}:${credentials.password || ''}`).toString('base64')}`
      : null;

  if (parsedProxy.protocol === 'http:' || parsedProxy.protocol === 'https:') {
    const useTls = parsedProxy.protocol === 'https:';
    if (parsedTarget.protocol === 'http:') {
      return sendPlainHttpViaHttpProxy({
        proxyHost,
        proxyPort,
        useTls,
        authHeader,
        targetUrl: parsedTarget,
        timeoutMs,
      });
    }
    const tunnelSocket = await openHttpConnectTunnel({
      proxyHost,
      proxyPort,
      useTls,
      authHeader,
      targetHost: parsedTarget.hostname,
      targetPort: defaultTargetPort(parsedTarget),
      timeoutMs,
    });
    return sendHttpOverSocket(tunnelSocket, parsedTarget, timeoutMs);
  }

  if (parsedProxy.protocol === 'socks5:') {
    const tunnelSocket = await openSocks5Tunnel({
      proxyHost,
      proxyPort,
      credentials,
      targetHost: parsedTarget.hostname,
      targetPort: defaultTargetPort(parsedTarget),
      timeoutMs,
    });
    return sendHttpOverSocket(tunnelSocket, parsedTarget, timeoutMs);
  }

  if (parsedProxy.protocol === 'socks4:') {
    const tunnelSocket = await openSocks4Tunnel({
      proxyHost,
      proxyPort,
      targetHost: parsedTarget.hostname,
      targetPort: defaultTargetPort(parsedTarget),
      timeoutMs,
    });
    return sendHttpOverSocket(tunnelSocket, parsedTarget, timeoutMs);
  }

  throw new ProxyTransportError('proxy_unreachable', `Unsupported proxy protocol ${parsedProxy.protocol}`);
}

/**
 * Execute a direct HTTP/HTTPS GET (used only for explicit direct baseline checks).
 */
export function fetchDirect({ targetUrl, timeoutMs = 8000 }) {
  const parsedTarget = new URL(targetUrl);
  const client = parsedTarget.protocol === 'https:' ? https : http;

  return new Promise((resolve, reject) => {
    let settled = false;
    const req = client.request(
      parsedTarget,
      {
        method: 'GET',
        timeout: timeoutMs,
        headers: {
          Accept: 'application/json, text/plain',
          Connection: 'close',
          'User-Agent': 'AK-Internal-EgressVerifier/1.0',
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          if (settled) return;
          settled = true;
          resolve({
            statusCode: res.statusCode || 0,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );

    req.on('timeout', () => {
      if (settled) return;
      settled = true;
      req.destroy();
      reject(new ProxyTransportError('timeout', 'Direct egress check timed out.'));
    });

    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(
        new ProxyTransportError(
          'endpoint_error',
          `Direct request failed: ${String((err && err.message) || err)}`
        )
      );
    });

    req.end();
  });
}
