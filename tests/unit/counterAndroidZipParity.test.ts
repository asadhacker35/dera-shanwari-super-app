import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const ANDROID_PROJECTS = [
  {dir: 'Dera-Shanwari-Customer', pkg: 'com.derashanwari.customer', zip: 'dera-shanwari-customer-android-codeassist.zip'},
  {dir: 'Dera-Shanwari-Counter', pkg: 'com.derashanwari.counter', zip: 'dera-shanwari-counter-android-codeassist.zip'},
  {dir: 'Dera-Shanwari-Waiter', pkg: 'com.derashanwari.waiter', zip: 'dera-shanwari-waiter-android-codeassist.zip'},
  {dir: 'Dera-Shanwari-Rider', pkg: 'com.derashanwari.rider', zip: 'dera-shanwari-rider-android-codeassist.zip'},
  {dir: 'Dera-Shanwari-Admin', pkg: 'com.derashanwari.admin', zip: 'dera-shanwari-admin-android-codeassist.zip'},
];

const COUNTER_DIR = path.join(ROOT, 'Dera-Shanwari-Counter');
const COUNTER_KT = path.join(COUNTER_DIR, 'app', 'src', 'main', 'java', 'com', 'derashanwari', 'counter');
const COUNTER_ZIP = path.join(ROOT, 'public', 'downloads', 'dera-shanwari-counter-android-codeassist.zip');

function listFilesRecursive(dir: string): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFilesRecursive(full));
    else out.push(full);
  }
  return out;
}

describe('All 5 Dera Shanwari Android (100% Kotlin + Jetpack Compose) CodeAssist Projects', () => {
  it('all 5 projects are 100% pure Kotlin + Jetpack Compose with ZERO Java files and exact Gustov Ember theme', () => {
    for (const proj of ANDROID_PROJECTS) {
      const projRoot = path.join(ROOT, proj.dir);
      assert.ok(fs.existsSync(projRoot), `Missing Android project: ${proj.dir}`);
      const files = listFilesRecursive(projRoot);
      const ktFiles = files.filter((f) => f.endsWith('.kt'));
      const javaFiles = files.filter((f) => f.endsWith('.java'));
      assert.ok(ktFiles.length >= 10, `${proj.dir} should contain Kotlin source files`);
      assert.deepEqual(javaFiles, [], `${proj.dir} must contain ZERO Java files`);

      const appGradle = fs.readFileSync(path.join(projRoot, 'app', 'build.gradle'), 'utf8');
      assert.match(appGradle, new RegExp(`applicationId\\s+['"]${proj.pkg.replace(/\./g, '\\.')}['"]`));
      assert.match(appGradle, /compose true/);
      assert.match(appGradle, /JavaVersion\.VERSION_17/);
      assert.match(appGradle, /ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693/);

      // Ensure NO real google-services.json or keystore is committed
      assert.equal(fs.existsSync(path.join(projRoot, 'app', 'google-services.json')), false);
      assert.ok(fs.existsSync(path.join(projRoot, 'app', 'google-services.json.example')));
      assert.ok(fs.existsSync(path.join(projRoot, 'CODEASSIST_BUILD_GUIDE.txt')));

      // Verify Gustov Ember + Smart QR Bento theme tokens match the web Super App
      const colorKt = files.find((f) => f.endsWith(path.join('ui', 'theme', 'Color.kt')));
      assert.ok(colorKt, `${proj.dir} missing ui/theme/Color.kt`);
      const colorSrc = fs.readFileSync(colorKt, 'utf8');
      assert.match(colorSrc, /EA580C/i);
      assert.match(colorSrc, /0B1120/i);
      assert.match(colorSrc, /F7F8FA/i);
    }
  });

  it('includes all Counter Kotlin Compose screens and CodeAssist build files', () => {
    const requiredFiles = [
      path.join(COUNTER_DIR, 'build.gradle'),
      path.join(COUNTER_DIR, 'settings.gradle'),
      path.join(COUNTER_DIR, 'gradle.properties'),
      path.join(COUNTER_DIR, 'gradlew'),
      path.join(COUNTER_DIR, 'app', 'build.gradle'),
      path.join(COUNTER_DIR, 'app', 'src', 'main', 'AndroidManifest.xml'),
      path.join(COUNTER_KT, 'MainActivity.kt'),
      path.join(COUNTER_KT, 'ui', 'screens', 'LoginScreen.kt'),
      path.join(COUNTER_KT, 'ui', 'screens', 'DashboardScreen.kt'),
      path.join(COUNTER_KT, 'ui', 'screens', 'PosMenuScreen.kt'),
      path.join(COUNTER_KT, 'ui', 'screens', 'OrdersQueueScreen.kt'),
      path.join(COUNTER_KT, 'ui', 'screens', 'TablesScreen.kt'),
      path.join(COUNTER_KT, 'ui', 'screens', 'WhatsAppImportScreen.kt'),
      path.join(COUNTER_KT, 'ui', 'screens', 'OffersScreen.kt'),
      path.join(COUNTER_KT, 'ui', 'screens', 'AiChatScreen.kt'),
      path.join(COUNTER_KT, 'ui', 'screens', 'PrintQueueScreen.kt'),
      path.join(COUNTER_KT, 'ui', 'screens', 'SyncHistoryScreen.kt'),
      path.join(COUNTER_KT, 'ui', 'screens', 'SettingsScreen.kt'),
    ];
    for (const file of requiredFiles) {
      assert.ok(fs.existsSync(file), `Missing required Counter Kotlin file: ${file}`);
    }
  });

  it('wires Offers, AI Assistant, Table Transfer/Reserve/Bump, COD collection, and RawBT into Counter Kotlin code', () => {
    const offersSrc = fs.readFileSync(path.join(COUNTER_KT, 'ui', 'screens', 'OffersScreen.kt'), 'utf8');
    const repoSrc = fs.readFileSync(path.join(COUNTER_KT, 'data', 'repository', 'CounterRepository.kt'), 'utf8');
    const apiSrc = fs.readFileSync(path.join(COUNTER_KT, 'network', 'ApiClient.kt'), 'utf8');
    const rawbtSrc = fs.readFileSync(path.join(COUNTER_KT, 'printing', 'RawBtPrinterManager.kt'), 'utf8');

    assert.match(offersSrc + repoSrc, /dailyOffers/);
    assert.match(offersSrc + repoSrc, /discountedPricePkr/);
    assert.match(apiSrc, /\/api\/ai\/portal-chat/);
    assert.match(repoSrc, /transferTableOfflineFirst/);
    assert.match(repoSrc, /toggleReserveTableOfflineFirst/);
    assert.match(repoSrc, /settleAndReleaseTableWithDiscountOfflineFirst/);
    assert.match(repoSrc, /chooseVariantOrAdd/);
    assert.match(repoSrc, /collectOrderPaymentOfflineFirst/);
    assert.match(repoSrc, /bumpOrderOfflineFirst/);
    assert.match(rawbtSrc, /ru\.a402d\.rawbtprinter/);
  });

  it('produces valid downloadable CodeAssist ZIPs for all 5 apps allowlisted in server.ts', () => {
    const serverSrc = fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf8');
    for (const proj of ANDROID_PROJECTS) {
      assert.ok(serverSrc.includes(proj.zip), `server.ts must allowlist ${proj.zip}`);
      const zipPath = path.join(ROOT, 'public', 'downloads', proj.zip);
      assert.ok(fs.existsSync(zipPath), `Expected CodeAssist ZIP in public/downloads/: ${proj.zip}`);
      const buf = fs.readFileSync(zipPath);
      assert.ok(buf.length > 20_000, `Expected ZIP > 20KB, got ${buf.length} bytes for ${proj.zip}`);
      assert.equal(buf[0], 0x50);
      assert.equal(buf[1], 0x4b);
      assert.equal(buf[2], 0x03);
      assert.equal(buf[3], 0x04);
    }
    assert.ok(fs.existsSync(COUNTER_ZIP));
  });
});
