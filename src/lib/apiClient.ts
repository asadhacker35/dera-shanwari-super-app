export interface SafeApiResult<T> {
  ok: boolean;
  data?: T;
  error?: string;
  isStaticHost?: boolean;
  serverUnavailable?: boolean;
  statusCode?: number;
}

export function getApiBaseUrl(): string {
  const raw =
    typeof import.meta !== 'undefined' && import.meta.env
      ? String((import.meta.env as Record<string, unknown>).VITE_API_BASE_URL || '')
      : '';
  const trimmed = raw.trim().replace(/^['"]+|['"]+$/g, '').trim().replace(/\/+$/, '');
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.origin}${cleanPath}`;
  } catch {
    return '';
  }
}

export function apiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const base = getApiBaseUrl();
  return base ? `${base}${cleanPath}` : cleanPath;
}

export function isStaticHostEnvironment(): boolean {
  if (typeof window === 'undefined') return false;
  if (getApiBaseUrl()) return false;
  const host = (window.location.hostname || '').toLowerCase();
  return (
    window.location.protocol === 'file:' ||
    host.endsWith('.github.io') ||
    host === 'github.io' ||
    host.endsWith('.netlify.app') ||
    host.endsWith('.pages.dev') ||
    host.endsWith('.web.app') ||
    host.endsWith('.firebaseapp.com') ||
    host === 'derashanwariseeray.cc.cd' ||
    host === 'www.derashanwariseeray.cc.cd' ||
    host === 'derashanwariss.cc.cd' ||
    host === 'www.derashanwariss.cc.cd'
  );
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function safeApiJsonFetch<T>(
  url: string,
  options?: RequestInit,
): Promise<SafeApiResult<T>> {
  const staticHost = isStaticHostEnvironment();
  const maxAttempts = staticHost ? 1 : 3;
  const resolvedUrl = apiUrl(url);
  const isSameOrigin = resolvedUrl.startsWith('/');
  let lastResult: SafeApiResult<T> = {
    ok: false,
    serverUnavailable: true,
    error: 'Unable to reach AI server. Please try again.',
  };

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const resp = await fetch(resolvedUrl, {
        ...(isSameOrigin ? {credentials: 'same-origin' as const} : {}),
        ...options,
      });
      const contentType = (resp.headers.get('content-type') || '').toLowerCase();

      if (!contentType.includes('application/json')) {
        if (staticHost) {
          return {
            ok: false,
            statusCode: resp.status,
            isStaticHost: true,
            serverUnavailable: true,
            error:
              'Cloud AI server is not attached on this static domain. Built-in local POS & Admin commands work directly with Firebase.',
          };
        }
        lastResult = {
          ok: false,
          statusCode: resp.status,
          isStaticHost: false,
          serverUnavailable: true,
          error:
            resp.status === 502 || resp.status === 503 || resp.status === 504 || resp.status === 404
              ? `AI server is waking up or temporarily unreachable (HTTP ${resp.status}).`
              : `Unexpected non-JSON response from AI server (HTTP ${resp.status}). Please refresh or retry.`,
        };
        if (attempt < maxAttempts) {
          await sleepMs(attempt === 1 ? 700 : 1600);
          continue;
        }
        return lastResult;
      }

      const parsed = (await resp.json()) as T & {error?: string};
      if (!resp.ok) {
        lastResult = {
          ok: false,
          statusCode: resp.status,
          serverUnavailable: resp.status === 502 || resp.status === 503 || resp.status === 504,
          error: parsed?.error || `Request failed with HTTP ${resp.status}`,
        };
        if (
          attempt < maxAttempts &&
          (resp.status === 502 || resp.status === 503 || resp.status === 504)
        ) {
          await sleepMs(attempt === 1 ? 700 : 1600);
          continue;
        }
        return lastResult;
      }

      return {ok: true, data: parsed, statusCode: resp.status};
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      lastResult = {
        ok: false,
        serverUnavailable: true,
        error: err instanceof Error ? err.message : 'Network error',
      };
      if (!isAbort && attempt < maxAttempts) {
        await sleepMs(attempt === 1 ? 700 : 1600);
        continue;
      }
      return lastResult;
    }
  }

  return lastResult;
}

export const PRINT_BRIDGE_MJS_SCRIPT = `// Dera Shanwari Local Thermal Print Bridge (Windows / macOS / Linux)
// Run with Node.js 18+: node dera-print-bridge.mjs
import http from 'http';
import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const PORT = 18080;
const PRINTER_SHARE = process.env.THERMAL_PRINTER_NAME || 'POS80';

const ALLOWED_ORIGINS = new Set(['https://dera-shanwari-super-app.web.app','https://dera-shanwari-super-app.firebaseapp.com','https://derashanwariseeray.cc.cd','https://www.derashanwariseeray.cc.cd','https://derashanwariss.cc.cd','https://www.derashanwariss.cc.cd']);
function originAllowed(origin) { return Boolean(origin) && (ALLOWED_ORIGINS.has(origin) || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)); }
const server = http.createServer((req, res) => {
  const origin = req.headers.origin || '';
  if (!originAllowed(origin)) { res.writeHead(403, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: false, error: 'Origin not allowed' })); return; }
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  if (req.method === 'GET' && req.url === '/status') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, printer: PRINTER_SHARE, platform: os.platform() }));
    return;
  }

  if (req.method === 'POST' && req.url === '/print') {
    let body = '';
    req.on('data', chunk => { body += chunk; if (body.length > 65536) req.destroy(); });
    req.on('end', () => {
      try {
        const { text } = JSON.parse(body || '{}');
        const tmpFile = path.join(os.tmpdir(), 'dera_receipt_' + Date.now() + '.txt');
        const escPos = '\\x1B\\x40' + String(text || '').slice(0, 32768) + '\\n\\n\\n\\x1D\\x56\\x00';
        fs.writeFileSync(tmpFile, escPos, 'binary');

        if (os.platform() === 'win32') {
          execFile('cmd', ['/c', 'copy', '/b', tmpFile, '\\\\\\\\localhost\\\\' + PRINTER_SHARE], (err) => {
            try { fs.unlinkSync(tmpFile); } catch {}
            res.writeHead(err ? 500 : 200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: !err, error: err?.message }));
          });
        } else {
          execFile('lp', ['-d', PRINTER_SHARE, '-o', 'raw', tmpFile], (err) => {
            try { fs.unlinkSync(tmpFile); } catch {}
            res.writeHead(err ? 500 : 200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: !err, error: err?.message }));
          });
        }
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: e.message }));
      }
    });
    return;
  }

  res.writeHead(404);
  res.end('Not found');
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('Dera Shanwari Print Bridge listening on http://127.0.0.1:' + PORT + ' -> ' + PRINTER_SHARE);
});
`;

export function downloadPrintBridgeScript(): void {
  const blob = new Blob([PRINT_BRIDGE_MJS_SCRIPT], {type: 'application/javascript;charset=utf-8'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'dera-print-bridge.mjs';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
