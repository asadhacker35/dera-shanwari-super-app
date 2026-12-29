import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {describe, test} from 'node:test';
import {
  buildDishShareText,
  buildDishShareUrl,
  parseDishIdParam,
  shareDish,
} from '../../src/lib/dishShare';

describe('dish share, Instagram concept se seekha', () => {
  test('share URL saaf hai, QR token table mode nahi jata', () => {
    const url = buildDishShareUrl('https://derashanwariss.cc.cd', '/', 'karahi_1');
    assert.equal(url, 'https://derashanwariss.cc.cd/?dish=karahi_1');
    assert.ok(!url?.includes('q='));
    assert.ok(!url?.includes('table'));
  });
  test('ghalat id reject', () => {
    for (const bad of ['../x', '', 'a'.repeat(129), 'a b', 'javascript:alert(1)', null]) {
      assert.equal(buildDishShareUrl('https://x.pk', '/', bad), null);
    }
  });
  test('parse sahi aur ghalat', () => {
    assert.equal(parseDishIdParam('?dish=tikka-2&table=5'), 'tikka-2');
    assert.equal(parseDishIdParam('?dish=../x'), null);
    assert.equal(parseDishIdParam(''), null);
  });
  test('share text English aur Urdu script, naam cap saaf', () => {
    assert.match(buildDishShareText('Chicken Karahi', 'en'), /Try this at Dera Shanwari/);
    assert.match(buildDishShareText('چکن کڑاہی', 'ur'), /ڈیرا شنواری/);
    assert.ok(buildDishShareText('x'.repeat(200), 'en').length < 120);
    assert.ok(!buildDishShareText('a\u0000b', 'en').includes('\u0000'));
  });
  test('share kamyab, clipboard nahi', async () => {
    let copied = false;
    const r = await shareDish(
      {name: 'Karahi', language: 'en', url: 'https://x.pk/?dish=1'},
      {share: async () => {}, writeClipboard: async () => { copied = true; }},
    );
    assert.equal(r, 'shared');
    assert.equal(copied, false);
  });
  test('cancel par clipboard zabardasti nahi', async () => {
    let copied = false;
    const abort = Object.assign(new Error('cancel'), {name: 'AbortError'});
    const r = await shareDish(
      {name: 'Karahi', language: 'en', url: 'https://x.pk/?dish=1'},
      {share: async () => { throw abort; }, writeClipboard: async () => { copied = true; }},
    );
    assert.equal(r, 'cancelled');
    assert.equal(copied, false);
  });
  test('share na ho to copy, dono na hon to failed', async () => {
    assert.equal(
      await shareDish({name: 'K', language: 'ur', url: 'https://x.pk/?dish=1'}, {writeClipboard: async () => {}}),
      'copied',
    );
    assert.equal(await shareDish({name: 'K', language: 'en', url: null}, {}), 'failed');
  });
  test('source pin, backend nahi, button hai', () => {
    const lib = readFileSync(new URL('../../src/lib/dishShare.ts', import.meta.url), 'utf8');
    assert.ok(!/fetch\(|XMLHttpRequest|server\.ts/.test(lib));
    const app = readFileSync(new URL('../../src/components/CustomerApp.tsx', import.meta.url), 'utf8');
    assert.ok(app.includes('data-testid="customer-share-dish"'));
    assert.ok(app.includes('parseDishIdParam'));
  });
});
