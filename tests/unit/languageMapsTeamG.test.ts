import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  LANGUAGE_STORAGE_KEY,
  aiReplyLanguageInstruction,
  applyLanguageToDocument,
  commonText,
  containsUrduScript,
  directionForLanguage,
  looksLikeRomanUrdu,
  normalizeLanguage,
  orderStatusLabel,
  readStoredLanguage,
  storeLanguage,
} from '../../src/lib/i18n';
import {
  RESTAURANT_INFO,
  RESTAURANT_MAPS_URL,
  restaurantArea,
  restaurantName,
  restaurantServiceLabels,
  restaurantTimingLabel,
} from '../../src/lib/restaurantInfo';
import {sanitizeStaffErrorMessage} from '../../src/lib/staffErrorMessages';
import {resolveOrderStatusMeta} from '../../src/design/components';

function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    map,
  };
}

test('language choice localStorage mein yaad rehti hai, sirf en ya ur', () => {
  const storage = fakeStorage();
  assert.equal(readStoredLanguage(storage), 'en');
  storeLanguage('ur', storage);
  assert.equal(storage.map.get(LANGUAGE_STORAGE_KEY), 'ur');
  assert.equal(readStoredLanguage(storage), 'ur');
  storeLanguage('en', storage);
  assert.equal(readStoredLanguage(storage), 'en');
  assert.equal(normalizeLanguage('roman-urdu'), 'en');
  assert.equal(normalizeLanguage('ur'), 'ur');
  assert.equal(readStoredLanguage(fakeStorage({[LANGUAGE_STORAGE_KEY]: 'roman'})), 'en');
});

test('Urdu par RTL aur lang ur, English par LTR', () => {
  assert.equal(directionForLanguage('ur'), 'rtl');
  assert.equal(directionForLanguage('en'), 'ltr');
  const doc = {documentElement: {lang: 'en', dir: 'ltr', dataset: {} as Record<string, string>}};
  applyLanguageToDocument('ur', doc);
  assert.equal(doc.documentElement.lang, 'ur');
  assert.equal(doc.documentElement.dir, 'rtl');
  applyLanguageToDocument('en', doc);
  assert.equal(doc.documentElement.lang, 'en');
  assert.equal(doc.documentElement.dir, 'ltr');
});

test('button aur order status English ya Urdu script mein', () => {
  assert.equal(commonText('addItem', 'en'), 'ADD ITEM');
  assert.ok(containsUrduScript(commonText('addItem', 'ur')));
  assert.ok(containsUrduScript(commonText('printBill', 'ur')));
  assert.ok(containsUrduScript(commonText('clearTable', 'ur')));
  assert.equal(orderStatusLabel('preparing', 'en'), 'Preparing');
  assert.ok(containsUrduScript(orderStatusLabel('preparing', 'ur')));
  assert.ok(containsUrduScript(orderStatusLabel('out_for_delivery', 'ur')));
  assert.ok(containsUrduScript(orderStatusLabel('delivered_cod_due', 'ur')));
  assert.equal(resolveOrderStatusMeta('ready').label, 'Ready');
  assert.ok(containsUrduScript(resolveOrderStatusMeta('ready', null, null, 'ur').label));
  assert.ok(containsUrduScript(resolveOrderStatusMeta('delivered', null, 'unpaid', 'ur').label));
});

test('error English ya Urdu mein, Roman Urdu nahi', () => {
  assert.match(sanitizeStaffErrorMessage('Failed to fetch', undefined, 'en'), /Connection interrupted/);
  assert.ok(containsUrduScript(sanitizeStaffErrorMessage('Failed to fetch', undefined, 'ur')));
  assert.ok(containsUrduScript(sanitizeStaffErrorMessage('', undefined, 'ur')));
  assert.ok(containsUrduScript(sanitizeStaffErrorMessage('42501 row-level security', undefined, 'ur')));
});

test('Admin AI jawab hidayat Roman Urdu mana karti hai', () => {
  assert.match(aiReplyLanguageInstruction('en'), /only in English/);
  assert.match(aiReplyLanguageInstruction('en'), /Never reply in Roman Urdu/);
  assert.match(aiReplyLanguageInstruction('ur'), /only in Urdu script/);
  assert.match(aiReplyLanguageInstruction('ur'), /Never reply in Roman Urdu/);
});

test('maps link, jagah, timing aur service asal hukum ke mutabiq', () => {
  assert.equal(RESTAURANT_MAPS_URL, 'https://maps.app.goo.gl/eii1WuNZviRA1JZZ6');
  assert.equal(RESTAURANT_INFO.mapsUrl, RESTAURANT_MAPS_URL);
  assert.equal(restaurantName('en'), 'Dera Shanwari');
  assert.ok(containsUrduScript(restaurantName('ur')));
  assert.match(restaurantArea('en'), /Seeray, Mandi Bahauddin/);
  assert.ok(containsUrduScript(restaurantArea('ur')));
  assert.match(restaurantTimingLabel('en'), /Closes 12 am/);
  assert.ok(containsUrduScript(restaurantTimingLabel('ur')));
  assert.deepEqual(restaurantServiceLabels('en'), ['Order online', 'Pickup', 'Delivery']);
  assert.ok(restaurantServiceLabels('ur').every((label) => containsUrduScript(label)));
});

test('har chhe portal mein language button aur Customer mein maps card wiring hai', () => {
  const app = readFileSync(new URL('../../src/App.tsx', import.meta.url), 'utf8');
  for (const portal of ['customer', 'admin', 'counter', 'waiter', 'rider', 'kitchen']) {
    assert.match(app, new RegExp(`<LanguageToggle portal="${portal}" floating />`), portal);
  }
  assert.doesNotMatch(app, /document\.documentElement\.dir = 'ltr'/);
  const customer = readFileSync(new URL('../../src/components/CustomerApp.tsx', import.meta.url), 'utf8');
  assert.match(customer, /<RestaurantInfoCard \/>/);
  const card = readFileSync(new URL('../../src/components/RestaurantInfoCard.tsx', import.meta.url), 'utf8');
  assert.match(card, /RESTAURANT_INFO\.mapsUrl/);
  assert.match(card, /target="_blank"/);
  assert.match(card, /rel="noopener noreferrer"/);
  const toggle = readFileSync(new URL('../../src/components/LanguageToggle.tsx', import.meta.url), 'utf8');
  assert.match(toggle, /data-language-option="en"/);
  assert.match(toggle, /data-language-option="ur"/);
  assert.match(toggle, /اردو/);
  const css = readFileSync(new URL('../../src/index.css', import.meta.url), 'utf8');
  assert.match(css, /html\[lang="ur"\]/);
  assert.match(css, /--font-urdu: 'Noto Nastaliq Urdu'/);
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  assert.match(html, /Noto\+Nastaliq\+Urdu/);
  assert.match(html, /dera_language_v1/);
});

test('Roman Urdu server error staff screen par nahi jata, English ya Urdu fallback milta hai', () => {
  assert.equal(looksLikeRomanUrdu('Bill print claim nahi ho saka. Dobara koshish karein.'), true);
  assert.equal(looksLikeRomanUrdu('Bill print could not be claimed. Please retry.'), false);
  assert.equal(looksLikeRomanUrdu('بل پرنٹ نہیں ہو سکا۔ دوبارہ کوشش کریں۔'), false);
  const en = sanitizeStaffErrorMessage('Order nahi mila.', undefined, 'en');
  assert.match(en, /Something went wrong/);
  const ur = sanitizeStaffErrorMessage('Order nahi mila.', undefined, 'ur');
  assert.ok(containsUrduScript(ur));
  // Asal English error waisa hi rehta hai, maloomat zaya nahi hoti
  assert.equal(
    sanitizeStaffErrorMessage('Printer is offline.', undefined, 'en'),
    'Printer is offline.',
  );
  // Roman Urdu fallback bhi screen par nahi jata
  assert.ok(containsUrduScript(sanitizeStaffErrorMessage('', 'Dobara koshish karein', 'ur')));
});

test('DevicePairingPanel ki dikhne wali likhai English ya Urdu script, Roman label nahi', () => {
  const panel = readFileSync(
    new URL('../../src/components/DevicePairingPanel.tsx', import.meta.url),
    'utf8',
  );
  for (const roman of ['QR Scan Karo', 'Approve Karo', 'Device Band Karo', 'Device ka naam', 'Ya pairing code likho', 'pair nahi hua']) {
    assert.equal(panel.includes(roman), false, roman);
  }
  assert.match(panel, /Scan QR/);
  assert.match(panel, /کیو آر اسکین کریں/);
  assert.match(panel, /useAppLanguage/);
});
