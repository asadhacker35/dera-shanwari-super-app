import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {describe, it} from 'node:test';

// Team C, 29 Dec 2026. Zahid hukum: Waiter ko Print Bill / View Bill / table
// release bilkul nahi, sirf Counter/Admin. canPrintBills flag se bhi na khule.
const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const WAITER_JAVA =
  'Dera-Shanwari-Waiter/app/src/main/java/com/derashanwari/waiter';

function waiterNativeMain(): string {
  const base = path.join(ROOT, WAITER_JAVA);
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.java')) files.push(full);
    }
  };
  walk(base);
  return files.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
}

describe('Team C Waiter Print Bill / View Bill / release band', () => {
  it('native Waiter: canPrintBills flag parha hi nahi jata, session mein field nahi', () => {
    const auth = read(`${WAITER_JAVA}/auth/WaiterAuthManager.java`);
    assert.doesNotMatch(auth, /getBoolean\("canPrintBills"\)/);
    assert.doesNotMatch(auth, /session\.canPrintBills/);
    const session = read(`${WAITER_JAVA}/data/local/WaiterSessionEntity.java`);
    assert.doesNotMatch(session, /public boolean canPrintBills;/);
    const perms = read(`${WAITER_JAVA}/utils/WaiterPermissions.java`);
    // Flag true ho tab bhi hamesha false
    assert.match(
      perms,
      /canPrintTableBill\(boolean sessionActive, boolean explicitCanPrintBills\) \{\s*return false;/,
    );
    assert.match(perms, /canWaiterFreeOrReleaseTable\(\) \{\s*return false;/);
  });

  it('native Waiter: Print Bill button, bill document aur bill formatter hai hi nahi', () => {
    const layout = read(
      'Dera-Shanwari-Waiter/app/src/main/res/layout/activity_table_order.xml',
    );
    assert.doesNotMatch(layout, /btnPrintTableBill|android:text="Print Bill"/);
    const all = waiterNativeMain();
    assert.doesNotMatch(all, /DOC_TABLE_BILL|btnPrintTableBill|printOrderTicketOrBill/);
    assert.doesNotMatch(all, /DINE-IN TABLE BILL|ESTIMATED BILL/);
    const esc = read(`${WAITER_JAVA}/utils/EscPosFormatter.java`);
    assert.match(esc, /isKitchenDocument/);
    assert.match(esc, /normalizeWaiterDocument/);
  });

  it('native Waiter: repository, printer queue, purani bill job retry/preview sab band', () => {
    const repo = read(`${WAITER_JAVA}/data/repository/WaiterRepository.java`);
    assert.match(repo, /printKitchenTicket/);
    assert.match(repo, /!EscPosFormatter\.isKitchenDocument\(documentType\)/);
    const rawbt = read(`${WAITER_JAVA}/printing/RawBtPrinterManager.java`);
    // enqueue aur retry dono par kitchen-only guard
    assert.equal(
      (rawbt.match(/!EscPosFormatter\.isKitchenDocument/g) || []).length >= 2,
      true,
    );
    const queue = read(`${WAITER_JAVA}/ui/fragments/PrintQueueFragment.java`);
    assert.match(queue, /isKitchenDocument\(job\.documentType\)/);
    const settings = read(`${WAITER_JAVA}/ui/fragments/SettingsFragment.java`);
    assert.doesNotMatch(settings, /Table Bill Print Enabled/);
    // 9.5 round: likhai string resource mein hai, English aur Urdu dono pin.
    assert.match(settings, /R\.string\.java_role_kitchen_kot_only_bill_sirf_counter_admin/);
    const waiterStringsEn = read('Dera-Shanwari-Waiter/app/src/main/res/values/strings.xml');
    const waiterStringsUr = read('Dera-Shanwari-Waiter/app/src/main/res/values-ur/strings.xml');
    assert.match(waiterStringsEn, /java_role_kitchen_kot_only_bill_sirf_counter_admin">[^<]*Kitchen KOT Only \(Bill is Counter\/Admin only\)/);
    assert.match(waiterStringsUr, /java_role_kitchen_kot_only_bill_sirf_counter_admin">[^<]*KOT/);
  });

  it('native Waiter: card par order total (View Bill) nahi', () => {
    for (const rel of [
      `${WAITER_JAVA}/ui/adapters/DineInOrderAdapter.java`,
      `${WAITER_JAVA}/ui/adapters/TableCardAdapter.java`,
    ]) {
      assert.doesNotMatch(read(rel), /formatPkr\(o?\.?totalPkr\)|formatPkr\(order\.totalPkr\)/, rel);
    }
  });

  it('web Waiter: sirf KOT print, View Bill nahi, release sirf band note', () => {
    const waiter = read('src/components/WaiterApp.tsx');
    assert.doesNotMatch(waiter, /Print Bill|View Bill|customer_receipt|canPrintBills/);
    assert.doesNotMatch(waiter, /print KOT\/Bill/);
    assert.match(waiter, /jobType: 'kitchen_ticket'/);
    assert.match(waiter, /Kitchen Ticket Preview/);
    // Release button kaam nahi karta, disabled note hai
    const idx = waiter.indexOf('Only Counter/Admin can release occupied tables');
    assert.notEqual(idx, -1);
    assert.match(waiter.slice(Math.max(0, idx - 400), idx), /disabled/);
    const demo = read('src/components/demo/DemoWaiterWorkspace.tsx');
    assert.doesNotMatch(demo, /formatPkr\(order\.totalPkr\)|formatPkr\(confirmedOrder\.totalPkr\)/);
  });

  it('check: Counter occupied table 3 button, total sale sirf Admin', () => {
    const panel = read('src/components/CounterTablesPanel.tsx');
    assert.match(panel, /<span>ADD ITEM<\/span>/);
    assert.match(panel, /'PRINT BILL'/);
    assert.match(panel, /<span>CLEAR TABLE<\/span>/);
    for (const rel of [
      'src/components/CounterApp.tsx',
      'src/components/WaiterApp.tsx',
    ]) {
      assert.doesNotMatch(read(rel), /Total Sale|Daily Sales|totalSales|todayRevenue/, rel);
    }
    const server = read('server.ts');
    assert.match(server, /function hasSalesHistoryAccess[\s\S]*?return access\.isSuperAdmin;/);
  });
});
