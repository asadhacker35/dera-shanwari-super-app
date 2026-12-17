import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

declare global {
  interface Window {
    __DERA_APP_MOUNTED__?: boolean;
    gm_authFailure?: () => void;
  }
}

// Google Maps Platform Tier-1 quota/auth defense listener
window.gm_authFailure = () => {
  window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
};
const origConsoleError = console.error;
console.error = (...args: unknown[]) => {
  origConsoleError.apply(console, args);
  const msg = args.map((a) => String(a)).join(' ');
  if (msg.includes('OverQuotaMapError') || msg.includes('QuotaExceededError')) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }
};

const rootEl = document.getElementById('root');
if (rootEl) {
  try {
    createRoot(rootEl).render(<App />);
    window.__DERA_APP_MOUNTED__ = true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    rootEl.innerHTML = `<div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:#060913;color:#f1f5f9;font-family:system-ui,sans-serif"><div style="max-width:440px;width:100%;background:#0f172a;border:1px solid #334155;border-radius:20px;padding:24px"><h2 style="margin:0 0 8px;color:#fb7185;font-size:18px">Startup Error</h2><p style="margin:0 0 16px;font-size:13px;color:#cbd5e1;word-break:break-word">${msg.replace(/[<>&]/g, '')}</p><button onclick="location.reload()" style="padding:10px 18px;border:0;border-radius:12px;background:#22d3ee;color:#020617;font-weight:700;cursor:pointer">Reload Page</button></div></div>`;
  }
}

// Register offline-first PWA Service Worker immediately so the site opens instantly without internet after first load
if (
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  (window.location.protocol === 'https:' || window.location.hostname === 'localhost')
) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker
      .register('./sw-notifications.js', {scope: './'})
      .catch(() => {});
  });
}
