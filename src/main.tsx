import {createRoot} from 'react-dom/client';
import {MotionConfig} from 'framer-motion';
import App from './App.tsx';
import {
  classifyMapsErrorMessage,
  markGmpAuthFailed,
  markGmpQuotaExceeded,
} from './lib/mapsGuard';
import './index.css';

declare global {
  interface Window {
    __DERA_APP_MOUNTED__?: boolean;
    __DERA_SHOW_BOOT_ERROR__?: (msg: string, stack?: string) => void;
    __DERA_RESET_CACHE_AND_RELOAD__?: () => void;
    gm_authFailure?: () => void;
  }
}

const BUILD_VERSION = String(import.meta.env.VITE_BUILD_VERSION || 'dev');

// Google Maps Platform auth & quota listeners (never conflate key errors with quota exhaustion)
window.gm_authFailure = () => {
  markGmpAuthFailed();
};
window.addEventListener('vite:preloadError', (event) => {
  try {
    const guardKey = 'dera_bundle_auto_recovered_at';
    const lastAttempt = Number(sessionStorage.getItem(guardKey) || '0');
    if (!Number.isFinite(lastAttempt) || Date.now() - lastAttempt > 15_000) {
      sessionStorage.setItem(guardKey, String(Date.now()));
      event.preventDefault();
      window.location.reload();
    }
  } catch {
    // ignore storage errors
  }
});

// Recover once if Firestore SDK hits an unrecoverable internal watch-stream assertion (ID: ca9 / b815)
const isFirestoreAssertionError = (reason: unknown): boolean => {
  const msg = reason instanceof Error ? reason.message : String(reason || '');
  return (
    msg.includes('INTERNAL ASSERTION FAILED') ||
    msg.includes('Unexpected state (ID:') ||
    msg.includes('ID: b815') ||
    msg.includes('ID: ca9')
  );
};
const recoverFromFirestoreAssertionOnce = (reason: unknown, prevent?: () => void) => {
  if (!isFirestoreAssertionError(reason)) return;
  try {
    const guardKey = 'dera_fs_assertion_reloaded_at';
    const lastAttempt = Number(sessionStorage.getItem(guardKey) || '0');
    if (!Number.isFinite(lastAttempt) || Date.now() - lastAttempt > 60_000) {
      sessionStorage.setItem(guardKey, String(Date.now()));
      prevent?.();
      window.location.reload();
    } else {
      prevent?.();
    }
  } catch {
    // ignore storage errors
  }
};
window.addEventListener('unhandledrejection', (evt) => {
  recoverFromFirestoreAssertionOnce(evt.reason, () => evt.preventDefault());
});
window.addEventListener('error', (evt) => {
  recoverFromFirestoreAssertionOnce(evt.error || evt.message, () => evt.preventDefault());
});
if (!window.__GMP_ERROR_HOOKED__) {
  window.__GMP_ERROR_HOOKED__ = true;
  const origConsoleError = console.error;
  console.error = (...args: unknown[]) => {
    const msg = args
      .map((a) => {
        if (a instanceof Error) return `${a.message} ${a.stack || ''}`;
        return String(a);
      })
      .join(' ');
    const kind = classifyMapsErrorMessage(msg);
    if (kind === 'auth') {
      markGmpAuthFailed();
    } else if (kind === 'quota') {
      markGmpQuotaExceeded();
    }
    origConsoleError.apply(console, args);
  };
  window.addEventListener('error', (evt) => {
    const stack = evt.error instanceof Error ? evt.error.stack || '' : '';
    if (/^script error\.?$/i.test((evt.message || '').trim()) && !evt.filename && !stack) {
      return;
    }
    const kind = classifyMapsErrorMessage(`${evt.message || ''} ${stack}`, evt.filename || '');
    if (kind === 'auth') {
      markGmpAuthFailed();
    } else if (kind === 'quota') {
      markGmpQuotaExceeded();
    }
  });
}

// Build-version check: auto-clear cache once and reload if /version.json differs from loaded bundle
async function checkBuildVersionOnce(): Promise<void> {
  if (
    typeof window === 'undefined' ||
    import.meta.env.DEV ||
    BUILD_VERSION === 'dev'
  ) {
    return;
  }
  try {
    const resp = await fetch(`./version.json?t=${Date.now()}`, {cache: 'no-store'});
    if (!resp.ok) return;
    const data = (await resp.json()) as {version?: string};
    if (!data?.version || data.version === 'dev') return;
    if (data.version === BUILD_VERSION) {
      sessionStorage.removeItem('dera_version_reloaded');
      return;
    }
    if (sessionStorage.getItem('dera_version_reloaded') === data.version) return;
    sessionStorage.setItem('dera_version_reloaded', data.version);
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set('v', data.version);
    window.location.replace(nextUrl.toString());
  } catch {
    // Offline or dev server without version.json — ignore silently
  }
}

const rootEl = document.getElementById('root');
if (rootEl) {
  try {
    createRoot(rootEl).render(
      <MotionConfig reducedMotion="user">
        <App />
      </MotionConfig>
    );
    window.__DERA_APP_MOUNTED__ = true;
    try {
      sessionStorage.removeItem('dera_chunk_reloaded');
    } catch {
      // ignore storage errors
    }
    void checkBuildVersionOnce();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const stack = err instanceof Error ? err.stack || '' : '';
    if (window.__DERA_SHOW_BOOT_ERROR__) {
      window.__DERA_SHOW_BOOT_ERROR__(msg, stack);
    }
  }
}

// Single authoritative Service Worker registration (./sw-notifications.js)
// Unregisters any legacy/conflicting service workers immediately.
if (
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  (window.location.protocol === 'https:' ||
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1')
) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker
      .getRegistrations()
      .then(async (regs) => {
        const legacy = (regs || []).filter((reg) => {
          const scriptUrl =
            reg.active?.scriptURL || reg.waiting?.scriptURL || reg.installing?.scriptURL || '';
          return scriptUrl !== '' && !scriptUrl.includes('sw-notifications.js');
        });
        if (legacy.length > 0) {
          await Promise.all(legacy.map((r) => r.unregister().catch(() => false)));
        }
        const registration = await navigator.serviceWorker.register('./sw-notifications.js', {
          scope: './',
          updateViaCache: 'none',
        });
        void registration.update().catch(() => {});
        // Offline order cache Chrome saaf na kare, band app par bhi sync try ho.
        try { await navigator.storage.persist(); } catch { /* purana browser */ }
        try {
          const SyncManager = (registration as unknown as {sync?: {register: (tag: string) => Promise<void>}}).sync;
          await SyncManager?.register('dera-offline-sync');
        } catch { /* Background Sync har browser mein nahi hota */ }
      })
      .catch(() => {});
  });
}
