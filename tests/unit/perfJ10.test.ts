import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {formatStaffFriendlyError, isFirestoreInternalError} from '../../src/lib/friendlyError';
import {getKarachiDateKey} from '../../src/lib/format';

const root = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

// J10 Hostinger Unlimited fast jaanch: ye pin is liye hain ke pehla load
// dobara bhaari na ho. Pehle entry preload raw 1,954,229 byte tha (vendor-pdf
// 781,404 + firestore 474,923 samet), ab 573,312 raw / 130,007 gzip hai.

test('J10 entry: ErrorBoundary Firebase SDK nahi kheenchta', () => {
  const boundary = read('src/components/ErrorBoundary.tsx');
  assert.ok(!boundary.includes("from '../firebase'"), 'ErrorBoundary firebase import kare to poora SDK entry mein aata hai');
  assert.ok(boundary.includes("from '../lib/friendlyError'"));
  const firebase = read('src/firebase.ts');
  assert.ok(
    firebase.includes("export {formatStaffFriendlyError, isFirestoreInternalError} from './lib/friendlyError';"),
    'purane import raaste ke liye re-export lazmi hai',
  );
});

test('J10 friendlyError: raw SDK ghalti saaf jumlay mein badalti hai', () => {
  assert.equal(isFirestoreInternalError(new Error('INTERNAL ASSERTION FAILED: x')), true);
  assert.equal(isFirestoreInternalError(new Error('kuch aur')), false);
  assert.match(formatStaffFriendlyError(new Error('permission-denied')), /Permission denied/);
  assert.match(formatStaffFriendlyError(new Error('Failed to fetch')), /Network connection/);
});

test('J10 vite: vendor-pdf group nahi, warna preload helper 781KB chunk entry mein phansata hai', () => {
  const vite = read('vite.config.ts');
  assert.ok(!vite.includes("name: 'vendor-pdf'"), 'vendor-pdf codeSplitting group wapas na lagao');
});

test('J10 chatbot: paanchon portal mein lazy, pehle load ke saath nahi', () => {
  for (const file of ['CustomerApp', 'CounterApp', 'RiderApp', 'WaiterApp', 'AdminLayout']) {
    const src = read(`src/components/${file}.tsx`);
    assert.ok(!src.includes("import {PortalAiChatBot} from './PortalAiChatBot';"), `${file} static chatbot import`);
    assert.ok(src.includes('LazyPortalAiChatBot'), `${file} lazy chatbot ghayab`);
    assert.ok(src.includes('<PortalAiChatBot'), `${file} chatbot istemal ghayab`);
  }
});

test('J10 polling: realtime live ho to safety poll 20s, warna 4s waisa hi', () => {
  const ctx = read('src/context/AdminDataContext.tsx');
  assert.ok(ctx.includes("realtimeLive = status === 'SUBSCRIBED'"));
  assert.ok(ctx.includes('realtimeLive && Date.now() - lastSqlPollAt < 20_000'));
  assert.ok(ctx.includes('}, 4000);'), 'realtime band ho to 4s poll lazmi hai, order late na ho');
});

test('J10 server static: gzip + hashed asset immutable cache, html no-cache', () => {
  const server = read('server.ts');
  assert.ok(server.includes("res.setHeader('Content-Encoding', 'gzip')"));
  assert.ok(server.includes("'public, max-age=31536000, immutable'"));
  assert.ok(server.includes("cacheControlFor"));
  assert.ok(server.includes("if (!filePath.startsWith(distDir + path.sep)) return next();"), 'path traversal rok lazmi');
});

test('J10 format: Karachi formatter cache, har call par naya Intl nahi', () => {
  const format = read('src/lib/format.ts');
  assert.ok(format.includes('const karachiDateKeyFmt = new Intl.DateTimeFormat'));
  assert.ok(format.includes('karachiDateKeyFmt.formatToParts(date)'));
  assert.match(getKarachiDateKey('2026-12-27T10:00:00.000Z'), /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(getKarachiDateKey('ghalat'), '');
});

test('J10 tasveer: branding icon halke, koi 512 icon 100KB se bara nahi', () => {
  const branding = path.join(root, 'public', 'branding');
  for (const portal of fs.readdirSync(branding)) {
    const dir = path.join(branding, portal);
    if (!fs.statSync(dir).isDirectory()) continue;
    for (const file of fs.readdirSync(dir)) {
      if (!file.endsWith('.png') || file.includes('original')) continue;
      const size = fs.statSync(path.join(dir, file)).size;
      assert.ok(size < 100_000, `${portal}/${file} ${size} byte, 100KB se bara hai`);
    }
  }
  assert.ok(fs.statSync(path.join(root, 'public', 'pwa-512x512.png')).size < 100_000);
});
