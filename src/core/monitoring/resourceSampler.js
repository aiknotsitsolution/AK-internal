// ResourceSampler: turns Electron process metrics and session runtime state
// into per-session CPU/RAM/process samples plus threshold warnings.
//
// Only measured values are reported. An external Chromium process is not in
// app.getAppMetrics(), so it is reported as unavailable with a reason instead
// of a fabricated number.

const KB = 1024;

export const DEFAULT_MONITORING_THRESHOLDS = Object.freeze({
  appMemoryBytes: 4 * 1024 ** 3,
  appCpuPercent: 80,
  sessionMemoryBytes: 1 * 1024 ** 3,
  sessionCpuPercent: 80,
});

function toBytes(workingSetSizeKb) {
  const value = Number(workingSetSizeKb);
  return Number.isFinite(value) && value >= 0 ? value * KB : null;
}

export class ResourceSampler {
  /**
   * @param {{
   *   getAppMetrics: () => Array<object>,
   *   getSessions: () => Array<object>,
   *   getRuntimeHealth?: (sessionId: string) => object | null,
   *   isProcessAlive?: (pid: number) => boolean,
   *   thresholds?: object,
   *   now?: () => Date,
   * }} options
   */
  constructor(options = {}) {
    if (typeof options.getAppMetrics !== 'function') {
      throw new Error('ResourceSampler requires getAppMetrics().');
    }
    if (typeof options.getSessions !== 'function') {
      throw new Error('ResourceSampler requires getSessions().');
    }
    this._getAppMetrics = options.getAppMetrics;
    this._getSessions = options.getSessions;
    this._getRuntimeHealth = options.getRuntimeHealth || null;
    this._isProcessAlive = options.isProcessAlive || null;
    this._thresholds = { ...DEFAULT_MONITORING_THRESHOLDS, ...(options.thresholds || {}) };
    this._now = options.now || (() => new Date());
  }

  get thresholds() {
    return { ...this._thresholds };
  }

  /**
   * Take one sample. The duration is measured for overhead reporting.
   */
  sample() {
    const startedAt = Date.now();
    const sampledAt = this._now().toISOString();

    let metrics = [];
    try {
      metrics = this._getAppMetrics() || [];
    } catch {
      metrics = [];
    }
    const byPid = new Map();
    for (const metric of metrics) {
      if (metric && Number.isInteger(metric.pid) && !byPid.has(metric.pid)) {
        byPid.set(metric.pid, metric);
      }
    }

    let sessions = [];
    try {
      sessions = this._getSessions() || [];
    } catch {
      sessions = [];
    }

    const app = { cpuPercent: 0, memoryBytes: 0, processCount: 0 };
    for (const metric of metrics) {
      app.cpuPercent += Number(metric?.cpu?.percentCPUUsage) || 0;
      app.memoryBytes += toBytes(metric?.memory?.workingSetSize) || 0;
      app.processCount += 1;
    }
    app.cpuPercent = Math.round(app.cpuPercent * 10) / 10;

    const sessionSamples = sessions.map((session) => this._sampleSession(session, byPid));
    const warnings = this._evaluate(app, sessionSamples);

    return {
      sampledAt,
      durationMs: Date.now() - startedAt,
      thresholds: this.thresholds,
      app: { ...app, warnings: warnings.filter((warning) => warning.scope === 'app') },
      sessions: sessionSamples,
      warnings,
    };
  }

  _sampleSession(session, byPid) {
    const sessionId = session?.id || null;
    const health = this._getRuntimeHealth ? this._getRuntimeHealth(sessionId) : null;
    const mode = health?.mode || session?.runtimeMode || null;
    const pid = health?.pid ?? session?.pid ?? null;
    const running = health ? Boolean(health.running) : session?.status === 'running';

    const base = {
      sessionId,
      name: session?.name || '',
      mode,
      pid: pid || null,
      running,
      available: false,
      cpuPercent: null,
      memoryBytes: null,
      processCount: null,
      source: 'unavailable',
      note: null,
    };

    if (!running) {
      return { ...base, source: 'inactive', note: 'Session is not running.' };
    }
    if (!pid) {
      return { ...base, note: 'No browser process ID is available.' };
    }

    const metric = byPid.get(pid);
    if (metric) {
      const cpuPercent = Number(metric?.cpu?.percentCPUUsage);
      const memoryBytes = toBytes(metric?.memory?.workingSetSize);
      return {
        ...base,
        available: true,
        source: 'electron',
        cpuPercent: Number.isFinite(cpuPercent) ? Math.round(cpuPercent * 10) / 10 : null,
        memoryBytes,
        processCount: 1,
        note:
          mode === 'embedded'
            ? 'Active tab process only; other Electron processes are in the app totals.'
            : null,
      };
    }

    const alive = this._isProcessAlive ? this._isProcessAlive(pid) : null;
    return {
      ...base,
      running: alive === null ? running : alive,
      source: mode === 'external' ? 'unavailable-external' : 'unavailable',
      note:
        alive === false
          ? 'Browser process is not running.'
          : 'Process is alive but this engine does not expose its CPU/RAM metrics.',
    };
  }

  _evaluate(app, sessionSamples) {
    const warnings = [];
    if (app.memoryBytes > this._thresholds.appMemoryBytes) {
      warnings.push({
        scope: 'app',
        sessionId: null,
        metric: 'memoryBytes',
        value: app.memoryBytes,
        threshold: this._thresholds.appMemoryBytes,
        severity: 'warn',
        message: `Application memory ${Math.round(app.memoryBytes / 1024 ** 2)} MB exceeds the ${Math.round(this._thresholds.appMemoryBytes / 1024 ** 2)} MB threshold.`,
      });
    }
    if (app.cpuPercent > this._thresholds.appCpuPercent) {
      warnings.push({
        scope: 'app',
        sessionId: null,
        metric: 'cpuPercent',
        value: app.cpuPercent,
        threshold: this._thresholds.appCpuPercent,
        severity: 'warn',
        message: `Application CPU ${app.cpuPercent}% exceeds the ${this._thresholds.appCpuPercent}% threshold.`,
      });
    }

    for (const sample of sessionSamples) {
      if (!sample.available) continue;
      if (sample.memoryBytes !== null && sample.memoryBytes > this._thresholds.sessionMemoryBytes) {
        warnings.push({
          scope: 'session',
          sessionId: sample.sessionId,
          metric: 'memoryBytes',
          value: sample.memoryBytes,
          threshold: this._thresholds.sessionMemoryBytes,
          severity: 'warn',
          message: `Session "${sample.name}" memory exceeds the per-session threshold.`,
        });
      }
      if (sample.cpuPercent !== null && sample.cpuPercent > this._thresholds.sessionCpuPercent) {
        warnings.push({
          scope: 'session',
          sessionId: sample.sessionId,
          metric: 'cpuPercent',
          value: sample.cpuPercent,
          threshold: this._thresholds.sessionCpuPercent,
          severity: 'warn',
          message: `Session "${sample.name}" CPU ${sample.cpuPercent}% exceeds the per-session threshold.`,
        });
      }
    }

    return warnings;
  }
}
