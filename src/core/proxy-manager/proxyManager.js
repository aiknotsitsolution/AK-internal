// Central provider-independent ProxyManager.
// Coordinates provider adapters, session-wise binding isolation, safeStorage
// credential protection, egress verification, leak tests, health monitoring, and rotation.

import {
  DEFAULT_DIRECT_POLICY,
  DEFAULT_PROXY_POLICY,
  PROXY_STATUS,
  normalizeProxyEndpoint,
  validateProxyConfig,
  validateProxyLibraryLabel,
  validateProxyPolicy,
  validateProxyType,
} from '../../shared/validation/proxy.js';
import { DEFAULT_EGRESS_CHECK_URL, DEFAULT_EGRESS_FALLBACK_URL } from '../../shared/validation/settings.js';
import { fetchViaProxy, ProxyTransportError } from './verification/proxyTransport.js';
import { ManualProxyProvider } from './providers/manualProxyProvider.js';
import { TorProvider } from './providers/torProvider.js';
import { TorService } from './providers/torService.js';
import { EgressVerifier } from './verification/egressVerifier.js';
import { LeakTestRunner } from './verification/leakTestRunner.js';
import { ProxyHealthMonitor } from './proxyHealthMonitor.js';
import { ProxyRotationManager } from './proxyRotationManager.js';
import { redactString } from '../logging/redact.js';

function createMemorySecretStore() {
  const map = new Map();
  return {
    saveSecret: (k, v) => map.set(k, v),
    loadSecret: (k) => map.get(k) || null,
    deleteSecret: (k) => map.delete(k),
  };
}

export class ProxyManager {
  /**
   * @param {{
   *   proxyRepository?: object | null,
   *   secretStore?: { saveSecret: Function, loadSecret: Function, deleteSecret?: Function },
   *   egressVerifier?: EgressVerifier,
   *   leakTestRunner?: LeakTestRunner,
   *   healthMonitor?: ProxyHealthMonitor,
   *   getSettings?: () => object,
   *   logger?: { info?: Function, warn?: Function, error?: Function },
   *   onProxyUnavailable?: (sessionId: string, reason: string) => void
   * }} [options]
   */
  constructor(options = {}) {
    this._repo = options.proxyRepository || null;
    this._proxyLibraryRepo = options.proxyLibraryRepository || null;
    this._secretStore = options.secretStore || createMemorySecretStore();
    this._egressVerifier = options.egressVerifier || new EgressVerifier();
    this._leakTestRunner =
      options.leakTestRunner || new LeakTestRunner({ egressVerifier: this._egressVerifier });
    this._healthMonitor =
      options.healthMonitor || new ProxyHealthMonitor({ logger: options.logger || null });
    this._getSettings = options.getSettings || (() => ({}));
    this._logger = options.logger || null;
    this._onProxyUnavailable = options.onProxyUnavailable || null;

    this._providers = new Map();
    this.registerProvider(new ManualProxyProvider());
    this._torService =
      options.torService ||
      new TorService({
        runtimeDir: options.runtimeDir || null,
        getSettings: this._getSettings,
        terminateProcessTree: options.terminateProcessTree || null,
        logger: this._logger,
      });
    this._torProvider = options.torProvider || new TorProvider({ torService: this._torService });
    this.registerProvider(this._torProvider);

    // Fallback in-memory bindings when constructed without SQLite repository.
    this._memoryBindings = new Map();
    this._inFlightVerifications = new Map();
    this._inFlightLeakTests = new Map();
    this._listeners = new Set();

    this._rotationManager = new ProxyRotationManager({
      getProvider: (providerId) => this._providers.get(providerId) || null,
      verifyEgress: (sessionId) => this.verifySessionEgress(sessionId),
      updateBinding: (sessionId, allocation, credentials) =>
        this._saveBindingAndCredentials(sessionId, allocation, credentials),
    });
  }

  registerProvider(provider) {
    const meta = provider.getMetadata();
    this._providers.set(meta.id, provider);
  }

  listProviders() {
    return Array.from(this._providers.values()).map((provider) => provider.getMetadata());
  }

  async getTorStatus() {
    return this._torProvider.getRuntimeStatus();
  }

  // ------------------------------------------------------- proxy library ----

  _librarySecretKey(libraryId) {
    return `proxy_library_${libraryId}`;
  }

  _generateLibraryId() {
    const bytes = new Uint8Array(4);
    globalThis.crypto.getRandomValues(bytes);
    const rand = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `lib_${Date.now().toString(36)}_${rand}`;
  }

  _publicLibraryEntry(entry) {
    if (!entry) return null;
    return Object.freeze({
      id: entry.id,
      label: entry.label,
      proxyType: entry.proxyType,
      protocol: entry.protocol,
      server: entry.server,
      bypass: entry.bypass,
      hasAuth: Boolean(entry.hasAuth),
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
    });
  }

  listProxyLibrary() {
    if (!this._proxyLibraryRepo) return [];
    return this._proxyLibraryRepo.listAll().map((entry) => this._publicLibraryEntry(entry));
  }

  getProxyLibraryEntry(libraryId) {
    const entry = this._proxyLibraryRepo?.getById(libraryId);
    if (!entry) {
      throw new Error(`Proxy library entry "${libraryId}" was not found.`);
    }
    return this._publicLibraryEntry(entry);
  }

  /**
   * Resolve a library entry plus its vault credentials. Main-process only;
   * callers must never forward the credentials to the renderer.
   */
  resolveProxyLibraryEntry(libraryId) {
    if (!this._proxyLibraryRepo) {
      throw new Error('Proxy library storage is not configured.');
    }
    const entry = this._proxyLibraryRepo.getById(libraryId);
    if (!entry) {
      throw new Error(`Proxy library entry "${libraryId}" was not found.`);
    }
    const credentials = entry.hasAuth
      ? this._secretStore.loadSecret(this._librarySecretKey(libraryId))
      : null;
    if (entry.hasAuth && (!credentials || (!credentials.username && !credentials.password))) {
      throw new Error(
        'Proxy library credentials are unavailable. Re-save the library entry before assigning it.'
      );
    }
    return {
      entry,
      credentials,
      proxy: {
        server: entry.server,
        bypass: entry.bypass,
        username: credentials?.username || '',
        password: credentials?.password || '',
      },
    };
  }

  /**
   * Create a reusable proxy library entry (credentials go to the vault).
   */
  createProxyLibraryEntry({ label, proxyType, proxy } = {}) {
    if (!this._proxyLibraryRepo) {
      throw new Error('Proxy library storage is not configured.');
    }
    const labelCheck = validateProxyLibraryLabel(label);
    if (!labelCheck.valid) throw new Error(labelCheck.error);
    const typeCheck = validateProxyType(proxyType);
    if (!typeCheck.valid) throw new Error(typeCheck.error);
    const proxyCheck = validateProxyConfig(proxy);
    if (!proxyCheck.valid) throw new Error(proxyCheck.error);
    if (!proxyCheck.value) {
      throw new Error('Proxy server URL is required for a library entry.');
    }

    const duplicate = this._proxyLibraryRepo.findByServer(proxyCheck.value.server);
    if (duplicate) {
      throw new Error(
        `A proxy library entry for "${proxyCheck.value.server}" already exists (${duplicate.label}).`
      );
    }

    const id = this._generateLibraryId();
    const hasAuth = Boolean(proxyCheck.value.username || proxyCheck.value.password);
    if (hasAuth) {
      this._secretStore.saveSecret(this._librarySecretKey(id), {
        username: proxyCheck.value.username,
        password: proxyCheck.value.password,
      });
    }

    try {
      const created = this._proxyLibraryRepo.create({
        id,
        label: labelCheck.value,
        proxyType: typeCheck.value,
        protocol: proxyCheck.value.protocol,
        server: proxyCheck.value.server,
        bypass: proxyCheck.value.bypass,
        hasAuth,
      });
      return this._publicLibraryEntry(created);
    } catch (err) {
      if (hasAuth) {
        try {
          this._secretStore.deleteSecret?.(this._librarySecretKey(id));
        } catch {
          // Best-effort rollback.
        }
      }
      throw err;
    }
  }

  /**
   * Update a library entry. Providing `proxy` replaces server/bypass and the
   * vault credentials (an empty credential set clears them).
   */
  updateProxyLibraryEntry(libraryId, patch = {}) {
    const existing = this._proxyLibraryRepo?.getById(libraryId);
    if (!existing) {
      throw new Error(`Proxy library entry "${libraryId}" was not found.`);
    }

    const changes = {};
    if (patch.label !== undefined) {
      const labelCheck = validateProxyLibraryLabel(patch.label);
      if (!labelCheck.valid) throw new Error(labelCheck.error);
      changes.label = labelCheck.value;
    }
    if (patch.proxyType !== undefined) {
      const typeCheck = validateProxyType(patch.proxyType);
      if (!typeCheck.valid) throw new Error(typeCheck.error);
      changes.proxyType = typeCheck.value;
    }
    if (patch.proxy !== undefined) {
      const proxyCheck = validateProxyConfig(patch.proxy);
      if (!proxyCheck.valid) throw new Error(proxyCheck.error);
      if (!proxyCheck.value) throw new Error('Proxy server URL is required for a library entry.');

      const duplicate = this._proxyLibraryRepo.findByServer(proxyCheck.value.server);
      if (duplicate && duplicate.id !== libraryId) {
        throw new Error(
          `A proxy library entry for "${proxyCheck.value.server}" already exists (${duplicate.label}).`
        );
      }

      changes.server = proxyCheck.value.server;
      changes.bypass = proxyCheck.value.bypass;
      changes.protocol = proxyCheck.value.protocol;

      const hasAuth = Boolean(proxyCheck.value.username || proxyCheck.value.password);
      if (hasAuth) {
        this._secretStore.saveSecret(this._librarySecretKey(libraryId), {
          username: proxyCheck.value.username,
          password: proxyCheck.value.password,
        });
        changes.hasAuth = true;
      } else {
        try {
          this._secretStore.deleteSecret?.(this._librarySecretKey(libraryId));
        } catch {
          // Ignore cleanup errors.
        }
        changes.hasAuth = false;
      }
    }

    const updated = this._proxyLibraryRepo.update(libraryId, changes);
    return this._publicLibraryEntry(updated);
  }

  deleteProxyLibraryEntry(libraryId) {
    const existing = this._proxyLibraryRepo?.getById(libraryId);
    if (!existing) {
      throw new Error(`Proxy library entry "${libraryId}" was not found.`);
    }
    try {
      this._secretStore.deleteSecret?.(this._librarySecretKey(libraryId));
    } catch {
      // Ignore cleanup errors.
    }
    this._proxyLibraryRepo.deleteById(libraryId);
    return { deleted: true, libraryId };
  }

  /**
   * Test reachability and authentication for a proxy without saving it.
   * Returns a sanitized result; credentials are never included.
   */
  async testProxyConnection({ proxy, credentials = null, timeoutMs = 8000, targetUrl = null } = {}) {
    const proxyCheck = validateProxyConfig(proxy);
    if (!proxyCheck.valid) throw new Error(proxyCheck.error);
    if (!proxyCheck.value) throw new Error('Proxy server URL is required to test a connection.');

    const effectiveCredentials =
      credentials ||
      (proxyCheck.value.username || proxyCheck.value.password
        ? { username: proxyCheck.value.username, password: proxyCheck.value.password }
        : null);

    const settings = this._getSettings() || {};
    let target = settings.egressCheckUrl || DEFAULT_EGRESS_CHECK_URL;
    if (typeof targetUrl === 'string' && targetUrl.trim()) {
      let parsed;
      try {
        parsed = new URL(targetUrl.trim());
      } catch {
        throw new Error('Test target must be a valid http:// or https:// URL.');
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('Test target must be http:// or https://.');
      }
      target = parsed.toString();
    }
    const startedAt = Date.now();

    try {
      const response = await fetchViaProxy({
        proxy: { server: proxyCheck.value.server },
        credentials: effectiveCredentials,
        targetUrl: target,
        timeoutMs,
      });
      return Object.freeze({
        ok: true,
        category: 'connected',
        statusCode: response.statusCode || 0,
        latencyMs: Date.now() - startedAt,
        targetHost: new URL(target).hostname,
      });
    } catch (err) {
      const category = err instanceof ProxyTransportError ? err.category : 'proxy_unreachable';
      return Object.freeze({
        ok: false,
        category,
        error: redactString(String((err && err.message) || err)),
        latencyMs: Date.now() - startedAt,
        targetHost: new URL(target).hostname,
      });
    }
  }

  async testProxyLibraryEntry(libraryId, { timeoutMs = 8000 } = {}) {
    const resolved = this.resolveProxyLibraryEntry(libraryId);
    return this.testProxyConnection({ proxy: resolved.proxy, timeoutMs });
  }

  /**
   * Clear, human-readable health for each session binding. The raw status
   * fields stay available; this adds one consistent label and stale-IP flag.
   */
  getHealthOverview() {
    return this.listBindings().map((binding) => {
      let label = 'Unknown';
      if (binding.status === PROXY_STATUS.PROXY_UNAVAILABLE || binding.healthStatus === 'unavailable') {
        label = 'Unreachable';
      } else if (binding.healthStatus === 'healthy') {
        label = 'Healthy';
      } else if (binding.healthStatus === 'degraded') {
        label = 'Degraded';
      } else if (binding.status === PROXY_STATUS.VERIFIED) {
        label = 'Verified (no live monitor)';
      } else if (binding.status === PROXY_STATUS.CONFIGURED) {
        label = 'Configured, not verified';
      } else if (binding.status === PROXY_STATUS.NOT_CONFIGURED) {
        label = 'Not configured';
      }

      const verified = Boolean(binding.lastVerifiedIp) && binding.status === PROXY_STATUS.VERIFIED;
      return Object.freeze({
        sessionId: binding.sessionId,
        server: binding.server,
        providerId: binding.providerId,
        label,
        healthStatus: binding.healthStatus || 'unknown',
        status: binding.status,
        verifiedIp: verified ? binding.lastVerifiedIp : null,
        staleObservedIp: Boolean(binding.lastVerifiedIp) && !verified,
        lastVerifiedAt: binding.lastVerifiedAt || null,
        lastErrorCategory: binding.lastErrorCategory || null,
      });
    });
  }

  /**
   * Compare latest observed egress IPs across all configured/verified sessions
   * so the dashboard and callers never assume different endpoints produce different IPs.
   */
  compareSessionEgress() {
    const bindings = this.listBindings();
    const ipGroups = new Map();
    for (const b of bindings) {
      if (b.lastVerifiedIp && b.status === PROXY_STATUS.VERIFIED) {
        if (!ipGroups.has(b.lastVerifiedIp)) ipGroups.set(b.lastVerifiedIp, []);
        ipGroups.get(b.lastVerifiedIp).push(b.sessionId);
      }
    }

    const sharedIpGroups = [];
    for (const [ip, sessionIds] of ipGroups.entries()) {
      if (sessionIds.length > 1) {
        sharedIpGroups.push({ ip, sessionIds });
      }
    }

    const sessions = bindings.map((b) => {
      // An IP only counts when it belongs to a successful verification. A
      // leftover value from an earlier run must never look verified.
      const verified = Boolean(b.lastVerifiedIp) && b.status === PROXY_STATUS.VERIFIED;
      const group = verified ? ipGroups.get(b.lastVerifiedIp) || [] : [];
      const sharedWithSessionIds = group.filter((id) => id !== b.sessionId);
      return {
        sessionId: b.sessionId,
        providerId: b.providerId,
        proxyType: b.proxyType,
        status: b.status,
        verified,
        observedIp: b.lastVerifiedIp || null,
        verifiedIp: verified ? b.lastVerifiedIp : null,
        staleObservedIp: Boolean(b.lastVerifiedIp) && !verified,
        lastVerifiedAt: b.lastVerifiedAt || null,
        isUniqueObservedIp: verified && sharedWithSessionIds.length === 0,
        sharedWithSessionIds,
      };
    });

    const verifiedCount = sessions.filter((s) => s.verified).length;
    const staleIpCount = sessions.filter((s) => s.staleObservedIp).length;
    return {
      checkedAt: new Date().toISOString(),
      totalBindings: bindings.length,
      verifiedCount,
      unverifiedCount: sessions.length - verifiedCount,
      staleIpCount,
      uniqueVerifiedIps: ipGroups.size,
      sharedIpGroups,
      // Separation requires every existing binding to have a fresh verified IP.
      separationVerified:
        sessions.length >= 2 &&
        verifiedCount === sessions.length &&
        sharedIpGroups.length === 0,
      sessions,
    };
  }

  onChange(listener) {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  _notifyChange() {
    const snapshot = this.listBindings();
    for (const listener of this._listeners) {
      try {
        listener(snapshot);
      } catch {
        // Listener errors must never disrupt proxy operations.
      }
    }
  }

  _getBinding(sessionId) {
    if (this._repo) {
      return this._repo.getBySessionId(sessionId);
    }
    return this._memoryBindings.get(sessionId) || null;
  }

  _findConflictingByServer(server, excludeSessionId) {
    const key = normalizeProxyEndpoint(server);
    if (!key) return [];
    return this.listBindings().filter(
      (binding) =>
        binding.sessionId !== excludeSessionId && normalizeProxyEndpoint(binding.server) === key
    );
  }

  _saveBindingAndCredentials(sessionId, allocation, credentials) {
    const existing = this._getBinding(sessionId);
    if (credentials && (credentials.username || credentials.password)) {
      this._secretStore.saveSecret(sessionId, credentials);
    } else if (credentials === null && !allocation.hasAuth) {
      this._secretStore.deleteSecret?.(sessionId);
    }

    const record = {
      ...existing,
      ...allocation,
      sessionId,
      policy: allocation.policy || existing?.policy || { ...DEFAULT_PROXY_POLICY },
      status: allocation.status || PROXY_STATUS.CONFIGURED,
      healthStatus: allocation.healthStatus || existing?.healthStatus || 'unknown',
    };

    const saved = this._repo ? this._repo.upsertAllocation(record) : record;
    if (!this._repo) {
      this._memoryBindings.set(sessionId, saved);
    }
    this._notifyChange();
    return saved;
  }

  listBindings() {
    if (this._repo) {
      return this._repo.listAll();
    }
    return Array.from(this._memoryBindings.values());
  }

  getBinding(sessionId) {
    return this._getBinding(sessionId);
  }

  /**
   * Configure and bind an independent proxy allocation for sessionId.
   * Rejects shared server reuse unless sharedAllowed is explicitly true.
   */
  async configureSessionProxy(sessionId, options = {}) {
    const providerId = options.providerId || 'manual';
    const provider = this._providers.get(providerId);
    if (!provider) {
      throw new Error(`Proxy provider "${providerId}" is not registered.`);
    }

    const policyCheck = validateProxyPolicy(options.policy, DEFAULT_PROXY_POLICY);
    if (!policyCheck.valid) {
      throw new Error(policyCheck.error);
    }

    const sharedAllowed = Boolean(options.sharedAllowed);
    const { allocation, credentials } = await provider.allocateProxy(sessionId, {
      ...options,
      sharedAllowed,
    });

    const conflicts = this._findConflictingByServer(allocation.server, sessionId);
    if (conflicts.length > 0 && (!sharedAllowed || conflicts.some((c) => !c.sharedAllowed))) {
      await provider.releaseProxy(allocation.allocationId).catch(() => {});
      throw new Error(
        `Proxy endpoint "${allocation.server}" is already assigned to another session. Enable explicit sharing or choose a separate proxy.`
      );
    }

    // Release previous allocation if switching endpoints/providers.
    const previous = this._getBinding(sessionId);
    if (previous && previous.allocationId && previous.allocationId !== allocation.allocationId) {
      const prevProvider = this._providers.get(previous.providerId);
      await prevProvider?.releaseProxy(previous.allocationId, { sessionId }).catch(() => {});
    }

    const saved = this._saveBindingAndCredentials(
      sessionId,
      {
        ...allocation,
        policy: policyCheck.value,
        healthStatus: 'unknown',
        lastVerifiedIp: null,
        lastVerifiedAt: null,
        lastVerificationResult: null,
        lastErrorCategory: null,
        leakSummary: null,
      },
      credentials
    );

    this._logger?.info?.('Configured session proxy binding', {
      sessionId,
      providerId: saved.providerId,
      protocol: saved.protocol,
      hasAuth: saved.hasAuth,
      proxyRequired: saved.policy.proxyRequired,
    });

    return saved;
  }

  /**
   * Synchronous helper used during SessionManager.createSession() when ManualProxyProvider
   * is used, enforcing per-session endpoint uniqueness and persisting proxy_allocations.
   */
  syncManualAllocationOnCreate(sessionId, { proxy, proxyType, policy, sharedAllowed = false }) {
    if (!proxy || !proxy.server) return null;

    const policyCheck = validateProxyPolicy(policy, DEFAULT_PROXY_POLICY);
    if (!policyCheck.valid) {
      throw new Error(policyCheck.error);
    }

    const shared = Boolean(sharedAllowed);
    const conflicts = this._findConflictingByServer(proxy.server, sessionId);
    if (conflicts.length > 0 && (!shared || conflicts.some((c) => !c.sharedAllowed))) {
      throw new Error(
        `Proxy endpoint "${proxy.server}" is already assigned to another session. Enable explicit sharing or choose a separate proxy.`
      );
    }

    const protocol = proxy.protocol || new URL(proxy.server).protocol.replace(':', '');
    const allocationId = `alloc_${sessionId}`;
    const credentials =
      proxy.username || proxy.password
        ? { username: proxy.username || '', password: proxy.password || '' }
        : null;

    return this._saveBindingAndCredentials(
      sessionId,
      {
        allocationId,
        sessionId,
        providerId: 'manual',
        proxyType: proxyType || 'unknown',
        protocol,
        server: proxy.server,
        bypass: proxy.bypass || '',
        hasAuth: Boolean(credentials),
        stickySession: false,
        sharedAllowed: shared,
        policy: policyCheck.value,
        status: PROXY_STATUS.CONFIGURED,
        healthStatus: 'unknown',
      },
      credentials
    );
  }

  cleanupForDeletedSession(sessionId) {
    this.stopMonitoring(sessionId);
    const existing = this._getBinding(sessionId);
    if (existing) {
      const provider = this._providers.get(existing.providerId);
      provider?.releaseProxy(existing.allocationId, { sessionId }).catch(() => {});
    } else {
      this._torProvider.releaseRuntimeForSession(sessionId).catch(() => {});
    }
    if (this._repo) {
      this._repo.deleteBySessionId(sessionId);
    } else {
      this._memoryBindings.delete(sessionId);
    }
    this._notifyChange();
  }

  /**
   * Release and remove a session's proxy binding and encrypted credentials.
   */
  async disconnectSessionProxy(sessionId) {
    this.stopMonitoring(sessionId);
    const existing = this._getBinding(sessionId);
    if (existing) {
      const provider = this._providers.get(existing.providerId);
      await provider?.releaseProxy(existing.allocationId, { sessionId }).catch(() => {});
    } else {
      await this._torProvider.releaseRuntimeForSession(sessionId).catch(() => {});
    }

    if (this._repo) {
      this._repo.deleteBySessionId(sessionId);
    } else {
      this._memoryBindings.delete(sessionId);
    }

    try {
      this._secretStore.deleteSecret?.(sessionId);
    } catch {
      // Ignore cleanup errors.
    }

    this._logger?.info?.('Disconnected session proxy binding', { sessionId });
    this._notifyChange();
    return { disconnected: true, sessionId };
  }

  async releaseRuntimeRoute(sessionId) {
    await this._torProvider.releaseRuntimeForSession(sessionId).catch(() => {});
  }

  /**
   * Resolve proxy credentials and enforce pre-launch fail-closed policy.
   */
  async prepareForLaunch(sessionId) {
    const binding = this._getBinding(sessionId);
    if (!binding || !binding.server) {
      return {
        binding: null,
        proxy: null,
        policy: { ...DEFAULT_DIRECT_POLICY },
        verification: null,
      };
    }

    const policy = binding.policy || DEFAULT_PROXY_POLICY;
    const creds = binding.hasAuth ? this._secretStore.loadSecret(sessionId) : null;

    if (binding.hasAuth && (!creds || (!creds.username && !creds.password))) {
      const msg =
        'Proxy credentials for this session are unavailable. Update credentials before starting.';
      this._updateVerificationState(sessionId, {
        status: PROXY_STATUS.PROXY_UNAVAILABLE,
        healthStatus: 'unavailable',
        observedIp: null,
        result: 'proxy_unavailable',
        errorCategory: 'auth_failed',
      });
      throw new Error(msg);
    }

    let runtimeProxy = {
      server: binding.server,
      bypass: binding.bypass || '',
      username: creds?.username || '',
      password: creds?.password || '',
    };

    if (binding.providerId === 'tor') {
      try {
        runtimeProxy = await this._torProvider.connectForSession(sessionId, creds, binding);
      } catch (err) {
        const safeErr = redactString(String((err && err.message) || err));
        this._updateVerificationState(sessionId, {
          status: PROXY_STATUS.PROXY_UNAVAILABLE,
          healthStatus: 'unavailable',
          observedIp: null,
          result: 'proxy_unavailable',
          errorCategory: err?.code === 'TOR_BINARY_MISSING' ? 'tor_binary_missing' : 'proxy_unreachable',
        });
        if (policy.proxyRequired && !policy.allowDirectFallback) {
          throw new Error(safeErr);
        }
        return {
          binding: this._getBinding(sessionId),
          proxy: null,
          policy,
          verification: null,
        };
      }
    }

    let verification = null;
    if (policy.verifyEgressOnStart || policy.proxyRequired) {
      verification = await this.verifySessionEgress(sessionId);
      const hardFailure =
        verification.status === PROXY_STATUS.PROXY_UNAVAILABLE ||
        verification.errorCategory === 'auth_failed' ||
        verification.errorCategory === 'proxy_unreachable';

      if (hardFailure && policy.proxyRequired && !policy.allowDirectFallback) {
        if (binding.providerId === 'tor') {
          await this.releaseRuntimeRoute(sessionId);
        }
        throw new Error(
          `Mandatory proxy check failed (${verification.errorCategory || 'proxy_unavailable'}): ${
            verification.error || 'Proxy is unreachable; direct connection blocked.'
          }`
        );
      }
    }

    return {
      binding: this._getBinding(sessionId),
      proxy: runtimeProxy,
      policy,
      verification,
    };
  }

  /**
   * Verify actual public egress IP for sessionId via its configured proxy route.
   * Coalesces concurrent requests for the same session.
   */
  async verifySessionEgress(sessionId) {
    if (this._inFlightVerifications.has(sessionId)) {
      return this._inFlightVerifications.get(sessionId);
    }

    const promise = (async () => {
      const binding = this._getBinding(sessionId);
      if (!binding || !binding.server) {
        return {
          sessionId,
          status: PROXY_STATUS.NOT_CONFIGURED,
          result: 'not_configured',
          observedIp: null,
          error: null,
        };
      }

      this._updateVerificationState(sessionId, {
        status: PROXY_STATUS.VERIFYING,
        healthStatus: binding.healthStatus,
        observedIp: binding.lastVerifiedIp,
        result: binding.lastVerificationResult,
        errorCategory: null,
      });

      let tempTorConsumer = null;
      if (binding.providerId === 'tor') {
        tempTorConsumer = `verify_${sessionId}`;
        try {
          await this._torService.acquireConsumer(tempTorConsumer);
        } catch (err) {
          const safeErr = redactString(String((err && err.message) || err));
          const failSnap = {
            sessionId,
            providerId: binding.providerId,
            allocationId: binding.allocationId,
            protocol: binding.protocol,
            verifiedAt: new Date().toISOString(),
            observedIp: null,
            result: 'proxy_unavailable',
            status: PROXY_STATUS.PROXY_UNAVAILABLE,
            healthStatus: 'unavailable',
            errorCategory:
              err?.code === 'TOR_BINARY_MISSING' ? 'tor_binary_missing' : 'proxy_unreachable',
            error: safeErr,
          };
          this._updateVerificationState(sessionId, failSnap);
          return failSnap;
        }
      }

      try {
        const creds = binding.hasAuth ? this._secretStore.loadSecret(sessionId) : null;
        const settings = this._getSettings() || {};
        const result = await this._egressVerifier.verify({
          sessionId,
          binding,
          credentials: creds,
          primaryUrl: settings.egressCheckUrl || DEFAULT_EGRESS_CHECK_URL,
          fallbackUrl: settings.egressFallbackUrl || DEFAULT_EGRESS_FALLBACK_URL,
        });

        this._updateVerificationState(sessionId, result);
        return result;
      } finally {
        if (tempTorConsumer) {
          await this._torService.releaseConsumer(tempTorConsumer).catch(() => {});
        }
      }
    })().finally(() => {
      this._inFlightVerifications.delete(sessionId);
    });

    this._inFlightVerifications.set(sessionId, promise);
    return promise;
  }

  /**
   * Run DNS, WebRTC, direct-fallback, and egress leak diagnostics for sessionId.
   */
  async runSessionLeakTest(sessionId, runtimeContext = {}) {
    if (this._inFlightLeakTests.has(sessionId)) {
      return this._inFlightLeakTests.get(sessionId);
    }

    const promise = (async () => {
      const binding = this._getBinding(sessionId);
      const creds = binding?.hasAuth ? this._secretStore.loadSecret(sessionId) : null;
      const settings = this._getSettings() || {};

      let tempTorConsumer = null;
      if (binding?.providerId === 'tor') {
        tempTorConsumer = `leak_${sessionId}`;
        await this._torService.acquireConsumer(tempTorConsumer).catch(() => {});
      }

      try {
        const summary = await this._leakTestRunner.run({
          sessionId,
          binding,
          credentials: creds,
          policy: binding?.policy || DEFAULT_DIRECT_POLICY,
          runtimeMode: runtimeContext.runtimeMode || null,
          webRtcPolicy: runtimeContext.webRtcPolicy || null,
          compareDirectIp: Boolean(runtimeContext.compareDirectIp),
          primaryUrl: settings.egressCheckUrl || DEFAULT_EGRESS_CHECK_URL,
          fallbackUrl: settings.egressFallbackUrl || DEFAULT_EGRESS_FALLBACK_URL,
        });

        if (binding) {
          if (this._repo) {
            this._repo.updateLeakSummary(sessionId, summary);
          } else {
            binding.leakSummary = summary;
          }
          this._notifyChange();
        }

        return summary;
      } finally {
        if (tempTorConsumer) {
          await this._torService.releaseConsumer(tempTorConsumer).catch(() => {});
        }
      }
    })().finally(() => {
      this._inFlightLeakTests.delete(sessionId);
    });

    this._inFlightLeakTests.set(sessionId, promise);
    return promise;
  }

  getRuntimeProxy(sessionId) {
    const binding = this._getBinding(sessionId);
    if (!binding || !binding.server) return null;
    if (binding.providerId === 'tor') {
      return this._torProvider.getActiveBridgeProxy?.(sessionId) || null;
    }
    const creds = binding.hasAuth ? this._secretStore.loadSecret(sessionId) : null;
    return {
      server: binding.server,
      bypass: binding.bypass || '',
      username: creds?.username || '',
      password: creds?.password || '',
    };
  }

  /**
   * Rotate IP for a single session when supported by its provider.
   */
  async rotateSessionProxy(sessionId, options = {}) {
    const binding = this._getBinding(sessionId);
    const result = await this._rotationManager.rotateSession(binding, options);
    this._notifyChange();
    return result;
  }

  startMonitoring(sessionId, overrides = {}) {
    const binding = this._getBinding(sessionId);
    if (!binding || !binding.server) return;

    this._healthMonitor.start(
      sessionId,
      async () => {
        const res = await this.verifySessionEgress(sessionId);
        return {
          ok: res.status === PROXY_STATUS.VERIFIED,
          errorCategory: res.errorCategory,
          error: res.error,
        };
      },
      ({ healthStatus, errorCategory, error }) => {
        const current = this._getBinding(sessionId);
        if (!current) return;

        const nextStatus =
          healthStatus === 'unavailable' ? PROXY_STATUS.PROXY_UNAVAILABLE : current.status;

        if (this._repo) {
          this._repo.updateHealth(sessionId, { healthStatus, status: nextStatus, errorCategory });
        } else {
          current.healthStatus = healthStatus;
          current.status = nextStatus;
          current.lastErrorCategory = errorCategory;
        }
        this._notifyChange();

        if (
          healthStatus === 'unavailable' &&
          current.policy?.proxyRequired &&
          !current.policy?.allowDirectFallback
        ) {
          this._onProxyUnavailable?.(
            sessionId,
            redactString(error || 'Mandatory proxy became unavailable.')
          );
        }
      },
      overrides
    );
  }

  stopMonitoring(sessionId) {
    this._healthMonitor.stop(sessionId);
  }

  stopAllMonitoring() {
    this._healthMonitor.stopAll();
  }

  async shutdown() {
    this.stopAllMonitoring();
    await this._torProvider.shutdown().catch(() => {});
  }

  _updateVerificationState(sessionId, snapshot) {
    if (this._repo) {
      this._repo.updateVerification(sessionId, snapshot);
    } else {
      const b = this._memoryBindings.get(sessionId);
      if (b) {
        b.status = snapshot.status;
        b.healthStatus = snapshot.healthStatus || b.healthStatus;
        // Match the SQLite repository: a failed verification clears the stale IP
        // instead of keeping the previous one.
        b.lastVerifiedIp = snapshot.observedIp || null;
        b.lastVerifiedAt = snapshot.observedIp
          ? snapshot.verifiedAt || new Date().toISOString()
          : null;
        b.lastVerificationResult = snapshot.result ?? b.lastVerificationResult;
        b.lastErrorCategory = snapshot.errorCategory ?? null;
      }
    }
    this._notifyChange();
  }
}
