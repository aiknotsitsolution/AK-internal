import { useEffect, useState } from 'react';
import { useSettings } from '../hooks/useSettings.js';
import {
  MAX_CONCURRENT_SESSIONS_LIMIT,
  MIN_CONCURRENT_SESSIONS,
} from '../../shared/validation/settings.js';
import styles from './SettingsPage.module.css';

const PENDING_SECTIONS = [
  {
    title: 'Proxy & Network',
    description: 'Global proxy policies and egress health-check settings arrive in Phase 4.',
  },
  {
    title: 'Security',
    description: 'Local access control and log retention policies arrive in later phases.',
  },
];

export default function SettingsPage() {
  const { settings, loading, saving, error, clearError, updateSettings } = useSettings();

  const [maxConcurrentSessions, setMaxConcurrentSessions] = useState(
    String(settings.maxConcurrentSessions)
  );
  const [defaultHeadless, setDefaultHeadless] = useState(Boolean(settings.defaultHeadless));
  const [defaultStartUrl, setDefaultStartUrl] = useState(settings.defaultStartUrl || 'about:blank');
  const [savedBanner, setSavedBanner] = useState(null);

  useEffect(() => {
    setMaxConcurrentSessions(String(settings.maxConcurrentSessions));
    setDefaultHeadless(Boolean(settings.defaultHeadless));
    setDefaultStartUrl(settings.defaultStartUrl || 'about:blank');
  }, [settings]);

  async function handleSave() {
    clearError();
    setSavedBanner(null);

    const result = await updateSettings({
      maxConcurrentSessions: Number(maxConcurrentSessions),
      defaultHeadless,
      defaultStartUrl,
    });

    if (result.ok) {
      setSavedBanner('Settings saved to SQLite.');
    }
  }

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
                  Default guardrail is 5. Adjust carefully on 8 GB systems.
                </span>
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
            </div>
          </>
        )}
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
