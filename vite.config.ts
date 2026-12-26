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
