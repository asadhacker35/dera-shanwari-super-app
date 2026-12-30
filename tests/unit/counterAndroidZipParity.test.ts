import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const ANDROID_DIR = path.join(ROOT, 'Dera-Shanwari-Counter');
const JAVA_BASE = path.join(ANDROID_DIR, 'app', 'src', 'main', 'java', 'com', 'derashanwari', 'counter');
const RES_BASE = path.join(ANDROID_DIR, 'app', 'src', 'main', 'res');
const ZIP_PATH = path.join(ROOT, 'public', 'downloads', 'dera-shanwari-counter-android-codeassist.zip');

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

describe('Dera Shanwari Counter Android (Pure Java + XML) CodeAssist ZIP parity', () => {
  it('contains 100% pure Java + XML with zero Kotlin files', () => {
    const files = walkFiles(ANDROID_DIR);
    const kotlinFiles = files.filter((f) => f.endsWith('.kt') || f.endsWith('.kts'));
    assert.deepEqual(kotlinFiles, []);
    const javaFiles = files.filter((f) => f.endsWith('.java'));
    const xmlFiles = files.filter((f) => f.endsWith('.xml'));
    assert.ok(javaFiles.length >= 50, `Expected >= 50 Java files, found ${javaFiles.length}`);
    assert.ok(xmlFiles.length >= 40, `Expected >= 40 XML files, found ${xmlFiles.length}`);
  });

  it('includes all Counter Staff Portal screens and CodeAssist build files', () => {
    const requiredFiles = [
      path.join(ANDROID_DIR, 'build.gradle'),
      path.join(ANDROID_DIR, 'settings.gradle'),
      path.join(ANDROID_DIR, 'gradle.properties'),
      path.join(ANDROID_DIR, 'CODEASSIST_BUILD_GUIDE.txt'),
      path.join(ANDROID_DIR, 'app', 'build.gradle'),
      path.join(ANDROID_DIR, 'app', 'google-services.json'),
      path.join(JAVA_BASE, 'CounterApp.java'),
      path.join(JAVA_BASE, 'ui', 'activities', 'SplashActivity.java'),
      path.join(JAVA_BASE, 'ui', 'activities', 'LoginActivity.java'),
      path.join(JAVA_BASE, 'ui', 'activities', 'MainActivity.java'),
      path.join(JAVA_BASE, 'ui', 'activities', 'OrderDetailActivity.java'),
      path.join(JAVA_BASE, 'ui', 'activities', 'TableDetailActivity.java'),
      path.join(JAVA_BASE, 'ui', 'fragments', 'DashboardFragment.java'),
      path.join(JAVA_BASE, 'ui', 'fragments', 'PosMenuFragment.java'),
      path.join(JAVA_BASE, 'ui', 'fragments', 'OrdersQueueFragment.java'),
      path.join(JAVA_BASE, 'ui', 'fragments', 'TablesFragment.java'),
      path.join(JAVA_BASE, 'ui', 'fragments', 'WhatsAppImportFragment.java'),
      path.join(JAVA_BASE, 'ui', 'fragments', 'OffersFragment.java'),
      path.join(JAVA_BASE, 'ui', 'fragments', 'AiChatFragment.java'),
      path.join(JAVA_BASE, 'ui', 'fragments', 'PrintQueueFragment.java'),
      path.join(JAVA_BASE, 'ui', 'fragments', 'SyncHistoryFragment.java'),
      path.join(JAVA_BASE, 'ui', 'fragments', 'SettingsFragment.java'),
      path.join(RES_BASE, 'layout', 'fragment_offers.xml'),
      path.join(RES_BASE, 'layout', 'fragment_ai_chat.xml'),
      path.join(RES_BASE, 'drawable', 'ic_offers.xml'),
      path.join(RES_BASE, 'drawable', 'ic_ai_chat.xml'),
    ];
    for (const file of requiredFiles) {
      assert.ok(fs.existsSync(file), `Missing required Counter Android file: ${file}`);
    }
  });

  it('wires Offers, AI Assistant, Table Transfer/Reserve/Bump, and COD collection into Counter Java code', () => {
    const appGradle = fs.readFileSync(path.join(ANDROID_DIR, 'app', 'build.gradle'), 'utf8');
    assert.match(appGradle, /applicationId "com\.derashanwari\.counter"/);
    assert.match(appGradle, /androidx\.room:room-runtime:2\.6\.1/);
    assert.match(appGradle, /JavaVersion\.VERSION_17/);

    const mainActivity = fs.readFileSync(path.join(JAVA_BASE, 'ui', 'activities', 'MainActivity.java'), 'utf8');
    assert.match(mainActivity, /OffersFragment/);
    assert.match(mainActivity, /AiChatFragment/);

    const offersFrag = fs.readFileSync(path.join(JAVA_BASE, 'ui', 'fragments', 'OffersFragment.java'), 'utf8');
    assert.match(offersFrag, /collection\("dailyOffers"\)/);
    assert.match(offersFrag, /discountedPricePkr/);

    const apiClient = fs.readFileSync(path.join(JAVA_BASE, 'network', 'ApiClient.java'), 'utf8');
    assert.match(apiClient, /\/api\/ai\/portal-chat/);

    const tableDetail = fs.readFileSync(path.join(JAVA_BASE, 'ui', 'activities', 'TableDetailActivity.java'), 'utf8');
    assert.match(tableDetail, /transferTableOfflineFirst/);
    assert.match(tableDetail, /toggleReserveTableOfflineFirst/);
    assert.match(tableDetail, /settleAndReleaseTableWithDiscountOfflineFirst/);
    assert.match(tableDetail, /chooseVariantOrAdd/);

    const orderDetail = fs.readFileSync(path.join(JAVA_BASE, 'ui', 'activities', 'OrderDetailActivity.java'), 'utf8');
    assert.match(orderDetail, /collectOrderPaymentOfflineFirst/);
    assert.match(orderDetail, /bumpOrderOfflineFirst/);
  });

  it('produces a valid downloadable CodeAssist ZIP allowlisted in server.ts', () => {
    assert.ok(fs.existsSync(ZIP_PATH), 'Counter Android CodeAssist ZIP must exist in public/downloads/');
    const buf = fs.readFileSync(ZIP_PATH);
    assert.ok(buf.length > 100_000, `Expected ZIP > 100KB, got ${buf.length} bytes`);
    assert.equal(buf[0], 0x50);
    assert.equal(buf[1], 0x4b);
    assert.equal(buf[2], 0x03);
    assert.equal(buf[3], 0x04);

    const serverSrc = fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf8');
    assert.match(serverSrc, /dera-shanwari-counter-android-codeassist\.zip/);
  });
});
