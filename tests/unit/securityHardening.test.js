import { describe, it, expect, vi } from 'vitest';
import {
  isAllowedEmbeddedRedirectUrl,
  isAllowedEmbeddedUrl,
  isTrustedAppUrl,
  isTrustedIpcEvent,
} from '../../src/main/security/originPolicy.js';
import { createShutdownCoordinator } from '../../src/main/lifecycle/shutdown.js';

const WIN_RENDERER = 'E:\\AIknotsit-Office-Work\\Ak-Internal\\dist\\renderer\\index.html';
const POSIX_RENDERER = '/opt/ak-internal/dist/renderer/index.html';

describe('W-2 / RA-24 canonical origin validation (isTrustedAppUrl)', () => {
  it('accepts exact dev origin and rejects prefix collisions, credentials, and wrong schemes', () => {
    const devOpts = {
      isDev: true,
      devServerUrl: 'http://localhost:5173',
      rendererPath: WIN_RENDERER,
      platform: 'win32',
    };

    expect(isTrustedAppUrl('http://localhost:5173', devOpts)).toBe(true);
    expect(isTrustedAppUrl('http://localhost:5173/index.html', devOpts)).toBe(true);

    // Prefix collisions and alternative ports/schemes must be rejected.
    expect(isTrustedAppUrl('http://localhost:51730', devOpts)).toBe(false);
    expect(isTrustedAppUrl('http://localhost:51730/index.html', devOpts)).toBe(false);
    expect(isTrustedAppUrl('http://localhost:5173.attacker.com', devOpts)).toBe(false);
    expect(isTrustedAppUrl('https://localhost:5173', devOpts)).toBe(false);
    expect(isTrustedAppUrl('http://user:pass@localhost:5173', devOpts)).toBe(false);
    expect(isTrustedAppUrl('file:///E:/AIknotsit-Office-Work/Ak-Internal/dist/renderer/index.html', devOpts)).toBe(false);
    expect(isTrustedAppUrl('not-a-url', devOpts)).toBe(false);
  });

  it('rejects dev origin in production mode and enforces exact Windows file path with case normalization', () => {
    const prodWinOpts = {
      isDev: false,
      devServerUrl: 'http://localhost:5173',
      rendererPath: WIN_RENDERER,
      platform: 'win32',
    };

    expect(isTrustedAppUrl('http://localhost:5173', prodWinOpts)).toBe(false);
    expect(
      isTrustedAppUrl(
        'file:///E:/AIknotsit-Office-Work/Ak-Internal/dist/renderer/index.html',
        prodWinOpts
      )
    ).toBe(true);
    expect(
      isTrustedAppUrl(
        'file:///e:/aiknotsit-office-work/ak-internal/dist/renderer/index.html#overview',
        prodWinOpts
      )
    ).toBe(true);

    // Reject other local HTML files, traversal, query params, and SMB hosts.
    expect(isTrustedAppUrl('file:///C:/Users/public/evil.html', prodWinOpts)).toBe(false);
    expect(
      isTrustedAppUrl(
        'file:///E:/AIknotsit-Office-Work/Ak-Internal/dist/renderer/other.html',
        prodWinOpts
      )
    ).toBe(false);
    expect(
      isTrustedAppUrl(
        'file:///E:/AIknotsit-Office-Work/Ak-Internal/dist/renderer/../../evil.html',
        prodWinOpts
      )
    ).toBe(false);
    expect(
      isTrustedAppUrl(
        'file:///E:/AIknotsit-Office-Work/Ak-Internal/dist/renderer/index.html?x=1',
        prodWinOpts
      )
    ).toBe(false);
    expect(
      isTrustedAppUrl(
        'file://evil-host/E$/AIknotsit-Office-Work/Ak-Internal/dist/renderer/index.html',
        prodWinOpts
      )
    ).toBe(false);
  });

  it('enforces case sensitivity on POSIX production file paths', () => {
    const prodLinuxOpts = {
      isDev: false,
      devServerUrl: 'http://localhost:5173',
      rendererPath: POSIX_RENDERER,
      platform: 'linux',
    };

    expect(isTrustedAppUrl('file:///opt/ak-internal/dist/renderer/index.html', prodLinuxOpts)).toBe(
      true
    );
    expect(isTrustedAppUrl('file:///opt/ak-internal/dist/renderer/Index.html', prodLinuxOpts)).toBe(
      false
    );
    expect(isTrustedAppUrl('file:///opt/AK-Internal/dist/renderer/index.html', prodLinuxOpts)).toBe(
      false
    );
    expect(isTrustedAppUrl('file:///tmp/evil.html', prodLinuxOpts)).toBe(false);
  });
});

describe('IPC sender frame validation (isTrustedIpcEvent)', () => {
  const opts = {
    isDev: false,
    devServerUrl: 'http://localhost:5173',
    rendererPath: WIN_RENDERER,
    platform: 'win32',
  };

  it('accepts top-level frame with exact production renderer URL', () => {
    expect(
      isTrustedIpcEvent(
        {
          senderFrame: {
            parent: null,
            url: 'file:///E:/AIknotsit-Office-Work/Ak-Internal/dist/renderer/index.html',
          },
        },
        opts
      )
    ).toBe(true);
  });

  it('rejects missing frames, non-top-level subframes, and untrusted URLs', () => {
    expect(isTrustedIpcEvent(null, opts)).toBe(false);
    expect(isTrustedIpcEvent({}, opts)).toBe(false);
    expect(
      isTrustedIpcEvent(
        {
          senderFrame: {
            parent: { url: 'file:///E:/AIknotsit-Office-Work/Ak-Internal/dist/renderer/index.html' },
            url: 'file:///E:/AIknotsit-Office-Work/Ak-Internal/dist/renderer/index.html',
          },
        },
        opts
      )
    ).toBe(false);
    expect(
      isTrustedIpcEvent(
        {
          senderFrame: {
            parent: null,
            url: 'https://evil.example.com/',
          },
        },
        opts
      )
    ).toBe(false);
  });
});

describe('Embedded navigation & redirect policies', () => {
  it('allows http/https/about:blank for navigation and strictly http/https for redirects', () => {
    expect(isAllowedEmbeddedUrl('https://example.com')).toBe(true);
    expect(isAllowedEmbeddedUrl('http://127.0.0.1:8080/a')).toBe(true);
    expect(isAllowedEmbeddedUrl('about:blank')).toBe(true);
    expect(isAllowedEmbeddedUrl('file:///C:/Windows/win.ini')).toBe(false);
    expect(isAllowedEmbeddedUrl('javascript:alert(1)')).toBe(false);
    expect(isAllowedEmbeddedUrl('data:text/html,hi')).toBe(false);

    expect(isAllowedEmbeddedRedirectUrl('https://example.com/next')).toBe(true);
    expect(isAllowedEmbeddedRedirectUrl('http://127.0.0.1:8080/next')).toBe(true);
    expect(isAllowedEmbeddedRedirectUrl('about:blank')).toBe(false);
    expect(isAllowedEmbeddedRedirectUrl('file:///C:/Windows/win.ini')).toBe(false);
    expect(isAllowedEmbeddedRedirectUrl('javascript:alert(1)')).toBe(false);
    expect(isAllowedEmbeddedRedirectUrl('data:text/html,hi')).toBe(false);
  });
});

describe('Shutdown cleanup coordinator', () => {
  it('deduplicates concurrent session shutdowns and runs storage close once on quit', async () => {
    let resolveSessions;
    const shutdownSessions = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveSessions = resolve;
        })
    );
    const closeStorage = vi.fn();

    const coordinator = createShutdownCoordinator({ shutdownSessions, closeStorage });

    const p1 = coordinator.shutdownSessions();
    const p2 = coordinator.shutdownSessions();
    expect(shutdownSessions).toHaveBeenCalledTimes(1);
    expect(closeStorage).not.toHaveBeenCalled();

    const q1 = coordinator.shutdownForQuit();
    const q2 = coordinator.shutdownForQuit();
    expect(shutdownSessions).toHaveBeenCalledTimes(1);

    resolveSessions();
    await Promise.all([p1, p2, q1, q2]);
    expect(closeStorage).toHaveBeenCalledTimes(1);
  });

  it('catches shutdown errors without crashing', async () => {
    const errors = [];
    const coordinator = createShutdownCoordinator({
      shutdownSessions: async () => {
        throw new Error('worker failed');
      },
      closeStorage: () => {
        throw new Error('db close failed');
      },
      logger: { error: (msg, meta) => errors.push({ msg, meta }) },
    });

    await expect(coordinator.shutdownForQuit()).resolves.toBeUndefined();
    expect(errors).toHaveLength(2);
  });
});
