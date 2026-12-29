// Zahid hukum 27 Dec 2026: portal lock temporary hatao taake test ho sake.
// Ye bypass SIRF localhost par chalta hai. Live domain par hostname localhost
// nahi hota, is liye production mein ye kabhi on nahi ho sakta, chahe koi
// ?test=1 laga le. Wapas lock lagana aik switch hai: banner ka button ya
// URL mein ?test=0, choice localStorage mein yaad rehti hai.
// Test mode mein koi asal login nahi banta aur live data nahi aata, portal
// khali/test haalat mein khulta hai.

const STORAGE_KEY = 'dera_test_mode_v1';

export function isLocalhostHost(hostname: string): boolean {
  const host = String(hostname || '').toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
}

export function resolveTestMode(hostname: string, search: string, stored: string | null): boolean {
  if (!isLocalhostHost(hostname)) return false;
  try {
    const params = new URLSearchParams(search || '');
    const flag = params.get('test');
    if (flag === '0' || flag === 'off') return false;
    if (flag === '1' || flag === 'on') return true;
  } catch {
    // ignore
  }
  if (stored === 'off') return false;
  return true;
}

export function isTestMode(): boolean {
  if (typeof window === 'undefined') return false;
  let stored: string | null = null;
  try {
    stored = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    stored = null;
  }
  return resolveTestMode(window.location.hostname, window.location.search, stored);
}

export function setTestMode(on: boolean): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, on ? 'on' : 'off');
  } catch {
    // ignore
  }
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('test', on ? '1' : '0');
    window.location.href = url.toString();
  } catch {
    window.location.reload();
  }
}
