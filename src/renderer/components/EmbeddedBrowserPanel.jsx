import { useEffect, useRef, useState } from 'react';
import StatusPill from './StatusPill.jsx';
import { EMBEDDED_MAX_TABS } from '../../shared/constants/defaults.js';
import styles from './EmbeddedBrowserPanel.module.css';

const HEIGHT_PRESETS = Object.freeze([
  { id: 'compact', label: 'Compact', height: 340 },
  { id: 'normal', label: 'Normal', height: 480 },
  { id: 'tall', label: 'Tall', height: 660 },
]);

const MIN_VIEWPORT_HEIGHT = 240;
const MAX_VIEWPORT_HEIGHT = 860;

/**
 * Embedded Browser viewport + navigation bar + window size / Full View controls
 * backed by Electron WebContentsView.
 */
export default function EmbeddedBrowserPanel({
  session,
  navState,
  navError,
  isFullView = false,
  cardMode = false,
  onToggleFullView,
  onClearError,
  onClose,
  onNavigate,
  onBack,
  onForward,
  onReload,
  onSyncBounds,
  onSetVisible,
  onOpenTab,
  onSelectTab,
  onCloseTab,
}) {
  const viewportRef = useRef(null);
  const [urlInput, setUrlInput] = useState(navState?.url || session.startUrl || 'https://example.com');
  const [viewportHeight, setViewportHeight] = useState(480);
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
  const [resizing, setResizing] = useState(false);

  useEffect(() => {
    if (navState?.url) {
      setUrlInput(navState.url === 'about:blank' ? '' : navState.url);
    }
  }, [navState?.url]);

  // Allow pressing Escape to leave Full View quickly.
  useEffect(() => {
    if (!isFullView || typeof onToggleFullView !== 'function') return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        onToggleFullView(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullView, onToggleFullView]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return undefined;

    let rafId = null;
    const measureAndSync = () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        const rect = el.getBoundingClientRect();
        const container = el.closest('main');
        const containerRect = container ? container.getBoundingClientRect() : null;

        // Hide native WebContentsView if viewport is scrolled outside visible container area.
        const visibleInContainer =
          rect.width > 0 &&
          rect.height > 0 &&
          (!containerRect ||
            (rect.bottom > containerRect.top && rect.top < containerRect.bottom));

        if (!visibleInContainer) {
          onSetVisible(session.id, false);
          return;
        }

        const top = containerRect ? Math.max(rect.top, containerRect.top) : rect.top;
        const bottom = containerRect ? Math.min(rect.bottom, containerRect.bottom) : rect.bottom;
        const clampedWidth = Math.max(0, Math.round(rect.width));
        const clampedHeight = Math.max(0, Math.round(bottom - top));

        setViewportSize((prev) =>
          prev.width === clampedWidth && prev.height === clampedHeight
            ? prev
            : { width: clampedWidth, height: clampedHeight }
        );

        onSyncBounds(session.id, {
          x: Math.max(0, Math.round(rect.left)),
          y: Math.max(0, Math.round(top)),
          width: clampedWidth,
          height: clampedHeight,
        });
      });
    };

    onSetVisible(session.id, true);
    measureAndSync();

    const resizeObserver = new ResizeObserver(measureAndSync);
    resizeObserver.observe(el);
    window.addEventListener('resize', measureAndSync);
    document.addEventListener('scroll', measureAndSync, { capture: true, passive: true });

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      window.removeEventListener('resize', measureAndSync);
      document.removeEventListener('scroll', measureAndSync, { capture: true });
      onSetVisible(session.id, false);
    };
  }, [session.id, onSyncBounds, onSetVisible, isFullView, viewportHeight]);

  function handleNavigateClick() {
    onNavigate(session.id, urlInput);
  }

  function startResizeDrag(e) {
    if (isFullView) return;
    e.preventDefault();
    const startY = e.clientY;
    const startH = viewportHeight;
    setResizing(true);

    const onMouseMove = (moveEvent) => {
      const next = Math.min(
        MAX_VIEWPORT_HEIGHT,
        Math.max(MIN_VIEWPORT_HEIGHT, Math.round(startH + (moveEvent.clientY - startY)))
      );
      setViewportHeight(next);
    };

    const onMouseUp = () => {
      setResizing(false);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  }

  const displayError = navError || navState?.lastError || null;
  const tabs = Array.isArray(navState?.tabs) ? navState.tabs : [];
  const activeTabCrashed = Boolean(navState?.crashed);

  return (
    <section
      className={`${styles.panel} ${cardMode ? styles.panelCardMode : ''} ${isFullView ? styles.panelFullView : ''} ${resizing ? styles.resizing : ''}`}
      aria-label={`In-App Browser: ${session.name}`}
    >
      <div className={styles.header}>
        <div className={styles.titleRow}>
          <h3 className={styles.title} title={session.name}>
            {session.name}
          </h3>
          <StatusPill
            status={navState?.isLoading ? 'loading' : 'ready'}
            label={navState?.isLoading ? 'Loading' : 'In App'}
          />
          {!cardMode && session.proxy ? (
            <span className={styles.proxyBadge}>
              Proxy: {session.proxy.server}
              {session.proxy.hasAuth ? ' (auth)' : ''}
            </span>
          ) : !cardMode ? (
            <span className={styles.proxyBadge}>Direct</span>
          ) : session.proxy ? (
            <span className={styles.proxyBadge} title={session.proxy.server}>
              Proxy
            </span>
          ) : null}
          {!cardMode && viewportSize.width > 0 ? (
            <span className={styles.sizeBadge}>
              {viewportSize.width} × {viewportSize.height}px
            </span>
          ) : null}
        </div>

        <div className={styles.windowControls}>
          {!isFullView && !cardMode ? (
            <div className={styles.presetGroup} role="group" aria-label="Window height presets">
              {HEIGHT_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className={`${styles.presetBtn} ${viewportHeight === preset.height ? styles.presetBtnActive : ''}`}
                  onClick={() => setViewportHeight(preset.height)}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          ) : null}

          {typeof onToggleFullView === 'function' ? (
            <button
              type="button"
              className={`${styles.fullViewBtn} ${isFullView ? styles.fullViewBtnActive : ''}`}
              onClick={() => onToggleFullView(!isFullView)}
              title={isFullView ? 'Exit Full View (Esc)' : 'Expand to Full View'}
            >
              {isFullView ? 'Exit Full View' : 'Full View'}
            </button>
          ) : null}

          <button type="button" className={styles.closeBtn} onClick={() => onClose(session.id)}>
            Stop
          </button>
        </div>
      </div>

      {tabs.length > 0 ? (
        <div className={styles.tabStrip} role="tablist" aria-label={`Browser tabs: ${session.name}`}>
          {tabs.map((tab) => (
            <div
              key={tab.id}
              className={`${styles.tab} ${tab.isActive ? styles.tabActive : ''} ${tab.crashed ? styles.tabCrashed : ''}`}
            >
              <button
                type="button"
                role="tab"
                aria-selected={tab.isActive}
                className={styles.tabSelect}
                title={tab.url || tab.id}
                onClick={() => onSelectTab(session.id, tab.id)}
              >
                <span className={styles.tabTitle}>
                  {tab.crashed ? 'Crashed: ' : ''}
                  {tab.title || tab.url || tab.id}
                </span>
                {tab.isLoading ? <span className={styles.tabLoading} aria-hidden="true" /> : null}
              </button>
              {tabs.length > 1 ? (
                <button
                  type="button"
                  className={styles.tabClose}
                  aria-label={`Close tab ${tab.title || tab.id}`}
                  title="Close tab"
                  onClick={() => onCloseTab(session.id, tab.id)}
                >
                  ×
                </button>
              ) : null}
            </div>
          ))}
          <button
            type="button"
            className={styles.newTabBtn}
            onClick={() => onOpenTab(session.id)}
            disabled={tabs.length >= EMBEDDED_MAX_TABS}
            title={
              tabs.length >= EMBEDDED_MAX_TABS
                ? `Maximum ${EMBEDDED_MAX_TABS} tabs reached`
                : 'Open a new tab'
            }
          >
            + Tab
          </button>
        </div>
      ) : null}

      <div className={styles.toolbar}>
        <button
          type="button"
          className={styles.navBtn}
          onClick={() => onBack(session.id)}
          disabled={!navState?.canGoBack}
          title="Back"
        >
          {cardMode ? '←' : 'Back'}
        </button>
        <button
          type="button"
          className={styles.navBtn}
          onClick={() => onForward(session.id)}
          disabled={!navState?.canGoForward}
          title="Forward"
        >
          {cardMode ? '→' : 'Forward'}
        </button>
        <button
          type="button"
          className={styles.navBtn}
          onClick={() => onReload(session.id)}
          title="Reload"
        >
          {cardMode ? '↻' : 'Reload'}
        </button>
        <input
          type="text"
          className={styles.urlInput}
          value={urlInput}
          onChange={(e) => setUrlInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') handleNavigateClick();
          }}
          placeholder="https://example.com"
          aria-label="Embedded browser URL"
        />
        <button type="button" className={styles.goBtn} onClick={handleNavigateClick}>
          Go
        </button>
      </div>

      {displayError ? (
        <div className={styles.errorBar} role="alert">
          <span>{displayError}</span>
          {navError ? (
            <button type="button" className={styles.dismissBtn} onClick={() => onClearError(session.id)}>
              Dismiss
            </button>
          ) : null}
        </div>
      ) : null}

      <div
        ref={viewportRef}
        className={`${styles.viewport} ${cardMode ? styles.viewportCardMode : ''} ${isFullView ? styles.viewportFullView : ''}`}
        style={isFullView || cardMode ? undefined : { height: `${viewportHeight}px` }}
        data-testid="embedded-viewport"
      >
        <span className={styles.viewportHint}>
          {activeTabCrashed
            ? 'This tab has crashed. Use Reload to recover or close it.'
            : navState?.title || navState?.url || 'Browser ready'}
        </span>
      </div>

      {!isFullView && !cardMode ? (
        <div
          className={styles.resizeHandle}
          onMouseDown={startResizeDrag}
          role="separator"
          aria-orientation="horizontal"
          aria-label="Drag to resize embedded browser height"
          title="Drag vertically to adjust browser window height"
        >
          <span className={styles.resizeGrip} />
        </div>
      ) : null}
    </section>
  );
}
