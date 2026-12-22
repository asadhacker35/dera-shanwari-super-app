import {createRoot} from 'react-dom/client';
import App from './App.tsx';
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
  window.dispatchEvent(new CustomEvent('gmp-auth-error'));
};
const origConsoleError = console.error;
console.error = (...args: unknown[]) => {
  origConsoleError.apply(console, args);
  const msg = args.map((a) => String(a)).join(' ');
  if (
    msg.includes('InvalidKeyMapError') ||
    msg.includes('ApiNotActivatedMapError') ||
    msg.includes('RefererNotAllowedMapError') ||
    msg.includes('MissingKeyMapError')
  ) {
    window.dispatchEvent(new CustomEvent('gmp-auth-error'));
  } else if (msg.includes('OverQuotaMapError') || msg.includes('QuotaExceededError')) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }
};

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
    createRoot(rootEl).render(<App />);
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
      })
      .catch(() => {});
  });
}
