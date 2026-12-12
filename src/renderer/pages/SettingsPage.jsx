import { useEffect, useState } from 'react';
import { useSettings } from '../hooks/useSettings.js';
import {
  MAX_CONCURRENT_SESSIONS_LIMIT,
  MIN_CONCURRENT_SESSIONS,
  NUMERIC_SETTING_SPECS,
} from '../../shared/validation/settings.js';
import {
  DEFAULT_MAX_CONCURRENT_SESSIONS,
  VERIFIED_MAX_CONCURRENT_SESSIONS,
} from '../../shared/constants/defaults.js';
import styles from './SettingsPage.module.css';

const PENDING_SECTIONS = [
  {
    title: 'Security',
    description: 'Local access control and log retention policies arrive in later phases.',
  },
];

export default function SettingsPage() {
  const { settings, dataLocations, loading, saving, error, clearError, updateSettings, resetSettings } =
    useSettings();

  const [maxConcurrentSessions, setMaxConcurrentSessions] = useState(
    String(settings.maxConcurrentSessions)
  );
  const [defaultHeadless, setDefaultHeadless] = useState(Boolean(settings.defaultHeadless));
  const [defaultStartUrl, setDefaultStartUrl] = useState(settings.defaultStartUrl || 'about:blank');
  const [egressCheckUrl, setEgressCheckUrl] = useState(settings.egressCheckUrl || '');
  const [egressFallbackUrl, setEgressFallbackUrl] = useState(settings.egressFallbackUrl || '');
  const [torExecutablePath, setTorExecutablePath] = useState(settings.torExecutablePath || '');
  const [torSocksPort, setTorSocksPort] = useState(String(settings.torSocksPort || 9050));
  const [advanced, setAdvanced] = useState({});
  const [backupIncludeProfiles, setBackupIncludeProfiles] = useState(
    Boolean(settings.backupIncludeProfiles)
  );
  const [savedBanner, setSavedBanner] = useState(null);

  useEffect(() => {
    setMaxConcurrentSessions(String(settings.maxConcurrentSessions));
    setDefaultHeadless(Boolean(settings.defaultHeadless));
    setDefaultStartUrl(settings.defaultStartUrl || 'about:blank');
    setEgressCheckUrl(settings.egressCheckUrl || '');
    setEgressFallbackUrl(settings.egressFallbackUrl || '');
    setTorExecutablePath(settings.torExecutablePath || '');
    setTorSocksPort(String(settings.torSocksPort || 9050));
    setBackupIncludeProfiles(Boolean(settings.backupIncludeProfiles));
    const nextAdvanced = {};
    for (const spec of NUMERIC_SETTING_SPECS) {
      nextAdvanced[spec.key] = String(settings[spec.key] ?? spec.default);
    }
    setAdvanced(nextAdvanced);
  }, [settings]);

  async function handleSave() {
    clearError();
    setSavedBanner(null);

    const patch = {
      maxConcurrentSessions: Number(maxConcurrentSessions),
      defaultHeadless,
      defaultStartUrl,
      egressCheckUrl,
      egressFallbackUrl,
      torExecutablePath,
      torSocksPort: Number(torSocksPort),
      backupIncludeProfiles,
    };
    for (const spec of NUMERIC_SETTING_SPECS) {
      patch[spec.key] = Number(advanced[spec.key]);
    }

    const result = await updateSettings(patch);
    if (result.ok) {
      setSavedBanner('Settings saved to SQLite.');
    }
  }

  async function handleReset() {
    if (!window.confirm('Reset every setting to its default value?')) return;
    clearError();
    setSavedBanner(null);
    const result = await resetSettings();
    if (result.ok) {
      setSavedBanner('All settings reset to defaults.');
    }
  }

  const advancedGroups = NUMERIC_SETTING_SPECS.reduce((groups, spec) => {
    if (!groups[spec.group]) groups[spec.group] = [];
    groups[spec.group].push(spec);
    return groups;
  }, {});

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h2 className={styles.title}>Settings</h2>
        <p className={styles.subtitle}>
          Application preferences persisted in SQLite. Defaults apply to new and launched browser sessions.
        </p>
      </header>

      {error ? (
        <div className={styles.errorBanner} role="alert">
          <span>{error}</span>
          <button type="button" className={styles.dismissBtn} onClick={clearError}>
            Dismiss
          </button>
        </div>
      ) : null}

      {savedBanner ? (
        <div className={styles.successBanner} role="status">
          <span>{savedBanner}</span>
          <button
            type="button"
            className={styles.dismissSuccessBtn}
            onClick={() => setSavedBanner(null)}
          >
            Dismiss
          </button>
        </div>
      ) : null}

      <section className={styles.panel}>
        <h3 className={styles.panelTitle}>Browser &amp; Resource Preferences</h3>
        {loading ? (
          <p className={styles.sectionDescription}>Loading persisted settings...</p>
        ) : (
          <>
            <div className={styles.formGrid}>
              <label className={styles.field}>
                <span className={styles.label}>
                  Max Concurrent Sessions ({MIN_CONCURRENT_SESSIONS}–{MAX_CONCURRENT_SESSIONS_LIMIT})
                </span>
                <input
                  type="number"
                  min={MIN_CONCURRENT_SESSIONS}
                  max={MAX_CONCURRENT_SESSIONS_LIMIT}
                  className={styles.input}
                  value={maxConcurrentSessions}
                  onChange={(e) => setMaxConcurrentSessions(e.target.value)}
                />
                <span className={styles.hint}>
                  Default guardrail is {DEFAULT_MAX_CONCURRENT_SESSIONS}. Only{' '}
                  {VERIFIED_MAX_CONCURRENT_SESSIONS} concurrent sessions are verified on the
                  development host; higher values are unmeasured on 8 GB systems.
                </span>
                {Number(maxConcurrentSessions) > VERIFIED_MAX_CONCURRENT_SESSIONS ? (
                  <span className={styles.capacityWarning} role="status">
                    Above verified capacity ({VERIFIED_MAX_CONCURRENT_SESSIONS}). Expect memory
                    pressure and slower sessions.
                  </span>
                ) : null}
              </label>

              <label className={styles.field}>
                <span className={styles.label}>Default Start URL</span>
                <input
                  type="text"
                  className={styles.input}
                  placeholder="about:blank or https://..."
                  value={defaultStartUrl}
                  onChange={(e) => setDefaultStartUrl(e.target.value)}
                />
                <span className={styles.hint}>
                  Used when creating a session without an explicit start URL.
                </span>
              </label>

              <label className={styles.field}>
                <span className={styles.label}>Egress Check Primary URL</span>
                <input
                  type="text"
                  className={styles.input}
                  placeholder="https://api.ipify.org?format=json"
                  value={egressCheckUrl}
                  onChange={(e) => setEgressCheckUrl(e.target.value)}
                />
                <span className={styles.hint}>
                  Trusted IP verification endpoint queried through the session proxy.
                </span>
              </label>

              <label className={styles.field}>
                <span className={styles.label}>Egress Check Fallback URL</span>
                <input
                  type="text"
                  className={styles.input}
                  placeholder="https://ifconfig.me/ip"
                  value={egressFallbackUrl}
                  onChange={(e) => setEgressFallbackUrl(e.target.value)}
                />
                <span className={styles.hint}>
                  Secondary endpoint used when the primary egress check fails.
                </span>
              </label>

              <label className={styles.field}>
                <span className={styles.label}>Tor Executable Path (optional)</span>
                <input
                  type="text"
                  className={styles.input}
                  placeholder="C:\path\to\tor.exe (leave empty for auto-detect)"
                  value={torExecutablePath}
                  onChange={(e) => setTorExecutablePath(e.target.value)}
                />
                <span className={styles.hint}>
                  Optional path to Tor Expert Bundle binary. Never downloaded or added to PATH automatically.
                </span>
              </label>

              <label className={styles.field}>
                <span className={styles.label}>Tor Loopback SOCKS Port (1024–65535)</span>
                <input
                  type="number"
                  min={1024}
                  max={65535}
                  className={styles.input}
                  value={torSocksPort}
                  onChange={(e) => setTorSocksPort(e.target.value)}
                />
                <span className={styles.hint}>
                  Bound strictly to 127.0.0.1 for Shared Tor Service (ControlPort disabled).
                </span>
              </label>
            </div>

            <label className={styles.checkboxRow}>
              <input
                type="checkbox"
                checked={defaultHeadless}
                onChange={(e) => setDefaultHeadless(e.target.checked)}
              />
              <span>Launch sessions headless by default (uncheck for visible browser windows)</span>
            </label>

            <div className={styles.actions}>
              <button
                type="button"
                className={styles.primaryBtn}
                onClick={handleSave}
                disabled={saving}
              >
                {saving ? 'Saving...' : 'Save Settings'}
              </button>
              <button
                type="button"
                className={styles.resetBtn}
                onClick={handleReset}
                disabled={saving}
              >
                Reset to defaults
              </button>
            </div>
          </>
        )}
      </section>

      {Object.entries(advancedGroups).map(([group, specs]) => (
        <section key={group} className={styles.panel}>
          <h3 className={styles.panelTitle}>{group}</h3>
          <div className={styles.formGrid}>
            {specs.map((spec) => (
              <label key={spec.key} className={styles.field}>
                <span className={styles.label}>
                  {spec.label} ({spec.min}–{spec.max})
                </span>
                <input
                  type="number"
                  min={spec.min}
                  max={spec.max}
                  className={styles.input}
                  value={advanced[spec.key] ?? ''}
                  onChange={(e) =>
                    setAdvanced((prev) => ({ ...prev, [spec.key]: e.target.value }))
                  }
                />
                <span className={styles.hint}>{spec.hint}</span>
              </label>
            ))}
            {group === 'Backup (reserved)' ? (
              <label className={styles.checkboxRow}>
                <input
                  type="checkbox"
                  checked={backupIncludeProfiles}
                  onChange={(e) => setBackupIncludeProfiles(e.target.checked)}
                />
                <span>Include browser profiles in backups (reserved for CF-14)</span>
              </label>
            ) : null}
          </div>
        </section>
      ))}

      <section className={styles.panel}>
        <h3 className={styles.panelTitle}>Data Locations (read-only)</h3>
        {dataLocations ? (
          <dl className={styles.locationList}>
            {Object.entries(dataLocations).map(([key, value]) => (
              <div key={key} className={styles.locationRow}>
                <dt>{key}</dt>
                <dd title={value}>{value}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className={styles.sectionDescription}>Loading runtime locations...</p>
        )}
        <p className={styles.hint}>
          Locations are derived from the operating system's application data directory and
          cannot be changed here.
        </p>
      </section>

      <div className={styles.list}>
        {PENDING_SECTIONS.map((section) => (
          <article key={section.title} className={styles.section}>
            <div>
              <h3 className={styles.sectionTitle}>{section.title}</h3>
              <p className={styles.sectionDescription}>{section.description}</p>
            </div>
            <span className={styles.pending}>Future phase</span>
          </article>
        ))}
      </div>
    </div>
  );
}
