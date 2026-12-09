import { useEffect, useRef, useState } from 'react';
import StatusPill from './StatusPill.jsx';
import styles from './EmbeddedBrowserPanel.module.css';

/**
 * Embedded Browser POC viewport + navigation bar backed by Electron WebContentsView.
 */
export default function EmbeddedBrowserPanel({
  session,
  navState,
  navError,
  onClearError,
  onClose,
  onNavigate,
  onBack,
  onForward,
  onReload,
  onSyncBounds,
  onSetVisible,
}) {
  const viewportRef = useRef(null);
  const [urlInput, setUrlInput] = useState(navState?.url || session.startUrl || 'https://example.com');

  useEffect(() => {
    if (navState?.url && navState.url !== 'about:blank') {
      setUrlInput(navState.url);
    }
  }, [navState?.url]);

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
        const clampedHeight = Math.max(0, Math.round(bottom - top));

        onSyncBounds(session.id, {
          x: Math.max(0, Math.round(rect.left)),
          y: Math.max(0, Math.round(top)),
          width: Math.max(0, Math.round(rect.width)),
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
  }, [session.id, onSyncBounds, onSetVisible]);

  function handleNavigateClick() {
    onNavigate(session.id, urlInput);
  }

  const displayError = navError || navState?.lastError || null;

  return (
    <section className={styles.panel} aria-label="Embedded Browser POC">
      <div className={styles.header}>
        <div className={styles.titleRow}>
          <h3 className={styles.title}>{session.name}</h3>
          <StatusPill
            status={navState?.isLoading ? 'loading' : 'ready'}
            label={navState?.isLoading ? 'Loading' : 'Embedded'}
          />
          {session.proxy ? (
            <span className={styles.proxyBadge}>
              Proxy: {session.proxy.server}
              {session.proxy.hasAuth ? ' (auth)' : ''}
            </span>
          ) : (
            <span className={styles.proxyBadge}>Direct</span>
          )}
        </div>

        <button type="button" className={styles.closeBtn} onClick={() => onClose(session.id)}>
          Close Embedded
        </button>
      </div>

      <div className={styles.toolbar}>
        <button
          type="button"
          className={styles.navBtn}
          onClick={() => onBack(session.id)}
          disabled={!navState?.canGoBack}
          title="Back"
        >
          Back
        </button>
        <button
          type="button"
          className={styles.navBtn}
          onClick={() => onForward(session.id)}
          disabled={!navState?.canGoForward}
          title="Forward"
        >
          Forward
        </button>
        <button
          type="button"
          className={styles.navBtn}
          onClick={() => onReload(session.id)}
          title="Reload"
        >
          Reload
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
            <button type="button" className={styles.dismissBtn} onClick={onClearError}>
              Dismiss
            </button>
          ) : null}
        </div>
      ) : null}

      <div ref={viewportRef} className={styles.viewport} data-testid="embedded-viewport">
        <span className={styles.viewportHint}>
          Embedded WebContentsView renders here ({navState?.title || navState?.url || 'ready'}).
        </span>
      </div>
    </section>
  );
}
