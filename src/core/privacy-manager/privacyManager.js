// Central Browser Privacy Manager.
// Owns per-session standardized privacy policies, runtime worker options, SQLite persistence,
// and non-destructive privacy diagnostics across Embedded and External Chromium.

import {
  DEFAULT_PRIVACY_POLICY,
  PRIVACY_STATUS,
  validatePrivacyPolicy,
} from './privacyPolicy.js';
import { runPrivacyDiagnostics } from './privacyDiagnostics.js';

export class PrivacyManager {
  /**
   * @param {{
   *   privacyRepository?: object | null,
   *   profilesDir?: string | null,
   *   embeddedProfilesDir?: string | null,
   *   logger?: { info?: Function, warn?: Function, error?: Function }
   * }} [options]
   */
  constructor(options = {}) {
    this._repo = options.privacyRepository || null;
    this._profilesDir = options.profilesDir || null;
    this._embeddedProfilesDir = options.embeddedProfilesDir || null;
    this._logger = options.logger || null;

    this._memoryProfiles = new Map();
    this._listeners = new Set();
  }

  onChange(listener) {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  _notifyChange() {
    const snapshot = this.listProfiles();
    for (const listener of this._listeners) {
      try {
        listener(snapshot);
      } catch {
        // Listener errors must never disrupt privacy operations.
      }
    }
  }

  listProfiles() {
    if (this._repo) {
      return this._repo.listAll();
    }
    return Array.from(this._memoryProfiles.values());
  }

  getProfile(sessionId) {
    const existing = this._repo
      ? this._repo.getBySessionId(sessionId)
      : this._memoryProfiles.get(sessionId) || null;
    if (existing) return existing;

    return {
      sessionId,
      policy: { ...DEFAULT_PRIVACY_POLICY },
      status: PRIVACY_STATUS.CONFIGURED,
      lastAudit: null,
      lastAuditAt: null,
      isDefault: true,
    };
  }

  configurePrivacy(sessionId, policyInput = {}) {
    if (!sessionId || typeof sessionId !== 'string') {
      throw new Error('sessionId is required to configure privacy settings.');
    }

    const current = this.getProfile(sessionId);
    const check = validatePrivacyPolicy(policyInput, current.policy);
    if (!check.valid) {
      throw new Error(check.error);
    }

    const nextRecord = {
      sessionId,
      policy: check.value,
      status: current.lastAudit ? current.status : PRIVACY_STATUS.CONFIGURED,
      lastAudit: current.lastAudit || null,
      lastAuditAt: current.lastAuditAt || null,
    };

    const saved = this._repo ? this._repo.upsertProfile(nextRecord) : nextRecord;
    if (!this._repo) {
      this._memoryProfiles.set(sessionId, saved);
    }

    this._logger?.info?.('Updated session privacy profile', {
      sessionId,
      webRtcPolicy: saved.policy.webRtcPolicy,
      blockPermissions: saved.policy.blockPermissions,
      restrictDownloads: saved.policy.restrictDownloads,
    });
    this._notifyChange();
    return saved;
  }

  getLaunchOptions(sessionId) {
    const profile = this.getProfile(sessionId);
    return {
      webRtcPolicy: profile.policy.webRtcPolicy,
      blockPermissions: profile.policy.blockPermissions,
      restrictDownloads: profile.policy.restrictDownloads,
      isolateStorage: profile.policy.isolateStorage,
      sendGlobalPrivacyControl: profile.policy.sendGlobalPrivacyControl,
      directConnectivityAcknowledged: profile.policy.directConnectivityAcknowledged === true,
      randomizeFingerprint: false,
    };
  }

  runAudit({
    session,
    allSessions = [],
    runtimeMode = null,
    runtimeHealth = null,
    proxyBinding = null,
    egressComparison = null,
  }) {
    if (!session || !session.id) {
      throw new Error('Valid session metadata is required to run a privacy audit.');
    }

    const current = this.getProfile(session.id);
    const audit = runPrivacyDiagnostics({
      session,
      allSessions,
      profilesDir: this._profilesDir,
      embeddedProfilesDir: this._embeddedProfilesDir,
      policy: current.policy,
      runtimeMode,
      runtimeHealth,
      proxyBinding,
      egressComparison,
    });

    const nextStatus =
      audit.overallStatus === 'action_required' || audit.overallStatus === 'pass_with_warnings'
        ? PRIVACY_STATUS.AUDITED_WARN
        : audit.overallStatus === 'pass'
          ? PRIVACY_STATUS.AUDITED_PASS
          : PRIVACY_STATUS.AUDITED_PASS_WITH_LIMITATIONS;

    const saved = this._repo
      ? this._repo.upsertProfile({
          sessionId: session.id,
          policy: current.policy,
          status: nextStatus,
          lastAudit: audit,
          lastAuditAt: audit.auditedAt,
        })
      : {
          ...current,
          status: nextStatus,
          lastAudit: audit,
          lastAuditAt: audit.auditedAt,
        };

    if (!this._repo) {
      this._memoryProfiles.set(session.id, saved);
    }

    this._notifyChange();
    return audit;
  }

  cleanupForDeletedSession(sessionId) {
    if (this._repo) {
      this._repo.deleteBySessionId(sessionId);
    } else {
      this._memoryProfiles.delete(sessionId);
    }
    this._notifyChange();
  }
}
