import { useEffect, useMemo, useRef, useState } from 'react';
import StatusPill from '../components/StatusPill.jsx';
import BatchProgressBanner from '../components/BatchProgressBanner.jsx';
import { useSessions } from '../hooks/useSessions.js';
import { useEmbeddedBrowser } from '../hooks/useEmbeddedBrowser.js';
import { useSettings } from '../hooks/useSettings.js';
import { useProfileManager } from '../hooks/useProfileManager.js';
import { SESSION_STATUS } from '../../shared/validation/session.js';
import { DEFAULT_CARD_PAGE_SIZE, paginateItems } from '../../shared/utils/gridLayout.js';
import { runSequentialBatch } from '../../shared/utils/batchRunner.js';
import { formatBytes } from '../../shared/utils/format.js';
import styles from './SessionsPage.module.css';

const PAGE_SIZE = DEFAULT_CARD_PAGE_SIZE;
const START_STAGGER_DELAY_MS = 350;

const PILL_STATE_MAP = {
  [SESSION_STATUS.RUNNING]: { status: 'ready', label: 'Running' },
  [SESSION_STATUS.STARTING]: { status: 'loading', label: 'Starting' },
  [SESSION_STATUS.STOPPING]: { status: 'loading', label: 'Stopping' },
  [SESSION_STATUS.ERROR]: { status: 'error', label: 'Error' },
  [SESSION_STATUS.STOPPED]: { status: 'idle', label: 'Stopped' },
};

function formatTimestamp(iso) {
  if (!iso) return 'Never';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Never';
  return date.toLocaleString();
}

export default function SessionsPage({ onNavigate }) {
  const {
    sessions,
    loading,
    error,
    busyIds,
    clearError,
    startSession,
    stopSession,
    deleteSession,
  } = useSessions();

  const { navError, clearNavError, openEmbedded } = useEmbeddedBrowser(null);
  const { settings } = useSettings();
  const profile = useProfileManager();

  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [profilePanelId, setProfilePanelId] = useState(null);
  const [retentionDays, setRetentionDays] = useState(30);
  const [successMessage, setSuccessMessage] = useState(null);
  const [batchError, setBatchError] = useState(null);
  const [batchStarting, setBatchStarting] = useState(false);
  const [batchProgress, setBatchProgress] = useState(null);
  const batchCancelledRef = useRef(false);
  const [currentPage, setCurrentPage] = useState(1);

  useEffect(() => {
    return () => {
      batchCancelledRef.current = true;
    };
  }, []);
  // Per-card launch mode preference: 'embedded' ('In App') or 'external' ('New Window').
  const [launchModes, setLaunchModes] = useState({});

  const maxConcurrent = Number(settings?.maxConcurrentSessions) || 5;
  const activeCount = sessions.filter(
    (s) =>
      s.status === SESSION_STATUS.RUNNING ||
      s.status === SESSION_STATUS.STARTING ||
      s.status === SESSION_STATUS.STOPPING
  ).length;
  const runningCount = sessions.filter((s) => s.status === SESSION_STATUS.RUNNING).length;
  const startableSessions = sessions.filter(
    (s) => s.status === SESSION_STATUS.STOPPED || s.status === SESSION_STATUS.ERROR
  );
  const availableSlots = Math.max(0, maxConcurrent - activeCount);
  const canStartAll = !loading && !batchStarting && availableSlots > 0 && startableSessions.length > 0;
  const {
    items: pagedSessions,
    safePage,
    totalPages,
    rangeStart,
    rangeEnd,
    pageNumbers,
  } = useMemo(() => paginateItems(sessions, currentPage, PAGE_SIZE), [sessions, currentPage]);

  useEffect(() => {
    if (currentPage !== safePage) {
      setCurrentPage(safePage);
    }
  }, [currentPage, safePage]);

  function getSelectedMode(sessionId) {
    return launchModes[sessionId] || 'embedded';
  }

  function setSelectedMode(sessionId, mode) {
    setLaunchModes((prev) => ({ ...prev, [sessionId]: mode }));
  }

  async function handleStartSession(session) {
    setSuccessMessage(null);
    setBatchError(null);
    setConfirmDeleteId(null);
    clearError();
    clearNavError();

    // Sessions without any proxy/Tor route connect directly. Require an
    // explicit confirmation instead of starting silently.
    const confirmDirect = !session.proxy
      ? window.confirm(
          `Session "${session.name}" has no proxy or Tor route and will use your normal internet connection (direct). Continue?`
        )
      : false;
    if (!session.proxy && !confirmDirect) return;

    const startOptions = confirmDirect ? { confirmDirect: true } : undefined;
    const mode = getSelectedMode(session.id);
    if (mode === 'external') {
      await startSession(session.id, startOptions);
      return;
    }

    const res = await openEmbedded(session.id, startOptions);
    if (res.ok && onNavigate) {
      onNavigate('running-sessions');
    }
  }

  async function handleStartAllMax() {
    if (!canStartAll) return;
    setSuccessMessage(null);
    setBatchError(null);
    setConfirmDeleteId(null);
    clearError();
    clearNavError();
    batchCancelledRef.current = false;

    const targets = startableSessions.slice(0, availableSlots);
    const directTargetCount = targets.filter((s) => !s.proxy).length;
    const batchConfirmDirect =
      directTargetCount > 0
        ? window.confirm(
            `${directTargetCount} session(s) have no proxy or Tor route and will use your normal internet connection (direct). Continue?`
          )
        : false;
    if (directTargetCount > 0 && !batchConfirmDirect) return;

    setBatchStarting(true);
    let startedEmbeddedCount = 0;

    try {
      const summary = await runSequentialBatch({
        items: targets,
        delayMs: START_STAGGER_DELAY_MS,
        isCancelled: () => batchCancelledRef.current,
        onProgress: ({ current, total, item }) => {
          setBatchProgress({
            action: 'Starting',
            current,
            total,
            itemName: item.name,
          });
        },
        formatFailure: (item, r) => `${item.name}: ${r?.error || 'Failed to start'}`,
        task: async (session) => {
          const mode = getSelectedMode(session.id);
          const startOptions = batchConfirmDirect ? { confirmDirect: true } : undefined;
          const res =
            mode === 'external'
              ? await startSession(session.id, startOptions)
              : await openEmbedded(session.id, startOptions);
          if (res?.ok && mode !== 'external') {
            startedEmbeddedCount += 1;
          }
          return res;
        },
      });

      if (summary.failures.length > 0) {
        setBatchError(
          `Started ${summary.succeeded} of ${summary.total} sessions. Failed: ${summary.failures.join(' | ')}`
        );
      } else if (summary.cancelled) {
        setSuccessMessage(
          `Batch cancelled after starting ${summary.succeeded} of ${summary.total} session(s).`
        );
      } else if (startedEmbeddedCount > 0 && onNavigate) {
        onNavigate('running-sessions');
      } else if (summary.succeeded > 0) {
        setSuccessMessage(
          `Started ${summary.succeeded} session(s) up to Max Concurrent limit (${maxConcurrent}).`
        );
      }
    } finally {
      setBatchStarting(false);
      setBatchProgress(null);
    }
  }

  async function handleConfirmDelete(session, purgeProfile = false, archiveProfile = false) {
    setSuccessMessage(null);
    setBatchError(null);
    clearError();
    const res = await deleteSession(session.id, { purgeProfile, archiveProfile });
    if (res.ok) {
      setConfirmDeleteId(null);
      setProfilePanelId(null);
      setSuccessMessage(
        archiveProfile
          ? `Session "${session.name}" deleted. Its browser profile was archived to "${res.result?.archivedDirs?.[0] || 'the archive folder'}".`
          : purgeProfile
            ? `Session "${session.name}" and its browser profile data were permanently deleted.`
            : `Session "${session.name}" deleted from database. Browser profile directory "${session.profileId}" was preserved.`
      );
      profile.refreshSummary();
    }
  }

  const combinedError = batchError || error || navError || profile.error;
  const combinedSuccess = successMessage || profile.notice;

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h2 className={styles.title}>All Browser Sessions</h2>
          <p className={styles.subtitle}>
            Choose &ldquo;In App&rdquo; or &ldquo;New Window&rdquo; on any card. Live In-App browsers
            run side-by-side inside the Running Sessions tab.
          </p>
        </div>
        <div className={styles.headerRight}>
          <div className={styles.summary}>
            <span>{sessions.length} configured</span>
            <span>•</span>
            <span>{runningCount} running</span>
          </div>
          <button
            type="button"
            className={styles.primaryBtn}
            disabled={!canStartAll}
            title={
              availableSlots <= 0
                ? `Already at Max Concurrent Sessions limit (${maxConcurrent})`
                : startableSessions.length === 0
                  ? 'No stopped sessions available to start'
                  : `Start up to ${Math.min(startableSessions.length, availableSlots)} session(s) (Settings limit: ${maxConcurrent})`
            }
            onClick={handleStartAllMax}
          >
            {batchStarting && batchProgress
              ? `Starting ${batchProgress.current}/${batchProgress.total}...`
              : batchStarting
                ? 'Starting...'
                : `Start All ${maxConcurrent}`}
          </button>
          {runningCount > 0 && onNavigate ? (
            <button
              type="button"
              className={styles.secondaryBtn}
              onClick={() => onNavigate('running-sessions')}
            >
              View Running ({runningCount})
            </button>
          ) : null}
          {onNavigate ? (
            <button
              type="button"
              className={styles.secondaryBtn}
              onClick={() => onNavigate('new-session')}
            >
              + New Session
            </button>
          ) : null}
        </div>
      </header>

      {combinedError ? (
        <div className={styles.errorBanner} role="alert">
          <span>{combinedError}</span>
          <button
            type="button"
            className={styles.dismissBtn}
            onClick={() => {
              setBatchError(null);
              clearError();
              clearNavError();
              profile.clearError();
            }}
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {combinedSuccess ? (
        <div className={styles.successBanner} role="status">
          <span>{combinedSuccess}</span>
          <button
            type="button"
            className={styles.dismissSuccessBtn}
            onClick={() => {
              setSuccessMessage(null);
              profile.clearNotice();
            }}
          >
            Dismiss
          </button>
        </div>
      ) : null}

      <BatchProgressBanner
        progress={batchProgress}
        onCancel={() => {
          batchCancelledRef.current = true;
        }}
        testId="start-all-progress"
      />

      <section className={styles.cardsSection}>
        <div className={styles.sectionHeader}>
          <h3 className={styles.sectionTitle}>Browser Cards</h3>
          {sessions.length > 0 ? (
            <span className={styles.pageCountInfo}>
              Showing {rangeStart}–{rangeEnd} of {sessions.length} ({PAGE_SIZE} per page)
            </span>
          ) : null}
        </div>

        {loading ? (
          <p className={styles.emptyState}>Loading sessions...</p>
        ) : sessions.length === 0 ? (
          <div className={styles.emptyState}>
            <span>No sessions configured yet. Create a session to initialize a persistent profile.</span>
            {onNavigate ? (
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={() => onNavigate('new-session')}
              >
                Create New Session
              </button>
            ) : null}
          </div>
        ) : (
          <>
            <div className={styles.sessionGrid}>
              {pagedSessions.map((session) => {
                const pill = PILL_STATE_MAP[session.status] || PILL_STATE_MAP[SESSION_STATUS.STOPPED];
                const isBusy = batchStarting || busyIds.has(session.id);
                const isActive =
                  session.status === SESSION_STATUS.RUNNING ||
                  session.status === SESSION_STATUS.STARTING ||
                  session.status === SESSION_STATUS.STOPPING;
                const isStartable =
                  session.status === SESSION_STATUS.STOPPED ||
                  session.status === SESSION_STATUS.ERROR;
                const isConfirmingDelete = confirmDeleteId === session.id;
                const selectedMode = getSelectedMode(session.id);

                return (
                  <article
                    key={session.id}
                    className={`${styles.sessionCard} ${isActive ? styles.sessionCardActive : ''}`}
                  >
                    <div className={styles.cardTop}>
                      <div className={styles.cardHeading}>
                        <h4 className={styles.sessionName} title={session.name}>
                          {session.name}
                        </h4>
                        <div className={styles.badgeRow}>
                          <StatusPill status={pill.status} label={pill.label} />
                          {session.runtimeMode ? (
                            <span className={styles.modeTag}>
                              {session.runtimeMode === 'embedded' ? 'In App' : 'New Window'}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <dl className={styles.cardMeta}>
                      <div className={styles.metaLine}>
                        <dt>Network</dt>
                        <dd title={session.proxy ? session.proxy.server : 'Direct connection'}>
                          {session.proxy
                            ? `${session.proxy.server}${session.proxy.hasAuth ? ' (auth)' : ''}`
                            : 'Direct connection'}
                        </dd>
                      </div>
                      <div className={styles.metaLine}>
                        <dt>URL</dt>
                        <dd title={session.startUrl || 'about:blank'}>
                          {session.startUrl || 'about:blank'}
                        </dd>
                      </div>
                      <div className={styles.metaLine}>
                        <dt>Last Used</dt>
                        <dd>{formatTimestamp(session.lastUsedAt)}</dd>
                      </div>
                      <div className={styles.metaLine}>
                        <dt>{session.pid ? 'OS PID' : 'Profile'}</dt>
                        <dd title={session.profileId}>
                          {session.pid ? `${session.pid} • ${session.profileId}` : session.profileId}
                        </dd>
                      </div>
                    </dl>

                    {session.lastError ? (
                      <p className={styles.rowError} title={session.lastError}>
                        {session.lastError}
                      </p>
                    ) : null}

                    <div className={styles.cardFooter}>
                      {isStartable ? (
                        <div
                          className={styles.modeSwitch}
                          role="group"
                          aria-label={`Launch mode for ${session.name}`}
                        >
                          <button
                            type="button"
                            disabled={isBusy}
                            className={`${styles.modeSwitchBtn} ${
                              selectedMode === 'embedded' ? styles.modeSwitchBtnActive : ''
                            }`}
                            onClick={() => setSelectedMode(session.id, 'embedded')}
                          >
                            In App
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            className={`${styles.modeSwitchBtn} ${
                              selectedMode === 'external' ? styles.modeSwitchBtnActive : ''
                            }`}
                            onClick={() => setSelectedMode(session.id, 'external')}
                          >
                            New Window
                          </button>
                        </div>
                      ) : null}

                      <div className={styles.cardActions}>
                        {isStartable ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            className={`${styles.cardPrimaryBtn} ${styles.openFlexBtn}`}
                            title={
                              selectedMode === 'embedded'
                                ? 'Start browser inside Running Sessions tab'
                                : 'Start browser in a separate Chromium window'
                            }
                            onClick={() => handleStartSession(session)}
                          >
                            Start
                          </button>
                        ) : null}

                        {isActive && onNavigate ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            className={`${styles.cardPrimaryBtn} ${styles.openFlexBtn}`}
                            onClick={() => onNavigate('running-sessions')}
                          >
                            View Running
                          </button>
                        ) : null}

                        {isActive ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            className={styles.cardDangerBtn}
                            onClick={() => {
                              setSuccessMessage(null);
                              stopSession(session.id);
                            }}
                          >
                            Stop
                          </button>
                        ) : null}

                        {isStartable && !isConfirmingDelete ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            className={styles.cardSecondaryBtn}
                            onClick={() => {
                              clearError();
                              setSuccessMessage(null);
                              setConfirmDeleteId(session.id);
                            }}
                          >
                            Delete
                          </button>
                        ) : null}

                        <button
                          type="button"
                          disabled={isBusy}
                          className={styles.cardSecondaryBtn}
                          aria-expanded={profilePanelId === session.id}
                          onClick={() => {
                            const next = profilePanelId === session.id ? null : session.id;
                            setProfilePanelId(next);
                            if (next) profile.inspect(session.id);
                          }}
                        >
                          Profile
                        </button>
                      </div>
                    </div>

                    {isConfirmingDelete ? (
                      <div className={styles.confirmBar} role="region" aria-label="Confirm deletion">
                        <span className={styles.confirmText}>
                          Delete &ldquo;{session.name}&rdquo;? Metadata deletion keeps the profile on
                          disk. Purging permanently removes cookies, logins and storage and cannot
                          be undone.
                        </span>
                        <div className={styles.confirmActions}>
                          <button
                            type="button"
                            className={styles.cardSecondaryBtn}
                            onClick={() => setConfirmDeleteId(null)}
                            disabled={isBusy}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            className={styles.cardSecondaryBtn}
                            onClick={() => handleConfirmDelete(session, false)}
                            disabled={isBusy}
                          >
                            {isBusy ? 'Deleting...' : 'Delete metadata'}
                          </button>
                          <button
                            type="button"
                            className={styles.cardDangerBtn}
                            onClick={() => handleConfirmDelete(session, true)}
                            disabled={isBusy}
                          >
                            {isBusy ? 'Deleting...' : 'Delete & purge data'}
                          </button>
                          <button
                            type="button"
                            className={styles.cardSecondaryBtn}
                            onClick={() => handleConfirmDelete(session, false, true)}
                            disabled={isBusy}
                          >
                            {isBusy ? 'Working...' : 'Archive & delete metadata'}
                          </button>
                        </div>
                      </div>
                    ) : null}

                    {profilePanelId === session.id ? (
                      <div
                        className={styles.profilePanel}
                        role="region"
                        aria-label={`Profile inspector for ${session.name}`}
                      >
                        {(() => {
                          const inspection = profile.inspections[session.id];
                          if (!inspection) {
                            return <span className={styles.profileMuted}>Reading profile…</span>;
                          }
                          const rows = [
                            ['External', inspection.external],
                            ['Embedded', inspection.embedded],
                          ];
                          return (
                            <>
                              <div className={styles.profileHeader}>
                                <strong>Profile inspector</strong>
                                <span className={styles.profileMuted}>
                                  {formatBytes(inspection.totalSizeBytes)} •{' '}
                                  {inspection.totalFileCount} files • lock:{' '}
                                  {inspection.lockState}
                                </span>
                              </div>
                              <dl className={styles.profileMeta}>
                                {rows.map(([label, info]) => (
                                  <div key={label} className={styles.profileMetaRow}>
                                    <dt>{label}</dt>
                                    <dd title={info.path}>
                                      {info.exists
                                        ? `${formatBytes(info.sizeBytes)} • ${info.fileCount} files • ${info.lastModifiedAt || 'no timestamp'}`
                                        : 'not created yet'}
                                      {info.lock?.locked ? ` • locked by ${info.lock.ownerSessionId || 'unknown'}` : ''}
                                    </dd>
                                  </div>
                                ))}
                              </dl>
                              <div className={styles.profileActions}>
                                <button
                                  type="button"
                                  className={styles.cardSecondaryBtn}
                                  disabled={profile.busy || isActive}
                                  title={isActive ? 'Stop the session before exporting' : 'Export as a restorable bundle'}
                                  onClick={() => profile.exportProfile(session.id)}
                                >
                                  Export bundle…
                                </button>
                                <button
                                  type="button"
                                  className={styles.cardSecondaryBtn}
                                  disabled={profile.busy}
                                  onClick={() => profile.inspect(session.id)}
                                >
                                  Refresh
                                </button>
                              </div>
                              <span className={styles.profileMuted}>
                                Embedded profiles stay locked by this application until it
                                restarts; export or archive them after a restart if the export is
                                refused.
                              </span>
                            </>
                          );
                        })()}
                      </div>
                    ) : null}
                  </article>
                );
              })}
            </div>

            {totalPages > 1 ? (
              <nav className={styles.pagination} aria-label="Browser cards pagination">
                <button
                  type="button"
                  className={styles.pageBtn}
                  disabled={safePage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </button>

                <div className={styles.pageNumbers}>
                  {pageNumbers.map((num) => (
                    <button
                      key={num}
                      type="button"
                      className={`${styles.pageNumBtn} ${num === safePage ? styles.pageNumBtnActive : ''}`}
                      onClick={() => setCurrentPage(num)}
                      aria-current={num === safePage ? 'page' : undefined}
                    >
                      {num}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  className={styles.pageBtn}
                  disabled={safePage >= totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                >
                  Next
                </button>
              </nav>
            ) : null}
          </>
        )}
      </section>

      <section className={styles.cardsSection}>
        <div className={styles.sectionHeader}>
          <h3 className={styles.sectionTitle}>Profile Storage</h3>
          {profile.summary ? (
            <span className={styles.pageCountInfo}>
              {formatBytes(profile.summary.totalSizeBytes)} across {profile.summary.sessionCount}{' '}
              sessions • {profile.summary.archiveCount} archive(s),{' '}
              {formatBytes(profile.summary.archiveSizeBytes)}
            </span>
          ) : null}
        </div>

        <div className={styles.profileMaintenance}>
          <button
            type="button"
            className={styles.secondaryBtn}
            disabled={profile.busy}
            onClick={profile.importProfile}
          >
            Import profile bundle…
          </button>
          <button
            type="button"
            className={styles.secondaryBtn}
            disabled={profile.busy}
            onClick={profile.refreshSummary}
          >
            Refresh
          </button>
          <label className={styles.retentionField}>
            Retention age (days)
            <input
              type="number"
              min="1"
              max="3650"
              value={retentionDays}
              onChange={(e) => setRetentionDays(e.target.value)}
              className={styles.retentionInput}
            />
          </label>
          <button
            type="button"
            className={styles.secondaryBtn}
            disabled={profile.busy}
            onClick={() => profile.previewRetention(Number(retentionDays))}
          >
            Preview retention
          </button>
        </div>

        {profile.retentionPreview ? (
          profile.retentionPreview.candidates.length === 0 ? (
            <p className={styles.emptyState}>
              No stopped profile data older than {profile.retentionPreview.olderThanDays} days.
            </p>
          ) : (
            <div className={styles.retentionResults}>
              <ul className={styles.retentionList}>
                {profile.retentionPreview.candidates.map((candidate) => (
                  <li key={candidate.sessionId}>
                    {candidate.name} • {formatBytes(candidate.totalSizeBytes)} •{' '}
                    {candidate.ageDays} days old • lock: {candidate.lockState}
                  </li>
                ))}
              </ul>
              <div className={styles.profileActions}>
                <button
                  type="button"
                  className={styles.cardSecondaryBtn}
                  disabled={profile.busy}
                  onClick={() =>
                    profile.applyRetention(profile.retentionPreview.olderThanDays, 'archive')
                  }
                >
                  Archive {profile.retentionPreview.candidates.length} profile(s)
                </button>
                <button
                  type="button"
                  className={styles.cardDangerBtn}
                  disabled={profile.busy}
                  onClick={() => {
                    const count = profile.retentionPreview.candidates.length;
                    if (
                      window.confirm(
                        `Permanently delete profile data for ${count} session(s)? Cookies, logins and storage will be lost. This cannot be undone.`
                      )
                    ) {
                      profile.applyRetention(profile.retentionPreview.olderThanDays, 'delete');
                    }
                  }}
                >
                  Delete permanently
                </button>
              </div>
            </div>
          )
        ) : null}

        {profile.summary?.archives?.length ? (
          <details className={styles.archiveDetails}>
            <summary>Archives ({profile.summary.archives.length})</summary>
            <ul className={styles.retentionList}>
              {profile.summary.archives.slice(0, 20).map((archive) => (
                <li key={archive.archiveDir}>
                  {archive.sourceName || archive.name} • {formatBytes(archive.totalSizeBytes)} •{' '}
                  {archive.createdAt || 'unknown date'}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </section>
    </div>
  );
}
