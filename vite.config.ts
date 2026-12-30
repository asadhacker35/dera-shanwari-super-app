import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';

const ROOT_DIR = import.meta.dirname;
const APP_MODE = (process.env.VITE_APP_MODE || 'dual').toLowerCase();
const BUILT_AT_ISO = new Date().toISOString();

export default defineConfig(({mode}) => {
  loadEnv(mode, process.cwd(), '');
  const BUILD_VERSION =
    mode === 'production'
      ? process.env.VITE_BUILD_VERSION || `ds-${Date.now().toString(36)}`
      : 'dev';

  return {
    base: './',
    publicDir: 'public',
    define: {
      'import.meta.env.VITE_BUILD_VERSION': JSON.stringify(BUILD_VERSION),
    },
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'dera-version-json-and-spa-fallback',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) return;
          const distDir = path.resolve(ROOT_DIR, 'dist');
          if (!fs.existsSync(distDir)) return;
          fs.writeFileSync(
            path.resolve(distDir, 'version.json'),
            JSON.stringify({version: BUILD_VERSION, builtAt: BUILT_AT_ISO, mode: APP_MODE}, null, 2),
          );
          const distIndex = path.resolve(distDir, 'index.html');
          if (fs.existsSync(distIndex)) {
            fs.copyFileSync(distIndex, path.resolve(distDir, '404.html'));
            fs.writeFileSync(path.resolve(distDir, '.nojekyll'), '');
          }
          const distDownloads = path.resolve(distDir, 'downloads');
          if (fs.existsSync(distDownloads)) {
            for (const entry of fs.readdirSync(distDownloads)) {
              if (entry.toLowerCase().endsWith('.zip')) {
                fs.rmSync(path.resolve(distDownloads, entry), {force: true});
              }
            }
          }
          // Never ship private AI Studio uploaded attachments in dist/
          const distAiStudio = path.resolve(distDir, 'assets', 'aistudio');
          if (fs.existsSync(distAiStudio)) {
            fs.rmSync(distAiStudio, {recursive: true, force: true});
          }
          // Inject ALL built JS/CSS assets into dist/sw-notifications.js for full offline precaching
          const distAssetsDir = path.resolve(distDir, 'assets');
          const distSwPath = path.resolve(distDir, 'sw-notifications.js');
          if (fs.existsSync(distAssetsDir) && fs.existsSync(distSwPath)) {
            const collectAssets = (dir: string, acc: string[] = []): string[] => {
              for (const dirent of fs.readdirSync(dir, {withFileTypes: true})) {
                const full = path.join(dir, dirent.name);
                if (dirent.isDirectory()) {
                  collectAssets(full, acc);
                } else if (/\.(js|css|woff2?|svg|png)$/i.test(dirent.name)) {
                  // Skip heavy on-demand chunks so initial phone download stays small & fast
                  if (/^(vendor-pdf|vendor-maps|persistentCache|PortalAiChatBot|ReportsAndAiView)-/i.test(dirent.name)) {
                    continue;
                  }
                  const rel = path.relative(distDir, full).split(path.sep).join('/');
                  acc.push(`./${rel}`);
                }
              }
              return acc;
            };
            const builtAssets = collectAssets(distAssetsDir).sort();
            const swSource = fs.readFileSync(distSwPath, 'utf8');
            const updatedSw = swSource
              .replace(
                "const ASSET_CACHE_NAME = 'dera-hashed-assets-v2';",
                `const ASSET_CACHE_NAME = 'dera-hashed-assets-${BUILD_VERSION}';`,
              )
              .replace(
                'const PRECACHE_BUILD_ASSETS = []; /* __DERA_BUILD_ASSETS__ */',
                `const PRECACHE_BUILD_ASSETS = ${JSON.stringify(builtAssets)};`,
              );
            fs.writeFileSync(distSwPath, updatedSw, 'utf8');
          }
        },
      },
    ],
    build: {
      assetsDir: 'assets',
      chunkSizeWarningLimit: 550,
      rolldownOptions: {
        output: {
          entryFileNames: 'assets/[name]-[hash].js',
          chunkFileNames: 'assets/[name]-[hash].js',
          assetFileNames: 'assets/[name]-[hash][extname]',
          codeSplitting: {
            groups: [
              {name: 'vendor-react', test: /node_modules\/(react|react-dom|scheduler)\//, priority: 30},
              {name: 'vendor-motion', test: /node_modules\/(framer-motion|motion-dom|motion-utils)\//, priority: 26},
              {name: 'vendor-firebase-auth', test: /node_modules\/(@firebase\/auth|firebase\/auth)\//, priority: 25},
              {name: 'vendor-firebase-firestore', test: /node_modules\/(@firebase\/firestore|firebase\/firestore)\//, priority: 24},
              {name: 'vendor-firebase-core', test: /node_modules\/(@firebase\/app|firebase\/app|@firebase\/util|@firebase\/component|@firebase\/logger)\//, priority: 23},
              {name: 'vendor-maps', test: /node_modules\/@vis\.gl\/react-google-maps\//, priority: 22},
              {name: 'vendor-pdf', test: /node_modules\/(jspdf|html2canvas|canvg|dompurify|fflate)\//, priority: 21},
              {name: 'vendor-icons', test: /node_modules\/lucide-react\//, priority: 20},
            ],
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
      entries: [
        'index.html',
        'src/App.tsx',
        'src/components/AdminPortalShell.tsx',
        'src/components/CounterApp.tsx',
        'src/components/WaiterApp.tsx',
        'src/components/RiderApp.tsx',
      ],
      holdUntilCrawlEnd: true,
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'lucide-react',
        'firebase/app',
        'firebase/auth',
        'firebase/firestore',
        'firebase/storage',
        'firebase/messaging',
        '@vis.gl/react-google-maps',
        'jspdf',
        'qrcode',
      ],
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true,
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {ignored: ['**/*.zip', '**/backups/**']},
    },
  };
});
