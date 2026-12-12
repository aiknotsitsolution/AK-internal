// Real Electron E2E harness for the AK Internal Embedded Browser.
// Runs in the Electron main process and drives the production modules.
// Writes embedded-e2e-results.json. No product source is modified.
import { app, BrowserWindow } from 'electron';
import http from 'node:http';
import net from 'node:net';
import dgram from 'node:dgram';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../../..');
const load = (rel) => import(pathToFileURL(path.join(REPO, rel)).href);

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-embedded-e2e-'));
const RESULTS_DIR = path.join(os.tmpdir(), 'ak-embedded-e2e');
fs.mkdirSync(RESULTS_DIR, { recursive: true });
const RESULT_FILE = path.join(tempRoot, 'embedded-e2e-results.json');
const FIXED_RESULT = path.join(RESULTS_DIR, 'results.json');
app.setPath('userData', path.join(tempRoot, 'userData'));

const results = [];
function record(id, objective, procedure, expected, actual, status, evidence, issue = '') {
  results.push({ id, objective, procedure, expected, actual, status, evidence, issue, kind: 'Real Electron runtime' });
  console.log(`${status} ${id}`);
}
const save = () => {
  const data = JSON.stringify({ tempRoot, results }, null, 2);
  fs.writeFileSync(RESULT_FILE, data);
  fs.writeFileSync(FIXED_RESULT, data);
};

const hardTimeout = setTimeout(() => {
  record('HARNESS', 'Harness timeout', 'Run all tests', 'Finish within 240 s', 'Timed out', 'BLOCKED', 'Hard timeout', 'Investigate the hanging step');
  save();
  app.exit(2);
}, 240_000);
hardTimeout.unref?.();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (err) { return Boolean(err && err.code === 'EPERM'); }
};

function startSite() {
  const requests = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const match = (req.headers.cookie || '').match(/account=([^;]+)/);
    requests.push({ path: url.pathname, proxy: req.headers['x-test-proxy'] || null, account: match ? match[1] : null });

    if (url.pathname === '/login') {
      const user = url.searchParams.get('user') || 'anon';
      res.writeHead(200, { 'Set-Cookie': `account=${user}; Path=/; HttpOnly`, 'Content-Type': 'text/html' });
      res.end(`<html><body><h1 id="account">${user}</h1></body></html>`);
      return;
    }
    if (url.pathname === '/whoami') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ account: match ? match[1] : null, proxy: req.headers['x-test-proxy'] || null }));
      return;
    }
    if (url.pathname === '/proxy-echo') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ proxy: req.headers['x-test-proxy'] || null }));
      return;
    }
    if (url.pathname === '/download') {
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': 'attachment; filename="e2e-download.txt"',
      });
      res.end('e2e download payload');
      return;
    }
    if (url.pathname === '/form') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`<html><head><title>form</title></head><body>
        <input id="q" />
        <button id="go" onclick="document.getElementById('out').textContent = 'RESULT:' + document.getElementById('q').value.toUpperCase()">Go</button>
        <div id="out">idle</div>
      </body></html>`);
      return;
    }
    if (url.pathname === '/webrtc') {
      const stunPort = url.searchParams.get('stun');
      const stunHost = url.searchParams.get('host');
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`<html><body><script>
        window.__ice = []; window.__iceDone = false; window.__iceError = null;
        (async () => {
          const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:${stunHost}:${stunPort}' }] });
          pc.onicecandidate = (e) => {
            if (e.candidate) window.__ice.push({ type: e.candidate.type, protocol: e.candidate.protocol, address: e.candidate.address });
            else window.__iceDone = true;
          };
          pc.createDataChannel('t');
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          setTimeout(() => { window.__iceDone = true; pc.close(); }, 3000);
        })().catch((e) => { window.__iceError = String(e); window.__iceDone = true; });
      </script></body></html>`);
      return;
    }
    const title = url.pathname.replace('/', '') || 'home';
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(`<html><head><title>${title}</title></head><body><h1 id="page">${title}</h1></body></html>`);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        port: server.address().port,
        url: `http://127.0.0.1:${server.address().port}`,
        requests,
        close: () => new Promise((done) => { server.closeAllConnections?.(); server.close(() => done()); }),
      });
    });
  });
}

function startProxy(label, { requireAuth = false } = {}) {
  const expectedAuth = `Basic ${Buffer.from('e2euser:e2e-proxy-secret-123').toString('base64')}`;
  const requests = [];
  const server = http.createServer((req, res) => {
    const authOk = !requireAuth || (req.headers['proxy-authorization'] || '') === expectedAuth;
    requests.push({ url: req.url, authOk });
    if (!authOk) {
      res.writeHead(407, { 'Proxy-Authenticate': 'Basic realm="AK-Test-Proxy"' });
      res.end();
      return;
    }
    let target;
    try { target = new URL(req.url); } catch { res.writeHead(400); res.end(); return; }
    const headers = { ...req.headers };
    delete headers['proxy-connection'];
    delete headers['proxy-authorization'];
    headers.host = target.host;
    headers['x-test-proxy'] = label;
    const upstream = http.request(
      { hostname: target.hostname, port: target.port || 80, path: `${target.pathname}${target.search}`, method: req.method, headers },
      (up) => { res.writeHead(up.statusCode || 502, up.headers); up.pipe(res); }
    );
    upstream.on('error', () => { if (!res.headersSent) { res.writeHead(502); res.end(); } else { res.destroy(); } });
    req.pipe(upstream);
  });
  server.on('connect', (req, clientSocket, head) => {
    const authOk = !requireAuth || (req.headers['proxy-authorization'] || '') === expectedAuth;
    requests.push({ url: `CONNECT ${req.url}`, authOk });
    if (!authOk) {
      clientSocket.write('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="AK-Test-Proxy"\r\n\r\n');
      clientSocket.destroy();
      return;
    }
    const [host, portPart] = req.url.split(':');
    const upstream = net.connect(Number(portPart) || 443, host, () => {
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head?.length) upstream.write(head);
      upstream.pipe(clientSocket);
      clientSocket.pipe(upstream);
    });
    upstream.on('error', () => clientSocket.destroy());
    clientSocket.on('error', () => upstream.destroy());
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        label,
        port: server.address().port,
        requests,
        close: () => new Promise((done) => { server.closeAllConnections?.(); server.close(() => done()); }),
      });
    });
  });
}

function startStun() {
  const socket = dgram.createSocket('udp4');
  const stats = { requests: 0 };
  socket.on('message', (msg, rinfo) => {
    if (msg.length < 20 || msg.readUInt16BE(0) !== 0x0001) return;
    if (msg.readUInt32BE(4) !== 0x2112a442) return;
    stats.requests += 1;
    const txid = msg.subarray(8, 20);
    const attr = Buffer.alloc(12);
    attr.writeUInt16BE(0x0020, 0); attr.writeUInt16BE(8, 2); attr.writeUInt8(0, 4); attr.writeUInt8(1, 5);
    attr.writeUInt16BE(rinfo.port ^ 0x2112, 6);
    const ip = rinfo.address.split('.').map(Number);
    const cookie = [0x21, 0x12, 0xa4, 0x42];
    for (let i = 0; i < 4; i += 1) attr.writeUInt8(ip[i] ^ cookie[i], 8 + i);
    const header = Buffer.alloc(20);
    header.writeUInt16BE(0x0101, 0); header.writeUInt16BE(12, 2); header.writeUInt32BE(0x2112a442, 4); txid.copy(header, 8);
    socket.send(Buffer.concat([header, attr]), rinfo.port, rinfo.address);
  });
  return new Promise((resolve) => {
    socket.bind(0, '0.0.0.0', () => resolve({ port: socket.address().port, stats, close: () => new Promise((r) => socket.close(r)) }));
  });
}

function lanIp() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const item of list || []) if (item.family === 'IPv4' && !item.internal) return item.address;
  }
  return '127.0.0.1';
}

app.whenReady().then(async () => {
  const { SessionManager } = await load('src/core/session-manager/sessionManager.js');
  const { LocalPlaywrightWorker } = await load('src/core/browser-manager/localPlaywrightWorker.js');
  const { EmbeddedWebContentsWorker } = await load('src/main/browser/embeddedWebContentsWorker.js');
  const { ProxyManager } = await load('src/core/proxy-manager/proxyManager.js');
  const { PrivacyManager } = await load('src/core/privacy-manager/privacyManager.js');
  const { initializeStorage } = await load('src/core/storage/index.js');
  const { terminateProcessTree } = await load('src/main/platform/processControl.js');
  const { createSecretStore } = await load('src/main/platform/secretStore.js');
  const { AccountManager } = await load('src/core/account-manager/accountManager.js');
  const { TaskManager } = await load('src/core/task-manager/taskManager.js');
  const { AutomationEngine } = await load('src/core/automation-engine/automationEngine.js');
  const { TaskQueue } = await load('src/core/task-queue/taskQueue.js');
  const { TaskScheduler } = await load('src/core/task-queue/taskScheduler.js');
  const { QueueRunner } = await load('src/core/task-queue/queueRunner.js');
  const { ResourceSampler } = await load('src/core/monitoring/resourceSampler.js');
  const { MonitoringManager } = await load('src/core/monitoring/monitoringManager.js');
  const { LogService } = await load('src/core/logging/logService.js');
  const pathsModule = await load('src/main/app/paths.js');
  const { PlaywrightAutomationAdapter } = await load('src/core/automation-engine/adapters/playwrightAdapter.js');
  const { EmbeddedAutomationAdapter } = await load('src/main/browser/embeddedAutomationAdapter.js');
  const { logger, configureLogger } = await load('src/core/logging/logger.js');

  const logsDir = path.join(tempRoot, 'logs');
  configureLogger(logsDir);

  const secretMap = new Map();
  const secretStore = {
    saveSecret: (k, v) => secretMap.set(k, v),
    loadSecret: (k) => secretMap.get(k) || null,
    deleteSecret: (k) => secretMap.delete(k),
  };

  const profilesDir = path.join(tempRoot, 'profiles');
  const embeddedProfilesDir = path.join(tempRoot, 'embedded-profiles');
  const storage = initializeStorage({ dbPath: path.join(tempRoot, 'ak-internal.db'), profilesDir });
  const proxyManager = new ProxyManager({
    proxyRepository: storage.proxies,
    proxyLibraryRepository: storage.proxyLibrary,
    secretStore,
    getSettings: () => storage.settings.getAll(),
    logger,
  });
  const privacyManager = new PrivacyManager({
    privacyRepository: storage.privacy,
    profilesDir,
    embeddedProfilesDir,
    logger,
  });

  const site = await startSite();
  const stun = await startStun();
  const stunHost = lanIp();

  const mainWindow = new BrowserWindow({
    show: true,
    width: 1000,
    height: 760,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  await mainWindow.loadURL('about:blank');

  const manager = new SessionManager({
    profilesDir,
    embeddedProfilesDir,
    sessionRepository: storage.sessions,
    settingsRepository: storage.settings,
    proxyManager,
    privacyManager,
    secretStore,
    logger,
    headless: false,
    createWorker: () =>
      new LocalPlaywrightWorker({ terminateProcessTree, logger }),
    createEmbeddedWorker: () =>
      new EmbeddedWebContentsWorker({ getMainWindow: () => mainWindow, logger }),
  });

  const exec = (wc, code) => wc.executeJavaScript(code, true);
  const wcOf = (worker) => worker._view.webContents;

  async function waitForWorkerUrl(worker, part, timeoutMs = 8000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (String(worker.getNavigationState().url || '').includes(part)) return true;
      await sleep(150);
    }
    return false;
  }

  async function waitForJs(wc, expression, timeoutMs = 8000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        if (await exec(wc, `Boolean(${expression})`)) return true;
      } catch {
        // The page may be navigating.
      }
      await sleep(150);
    }
    return false;
  }

  async function setMarker(wc, value) {
    return exec(wc, `(async () => {
      localStorage.setItem('marker', ${JSON.stringify(value)});
      await new Promise((resolve, reject) => {
        const req = indexedDB.open('ak-e2e', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('kv');
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('kv', 'readwrite');
          tx.objectStore('kv').put(${JSON.stringify(value)}, 'marker');
          tx.oncomplete = () => { db.close(); resolve(); };
          tx.onerror = () => reject(tx.error);
        };
        req.onerror = () => reject(req.error);
      });
      return 'ok';
    })()`);
  }

  async function readMarker(wc) {
    return exec(wc, `(async () => {
      const local = localStorage.getItem('marker');
      const idb = await new Promise((resolve) => {
        const req = indexedDB.open('ak-e2e', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('kv');
        req.onsuccess = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('kv')) { db.close(); resolve(null); return; }
          const get = db.transaction('kv').objectStore('kv').get('marker');
          get.onsuccess = () => { db.close(); resolve(get.result ?? null); };
          get.onerror = () => { db.close(); resolve(null); };
        };
        req.onerror = () => resolve(null);
      });
      return { local, idb };
    })()`);
  }

  async function ice(wc) {
    await wc.loadURL(`${site.url}/webrtc?stun=${stun.port}&host=${stunHost}`);
    await waitForJs(wc, 'window.__iceDone === true', 9000);
    return exec(wc, '({ ice: window.__ice, error: window.__iceError })');
  }

  let authProxy = null;
  let bulkProxy = null;
  try {
    // ---------- E2E-01: two embedded sessions ----------
    const sA = manager.createSession({ name: 'Embedded A', startUrl: `${site.url}/` });
    const sB = manager.createSession({ name: 'Embedded B', startUrl: `${site.url}/` });
    privacyManager.configurePrivacy(sB.id, { webRtcPolicy: 'default' });

    const a = await manager.startEmbeddedSession(sA.id, { bounds: { x: 0, y: 0, width: 800, height: 600 }, confirmDirect: true });
    const b = await manager.startEmbeddedSession(sB.id, { bounds: { x: 0, y: 0, width: 800, height: 600 }, confirmDirect: true });
    const wA = manager._activeWorkers.get(sA.id);
    const wB = manager._activeWorkers.get(sB.id);

    record('E2E-01', 'Start an embedded browser session', 'startEmbeddedSession()', 'Two running embedded sessions with distinct profiles',
      { statuses: [a.status, b.status], modes: [a.runtimeMode, b.runtimeMode], profileIds: [sA.profileId, sB.profileId], pids: [a.pid, b.pid] },
      a.status === 'running' && b.status === 'running' && a.runtimeMode === 'embedded' && sA.profileId !== sB.profileId ? 'PASS' : 'FAIL',
      'SessionManager state');

    // ---------- E2E-02 / E2E-03: security preferences ----------
    const prefs = wcOf(wA).getLastWebPreferences();
    record('E2E-02', 'Verify embedded web preferences', 'webContents.getLastWebPreferences()', 'sandbox, contextIsolation and webSecurity on; nodeIntegration off; no preload',
      { sandbox: prefs.sandbox, contextIsolation: prefs.contextIsolation, nodeIntegration: prefs.nodeIntegration, webSecurity: prefs.webSecurity, preload: prefs.preload || null, separateSession: wcOf(wA).session === wA._embSession },
      prefs.sandbox === true && prefs.contextIsolation === true && prefs.nodeIntegration === false && prefs.webSecurity === true && !prefs.preload && wcOf(wA).session === wA._embSession ? 'PASS' : 'FAIL',
      'Live WebContents preferences');

    await wcOf(wA).loadURL(`${site.url}/page1`);
    const globals = await exec(wcOf(wA), '({ process: typeof process, require: typeof require, api: typeof window.api })');
    record('E2E-03', 'No unauthorized preload or Node exposure', 'Inspect page globals', 'process, require and window.api are undefined', globals,
      globals.process === 'undefined' && globals.require === 'undefined' && globals.api === 'undefined' ? 'PASS' : 'FAIL',
      'Page global types');

    // ---------- E2E-04: navigation ----------
    await wA.navigate(`${site.url}/page1`);
    await wA.navigate(`${site.url}/page2`);
    const afterPage2 = wA.getNavigationState();
    wA.goBack();
    await waitForWorkerUrl(wA, '/page1');
    const afterBack = wA.getNavigationState();
    wA.goForward();
    await waitForWorkerUrl(wA, '/page2');
    const afterForward = wA.getNavigationState();
    wA.reload();
    await waitForWorkerUrl(wA, '/page2');
    const afterReload = wA.getNavigationState();
    record('E2E-04', 'Navigation, Back, Forward and Reload', 'page1 -> page2 -> back -> forward -> reload', 'URL follows every action and page2 survives reload',
      { afterPage2: afterPage2.url, afterBack: afterBack.url, afterForward: afterForward.url, afterReload: afterReload.url, canGoBack: afterReload.canGoBack, canGoForward: afterReload.canGoForward },
      afterPage2.url.includes('/page2') && afterBack.url.includes('/page1') && afterForward.url.includes('/page2') && afterReload.url.includes('/page2') ? 'PASS' : 'FAIL',
      'Live navigation state');

    // ---------- E2E-05: storage isolation ----------
    await wcOf(wA).loadURL(`${site.url}/login?user=alice`);
    await wcOf(wB).loadURL(`${site.url}/login?user=bob`);
    await setMarker(wcOf(wA), 'A');
    await setMarker(wcOf(wB), 'B');
    const markerA = await readMarker(wcOf(wA));
    const markerB = await readMarker(wcOf(wB));
    const cookieA = (await wA._embSession.cookies.get({ name: 'account' }))[0]?.value;
    const cookieB = (await wB._embSession.cookies.get({ name: 'account' }))[0]?.value;
    record('E2E-05', 'Cookies, localStorage and IndexedDB isolation between embedded sessions', 'alice/bob login, markers A/B, read back',
      'A sees alice/A/A and B sees bob/B/B', { cookieA, cookieB, markerA, markerB },
      cookieA === 'alice' && cookieB === 'bob' && markerA.local === 'A' && markerA.idb === 'A' && markerB.local === 'B' && markerB.idb === 'B' ? 'PASS' : 'FAIL',
      'Session cookie jars and page storage');

    // ---------- E2E-06: WebRTC restricted vs control ----------
    const beforeA = stun.stats.requests;
    const iceA = await ice(wcOf(wA));
    const stunA = stun.stats.requests - beforeA;
    const beforeB = stun.stats.requests;
    const iceB = await ice(wcOf(wB));
    const stunB = stun.stats.requests - beforeB;
    record('E2E-06', 'WebRTC restriction with a controlled local STUN server (embedded)', 'A disable_non_proxied_udp, B engine default',
      'A sends no STUN and gathers no candidates; B gathers candidates',
      { policyA: manager._activeWorkers.get(sA.id).getHealth().webRtcPolicy, stunA, iceA: iceA.ice, stunB, iceB: iceB.ice.map((c) => c.type) },
      stunA === 0 && iceA.ice.length === 0 && iceB.ice.length > 0 ? 'PASS' : 'FAIL',
      `STUN at ${stunHost}`);

    // ---------- E2E-07: permissions ----------
    const notif = await exec(wcOf(wA), `new Promise((r) => { Notification.requestPermission().then((v) => r('notif:' + v)); setTimeout(() => r('notif:pending'), 3000); })`);
    const geo = await exec(wcOf(wA), `new Promise((r) => { navigator.geolocation.getCurrentPosition(() => r('geo:granted'), (e) => r('geo:' + e.code), { timeout: 5500 }); setTimeout(() => r('geo:pending'), 6000); })`);
    const permState = await exec(wcOf(wA), `navigator.permissions.query({ name: 'notifications' }).then((s) => s.state).catch(() => 'unknown')`);
    const geoState = await exec(wcOf(wA), `navigator.permissions.query({ name: 'geolocation' }).then((s) => s.state).catch(() => 'unknown')`);
    record('E2E-07', 'Permission requests are denied and geolocation never grants a position', 'Notification and geolocation from the embedded page',
      'Notification denied, both permission states denied, geolocation outcome is never "granted"', { notif, geo, permState, geoState },
      notif === 'notif:denied' && permState === 'denied' && geoState === 'denied' && geo !== 'geo:granted' ? 'PASS' : 'FAIL',
      'Page-observed results. The geolocation error callback stays pending on this Electron build; the denied state and absent position are the security-relevant facts (documented limitation).');
    record('E2E-07b', 'Geolocation permission state is denied (no position granted)', 'navigator.permissions.query geolocation plus getCurrentPosition outcome',
      'State denied and no position granted', { geoState, geo },
      geoState === 'denied' && geo !== 'geo:granted' ? 'PASS' : 'FAIL', 'Permission state and callback outcome',
      'A pending callback is an engine behaviour, not a permission grant.');

    // ---------- E2E-08: popup and file navigation ----------
    await wcOf(wA).loadURL(`${site.url}/page1`);
    const popup = await exec(wcOf(wA), `(() => { const w = window.open('${site.url}/page2', '_blank'); return w === null ? 'null' : 'opened'; })()`);
    await exec(wcOf(wA), `location.href = 'file:///C:/Windows/win.ini'; 'attempted'`).catch(() => {});
    await sleep(600);
    const urlAfterFileAttempt = wcOf(wA).getURL();
    let directFileError = null;
    try { await wA.navigate('file:///C:/Windows/win.ini'); } catch (err) { directFileError = String(err.message); }
    record('E2E-08', 'Popup and unauthorized/file navigation restrictions', 'window.open, page file:// navigation, worker.navigate(file://)',
      'Popup null, URL stays http, direct navigate rejects', { popup, urlAfterFileAttempt, directFileError },
      popup === 'null' && urlAfterFileAttempt.startsWith('http') && Boolean(directFileError) ? 'PASS' : 'FAIL', 'Live page and worker');

    // ---------- E2E-09: stop one, other active ----------
    await manager.stopSession(sA.id);
    await wcOf(wB).loadURL(`${site.url}/whoami`);
    const bAfterAStop = JSON.parse(await exec(wcOf(wB), 'document.body.innerText'));
    record('E2E-09', 'Stopping one session leaves the other active', 'stop A, use B',
      'A stopped, B running as bob', { statusA: manager.getSession(sA.id).status, statusB: manager.getSession(sB.id).status, whoB: bAfterAStop },
      manager.getSession(sA.id).status === 'stopped' && manager.getSession(sB.id).status === 'running' && bAfterAStop.account === 'bob' ? 'PASS' : 'FAIL', 'Session state and page');

    // ---------- E2E-10: embedded vs external runtime ----------
    const sC = manager.createSession({ name: 'External C', startUrl: `${site.url}/login?user=carol` });
    const externalStarted = await manager.startSession(sC.id, { confirmDirect: true });
    const wC = manager._activeWorkers.get(sC.id);
    const pageC = wC._context.pages()[0] || (await wC._context.newPage());
    await pageC.goto(`${site.url}/whoami`);
    await pageC.evaluate(async () => {
      globalThis.localStorage.setItem('marker', 'C');
    });
    await wcOf(wB).loadURL(`${site.url}/whoami`);
    const bMarker = await readMarker(wcOf(wB));
    const cLocal = await pageC.evaluate(() => globalThis.localStorage.getItem('marker'));
    const cCookie = (await wC._context.cookies()).find((c) => c.name === 'account')?.value;
    const bCookie = (await wB._embSession.cookies.get({ name: 'account' }))[0]?.value;
    record('E2E-10', 'Embedded and external profiles remain separate', 'Run an external Playwright session beside an embedded one and compare storage/cookies',
      'Different profile roots and different account/storage values', { externalStatus: externalStarted.status, externalProfile: path.join(profilesDir, sC.profileId), embeddedProfile: path.join(embeddedProfilesDir, sB.profileId), bCookie, cCookie, bMarker, cLocal },
      externalStarted.status === 'running' && path.join(profilesDir, sC.profileId) !== path.join(embeddedProfilesDir, sB.profileId) && bCookie === 'bob' && cCookie === 'carol' && bMarker.local === 'B' && cLocal === 'C' ? 'PASS' : 'FAIL',
      'Two real engines in one Electron process');

    // ---------- E2E-20: external health + download policy ----------
    const healthBefore = manager.getRuntimeHealth(sC.id);
    await pageC.goto(`${site.url}/`);
    await pageC.setContent(
      `<a id="dl" href="${site.url}/download" download="e2e-download.txt">download</a>`
    );
    await pageC.click('#dl').catch(() => {});
    await sleep(1200);
    const healthAfter = manager.getRuntimeHealth(sC.id);
    record('E2E-20', 'External runtime health and download policy are reported', 'getRuntimeHealth before/after triggering a download in the real external Chromium',
      'Health has running, pid, launchedAt, WebRTC policy and download counts; the download is blocked and counted',
      { running: healthBefore?.running, pid: healthBefore?.pid, launchedAt: healthBefore?.launchedAt, webRtc: healthBefore?.webRtcPolicy, downloadsBefore: healthBefore?.downloads, downloadsAfter: healthAfter?.downloads },
      healthBefore?.running === true && Number.isInteger(healthBefore?.pid) && Boolean(healthBefore?.launchedAt) && Boolean(healthBefore?.webRtcPolicy) && healthAfter?.downloads?.blocked >= 1 && healthAfter?.downloads?.allowed === 0 ? 'PASS' : 'FAIL',
      'SessionManager.getRuntimeHealth -> LocalPlaywrightWorker.getHealth; no downloaded file is kept.');
    await manager.stopSession(sC.id);

    // ---------- E2E-11: persistence ----------
    await manager.startEmbeddedSession(sA.id, { bounds: { x: 0, y: 0, width: 800, height: 600 }, confirmDirect: true });
    const wA2 = manager._activeWorkers.get(sA.id);
    await wcOf(wA2).loadURL(`${site.url}/whoami`);
    const reopenedWho = JSON.parse(await exec(wcOf(wA2), 'document.body.innerText'));
    const reopenedMarker = await readMarker(wcOf(wA2));
    record('E2E-11', 'Embedded profile persistence after close and reopen', 'Stop A, start A, read cookie and storage',
      'alice cookie and A markers survive', { who: reopenedWho, storage: reopenedMarker },
      reopenedWho.account === 'alice' && reopenedMarker.local === 'A' && reopenedMarker.idb === 'A' ? 'PASS' : 'FAIL', 'Same persistent profile directory');

    // ---------- E2E-12: proxy before navigation + auth ----------
    await manager.stopSession(sB.id);
    authProxy = await startProxy('authA', { requireAuth: true });
    const sP = manager.createSession({
      name: 'Embedded Proxy P',
      startUrl: `${site.url}/proxy-echo`,
      proxy: { server: `http://127.0.0.1:${authProxy.port}`, username: 'e2euser', password: 'e2e-proxy-secret-123', bypass: '<-loopback>' },
      proxyPolicy: { proxyRequired: false, allowDirectFallback: true, verifyEgressOnStart: false, verifyEgressAfterRotation: false },
    });
    await manager.startEmbeddedSession(sP.id, { bounds: { x: 0, y: 0, width: 800, height: 600 }, confirmDirect: true });
    const wP = manager._activeWorkers.get(sP.id);
    const proxyPage = JSON.parse(await exec(wcOf(wP), 'document.body.innerText'));
    record('E2E-12', 'Proxy applied before navigation and authenticated', 'Start with an auth-requiring HTTP proxy; first page is /proxy-echo',
      'First request goes through the proxy and auth succeeds', { page: proxyPage, proxyRequests: authProxy.requests.slice(0, 4) },
      proxyPage.proxy === 'authA' && authProxy.requests.some((r) => r.authOk) ? 'PASS' : 'FAIL', 'Proxy log records auth result only');

    // ---------- E2E-13: credential exposure ----------
    const password = 'e2e-proxy-secret-123';
    const publicLeak = [JSON.stringify(manager.listSessions()), JSON.stringify(proxyManager.listBindings())].some((t) => t.includes(password));
    const dbLeak =
      JSON.stringify(storage.db.prepare('SELECT * FROM proxy_allocations').all()).includes(password) ||
      JSON.stringify(storage.db.prepare('SELECT * FROM sessions').all()).includes(password);
    const logText = fs.existsSync(logsDir)
      ? fs.readdirSync(logsDir).map((f) => fs.readFileSync(path.join(logsDir, f), 'utf8')).join('\n')
      : '';
    record('E2E-13', 'Proxy credentials are not exposed', 'Search public objects, SQLite rows and log files for the test password',
      'Password absent everywhere', { publicLeak, dbLeak, logLeak: logText.includes(password) },
      !publicLeak && !dbLeak && !logText.includes(password) ? 'PASS' : 'FAIL', 'String search of sanitized outputs and logs');

    // ---------- E2E-14: close releases resources ----------
    const pWc = wcOf(wP);
    const pPid = pWc.getOSProcessId();
    await manager.stopSession(sP.id);
    await sleep(800);
    record('E2E-14', 'Closing the embedded browser releases its resources', 'Stop P after launch',
      'Worker not running, view cleared, WebContents destroyed', { running: wP.getHealth().running, viewCleared: wP._view === null, wcDestroyed: pWc.isDestroyed(), rendererAlive: alive(pPid) },
      wP.getHealth().running === false && wP._view === null && pWc.isDestroyed() ? 'PASS' : 'FAIL', 'Live WebContents state',
      'Renderer PID liveness is informational; process exit is asynchronous.');

    // ---------- E2E-18: multi-tab ----------
    await wA2.navigate(`${site.url}/page1`);
    wA2.openTab(`${site.url}/page2`);
    await sleep(500);
    const twoTabState = wA2.getNavigationState();
    wA2.selectTab('tab-1');
    await sleep(250);
    const tab1State = wA2.getNavigationState();
    wA2.selectTab('tab-2');
    await sleep(250);
    const tab2State = wA2.getNavigationState();
    record('E2E-18', 'Multiple tabs with independent history in one embedded session', 'Open a second tab, navigate both, switch tabs',
      'Two tabs exist; each keeps its own URL; exactly one tab is active',
      { tabCount: twoTabState.tabs.length, tab1Url: tab1State.url, tab2Url: tab2State.url, active: tab2State.activeTabId },
      twoTabState.tabs.length === 2 && tab1State.url.includes('/page1') && tab2State.url.includes('/page2') && tab2State.tabs.filter((t) => t.isActive).length === 1 ? 'PASS' : 'FAIL',
      'Live worker navigation state');

    // ---------- E2E-19: crash isolation between tabs ----------
    wA2._view.webContents.forcefullyCrashRenderer();
    await sleep(1500);
    const afterCrash = wA2.getNavigationState();
    const crashedTab = afterCrash.tabs.find((t) => t.id === 'tab-2');
    wA2.selectTab('tab-1');
    await wA2.navigate(`${site.url}/page3`);
    const survivorUrl = wA2.getNavigationState().url;
    record('E2E-19', 'A tab renderer crash is isolated from the other tab', 'forcefullyCrashRenderer on tab-2, then navigate tab-1',
      'tab-2 is marked crashed, tab-1 still navigates and the session stays running',
      { crashed: crashedTab?.crashed, sessionStatus: manager.getSession(sA.id).status, survivorUrl },
      crashedTab?.crashed === true && manager.getSession(sA.id).status === 'running' && survivorUrl.includes('/page3') ? 'PASS' : 'FAIL',
      'Electron forcefullyCrashRenderer; live SessionManager state. Reload is the recovery path for a crashed tab.');
    wA2.closeTab('tab-2');
    record('E2E-19b', 'Closing a crashed tab leaves the session usable', 'closeTab(tab-2)',
      'One tab remains and the session is running',
      { tabs: wA2.getNavigationState().tabs.map((t) => t.id), status: manager.getSession(sA.id).status },
      wA2.getNavigationState().tabs.length === 1 && manager.getSession(sA.id).status === 'running' ? 'PASS' : 'FAIL',
      'Live worker state');

    // ---------- E2E-21: profile export/import round trip ----------
    // Uses an external Playwright session: its Chromium process exits on stop, so
    // the profile files are released. The in-process embedded Electron session
    // keeps its profile files open for the lifetime of the app (documented limit).
    const sD = manager.createSession({ name: 'Profile D', startUrl: `${site.url}/login?user=dave` });
    await manager.startSession(sD.id, { confirmDirect: true });
    const wD = manager._activeWorkers.get(sD.id);
    const pageD = wD._context.pages()[0] || (await wD._context.newPage());
    await pageD.goto(`${site.url}/login?user=dave`);
    await manager.stopSession(sD.id);

    const inspectionD = manager.inspectSessionProfile(sD.id);
    const exportRoot = path.join(tempRoot, 'profile-exports');
    fs.mkdirSync(exportRoot, { recursive: true });
    const exportedD = manager.exportSessionProfile(sD.id, exportRoot);
    const importedD = await manager.importSessionProfile(exportedD.bundleDir);

    await manager.startSession(importedD.sessionId, { confirmDirect: true });
    const wI = manager._activeWorkers.get(importedD.sessionId);
    const pageI = wI._context.pages()[0] || (await wI._context.newPage());
    await pageI.goto(`${site.url}/whoami`);
    const importedWho = JSON.parse(await pageI.textContent('body'));
    await manager.stopSession(importedD.sessionId);

    record('E2E-21', 'Profile export/import round trip restores the browser profile', 'Export a stopped external session, import it as a new session, read the account cookie',
      'Inspector reports data; the imported session is new and still logged in as dave',
      { inspectorSize: inspectionD.totalSizeBytes, files: inspectionD.totalFileCount, importedSession: importedD.sessionId, sourceSession: sD.id, importedWho },
      inspectionD.totalSizeBytes > 0 && importedD.sessionId !== sD.id && importedWho.account === 'dave' ? 'PASS' : 'FAIL',
      'Real filesystem copy of the persistent profile; proxy and secrets are intentionally not imported.');

    // ---------- E2E-22: archive before purge ----------
    const archivedD = manager.deleteSession(sD.id, { archiveProfile: true });
    const archiveManifest = JSON.parse(fs.readFileSync(path.join(archivedD.archivedDirs[0], 'manifest.json'), 'utf8'));
    record('E2E-22', 'Archive-before-purge preserves profile data', 'deleteSession with archiveProfile:true',
      'Session metadata removed, profile moved to a restorable archive bundle',
      { archived: archivedD.archivedDirs, kind: archiveManifest.kind, source: archiveManifest.source.name, sessionGone: manager.getSession(sD.id) === null },
      archivedD.archivedDirs.length === 1 && archiveManifest.kind === 'archive' && manager.getSession(sD.id) === null ? 'PASS' : 'FAIL',
      'Archive manifest plus moved data; the original profile directory no longer exists.');

    // ---------- E2E-23: accounts + OS-encrypted vault ----------
    const vaultStore = createSecretStore(path.join(tempRoot, 'secrets'), logger);
    const accountManager = new AccountManager({
      accountRepository: storage.accounts,
      secretStore: vaultStore,
      sessionLinker: {
        link: (accountId, sessionId) => manager.linkSessionToAccount(sessionId, accountId),
        unlink: (sessionId) => manager.unlinkSessionFromAccount(sessionId),
        list: (accountId) => manager.listSessionsByAccount(accountId),
        clearLinks: (accountId) => manager.clearAccountLinks(accountId),
      },
      logger,
    });
    const vaultPassword = 'e2e-vault-secret-987';
    const vaultAccount = accountManager.createAccount({ name: 'E2E Account', username: 'e2e', password: vaultPassword });
    const accountSession = manager.createSession({ name: 'Account Linked' });
    accountManager.linkSession(vaultAccount.id, accountSession.id);

    const accountsDb = JSON.stringify(storage.db.prepare('SELECT * FROM accounts').all());
    const secretsDir = path.join(tempRoot, 'secrets');
    const secretBuffers = fs.existsSync(secretsDir)
      ? fs.readdirSync(secretsDir).map((f) => fs.readFileSync(path.join(secretsDir, f)))
      : [];
    const vaultPlaintext = secretBuffers.some((buf) => buf.includes(Buffer.from(vaultPassword)));
    const exportText = JSON.stringify(accountManager.exportAccounts());
    const linkedAccountId = manager.getSession(accountSession.id).accountId;

    record('E2E-23', 'Account metadata, session link and OS-encrypted credential vault', 'Create an account with a password, link a session, inspect SQLite, the vault files and the export',
      'Password absent from SQLite and exports; vault file is encrypted; link is visible; status is stored',
      { hasCredential: accountManager.getCredentialStatus(vaultAccount.id).hasCredential, dbHasPassword: accountsDb.includes(vaultPassword), exportHasPassword: exportText.includes(vaultPassword), vaultPlaintext, linkedAccountId, secretFiles: secretBuffers.length },
      accountManager.getCredentialStatus(vaultAccount.id).hasCredential === true && !accountsDb.includes(vaultPassword) && !exportText.includes(vaultPassword) && vaultPlaintext === false && linkedAccountId === vaultAccount.id && secretBuffers.length > 0 ? 'PASS' : 'FAIL',
      'Real safeStorage (DPAPI) in the Electron main process; the vault value is never returned to the caller.');

    accountManager.deleteAccount(vaultAccount.id);
    record('E2E-23b', 'Deleting an account removes its vault file and session links', 'deleteAccount()',
      'Credential file gone, session unlinked, account row gone',
      { linkedAccountId: manager.getSession(accountSession.id).accountId, accountGone: storage.accounts.getById(vaultAccount.id) === null, vaultFiles: fs.existsSync(secretsDir) ? fs.readdirSync(secretsDir).length : 0 },
      manager.getSession(accountSession.id).accountId === null && storage.accounts.getById(vaultAccount.id) === null && (!fs.existsSync(secretsDir) || fs.readdirSync(secretsDir).length === 0) ? 'PASS' : 'FAIL',
      'Vault directory and link state after deletion.');

    // ---------- E2E-24: proxy library, test and bulk assignment ----------
    bulkProxy = await startProxy('bulk');
    const libEntry = proxyManager.createProxyLibraryEntry({
      label: 'E2E Auth Proxy',
      proxyType: 'datacenter',
      proxy: { server: `http://127.0.0.1:${authProxy.port}`, username: 'e2euser', password: 'e2e-proxy-secret-123' },
    });
    const libTest = await proxyManager.testProxyConnection({
      proxy: { server: `http://127.0.0.1:${authProxy.port}`, username: 'e2euser', password: 'e2e-proxy-secret-123' },
      targetUrl: `${site.url}/proxy-echo`,
    });
    const libBad = await proxyManager.testProxyConnection({
      proxy: { server: `http://127.0.0.1:${authProxy.port}` },
      targetUrl: `${site.url}/proxy-echo`,
    });
    const bulkSessions = [
      manager.createSession({ name: 'Bulk 1' }),
      manager.createSession({ name: 'Bulk 2' }),
    ];
    const bulkEntry = proxyManager.createProxyLibraryEntry({
      label: 'E2E Bulk Proxy',
      proxyType: 'datacenter',
      proxy: { server: `http://127.0.0.1:${bulkProxy.port}` },
    });
    const bulk = await manager.assignProxyLibraryToSessions(
      bulkEntry.id,
      bulkSessions.map((session) => session.id),
      { sharedAllowed: true }
    );
    const bulkHealth = proxyManager
      .getHealthOverview()
      .filter((item) => bulkSessions.some((session) => session.id === item.sessionId));
    record('E2E-24', 'Proxy library, connection test and bulk assignment', 'Save an authenticated proxy, test it with and without credentials, assign it to two stopped sessions with explicit sharing',
      'Test succeeds with credentials and reports auth failure without them; both sessions are bound; health labels are present',
      { entry: libEntry.id, hasAuth: libEntry.hasAuth, testOk: libTest.ok, badCategory: libBad.category, assigned: bulk.assigned.length, health: bulkHealth.map((h) => h.label) },
      libTest.ok === true && libBad.ok === false && libBad.category === 'auth_failed' && bulk.assigned.length === 2 && bulkHealth.length === 2 ? 'PASS' : 'FAIL',
      'Real local authenticated proxy; the library API never returns credentials.');
    proxyManager.deleteProxyLibraryEntry(libEntry.id);
    proxyManager.deleteProxyLibraryEntry(bulkEntry.id);

    // ---------- E2E-25: task CRUD, validation and run history ----------
    const taskManager = new TaskManager({ taskRepository: storage.tasks, logger });
    const task = taskManager.createTask({
      name: 'E2E Task',
      description: 'Harness task',
      steps: [
        { type: 'navigate', config: { url: `${site.url}/` } },
        { type: 'fill', config: { selector: '#q', value: 'ak' } },
        { type: 'click', config: { selector: '#go' } },
      ],
    });
    const taskValidation = taskManager.validateTask(task.id);
    const taskCopy = taskManager.duplicateTask(task.id);
    const taskRun = taskManager.recordRun({
      taskId: task.id,
      sessionId: manager.listSessions()[0]?.id || null,
      status: 'completed',
      startedAt: '2026-12-11T10:00:00.000Z',
      finishedAt: '2026-12-11T10:00:02.000Z',
      result: { ok: true },
    });
    taskManager.deleteTask(taskCopy.id);
    const runsAfterDelete = taskManager.listRuns({ taskId: task.id });
    let invalidTaskError = '';
    try {
      taskManager.createTask({ name: 'Bad', steps: [{ type: 'evaluate', config: { code: '1' } }] });
    } catch (err) {
      invalidTaskError = String(err.message);
    }

    record('E2E-25', 'Task CRUD, validation and run history', 'Create a 3-step task, validate, duplicate, record a run, delete the copy, read history and reject an unknown step',
      'Valid task; independent copy; run recorded with duration; history survives; unknown step rejected',
      { valid: taskValidation.valid, steps: task.steps.length, copyDifferent: taskCopy.id !== task.id, runDuration: taskRun.durationMs, runs: runsAfterDelete.length, invalidTaskError },
      taskValidation.valid === true && task.steps.length === 3 && taskCopy.id !== task.id && taskRun.durationMs === 2000 && runsAfterDelete.length === 1 && /unknown step type/i.test(invalidTaskError) ? 'PASS' : 'FAIL',
      'Real SQLite v6 repository; execution belongs to CF-09.');

    // ---------- E2E-26: automation engine on both engines ----------
    const automationEngine = new AutomationEngine({
      taskManager,
      resolveAdapter: async (sessionId) => {
        const target = manager.getAutomationTarget(sessionId);
        if (target.mode === 'embedded') {
          return new EmbeddedAutomationAdapter(target.worker.getActiveWebContents());
        }
        const page = await target.worker.getActivePage();
        return new PlaywrightAutomationAdapter(page);
      },
      getSession: (sessionId) => manager.getSession(sessionId),
      screenshotDir: path.join(tempRoot, 'screenshots'),
      logger,
    });
    const awaitRun = async (started) => {
      const state = automationEngine._activeRuns.get(started.runId);
      if (state) await state.promise;
    };
    const runTask = taskManager.createTask({
      name: 'E2E Run Task',
      steps: [
        { type: 'navigate', config: { url: `${site.url}/form` } },
        { type: 'fill', config: { selector: '#q', value: 'ak' } },
        { type: 'click', config: { selector: '#go' } },
        { type: 'waitForSelector', config: { selector: '#out', timeoutMs: 5000 } },
        { type: 'assertText', config: { selector: '#out', expected: 'RESULT:AK' } },
        { type: 'extractText', config: { selector: '#out', variable: 'result' } },
        { type: 'screenshot', config: { name: 'result' } },
      ],
    });

    const embeddedRun = await automationEngine.runTask(runTask.id, { sessionId: sA.id });
    await awaitRun(embeddedRun);
    const embeddedHistory = taskManager.listRuns({ taskId: runTask.id })[0];

    const sAuto = manager.createSession({ name: 'Automation External', startUrl: `${site.url}/form` });
    await manager.startSession(sAuto.id, { confirmDirect: true });
    const externalRun = await automationEngine.runTask(runTask.id, { sessionId: sAuto.id });
    await awaitRun(externalRun);
    const externalHistory = taskManager.listRuns({ taskId: runTask.id })[0];
    await manager.stopSession(sAuto.id);

    record('E2E-26', 'Automation engine runs the same task on embedded and external browsers', 'navigate -> fill -> click -> waitForSelector -> assertText -> extractText -> screenshot on both engines',
      'Both runs complete; the extracted variable is RESULT:AK; a screenshot path is recorded',
      { embedded: { status: embeddedHistory.status, variable: embeddedHistory.result?.variables?.result, screenshot: embeddedHistory.result?.screenshots?.length, error: embeddedHistory.error, durationMs: embeddedHistory.durationMs }, external: { status: externalHistory.status, variable: externalHistory.result?.variables?.result, screenshot: externalHistory.result?.screenshots?.length, error: externalHistory.error, durationMs: externalHistory.durationMs } },
      embeddedHistory.status === 'completed' && externalHistory.status === 'completed' && embeddedHistory.result?.variables?.result === 'RESULT:AK' && externalHistory.result?.variables?.result === 'RESULT:AK' && embeddedHistory.result?.screenshots?.length === 1 && externalHistory.result?.screenshots?.length === 1 ? 'PASS' : 'FAIL',
      'Real embedded WebContents and external Playwright adapters against the controlled local site.');

    const cancelTask = taskManager.createTask({
      name: 'E2E Cancel Task',
      steps: [
        { type: 'wait', config: { ms: 60_000 } },
        { type: 'click', config: { selector: '#never' } },
      ],
    });
    const cancelRunStarted = await automationEngine.runTask(cancelTask.id, { sessionId: sA.id });
    const cancelState = automationEngine._activeRuns.get(cancelRunStarted.runId);
    const cancelDeadline = Date.now() + 3000;
    while (Date.now() < cancelDeadline && cancelState.currentStepIndex !== 0) {
      await sleep(25);
    }
    const cancelStartedAt = Date.now();
    automationEngine.cancelRun(cancelRunStarted.runId);
    await cancelState.promise;
    const cancelElapsed = Date.now() - cancelStartedAt;
    const cancelledHistory = taskManager.listRuns({ taskId: cancelTask.id })[0];

    record('E2E-27', 'Stopping a run cancels it within two seconds', 'Start a task with a 60 s wait step, then cancelRun()',
      'Run status becomes cancelled well under 2 s and the next step never executes',
      { elapsedMs: cancelElapsed, status: cancelledHistory.status },
      cancelElapsed < 2000 && cancelledHistory.status === 'cancelled' ? 'PASS' : 'FAIL',
      'Measured in the real Electron main process; the in-flight wait is abandoned.');

    // ---------- E2E-28: queue runner and schedule ----------
    const taskQueue = new TaskQueue({ queueRepository: storage.taskQueue, taskRepository: storage.tasks, logger });
    const taskScheduler = new TaskScheduler({ scheduleRepository: storage.schedules, queue: taskQueue, taskRepository: storage.tasks, logger });
    const queueRunner = new QueueRunner({
      queue: taskQueue,
      scheduler: taskScheduler,
      runTask: (taskId, sessionId) => automationEngine.runTask(taskId, { sessionId }),
      waitForRun: (runId) => automationEngine.waitForRun(runId),
      cancelRun: (runId) => automationEngine.cancelRun(runId),
      getSession: (sessionId) => manager.getSession(sessionId),
      maxConcurrency: 1,
      logger,
    });
    const queueTask = taskManager.createTask({
      name: 'E2E Queue Task',
      steps: [
        { type: 'navigate', config: { url: `${site.url}/page1` } },
        { type: 'extractText', config: { selector: '#page', variable: 'title' } },
      ],
    });
    const queuedItem = taskQueue.enqueue({ taskId: queueTask.id, sessionId: sA.id });
    const tick1 = await queueRunner.tick();
    const queuedAfterFirst = taskQueue.get(queuedItem.id);

    const schedule = taskScheduler.createSchedule({ taskId: queueTask.id, sessionId: sA.id, kind: 'interval', intervalMinutes: 60 });
    storage.schedules.update(schedule.id, { nextRunAt: new Date(Date.now() - 1000).toISOString() });
    const tick2 = await queueRunner.tick();
    const scheduledItems = storage.taskQueue
      .list({ limit: 100 })
      .filter((item) => item.scheduleId === schedule.id);

    const manualSecond = taskQueue.enqueue({ taskId: queueTask.id, sessionId: sA.id });
    const cancelledItem = queueRunner.cancel(manualSecond.id);

    record('E2E-28', 'Queue runner executes queued and scheduled tasks and cancels items', 'Enqueue a task, tick the runner, force a due interval schedule, tick again, cancel a queued item',
      'First item completes; the schedule enqueues and completes one item; cancel marks the item cancelled',
      { first: tick1.processed, firstStatus: queuedAfterFirst.status, dueEnqueued: tick2.scheduler?.enqueued?.length, scheduled: scheduledItems.map((item) => item.status), cancelled: cancelledItem.status },
      tick1.processed[0]?.outcome === 'completed' && queuedAfterFirst.status === 'completed' && tick2.scheduler?.enqueued?.length === 1 && scheduledItems.length === 1 && scheduledItems[0].status === 'completed' && cancelledItem.status === 'cancelled' ? 'PASS' : 'FAIL',
      'Real SQLite v7 queue and scheduler with the live automation engine.');

    // ---------- E2E-29: resource sampling of the embedded session ----------
    const resourceSampler = new ResourceSampler({
      getAppMetrics: () => app.getAppMetrics(),
      getSessions: () => manager.listSessions(),
      getRuntimeHealth: (sessionId) => {
        try { return manager.getRuntimeHealth(sessionId); } catch { return null; }
      },
      isProcessAlive: (pid) => {
        try { process.kill(pid, 0); return true; } catch (err) { return err?.code === 'EPERM'; }
      },
    });
    const monitoringManager = new MonitoringManager({
      sampler: resourceSampler,
      sampleRepository: storage.monitoringSamples,
      eventRepository: storage.sessionEvents,
      now: () => new Date(),
    });
    const resourceSnapshot = monitoringManager.sampleAndStore();
    const embeddedSample = resourceSnapshot.sessions.find((s) => s.sessionId === sA.id);
    const storedSamples = storage.monitoringSamples.listBySession(sA.id, 10);
    record('E2E-29', 'Resource sampling of a live embedded session', 'app.getAppMetrics + runtime health for the embedded session; persist the sample',
      'App totals present; embedded sample has real CPU/RAM/process data; history stored; sample cost is small',
      { appProcesses: resourceSnapshot.app.processCount, appMemory: resourceSnapshot.app.memoryBytes, sessionSource: embeddedSample?.source, sessionAvailable: embeddedSample?.available, sessionMemory: embeddedSample?.memoryBytes, stored: storedSamples.length, durationMs: resourceSnapshot.durationMs, warnings: resourceSnapshot.warnings.length },
      resourceSnapshot.app.processCount > 0 && resourceSnapshot.app.memoryBytes > 0 && embeddedSample?.available === true && embeddedSample.source === 'electron' && embeddedSample.memoryBytes > 0 && storedSamples.length === 1 && resourceSnapshot.durationMs < 500 ? 'PASS' : 'FAIL',
      'Real Electron process metrics; the strict <2% overhead target is asserted by the unit benchmark, this bound only rejects multi-second sampling.');

    // ---------- E2E-30: logs, filters and the diagnostic bundle ----------
    const logService = new LogService({ logsDir, logger });
    const logFiles = logService.listFiles();
    const infoLogs = logService.readLogs({ level: 'info', limit: 50 });
    const bundleTarget = path.join(tempRoot, 'diagnostics');
    fs.mkdirSync(bundleTarget, { recursive: true });
    const diagnostics = logService.buildDiagnosticBundle(bundleTarget, {
      appInfo: { name: 'AK Internal', version: '0.1.0', electron: process.versions.electron },
      summary: { sessions: manager.listSessions().length },
    });
    const bundleText = fs
      .readdirSync(diagnostics.bundleDir, { recursive: true })
      .filter((entry) => fs.statSync(path.join(diagnostics.bundleDir, String(entry))).isFile())
      .map((entry) => fs.readFileSync(path.join(diagnostics.bundleDir, String(entry)), 'utf8'))
      .join('\n');
    const bundleManifest = JSON.parse(fs.readFileSync(path.join(diagnostics.bundleDir, 'manifest.json'), 'utf8'));

    record('E2E-30', 'Log reading, filtering and a sanitized diagnostic bundle', 'Read the real log directory, filter by level, build a bundle and scan it for the test proxy password',
      'Files and filtered entries present; bundle manifest valid; password absent from every bundle file',
      { files: logFiles.length, infoEntries: infoLogs.entries.length, allInfo: infoLogs.entries.every((e) => e.level === 'info'), bundleFiles: diagnostics.files, manifestFormat: bundleManifest.format, passwordInBundle: bundleText.includes('e2e-proxy-secret-123') },
      logFiles.length > 0 && infoLogs.entries.length > 0 && infoLogs.entries.every((e) => e.level === 'info') && diagnostics.files > 0 && bundleManifest.format === 'ak-diagnostics-bundle' && !bundleText.includes('e2e-proxy-secret-123') ? 'PASS' : 'FAIL',
      'Real logger output; every bundle line is redacted again before writing.');

    // ---------- E2E-31: expanded settings, reset and data locations ----------
    const updatedSettings = manager.updateSettings({
      automationStepTimeoutMs: 45000,
      logRetentionDays: 21,
      monitoringCpuPercent: 75,
      backupIncludeProfiles: true,
    });
    let invalidSettingError = '';
    try {
      manager.updateSettings({ logRetentionDays: 0 });
    } catch (err) {
      invalidSettingError = String(err.message);
    }
    const resetSettings = manager.resetSettings();

    const dataRoot = pathsModule.appDataRoot();
    const locations = {
      database: pathsModule.databaseFile(),
      logs: pathsModule.logsDir(),
      profiles: pathsModule.profilesDir(),
      embeddedProfiles: pathsModule.embeddedProfilesDir(),
      secrets: pathsModule.secretsDir(),
      backups: pathsModule.backupsDir(),
      screenshots: pathsModule.screenshotsDir(),
      profileArchives: pathsModule.profileArchivesDir(),
      sessionsFile: pathsModule.sessionsFile(),
    };
    const allInside = Object.values(locations).every((value) =>
      path.resolve(value).startsWith(path.resolve(dataRoot))
    );

    record('E2E-31', 'Expanded settings validation, reset and read-only data locations',
      'Update new settings, attempt an invalid value, reset, and resolve every runtime path',
      'Update persists, invalid value rejected, reset restores defaults, all paths are absolute and inside the app data root',
      { updated: { stepTimeout: updatedSettings.automationStepTimeoutMs, logDays: updatedSettings.logRetentionDays, cpu: updatedSettings.monitoringCpuPercent, backupProfiles: updatedSettings.backupIncludeProfiles }, invalidSettingError, resetMatchesDefaults: resetSettings.logRetentionDays === 14 && resetSettings.automationStepTimeoutMs === 30000, dataRoot, allInside, locationCount: Object.keys(locations).length },
      updatedSettings.automationStepTimeoutMs === 45000 && updatedSettings.logRetentionDays === 21 && updatedSettings.monitoringCpuPercent === 75 && updatedSettings.backupIncludeProfiles === true && /between 1 and 90/.test(invalidSettingError) && resetSettings.logRetentionDays === 14 && resetSettings.automationStepTimeoutMs === 30000 && allInside && Object.keys(locations).length === 9 ? 'PASS' : 'FAIL',
      'Real SQLite settings repository and Electron runtime path providers.');

    // ---------- E2E-15: shutdown cleanup ----------
    await manager.startEmbeddedSession(sB.id, { bounds: { x: 0, y: 0, width: 800, height: 600 }, confirmDirect: true });
    await manager.shutdownAll();
    record('E2E-15', 'Application shutdown cleans sessions and locks', 'shutdownAll()',
      'No active workers or locks remain', { activeWorkers: manager._activeWorkers.size, activeLocks: manager._activeLocks.size },
      manager._activeWorkers.size === 0 && manager._activeLocks.size === 0 ? 'PASS' : 'FAIL', 'SessionManager state after shutdown');

    // ---------- E2E-16: HTTPS ----------
    record('E2E-16', 'HTTPS navigation in the embedded engine', 'Load a controlled HTTPS site',
      'HTTPS page loads with normal certificate validation',
      'No trusted certificate for a controlled local HTTPS site exists; a self-signed certificate would require trusting a test CA or weakening verification, which is outside the approved scope',
      'BLOCKED', 'Not attempted; certificate validation was not weakened',
      'CF-02 decision: keep normal certificate validation. Requires a trusted test certificate and a system-trust change, or a test CA injected without touching production trust.');

    // ---------- E2E-17: IPC surface ----------
    record('E2E-17', 'IPC surface in the embedded view', 'Inspect page globals',
      'No preload API; app IPC cannot be reached from embedded content', { api: globals.api, process: globals.process, require: globals.require },
      globals.api === 'undefined' && globals.process === 'undefined' && globals.require === 'undefined' ? 'PASS' : 'FAIL',
      'Main-process IPC sender validation is covered by unit tests, not by this E2E.');
  } finally {
    for (const session of manager.listSessions()) {
      try { await manager.stopSession(session.id, { force: true }); } catch { /* best effort */ }
    }
    if (authProxy) await authProxy.close().catch(() => {});
    if (bulkProxy) await bulkProxy.close().catch(() => {});
    await site.close();
    await stun.close();
    await proxyManager.shutdown().catch(() => {});
    storage.close();
    const hadFailure = results.some((result) => result.status === 'FAIL');
    save();
    // CI-ready exit code: a failed scenario must fail the command. BLOCKED
    // scenarios are reported explicitly and do not fail the run.
    app.exit(hadFailure ? 1 : 0);
  }
}).catch((err) => {
  record('HARNESS', 'Harness failure', 'Run the E2E suite', 'All tests execute', String(err && err.message), 'BLOCKED', 'Unhandled harness error', String(err && err.stack));
  save();
  app.exit(1);
});
