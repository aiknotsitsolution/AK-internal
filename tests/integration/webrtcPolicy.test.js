import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import dgram from 'node:dgram';
import os from 'node:os';
import path from 'node:path';
import { LocalPlaywrightWorker } from '../../src/core/browser-manager/localPlaywrightWorker.js';
import { terminateProcessTree } from '../../src/main/platform/processControl.js';
import { WEBRTC_POLICIES } from '../../src/core/privacy-manager/privacyPolicy.js';

function startStunServer() {
  const socket = dgram.createSocket('udp4');
  const stats = { requests: 0 };
  socket.on('message', (msg, rinfo) => {
    if (msg.length < 20 || msg.readUInt16BE(0) !== 0x0001) return;
    if (msg.readUInt32BE(4) !== 0x2112a442) return;
    stats.requests += 1;
    const txid = msg.subarray(8, 20);
    const attr = Buffer.alloc(12);
    attr.writeUInt16BE(0x0020, 0);
    attr.writeUInt16BE(8, 2);
    attr.writeUInt8(0, 4);
    attr.writeUInt8(1, 5);
    attr.writeUInt16BE(rinfo.port ^ 0x2112, 6);
    const ip = rinfo.address.split('.').map(Number);
    const cookie = [0x21, 0x12, 0xa4, 0x42];
    for (let i = 0; i < 4; i += 1) attr.writeUInt8(ip[i] ^ cookie[i], 8 + i);
    const header = Buffer.alloc(20);
    header.writeUInt16BE(0x0101, 0);
    header.writeUInt16BE(12, 2);
    header.writeUInt32BE(0x2112a442, 4);
    txid.copy(header, 8);
    socket.send(Buffer.concat([header, attr]), rinfo.port, rinfo.address);
  });
  return new Promise((resolve) => {
    socket.bind(0, '127.0.0.1', () =>
      resolve({
        port: socket.address().port,
        stats,
        close: () => new Promise((done) => socket.close(done)),
      })
    );
  });
}

function startPageServer(stunPort) {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(`<html><body><script>
      window.__ice = []; window.__done = false; window.__err = null;
      (async () => {
        const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:${stunPort}' }] });
        pc.onicecandidate = (e) => {
          if (e.candidate) window.__ice.push({ type: e.candidate.type, protocol: e.candidate.protocol });
          else window.__done = true;
        };
        pc.createDataChannel('t');
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        setTimeout(() => { window.__done = true; pc.close(); }, 3000);
      })().catch((e) => { window.__err = String(e); window.__done = true; });
    </script></body></html>`);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () =>
      resolve({
        url: `http://127.0.0.1:${server.address().port}/`,
        close: () =>
          new Promise((done) => {
            server.closeAllConnections?.();
            server.close(() => done());
          }),
      })
    );
  });
}

async function collect(page, url) {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 });
  await page.waitForFunction(() => globalThis.__done === true, { timeout: 8000 }).catch(() => {});
  return page.evaluate(() => ({ ice: globalThis.__ice, error: globalThis.__err }));
}

describe('WebRTC policy regression (real bundled Chromium)', () => {
  let tempRoot;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-webrtc-reg-'));
  });

  afterEach(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  async function probePair({ headless }) {
    const stun = await startStunServer();
    const site = await startPageServer(stun.port);
    const workers = [];
    const prefix = headless ? 'headless' : 'headed';

    try {
      const restricted = new LocalPlaywrightWorker({ terminateProcessTree });
      workers.push(restricted);
      await restricted.launch({
        profileDir: path.join(tempRoot, `${prefix}-restricted`),
        privacyOptions: { webRtcPolicy: WEBRTC_POLICIES.DISABLE_NON_PROXIED_UDP },
        headless,
      });
      const beforeRestricted = stun.stats.requests;
      const restrictedPage =
        restricted._context.pages()[0] || (await restricted._context.newPage());
      const restrictedResult = await collect(restrictedPage, site.url);
      const restrictedRequests = stun.stats.requests - beforeRestricted;
      await restricted.close({ force: true });

      const control = new LocalPlaywrightWorker({ terminateProcessTree });
      workers.push(control);
      await control.launch({
        profileDir: path.join(tempRoot, `${prefix}-control`),
        privacyOptions: { webRtcPolicy: WEBRTC_POLICIES.DEFAULT },
        headless,
      });
      const beforeControl = stun.stats.requests;
      const controlPage = control._context.pages()[0] || (await control._context.newPage());
      const controlResult = await collect(controlPage, site.url);
      const controlRequests = stun.stats.requests - beforeControl;
      await control.close({ force: true });

      return { restrictedResult, restrictedRequests, controlResult, controlRequests };
    } finally {
      for (const worker of workers) {
        await worker.close({ force: true }).catch(() => {});
      }
      await site.close();
      await stun.close();
    }
  }

  it(
    'suppresses STUN and ICE candidates with the policy in headed mode, while the control gathers them',
    async () => {
      const result = await probePair({ headless: false });
      expect(result.restrictedResult.ice).toHaveLength(0);
      expect(result.restrictedRequests).toBe(0);
      expect(result.controlResult.ice.length).toBeGreaterThan(0);
      expect(result.controlRequests).toBeGreaterThan(0);
    },
    90_000
  );

  it(
    'suppresses STUN and ICE candidates in headless mode via the full Chromium channel',
    async () => {
      const result = await probePair({ headless: true });
      expect(result.restrictedResult.ice).toHaveLength(0);
      expect(result.restrictedRequests).toBe(0);
      expect(result.controlResult.ice.length).toBeGreaterThan(0);
      expect(result.controlRequests).toBeGreaterThan(0);
    },
    120_000
  );
});
