import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

const ROOT_DIR = import.meta.dirname;
const APP_MODE = (process.env.VITE_APP_MODE || 'dual').toLowerCase();
const IS_CUSTOMER_ONLY = APP_MODE === 'customer';
const IS_COUNTER_ONLY = APP_MODE === 'counter';
const IS_WAITER_ONLY = APP_MODE === 'waiter';
const IS_RIDER_ONLY = APP_MODE === 'rider';
const IS_SINGLE_FILE = process.env.VITE_SINGLE_FILE === 'true';
const IS_AIDE_PRO = process.env.VITE_AIDE_PRO === 'true';

const BRAND_MODE_KEY = IS_CUSTOMER_ONLY
  ? 'customer'
  : IS_COUNTER_ONLY
    ? 'counter'
    : IS_WAITER_ONLY
      ? 'waiter'
      : IS_RIDER_ONLY
        ? 'rider'
        : 'admin';

const BRAND_CONFIG = {
  customer: {
    dir: 'branding/customer',
    icon192: './branding/customer/customer-icon-192.png',
    icon512: './branding/customer/customer-icon-512.png',
    maskable512: './branding/customer/customer-maskable-512.png',
    appleTouch: './branding/customer/apple-touch-icon.png',
    favicon: './branding/customer/favicon.png',
    themeColor: '#DC2626',
    backgroundColor: '#FFF8F2',
  },
  counter: {
    dir: 'branding/counter',
    icon192: './branding/counter/counter-icon-192.png',
    icon512: './branding/counter/counter-icon-512.png',
    maskable512: './branding/counter/counter-maskable-512.png',
    appleTouch: './branding/counter/apple-touch-icon.png',
    favicon: './branding/counter/favicon.png',
    themeColor: '#DC2626',
    backgroundColor: '#070709',
  },
  waiter: {
    dir: 'branding/waiter',
    icon192: './branding/waiter/waiter-icon-192.png',
    icon512: './branding/waiter/waiter-icon-512.png',
    maskable512: './branding/waiter/waiter-maskable-512.png',
    appleTouch: './branding/waiter/apple-touch-icon.png',
    favicon: './branding/waiter/favicon.png',
    themeColor: '#DC2626',
    backgroundColor: '#070709',
  },
  rider: {
    dir: 'branding/rider',
    icon192: './branding/rider/rider-icon-192.png',
    icon512: './branding/rider/rider-icon-512.png',
    maskable512: './branding/rider/rider-maskable-512.png',
    appleTouch: './branding/rider/apple-touch-icon.png',
    favicon: './branding/rider/favicon.png',
    themeColor: '#064E3B',
    backgroundColor: '#070709',
  },
  admin: {
    dir: 'branding/admin',
    icon192: './branding/admin/admin-icon-192.png',
    icon512: './branding/admin/admin-icon-512.png',
    maskable512: './branding/admin/admin-maskable-512.png',
    appleTouch: './branding/admin/apple-touch-icon.png',
    favicon: './branding/admin/favicon.png',
    themeColor: '#DC2626',
    backgroundColor: '#070709',
  },
}[BRAND_MODE_KEY];

const INLINE_SVG_FAVICON =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">' +
      '<rect x="8" y="8" width="496" height="496" rx="108" fill="#070709" stroke="#DC2626" stroke-width="20"/>' +
      '<text x="256" y="290" text-anchor="middle" font-family="Arial,sans-serif" font-weight="900" font-size="140" fill="#FACC15">DS</text>' +
      '</svg>',
  );

function isForbiddenPublicSupabaseKey(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('sb_secret_')) return true;
  if (trimmed.split('.').length === 3) {
    try {
      const payload = Buffer.from(
        trimmed.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'),
        'base64',
      ).toString('utf8');
      if (/"role"\s*:\s*"service_role"/i.test(payload)) return true;
    } catch {
      // non-JWT publishable key
    }
  }
  return false;
}

function normalizePublicSupabaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export default defineConfig(({mode}) => {
  const loadedEnv = loadEnv(mode, process.cwd(), '');
  const pickPublicEnv = (...names: string[]): string => {
    for (const name of names) {
      const fromFile = (loadedEnv[name] || '').trim();
      if (fromFile) return fromFile;
      const fromProcess = (process.env[name] || '').trim();
      if (fromProcess) return fromProcess;
    }
    return '';
  };

  const rawSupabaseUrl = pickPublicEnv(
    'VITE_SUPABASE_URL',
    'SUPABASE_URL',
    'NEXT_PUBLIC_SUPABASE_URL',
  );
  const rawSupabaseAnonKey = pickPublicEnv(
    'VITE_SUPABASE_ANON_KEY',
    'SUPABASE_ANON_KEY',
    'NEXT_PUBLIC_SUPABASE_ANON_KEY',
    'SUPABASE_PUBLISHABLE_KEY',
    'VITE_SUPABASE_PUBLISHABLE_KEY',
  );

  const resolvedSupabaseUrl = normalizePublicSupabaseUrl(rawSupabaseUrl);
  const isForbiddenAnon = isForbiddenPublicSupabaseKey(rawSupabaseAnonKey);
  if (isForbiddenAnon) {
    console.warn(
      '[vite.config] Blocked privileged secret/service_role key from browser build. Use only the public Publishable/Anon key.',
    );
  }
  const resolvedSupabaseAnonKey = isForbiddenAnon ? '' : rawSupabaseAnonKey;

  return {
    define: {
      'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(resolvedSupabaseUrl),
      'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify(resolvedSupabaseAnonKey),
    },
    base: process.env.VITE_BASE_PATH || './',
    publicDir: IS_SINGLE_FILE ? false : 'public',
    plugins: [
      react(),
      tailwindcss(),
      ...(!IS_SINGLE_FILE
        ? [
            VitePWA({
              registerType: 'autoUpdate',
              injectRegister: false,
              selfDestroying: true,
              includeAssets: [
                'pwa-192x192.png',
                'pwa-512x512.png',
                'pwa-maskable-512x512.png',
                'apple-touch-icon.png',
                'icon.svg',
                BRAND_CONFIG.favicon.replace(/^\.\//, ''),
                BRAND_CONFIG.appleTouch.replace(/^\.\//, ''),
                BRAND_CONFIG.icon192.replace(/^\.\//, ''),
                BRAND_CONFIG.icon512.replace(/^\.\//, ''),
                BRAND_CONFIG.maskable512.replace(/^\.\//, ''),
              ],
              manifest: {
                id: IS_CUSTOMER_ONLY || IS_COUNTER_ONLY || IS_WAITER_ONLY || IS_RIDER_ONLY
                  ? `./?app=${BRAND_MODE_KEY}`
                  : './?app=super',
                name: IS_CUSTOMER_ONLY
                  ? 'Dera Shanwari — Order Online'
                  : IS_COUNTER_ONLY
                    ? 'Dera Shanwari — Counter App'
                    : IS_WAITER_ONLY
                      ? 'Dera Shanwari — Waiter App'
                      : IS_RIDER_ONLY
                        ? 'Dera Shanwari — Rider App'
                        : 'Dera Shanwari Super App',
                short_name: IS_CUSTOMER_ONLY
                  ? 'Dera Shanwari'
                  : IS_COUNTER_ONLY
                    ? 'Dera Counter'
                    : IS_WAITER_ONLY
                      ? 'Dera Waiter'
                      : IS_RIDER_ONLY
                        ? 'Dera Rider'
                        : 'Dera Shanwari',
                description: IS_CUSTOMER_ONLY
                  ? 'Order authentic Shanwari Karahi, BBQ, and Fast Food online with GPS delivery, EasyPaisa, JazzCash & Cash on Delivery.'
                  : IS_COUNTER_ONLY
                    ? 'Mobile-first Counter Operations, Payment Collection, Khata & RawBT Printing for Dera Shanwari.'
                    : IS_WAITER_ONLY
                      ? 'Table Ordering & Kitchen Ticket Terminal for Dera Shanwari.'
                      : IS_RIDER_ONLY
                        ? 'Live Delivery Dispatch, Customer GPS Navigation & COD Handover for Dera Shanwari.'
                        : 'Unified Dera Shanwari Super App — Customer Ordering, Counter POS, Waiter Terminal, Rider Delivery, Daily Offers & Admin Control Center.',
                theme_color: BRAND_CONFIG.themeColor,
                background_color: BRAND_CONFIG.backgroundColor,
                display: 'standalone',
                orientation: 'any',
                start_url: './',
                scope: './',
                categories: ['food', 'business', 'productivity'],
                icons: [
                  {
                    src: IS_CUSTOMER_ONLY || IS_COUNTER_ONLY || IS_WAITER_ONLY || IS_RIDER_ONLY
                      ? BRAND_CONFIG.icon192
                      : './pwa-192x192.png',
                    sizes: '192x192',
                    type: 'image/png',
                    purpose: 'any',
                  },
                  {
                    src: IS_CUSTOMER_ONLY || IS_COUNTER_ONLY || IS_WAITER_ONLY || IS_RIDER_ONLY
                      ? BRAND_CONFIG.icon512
                      : './pwa-512x512.png',
                    sizes: '512x512',
                    type: 'image/png',
                    purpose: 'any',
                  },
                  {
                    src: IS_CUSTOMER_ONLY || IS_COUNTER_ONLY || IS_WAITER_ONLY || IS_RIDER_ONLY
                      ? BRAND_CONFIG.maskable512
                      : './pwa-maskable-512x512.png',
                    sizes: '512x512',
                    type: 'image/png',
                    purpose: 'maskable',
                  },
                ],
              },
              workbox: {
                cleanupOutdatedCaches: true,
                clientsClaim: false,
                skipWaiting: false,
                globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
                globIgnores: ['**/*.zip', 'assets/**', 'branding/**'],
                maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
                runtimeCaching: [
                  {
                    urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
                    handler: 'CacheFirst',
                    options: {
                      cacheName: 'google-fonts-cache',
                      expiration: {maxEntries: 15, maxAgeSeconds: 60 * 60 * 24 * 365},
                      cacheableResponse: {statuses: [0, 200]},
                    },
                  },
                  {
                    urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
                    handler: 'CacheFirst',
                    options: {
                      cacheName: 'gstatic-fonts-cache',
                      expiration: {maxEntries: 25, maxAgeSeconds: 60 * 60 * 24 * 365},
                      cacheableResponse: {statuses: [0, 200]},
                    },
                  },
                  {
                    urlPattern: /^https:\/\/botline-media\.s3\.ap-southeast-1\.amazonaws\.com\/.*/i,
                    handler: 'CacheFirst',
                    options: {
                      cacheName: 'dera-menu-images',
                      expiration: {maxEntries: 300, maxAgeSeconds: 60 * 60 * 24 * 60},
                      cacheableResponse: {statuses: [0, 200]},
                    },
                  },
                ],
              },
              devOptions: {
                enabled: false,
                type: 'module',
              },
            }),
          ]
        : []),
      {
        name: 'mode-html-and-flat-github-pages',
        apply: 'build',
        enforce: 'post',
        transformIndexHtml(html: string): string {
          const brandedHtml = html
            .replace(
              /<link rel="apple-touch-icon" href="[^"]*" \/>/,
              `<link rel="apple-touch-icon" href="${BRAND_CONFIG.appleTouch}" />`,
            )
            .replace(
              /<link rel="icon"[^>]*href="[^"]*" \/>/,
              `<link rel="icon" type="image/png" href="${BRAND_CONFIG.favicon}" />`,
            );
          if (IS_CUSTOMER_ONLY) {
            return brandedHtml
              .replace(/<html lang="en" class="dark">/, '<html lang="en">')
              .replace(/<title>.*?<\/title>/, '<title>Dera Shanwari — Order Online</title>')
              .replace(
                /<meta name="description" content=".*?" \/>/,
                '<meta name="description" content="Order authentic Shanwari Karahi, BBQ, and Fast Food online with GPS delivery, EasyPaisa, JazzCash & Cash on Delivery." />',
              )
              .replace(
                /<meta property="og:title" content=".*?" \/>/,
                '<meta property="og:title" content="Dera Shanwari — Order Online" />',
              )
              .replace(
                /<meta property="og:description" content=".*?" \/>/,
                '<meta property="og:description" content="Order authentic Shanwari Karahi, BBQ, and Fast Food online with GPS delivery, EasyPaisa, JazzCash & Cash on Delivery." />',
              )
              .replace(
                /<meta name="theme-color" content=".*?" \/>/,
                `<meta name="theme-color" content="${BRAND_CONFIG.themeColor}" />`,
              )
              .replace(
                /<meta name="apple-mobile-web-app-title" content=".*?" \/>/,
                '<meta name="apple-mobile-web-app-title" content="Dera Shanwari" />',
              )
              .replace(
                /class="bg-\[#060913\] text-slate-100 antialiased[^"]*"/,
                'class="bg-[#FFF8F2] text-stone-900 antialiased"',
              );
          }
          if (IS_COUNTER_ONLY) {
            return brandedHtml
              .replace(/<title>.*?<\/title>/, '<title>Dera Shanwari — Counter Operations App</title>')
              .replace(
                /<meta name="description" content=".*?" \/>/,
                '<meta name="description" content="Mobile-first Counter Operations, Payment Collection, Khata & RawBT Printing for Dera Shanwari." />',
              )
              .replace(
                /<meta property="og:title" content=".*?" \/>/,
                '<meta property="og:title" content="Dera Shanwari — Counter Operations App" />',
              )
              .replace(
                /<meta name="theme-color" content=".*?" \/>/,
                `<meta name="theme-color" content="${BRAND_CONFIG.themeColor}" />`,
              )
              .replace(
                /<meta name="apple-mobile-web-app-title" content=".*?" \/>/,
                '<meta name="apple-mobile-web-app-title" content="Dera Counter" />',
              );
          }
          if (IS_WAITER_ONLY) {
            return brandedHtml
              .replace(/<title>.*?<\/title>/, '<title>Dera Shanwari — Waiter Ordering App</title>')
              .replace(
                /<meta name="description" content=".*?" \/>/,
                '<meta name="description" content="Waiter and Table Ordering Terminal for Dera Shanwari Restaurant." />',
              )
              .replace(
                /<meta property="og:title" content=".*?" \/>/,
                '<meta property="og:title" content="Dera Shanwari — Waiter Ordering App" />',
              )
              .replace(
                /<meta name="theme-color" content=".*?" \/>/,
                `<meta name="theme-color" content="${BRAND_CONFIG.themeColor}" />`,
              )
              .replace(
                /<meta name="apple-mobile-web-app-title" content=".*?" \/>/,
                '<meta name="apple-mobile-web-app-title" content="Dera Waiter" />',
              );
          }
          if (IS_RIDER_ONLY) {
            return brandedHtml
              .replace(/<title>.*?<\/title>/, '<title>Dera Shanwari — Rider Delivery App</title>')
              .replace(
                /<meta name="description" content=".*?" \/>/,
                '<meta name="description" content="Live Rider Delivery, Customer GPS Map & COD Cash Handover App for Dera Shanwari." />',
              )
              .replace(
                /<meta property="og:title" content=".*?" \/>/,
                '<meta property="og:title" content="Dera Shanwari — Rider Delivery App" />',
              )
              .replace(
                /<meta name="theme-color" content=".*?" \/>/,
                `<meta name="theme-color" content="${BRAND_CONFIG.themeColor}" />`,
              )
              .replace(
                /<meta name="apple-mobile-web-app-title" content=".*?" \/>/,
                '<meta name="apple-mobile-web-app-title" content="Dera Rider" />',
              );
          }
          return brandedHtml;
        },
        generateBundle(_options, bundle): void {
          if (!IS_SINGLE_FILE) return;
          const htmlEntry = bundle['index.html'];
          if (!htmlEntry || htmlEntry.type !== 'asset') return;

          const cssChunks: string[] = [];
          const jsChunks: string[] = [];

          for (const [fileName, item] of Object.entries(bundle)) {
            if (fileName === 'index.html') continue;
            if (item.type === 'asset' && fileName.endsWith('.css')) {
              cssChunks.push(String(item.source));
              delete bundle[fileName];
            } else if (item.type === 'chunk') {
              jsChunks.push(item.code);
              delete bundle[fileName];
            }
          }

          const safeCss = cssChunks.join('\n').replace(/<\/style/gi, '<\\/style');
          const safeJs = jsChunks
            .join('\n')
            .replace(/<\/script/gi, '<\\/script')
            .replace(/`<!--/g, '`\\x3C!--');

          const bgHex = IS_CUSTOMER_ONLY
            ? '#FFF8F2'
            : IS_COUNTER_ONLY || IS_WAITER_ONLY || IS_RIDER_ONLY
              ? '#0f172a'
              : '#F5F7FA';
          const textHex = IS_CUSTOMER_ONLY
            ? '#1c1917'
            : IS_COUNTER_ONLY || IS_WAITER_ONLY || IS_RIDER_ONLY
              ? '#f8fafc'
              : '#172033';
          const accentHex = IS_CUSTOMER_ONLY
            ? '#EA580C'
            : IS_COUNTER_ONLY
              ? '#2563EB'
              : IS_WAITER_ONLY || IS_RIDER_ONLY
                ? '#10b981'
                : '#2563EB';
          const label = IS_CUSTOMER_ONLY
            ? 'Dera Shanwari'
            : IS_COUNTER_ONLY
              ? 'Dera Shanwari Counter App'
              : IS_WAITER_ONLY
                ? 'Dera Shanwari Waiter App'
                : IS_RIDER_ONLY
                  ? 'Dera Shanwari Rider App'
                  : 'Dera Shanwari Admin';

          const bootGuardScript = `<script>
(function(){
  try {
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
      navigator.serviceWorker.getRegistrations().then(function(regs){
        var stale = (regs || []).filter(function(r){
          var scriptUrl = (r.active && r.active.scriptURL) || (r.installing && r.installing.scriptURL) || '';
          return scriptUrl.indexOf('sw-notifications.js') === -1;
        });
        if (stale.length > 0) {
          Promise.all(stale.map(function(r){ return r.unregister(); })).catch(function(){});
        }
        navigator.serviceWorker.register('./sw-notifications.js', { scope: './' }).catch(function(){});
      }).catch(function(){});
    }
  } catch (e) {}
  function showBootErr(msg){
    if (window.__DERA_APP_MOUNTED__) return;
    var root = document.getElementById('root');
    if (!root) return;
    var safe = String(msg || 'Failed to load application script.').replace(/[<>&]/g, '');
    root.innerHTML = '<div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:${bgHex};color:${textHex};font-family:system-ui,-apple-system,sans-serif"><div style="max-width:440px;width:100%;background:#0f172a;color:#f1f5f9;border:1px solid #334155;border-radius:20px;padding:24px"><h2 style="margin:0 0 8px;color:#fb7185;font-size:18px">${label} — Load Issue</h2><p style="margin:0 0 16px;font-size:13px;color:#cbd5e1;line-height:1.5;word-break:break-word">' + safe + '</p><button onclick="location.reload()" style="padding:10px 18px;border:0;border-radius:12px;background:${accentHex};color:#020617;font-weight:700;cursor:pointer">Reload Page</button></div></div>';
  }
  window.addEventListener('error', function(ev){
    if (!window.__DERA_APP_MOUNTED__) { showBootErr((ev && (ev.message || (ev.error && ev.error.message))) || 'Runtime load error'); }
  });
  window.addEventListener('unhandledrejection', function(ev){
    if (!window.__DERA_APP_MOUNTED__) {
      var r = ev && ev.reason;
      showBootErr((r && r.message) || r || 'Unhandled startup rejection');
    }
  });
  setTimeout(function(){
    if (!window.__DERA_APP_MOUNTED__) {
      showBootErr('Browser blocked or failed to initialize the script. Check internet connection or tap Reload.');
    }
  }, 8000);
})();
</script>`;

          let html = String(htmlEntry.source);
          html = html
            .replace(/<script\b[^>]*type="module"[^>]*src="[^"]*"[^>]*><\/script>\s*/gi, '')
            .replace(/<link\b[^>]*rel="stylesheet"[^>]*href="[^"]*"[^>]*>\s*/gi, '')
            .replace(/<link\b[^>]*rel="(?:apple-touch-icon|icon|manifest)"[^>]*>\s*/gi, '')
            .replace(/<\/head>/i, () =>
              `<link rel="icon" type="image/svg+xml" href="${INLINE_SVG_FAVICON}" />\n` +
              `<link rel="apple-touch-icon" href="./apple-touch-icon.png" />\n` +
              `<link rel="manifest" href="./manifest.webmanifest" />\n` +
              `<style>html,body{margin:0;min-height:100vh;font-family:system-ui,-apple-system,sans-serif}html:not(.dark) body{background:#f8fafc;color:#0f172a}html.dark body{background:#060913;color:#f1f5f9}</style>\n` +
              `<style>${safeCss}</style>\n` +
              `${bootGuardScript}\n</head>`,
            )
            .replace(
              /<div id="root"><\/div>/i,
              () =>
                `<div id="root"><div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:${bgHex};color:${textHex};font-family:system-ui,-apple-system,sans-serif"><div style="padding:18px 24px;border-radius:18px;border:1px solid rgba(148,163,184,0.25);background:rgba(15,23,42,0.85);color:#e2e8f0;font-size:14px;font-weight:600">Loading ${label}...</div></div></div>`,
            )
            .replace(/<\/body>/i, () => `<script type="module">\n${safeJs}\n</script>\n</body>`);

          htmlEntry.source = html;
        },
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(ROOT_DIR, 'dist');
          // Exclude chat attachment directory
          const leakedAssetsDir = path.resolve(distDir, 'assets');
          if (fs.existsSync(leakedAssetsDir)) {
            fs.rmSync(leakedAssetsDir, {recursive: true, force: true});
          }
          // In AIDE Pro per-app builds, prune other apps' branding folders and unused root legacy icons
          if (IS_AIDE_PRO) {
            const brandingRoot = path.resolve(distDir, 'branding');
            if (fs.existsSync(brandingRoot)) {
              for (const entry of fs.readdirSync(brandingRoot)) {
                if (entry !== BRAND_MODE_KEY) {
                  fs.rmSync(path.resolve(brandingRoot, entry), {recursive: true, force: true});
                }
              }
            }
            for (const legacyFile of [
              'apple-touch-icon.png',
              'icon.svg',
              'pwa-192x192.png',
              'pwa-512x512.png',
              'pwa-maskable-512x512.png',
            ]) {
              const p = path.resolve(distDir, legacyFile);
              if (fs.existsSync(p)) fs.rmSync(p, {force: true});
            }
          }
          if (IS_SINGLE_FILE) {
            return;
          }
          // Generate GitHub Pages SPA 404 fallback and .nojekyll directly at root
          const distIndex = path.resolve(distDir, 'index.html');
          if (fs.existsSync(distIndex)) {
            fs.copyFileSync(distIndex, path.resolve(distDir, '404.html'));
            fs.writeFileSync(path.resolve(distDir, '.nojekyll'), '');
          }
        },
      },
    ],
    build: {
      assetsDir: '',
      assetsInlineLimit: IS_SINGLE_FILE ? 120 * 1024 : 4096,
      cssCodeSplit: false,
      rolldownOptions: {
        output: {
          codeSplitting: false,
          entryFileNames: IS_AIDE_PRO ? `js/${BRAND_MODE_KEY}.js` : 'app.js',
          chunkFileNames: IS_AIDE_PRO ? 'js/[name].js' : '[name].js',
          assetFileNames: (assetInfo: {names?: string[]; name?: string}) => {
            const firstName = assetInfo.names?.[0] || assetInfo.name || '';
            if (firstName.endsWith('.css')) {
              return IS_AIDE_PRO ? 'css/styles.css' : 'style.css';
            }
            return IS_AIDE_PRO ? 'images/[name][extname]' : '[name][extname]';
          },
        },
      },
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': ROOT_DIR,
      },
    },
    optimizeDeps: {
      entries: ['index.html'],
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
      ],
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true,
      hmr: process.env.DISABLE_HMR !== 'true',
      watch:
        process.env.DISABLE_HMR === 'true'
          ? null
          : {
              ignored: [
                '**/*.zip',
                '**/aide-pro-zips/**',
                '**/Customerapp/**',
                '**/Adminapp/**',
                '**/Counterapp/**',
                '**/Waiterapp/**',
                '**/Riderapp/**',
                '**/counter-app/**',
                '**/waiter-app/**',
                '**/rider-android/**',
                '**/release/**',
                '**/backups/**',
              ],
            },
    },
  };
});
