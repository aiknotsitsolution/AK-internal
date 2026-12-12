import { useEffect, useMemo, useRef, useState } from 'react';
import EmbeddedBrowserPanel from '../components/EmbeddedBrowserPanel.jsx';
import StatusPill from '../components/StatusPill.jsx';
import BatchProgressBanner from '../components/BatchProgressBanner.jsx';
import { useSessions } from '../hooks/useSessions.js';
import { useEmbeddedBrowser } from '../hooks/useEmbeddedBrowser.js';
import { SESSION_STATUS } from '../../shared/validation/session.js';
import {
  RUNNING_CARD_PAGE_SIZE,
  getAutoGridDimensions,
  paginateItems,
} from '../../shared/utils/gridLayout.js';
import { runSequentialBatch } from '../../shared/utils/batchRunner.js';
import styles from './RunningSessionsPage.module.css';

const PAGE_SIZE = RUNNING_CARD_PAGE_SIZE;
const STOP_STAGGER_DELAY_MS = 150;

export default function RunningSessionsPage({ onNavigate }) {
  const { sessions, error, clearError, stopSession, getSessionHealth } = useSessions();

  const runningSessions = useMemo(
    () =>
      sessions.filter(
        (s) =>
          s.status === SESSION_STATUS.RUNNING ||
          s.status === SESSION_STATUS.STARTING ||
          s.status === SESSION_STATUS.STOPPING
      ),
    [sessions]
  );

  const activeEmbeddedIds = useMemo(
    () => runningSessions.filter((s) => s.runtimeMode === 'embedded').map((s) => s.id),
    [runningSessions]
  );

  const {
    navStatesById,
    navErrorsById,
    clearNavError,
    closeEmbedded,
    navigate,
    goBack,
    goForward,
    reload,
    syncBounds,
    setVisible,
    openTab,
    selectTab,
    closeTab,
  } = useEmbeddedBrowser(activeEmbeddedIds);

  const [currentPage, setCurrentPage] = useState(1);
  const [fullViewId, setFullViewId] = useState(null);
  const [stoppingAll, setStoppingAll] = useState(false);
  const [stopProgress, setStopProgress] = useState(null);
  const [batchError, setBatchError] = useState(null);
  const [healthById, setHealthById] = useState({});
  const stopCancelledRef = useRef(false);

  // Poll live runtime health for the running cards. The interval is cleared
  // whenever the set of running sessions changes or the page unmounts.
  const runningIdKey = runningSessions.map((s) => s.id).join(',');
  useEffect(() => {
    const ids = runningIdKey ? runningIdKey.split(',') : [];
    if (ids.length === 0) {
      setHealthById({});
      return undefined;
    }

    let cancelled = false;
    const fetchAll = async () => {
      const entries = await Promise.all(
        ids.map(async (id) => [id, await getSessionHealth(id)])
      );
      if (!cancelled) {
        setHealthById(Object.fromEntries(entries.filter(([, health]) => health)));
      }
    };

    fetchAll();
    const timer = setInterval(fetchAll, 4000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [runningIdKey, getSessionHealth]);

  useEffect(() => {
    return () => {
      stopCancelledRef.current = true;
    };
  }, []);

  const {
    items: pagedSessions,
    safePage,
    totalPages,
    rangeStart,
    rangeEnd,
    pageNumbers,
  } = useMemo(
    () => paginateItems(runningSessions, currentPage, PAGE_SIZE),
    [runningSessions, currentPage]
  );

  useEffect(() => {
    if (currentPage !== safePage) {
      setCurrentPage(safePage);
    }
  }, [currentPage, safePage]);

  // Clear Full View automatically if the focused session stops.
  useEffect(() => {
    if (fullViewId && !runningSessions.some((s) => s.id === fullViewId)) {
      setFullViewId(null);
    }
  }, [fullViewId, runningSessions]);

  async function handleStopAll() {
    if (stoppingAll || runningSessions.length === 0) return;
    stopCancelledRef.current = false;
    setStoppingAll(true);
    setBatchError(null);
    clearError();
    clearNavError();

    const targets = [...runningSessions];

    try {
      const summary = await runSequentialBatch({
        items: targets,
        delayMs: STOP_STAGGER_DELAY_MS,
        isCancelled: () => stopCancelledRef.current,
        onProgress: ({ current, total, item }) => {
          setStopProgress({
            action: 'Stopping',
            current,
            total,
            itemName: item.name,
          });
        },
        formatFailure: (item, r) => `${item.name}: ${r?.error || 'Failed to stop'}`,
        task: (session) =>
          session.runtimeMode === 'embedded'
            ? closeEmbedded(session.id)
            : stopSession(session.id),
      });

      if (summary.failures.length > 0) {
        setBatchError(`Failed to stop: ${summary.failures.join(' | ')}`);
      }
    } finally {
      setStoppingAll(false);
      setStopProgress(null);
    }
  }

  const fullViewSession = fullViewId
    ? runningSessions.find((s) => s.id === fullViewId) || null
    : null;

  const displayedSessions = fullViewSession ? [fullViewSession] : pagedSessions;
  const { cols, rows } = getAutoGridDimensions(displayedSessions.length);
  const combinedError = batchError || error;

  return (
    <div className={styles.page}>
      {!fullViewSession ? (
        <header className={styles.header}>
          <div>
            <h2 className={styles.title}>Running Sessions</h2>
            <p className={styles.subtitle}>
              Live browser cards auto-adjust to fill the screen based on active session count (up to{' '}
              {PAGE_SIZE} per page).
            </p>
          </div>
          <div className={styles.headerActions}>
            {runningSessions.length > 0 ? (
              <span className={styles.countBadge}>
                Showing {rangeStart}–{rangeEnd} of {runningSessions.length} running
              </span>
            ) : null}
            {runningSessions.length > 0 ? (
              <button
                type="button"
                className={styles.dangerBtn}
                disabled={stoppingAll}
                title={`Stop all ${runningSessions.length} running session(s)`}
                onClick={handleStopAll}
              >
                {stoppingAll && stopProgress
                  ? `Stopping ${stopProgress.current}/${stopProgress.total}...`
                  : stoppingAll
                    ? 'Stopping...'
                    : 'Stop All'}
              </button>
            ) : null}
            {onNavigate ? (
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={() => onNavigate('sessions')}
              >
                + Open Another Session
              </button>
            ) : null}
          </div>
        </header>
      ) : null}

      {combinedError ? (
        <div className={styles.errorBanner} role="alert">
          <span>{combinedError}</span>
          <button
            type="button"
            className={styles.dismissBtn}
            onClick={() => {
              setBatchError(null);
              clearError();
            }}
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {!fullViewSession ? (
        <BatchProgressBanner
          progress={stopProgress}
          onCancel={() => {
            stopCancelledRef.current = true;
          }}
          testId="stop-all-progress"
        />
      ) : null}

      {runningSessions.length === 0 ? (
        <div className={styles.emptyCard}>
          <div className={styles.emptyContent}>
            <h3 className={styles.emptyTitle}>No browser sessions are running right now</h3>
            <p className={styles.emptyText}>
              Open a session from All Browser Sessions to watch and interact with live browsers
              here—1, 2, 3, or up to {PAGE_SIZE} cards auto-fit on this screen cleanly.
            </p>
            <div className={styles.emptyBtns}>
              {onNavigate ? (
                <>
                  <button
                    type="button"
                    className={styles.primaryBtn}
                    onClick={() => onNavigate('sessions')}
                  >
                    Go to All Browser Sessions
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={() => onNavigate('new-session')}
                  >
                    + New Session
                  </button>
                </>
              ) : null}
            </div>
          </div>
        </div>
      ) : (
        <div
          className={styles.browserGrid}
          style={{
            '--grid-cols': cols,
            '--grid-rows': rows,
          }}
          data-testid="running-browser-grid"
          data-visible-count={displayedSessions.length}
        >
          {displayedSessions.map((session) => {
            const isFull = fullViewSession?.id === session.id;
            const health = healthById[session.id] || null;
            if (session.runtimeMode === 'embedded') {
              return (
                <div key={session.id} className={styles.gridCell}>
                  <EmbeddedBrowserPanel
                    session={session}
                    navState={navStatesById[session.id] || null}
                    navError={navErrorsById[session.id] || null}
                    cardMode={!isFull}
                    isFullView={isFull}
                    onToggleFullView={(next) => setFullViewId(next ? session.id : null)}
                    onClearError={clearNavError}
                    onClose={closeEmbedded}
                    onNavigate={navigate}
                    onBack={goBack}
                    onForward={goForward}
                    onReload={reload}
                    onSyncBounds={syncBounds}
                    onSetVisible={setVisible}
                    onOpenTab={openTab}
                    onSelectTab={selectTab}
                    onCloseTab={closeTab}
                  />
                </div>
              );
            }

            // External Playwright Chromium window running card
            return (
              <article key={session.id} className={styles.externalCard}>
                <div className={styles.externalTop}>
                  <div className={styles.externalHeading}>
                    <h3 className={styles.externalTitle}>{session.name}</h3>
                    <StatusPill status="ready" label="Running" />
                    <span className={styles.externalTag}>New Window</span>
                  </div>
                  <button
                    type="button"
                    className={styles.dangerBtn}
                    onClick={() => stopSession(session.id)}
                  >
                    Stop
                  </button>
                </div>

                <div className={styles.externalBody}>
                  <p className={styles.externalHint}>
                    This session is open inside an independent external Chromium desktop window.
                  </p>
                  <dl className={styles.externalMeta}>
                    <div>
                      <dt>Network</dt>
                      <dd>{session.proxy ? session.proxy.server : 'Direct connection'}</dd>
                    </div>
                    <div>
                      <dt>Start URL</dt>
                      <dd>{session.startUrl || 'about:blank'}</dd>
                    </div>
                    {session.pid ? (
                      <div>
                        <dt>OS PID</dt>
                        <dd>{session.pid}</dd>
                      </div>
                    ) : null}
                    {health?.webRtcPolicy ? (
                      <div>
                        <dt>WebRTC</dt>
                        <dd>{health.webRtcPolicy}</dd>
                      </div>
                    ) : null}
                    {health?.downloads ? (
                      <div>
                        <dt>Downloads</dt>
                        <dd>
                          {health.downloads.blocked} blocked / {health.downloads.allowed} allowed
                        </dd>
                      </div>
                    ) : null}
                    {health?.proxyBlockedReason ? (
                      <div>
                        <dt>Proxy state</dt>
                        <dd>{health.proxyBlockedReason}</dd>
                      </div>
                    ) : null}
                    {health?.lastError ? (
                      <div>
                        <dt>Last error</dt>
                        <dd>{health.lastError}</dd>
                      </div>
                    ) : null}
                  </dl>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {!fullViewSession && totalPages > 1 ? (
        <nav className={styles.pagination} aria-label="Running sessions pagination">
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
    </div>
  );
}
