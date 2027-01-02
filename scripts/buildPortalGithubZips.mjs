#!/usr/bin/env node
/**
 * Builds 5 clean, standalone, GitHub-ready ZIP bundles in public/downloads/:
 *  1. dera-shanwari-customer-github.zip  (Customer Website)
 *  2. dera-shanwari-counter-github.zip   (Counter POS App)
 *  3. dera-shanwari-waiter-github.zip    (Waiter Terminal App)
 *  4. dera-shanwari-rider-github.zip     (Rider Delivery App)
 *  5. dera-shanwari-admin-github.zip     (Admin Control Center)
 *
 * Security & Isolation Guarantees:
 * - Static import-graph tracing includes ONLY the exact source files needed for each portal.
 * - ZERO .env files, ZERO secrets, ZERO service accounts, ZERO node_modules/dist/tests.
 * - All 5 repos connect to the exact same shared Firebase project & Supabase project via env vars.
 */
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'public', 'downloads');
const STAGING_ROOT = path.join(ROOT, '.tmp-portal-zips');

const FORBIDDEN_PATH_PATTERNS = [
  /^\.env($|\.(?!example$))/i,
  /\.pem$/i,
  /\.key$/i,
  /service[-_]?account.*\.json$/i,
  /firebase-adminsdk.*\.json$/i,
  /^node_modules\//,
  /^dist\//,
  /^\.git\//,
  /^\.playwright-cli\//,
  /^\.aistudio\//,
  /^tests\//,
  /^public\/downloads\//,
  /^public\/assets\/aistudio\//,
  /\.zip$/i,
];

const FORBIDDEN_SECRET_REGEX = /sb_secret_[A-Za-z0-9_-]{12,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|"private_key"\s*:\s*"-----BEGIN|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/;

const IMPORT_RE =
  /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

const SOURCE_EXTS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.json', '.css'];

function resolveLocalImport(fromFileRel, specifier) {
  if (!specifier || (!specifier.startsWith('./') && !specifier.startsWith('../'))) return null;
  const fromDir = path.dirname(path.join(ROOT, fromFileRel));
  const rawTarget = path.resolve(fromDir, specifier);
  const candidates = [
    rawTarget,
    ...SOURCE_EXTS.map((ext) => rawTarget + ext),
    ...SOURCE_EXTS.map((ext) => path.join(rawTarget, 'index' + ext)),
  ];
  for (const cand of candidates) {
    if (fs.existsSync(cand) && fs.statSync(cand).isFile()) {
      const rel = path.relative(ROOT, cand).split(path.sep).join('/');
      return rel;
    }
  }
  return null;
}

function collectDependencyGraph(entryFilesRel, virtualFileMap = {}) {
  const visited = new Set();
  const queue = [...entryFilesRel];

  while (queue.length > 0) {
    const rel = queue.shift();
    if (!rel || visited.has(rel)) continue;
    visited.add(rel);

    let content = null;
    if (Object.prototype.hasOwnProperty.call(virtualFileMap, rel)) {
      content = virtualFileMap[rel];
    } else {
      const abs = path.join(ROOT, rel);
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;
      if (/\.(ts|tsx|js|jsx|mjs|css)$/.test(rel)) {
        content = fs.readFileSync(abs, 'utf8');
      }
    }
    if (!content) continue;

    IMPORT_RE.lastIndex = 0;
    let match;
    while ((match = IMPORT_RE.exec(content)) !== null) {
      const spec = match[1] || match[2];
      const resolved = resolveLocalImport(rel, spec);
      if (resolved && !visited.has(resolved)) {
        queue.push(resolved);
      }
    }
  }

  return Array.from(visited).sort();
}

function walkDirRel(dirRel) {
  const absDir = path.join(ROOT, dirRel);
  if (!fs.existsSync(absDir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(absDir, {withFileTypes: true})) {
    const childRel = path.posix.join(dirRel, entry.name);
    if (FORBIDDEN_PATH_PATTERNS.some((re) => re.test(childRel))) continue;
    if (entry.isDirectory()) {
      results.push(...walkDirRel(childRel));
    } else if (entry.isFile()) {
      results.push(childRel);
    }
  }
  return results;
}

function buildStandaloneAppTsx(portal) {
  if (portal.id === 'customer') {
    return `import React, {Suspense, lazy} from 'react';
import {ErrorBoundary} from './components/ErrorBoundary';
import {OfflineBanner} from './design';

const CustomerApp = lazy(() =>
  import('./components/CustomerApp').then((m) => ({default: m.CustomerApp})),
);

export default function App() {
  const openExternalPortal = (target: string) => {
    const map: Record<string, string | undefined> = {
      admin: import.meta.env.VITE_ADMIN_APP_URL,
      counter: import.meta.env.VITE_COUNTER_APP_URL,
      waiter: import.meta.env.VITE_WAITER_APP_URL,
      rider: import.meta.env.VITE_RIDER_APP_URL,
    };
    const url = (map[target] || '').trim();
    if (url) window.location.href = url;
  };

  return (
    <ErrorBoundary>
      <OfflineBanner />
      <Suspense fallback={<div className="min-h-screen flex items-center justify-center">Loading Dera Shanwari...</div>}>
        <CustomerApp onOpenPortal={(p) => openExternalPortal(p)} />
      </Suspense>
    </ErrorBoundary>
  );
}
`;
  }

  if (portal.id === 'counter') {
    return `import React, {Suspense, lazy, useEffect, useState} from 'react';
import {ErrorBoundary} from './components/ErrorBoundary';
import {OfflineBanner} from './design';

const AdminDataProvider = lazy(() =>
  import('./context/AdminDataContext').then((m) => ({default: m.AdminDataProvider})),
);
const CounterApp = lazy(() =>
  import('./components/CounterApp').then((m) => ({default: m.CounterApp})),
);
const KitchenDisplayView = lazy(() =>
  import('./components/KitchenDisplayView').then((m) => ({default: m.KitchenDisplayView})),
);

function detectCounterView(): 'counter' | 'kitchen' {
  try {
    const params = new URLSearchParams(window.location.search);
    const mode = (params.get('mode') || params.get('app') || '').toLowerCase();
    const pathname = window.location.pathname.replace(/\\/+$/, '').toLowerCase();
    if (mode === 'kitchen' || pathname === '/kitchen' || pathname.endsWith('/kitchen')) {
      return 'kitchen';
    }
  } catch {
    // ignore URL errors
  }
  return 'counter';
}

export default function App() {
  const [view, setView] = useState<'counter' | 'kitchen'>(() => detectCounterView());

  useEffect(() => {
    const onPopState = () => setView(detectCounterView());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const exitToCustomer = () => {
    const url = (import.meta.env.VITE_CUSTOMER_WEB_URL || '').trim();
    if (url) window.location.href = url;
  };

  const handleSwitchPortal = (target: string) => {
    if (target === 'kitchen' || target === 'counter') {
      setView(target);
      try {
        const nextUrl = new URL(window.location.href);
        if (target === 'kitchen') nextUrl.searchParams.set('mode', 'kitchen');
        else nextUrl.searchParams.delete('mode');
        window.history.pushState({mode: target}, '', nextUrl.pathname + nextUrl.search);
      } catch {
        // ignore history errors
      }
      return;
    }
    const map: Record<string, string | undefined> = {
      admin: import.meta.env.VITE_ADMIN_APP_URL,
      waiter: import.meta.env.VITE_WAITER_APP_URL,
      rider: import.meta.env.VITE_RIDER_APP_URL,
      customer: import.meta.env.VITE_CUSTOMER_WEB_URL,
    };
    const url = (map[target] || '').trim();
    if (url) window.location.href = url;
  };

  return (
    <ErrorBoundary>
      <OfflineBanner />
      <Suspense fallback={<div className="min-h-screen flex items-center justify-center">{view === 'kitchen' ? 'Opening Kitchen Display...' : 'Opening Counter POS...'}</div>}>
        <AdminDataProvider disableAutoPrint>
          {view === 'kitchen' ? (
            <KitchenDisplayView onBackToCustomer={exitToCustomer} onSwitchPortal={handleSwitchPortal} />
          ) : (
            <CounterApp onOpenCustomerMenu={exitToCustomer} onSwitchPortal={handleSwitchPortal} />
          )}
        </AdminDataProvider>
      </Suspense>
    </ErrorBoundary>
  );
}
`;
  }

  if (portal.id === 'waiter') {
    return `import React, {Suspense, lazy} from 'react';
import {ErrorBoundary} from './components/ErrorBoundary';
import {OfflineBanner} from './design';

const AdminDataProvider = lazy(() =>
  import('./context/AdminDataContext').then((m) => ({default: m.AdminDataProvider})),
);
const WaiterApp = lazy(() =>
  import('./components/WaiterApp').then((m) => ({default: m.WaiterApp})),
);

export default function App() {
  const exitToCustomer = () => {
    const url = (import.meta.env.VITE_CUSTOMER_WEB_URL || '').trim();
    if (url) window.location.href = url;
  };

  return (
    <ErrorBoundary>
      <OfflineBanner />
      <Suspense fallback={<div className="min-h-screen flex items-center justify-center">Opening Waiter Terminal...</div>}>
        <AdminDataProvider disableAutoPrint>
          <WaiterApp onBackToCustomer={exitToCustomer} onOpenCustomerMenu={exitToCustomer} />
        </AdminDataProvider>
      </Suspense>
    </ErrorBoundary>
  );
}
`;
  }

  if (portal.id === 'rider') {
    return `import React, {Suspense, lazy} from 'react';
import {ErrorBoundary} from './components/ErrorBoundary';
import {OfflineBanner} from './design';

const RiderApp = lazy(() =>
  import('./components/RiderApp').then((m) => ({default: m.RiderApp})),
);

export default function App() {
  const exitToCustomer = () => {
    const url = (import.meta.env.VITE_CUSTOMER_WEB_URL || '').trim();
    if (url) window.location.href = url;
  };

  return (
    <ErrorBoundary>
      <OfflineBanner />
      <Suspense fallback={<div className="min-h-screen flex items-center justify-center">Opening Rider App...</div>}>
        <RiderApp onBackToCustomer={exitToCustomer} onOpenCustomerMenu={exitToCustomer} />
      </Suspense>
    </ErrorBoundary>
  );
}
`;
  }

  return `import React, {Suspense, lazy} from 'react';
import {ErrorBoundary} from './components/ErrorBoundary';
import {OfflineBanner} from './design';

const AdminDataProvider = lazy(() =>
  import('./context/AdminDataContext').then((m) => ({default: m.AdminDataProvider})),
);
const AdminPortalShell = lazy(() => import('./components/AdminPortalShell'));

export default function App() {
  const exitToCustomer = () => {
    const url = (import.meta.env.VITE_CUSTOMER_WEB_URL || '').trim();
    if (url) window.location.href = url;
  };

  return (
    <ErrorBoundary>
      <OfflineBanner />
      <Suspense fallback={<div className="min-h-screen flex items-center justify-center">Opening Admin Center...</div>}>
        <AdminDataProvider disableAutoPrint>
          <AdminPortalShell onOpenCustomerStorefront={exitToCustomer} />
        </AdminDataProvider>
      </Suspense>
    </ErrorBoundary>
  );
}
`;
}

function buildEnvExample(portal) {
  return `# Dera Shanwari — ${portal.title} (Standalone GitHub Repository)
# NEVER commit a real .env file to GitHub. Set these in your hosting provider (GitHub Actions vars / Vercel / Render / Cloud Run).

VITE_APP_MODE=${portal.id}
VITE_API_BASE_URL=https://dera-shanwari-super-app-46906385646.asia-south1.run.app
VITE_CUSTOMER_WEB_URL=https://derashanwariss.cc.cd/

# Shared Supabase Project (Operational Orders, Tables, Riders, Print Jobs)
VITE_SUPABASE_URL=https://ljxazpzltfnowsrhdgwe.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_SUPABASE_PUBLISHABLE_KEY
VITE_FIREBASE_VAPID_KEY=
VITE_GOOGLE_MAPS_API_KEY=

# Server-Only Secrets (configure ONLY on backend host, NEVER prefix with VITE_)
SUPABASE_URL=https://ljxazpzltfnowsrhdgwe.supabase.co
SUPABASE_SECRET_KEY=
FIREBASE_PROJECT_ID=gen-lang-client-0720723059
FIREBASE_SERVICE_ACCOUNT_JSON=
STAFF_CREDENTIAL_ENCRYPTION_KEY=
CORS_ORIGINS=https://derashanwariss.cc.cd,https://asadhacker35.github.io
GEMINI_API_KEY=
PORT=3000
`;
}

function buildGitignore() {
  return `node_modules/
dist/
.env
.env.*
!.env.example
*.pem
*.key
*service-account*.json
*firebase-adminsdk*.json
.DS_Store
*.log
`;
}

function buildReadme(portal) {
  return `# Dera Shanwari — ${portal.title}

Standalone GitHub-ready repository for the **${portal.title}** (\`VITE_APP_MODE=${portal.id}\`).

## Shared Hybrid Firebase + Supabase Backend
This standalone repository connects to the **exact same Firebase project** (Auth, Google Sign-In, Menu, Categories, Offers) and the **exact same Supabase project** (Orders, Tables, Riders, Print Jobs, Activity Logs) as the other Dera Shanwari apps — with **zero secrets bundled** in this archive.

## Quick Setup
1. Extract this ZIP and push to its own GitHub repository.
2. Copy \`.env.example\` to \`.env\` locally (or add the environment variables in Vercel / Render / Railway / Cloud Run).
3. Install and run:
   \`\`\`bash
   npm install
   npm run build
   npm start
   \`\`\`

## Security Notes
- No \`.env\`, service account JSON, or \`SUPABASE_SECRET_KEY\` is included in this ZIP.
- Unrelated portals are excluded from this repository to prevent accidental code or admin exposure.
`;
}

const PORTALS = [
  {
    id: 'customer',
    title: 'Customer Ordering Website',
    zipName: 'dera-shanwari-customer-github.zip',
    includeSupabaseSql: false,
    brandingDir: 'public/branding/customer',
  },
  {
    id: 'counter',
    title: 'Counter POS App',
    zipName: 'dera-shanwari-counter-github.zip',
    includeSupabaseSql: false,
    brandingDir: 'public/branding/counter',
  },
  {
    id: 'waiter',
    title: 'Waiter Terminal App',
    zipName: 'dera-shanwari-waiter-github.zip',
    includeSupabaseSql: false,
    brandingDir: 'public/branding/waiter',
  },
  {
    id: 'rider',
    title: 'Rider Delivery App',
    zipName: 'dera-shanwari-rider-github.zip',
    includeSupabaseSql: false,
    brandingDir: 'public/branding/rider',
  },
  {
    id: 'admin',
    title: 'Admin Control Center',
    zipName: 'dera-shanwari-admin-github.zip',
    includeSupabaseSql: true,
    brandingDir: 'public/branding/admin',
  },
];

const BASE_ROOT_FILES = [
  'package.json',
  'package-lock.json',
  '.npmrc',
  'eslint.config.mjs',
  'tsconfig.json',
  'vite.config.ts',
  'index.html',
  'firebase-applet-config.json',
  'firestore.rules',
];

const PUBLIC_ESSENTIAL_FILES = [
  'public/manifest.webmanifest',
  'public/sw.js',
  'public/sw-notifications.js',
  'public/apple-touch-icon.png',
  'public/favicon.ico',
  'public/icon.svg',
  'public/.nojekyll',
  'public/pwa-192x192.png',
  'public/pwa-512x512.png',
  'public/pwa-maskable-512x512.png',
];

fs.mkdirSync(OUT_DIR, {recursive: true});
fs.rmSync(STAGING_ROOT, {recursive: true, force: true});
fs.mkdirSync(STAGING_ROOT, {recursive: true});

const summary = [];

const STANDALONE_PORTAL_PREFETCH_TS = `/** Standalone portal repo stub — external portals are hosted in their own GitHub repositories. */
export function prefetchPortalChunk(_portal: string): void {}
export function prefetchPortalOnIdle(_portal: string): void {}
`;

for (const portal of PORTALS) {
  const stageDir = path.join(STAGING_ROOT, portal.id);
  fs.mkdirSync(stageDir, {recursive: true});

  const virtualAppTsx = buildStandaloneAppTsx(portal);
  const virtualFileMap = {
    'src/App.tsx': virtualAppTsx,
    'src/lib/portalPrefetch.ts': STANDALONE_PORTAL_PREFETCH_TS,
  };
  const graphFiles = collectDependencyGraph(
    ['src/main.tsx', 'src/App.tsx', 'server.ts'],
    virtualFileMap,
  );

  const fileSet = new Set([...BASE_ROOT_FILES, ...graphFiles, ...PUBLIC_ESSENTIAL_FILES]);
  fileSet.add(`public/manifests/${portal.id}.webmanifest`);
  // Include branding assets for this portal + shared dishes/icons if present
  for (const rel of walkDirRel(portal.brandingDir)) fileSet.add(rel);
  for (const rel of walkDirRel('public/dishes')) fileSet.add(rel);
  if (portal.includeSupabaseSql) {
    for (const rel of walkDirRel('supabase')) fileSet.add(rel);
  }

  let copiedCount = 0;
  for (const rel of Array.from(fileSet).sort()) {
    if (FORBIDDEN_PATH_PATTERNS.some((re) => re.test(rel))) continue;
    const dest = path.join(stageDir, rel);
    fs.mkdirSync(path.dirname(dest), {recursive: true});

    if (Object.prototype.hasOwnProperty.call(virtualFileMap, rel)) {
      fs.writeFileSync(dest, virtualFileMap[rel], 'utf8');
      copiedCount++;
      continue;
    }

    const srcAbs = path.join(ROOT, rel);
    if (!fs.existsSync(srcAbs) || !fs.statSync(srcAbs).isFile()) continue;

    // Secret scan on text files before packaging
    if (/\.(ts|tsx|js|jsx|mjs|json|css|html|sql|md|txt|webmanifest)$/.test(rel)) {
      const text = fs.readFileSync(srcAbs, 'utf8');
      if (FORBIDDEN_SECRET_REGEX.test(text)) {
        throw new Error(`SECURITY ABORT: Possible secret detected in ${rel} while packaging ${portal.id}`);
      }
    }
    fs.copyFileSync(srcAbs, dest);
    copiedCount++;
  }

  // Write clean repo hygiene files
  fs.writeFileSync(path.join(stageDir, '.env.example'), buildEnvExample(portal), 'utf8');
  fs.writeFileSync(path.join(stageDir, '.gitignore'), buildGitignore(), 'utf8');
  fs.writeFileSync(path.join(stageDir, 'README.md'), buildReadme(portal), 'utf8');
  copiedCount += 3;

  const zipPath = path.join(OUT_DIR, portal.zipName);
  if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);

  // Create clean standard ZIP using Python's built-in zipfile module
  execFileSync(
    'python3',
    [
      '-c',
      `import os, sys, zipfile
src, out = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
    for root, _, files in os.walk(src):
        for fn in sorted(files):
            full = os.path.join(root, fn)
            rel = os.path.relpath(full, src)
            zf.write(full, rel)
`,
      stageDir,
      zipPath,
    ],
    {stdio: 'inherit'},
  );

  const stat = fs.statSync(zipPath);
  summary.push({
    portal: portal.id,
    zip: `public/downloads/${portal.zipName}`,
    files: copiedCount,
    sizeKb: Math.round(stat.size / 1024),
  });
}

fs.rmSync(STAGING_ROOT, {recursive: true, force: true});

// Also package the 5 native Kotlin + Jetpack Compose CodeAssist Android projects
const ANDROID_CODEASSIST_PROJECTS = [
  {id: 'customer', dir: 'Dera-Shanwari-Customer', zipName: 'dera-shanwari-customer-android-codeassist.zip'},
  {id: 'counter', dir: 'Dera-Shanwari-Counter', zipName: 'dera-shanwari-counter-android-codeassist.zip'},
  {id: 'waiter', dir: 'Dera-Shanwari-Waiter', zipName: 'dera-shanwari-waiter-android-codeassist.zip'},
  {id: 'rider', dir: 'Dera-Shanwari-Rider', zipName: 'dera-shanwari-rider-android-codeassist.zip'},
  {id: 'admin', dir: 'Dera-Shanwari-Admin', zipName: 'dera-shanwari-admin-android-codeassist.zip'},
];

const ANDROID_SKIP_RE = /(?:^|\/)(?:\.gradle|build|\.idea|captures|screenshots-tmp)(?:\/|$)|(?:^|\/)local\.properties$|(?:^|\/)google-services\.json$|\.(?:apk|aab|jks|keystore|pem|key|p12)$/i;
const androidSummary = [];

for (const proj of ANDROID_CODEASSIST_PROJECTS) {
  const projRoot = path.join(ROOT, proj.dir);
  if (!fs.existsSync(projRoot)) continue;
  const zipPath = path.join(OUT_DIR, proj.zipName);
  if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);

  const countStr = execFileSync(
    'python3',
    [
      '-c',
      `import os, re, sys, zipfile
root_dir, folder_name, out_zip, skip_pat, sec_pat = sys.argv[1:6]
skip_re = re.compile(skip_pat, re.I)
sec_re = re.compile(sec_pat)
count = 0
with zipfile.ZipFile(out_zip, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
    for cur, dirs, files in os.walk(root_dir):
        dirs[:] = sorted([d for d in dirs if d not in {'.gradle', 'build', '.idea', 'captures', 'screenshots-tmp'}])
        for fn in sorted(files):
            full = os.path.join(cur, fn)
            rel = os.path.relpath(full, root_dir).replace(os.sep, '/')
            if skip_re.search(rel):
                continue
            if re.search(r'\\.(kt|kts|gradle|xml|properties|json|md|txt|pro)$', fn, re.I):
                txt = open(full, 'r', encoding='utf-8', errors='ignore').read()
                if sec_re.search(txt):
                    raise SystemExit(f'SECURITY ABORT: Secret pattern detected in {folder_name}/{rel}')
            zf.write(full, f'{folder_name}/{rel}')
            count += 1
print(count)
`,
      projRoot,
      proj.dir,
      zipPath,
      ANDROID_SKIP_RE.source,
      FORBIDDEN_SECRET_REGEX.source,
    ],
    {encoding: 'utf8'},
  ).trim();

  const stat = fs.statSync(zipPath);
  androidSummary.push({
    portal: proj.id,
    dir: proj.dir,
    zip: `public/downloads/${proj.zipName}`,
    files: Number(countStr) || 0,
    sizeKb: Math.round(stat.size / 1024),
  });
}

console.log(JSON.stringify({ok: true, bundles: summary, androidCodeAssist: androidSummary}, null, 2));
