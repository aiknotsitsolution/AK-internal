// MonitoringManager: samples resources, persists measured history, records
// threshold events and prunes old rows.
//
// No synthetic values: unmeasurable fields are stored as NULL with the
// sampler's source/note.

const DAY_MS = 24 * 60 * 60 * 1000;

function randomSuffix() {
  const bytes = new Uint8Array(4);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function generateSampleId() {
  return `smpl_${Date.now().toString(36)}_${randomSuffix()}`;
}

export function generateEventId() {
  return `evt_${Date.now().toString(36)}_${randomSuffix()}`;
}

export class MonitoringManager {
  /**
   * @param {{
   *   sampler: object,
   *   sampleRepository: object,
   *   eventRepository?: object | null,
   *   retention?: { maxAgeDays?: number, maxRowsPerSession?: number, pruneEvery?: number },
   *   now?: () => Date,
   *   logger?: object,
   * }} options
   */
  constructor(options = {}) {
    if (!options.sampler) throw new Error('MonitoringManager requires a sampler.');
    if (!options.sampleRepository) {
      throw new Error('MonitoringManager requires a sample repository.');
    }
    const retention = options.retention || {};
    this._sampler = options.sampler;
    this._sampleRepository = options.sampleRepository;
    this._eventRepository = options.eventRepository || null;
    this._maxAgeDays = retention.maxAgeDays ?? 7;
    this._maxRowsPerSession = retention.maxRowsPerSession ?? 2000;
    this._pruneEvery = Math.max(1, retention.pruneEvery ?? 60);
    this._now = options.now || (() => new Date());
    this._logger = options.logger || null;
    this._lastSnapshot = null;
    this._samplesSincePrune = 0;
  }

  /**
   * Take a sample and persist it. Returns the live snapshot.
   */
  sampleAndStore() {
    const snapshot = this._sampler.sample();

    for (const sample of snapshot.sessions) {
      try {
        this._sampleRepository.insert({
          id: generateSampleId(),
          sessionId: sample.sessionId,
          sampledAt: snapshot.sampledAt,
          cpuPercent: sample.cpuPercent,
          memoryBytes: sample.memoryBytes,
          processCount: sample.processCount,
          source: sample.source,
          note: sample.note,
        });
      } catch (err) {
        this._logger?.warn?.('Failed to store a resource sample', {
          error: String((err && err.message) || err),
        });
      }
    }

    if (this._eventRepository) {
      for (const warning of snapshot.warnings) {
        try {
          this._eventRepository.insert({
            id: generateEventId(),
            sessionId: warning.sessionId,
            eventType: 'threshold',
            severity: warning.severity || 'warn',
            message: warning.message,
            createdAt: snapshot.sampledAt,
          });
        } catch (err) {
          this._logger?.warn?.('Failed to store a monitoring event', {
            error: String((err && err.message) || err),
          });
        }
      }
    }

    this._lastSnapshot = snapshot;
    this._samplesSincePrune += 1;
    if (this._samplesSincePrune >= this._pruneEvery) {
      this.prune();
      this._samplesSincePrune = 0;
    }
    return snapshot;
  }

  /**
   * Drop samples/events older than the retention age and cap rows per session.
   */
  prune() {
    const cutoff = new Date(this._now().getTime() - this._maxAgeDays * DAY_MS).toISOString();
    const removedByAge = this._sampleRepository.pruneBefore(cutoff);
    const removedByLimit = this._sampleRepository.pruneToLimitPerSession(this._maxRowsPerSession);
    if (this._eventRepository) this._eventRepository.pruneBefore(cutoff);
    return { removedByAge, removedByLimit, cutoff };
  }

  getSnapshot() {
    return this._lastSnapshot;
  }

  getHistory(sessionId, limit = 100) {
    return this._sampleRepository.listBySession(sessionId, limit);
  }

  listEvents(limit = 100) {
    return this._eventRepository ? this._eventRepository.listRecent(limit) : [];
  }
}
