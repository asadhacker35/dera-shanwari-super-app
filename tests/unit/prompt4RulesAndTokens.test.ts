import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {describe, it} from 'node:test';

const ROOT = process.cwd();

function extractMatchBlocks(source: string): string[] {
  const re = /^\s*match\s+(\/[^\s{]+)\s*\{/gm;
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(source)) !== null) {
    out.push(m[1]);
  }
  return out;
}

function extractFunctions(source: string): string[] {
  const re = /^\s*function\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*\(/gm;
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(source)) !== null) {
    out.push(m[1]);
  }
  return out;
}

describe('Prompt 4 Addendum — Firestore rules parity & safe diff', () => {
  const active = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
  const proposed = fs.readFileSync(path.join(ROOT, 'firestore.rules.proposed'), 'utf8');
  const ALLOW_REMOVED_MATCHES = new Set<string>([]);
  const ALLOW_REMOVED_FUNCTIONS = new Set<string>([]);

  it('preserves every match block and helper function from active firestore.rules in firestore.rules.proposed', () => {
    const activeMatches = extractMatchBlocks(active);
    const proposedMatches = new Set(extractMatchBlocks(proposed));
    assert.ok(activeMatches.length >= 30, `Expected >=30 match blocks in active rules, got ${activeMatches.length}`);

    const missingMatches = activeMatches.filter(
      (b) => !proposedMatches.has(b) && !ALLOW_REMOVED_MATCHES.has(b),
    );
    assert.deepEqual(missingMatches, [], `Missing match blocks in firestore.rules.proposed: ${missingMatches.join(', ')}`);

    const activeFns = extractFunctions(active);
    const proposedFns = new Set(extractFunctions(proposed));
    assert.ok(activeFns.length >= 15, `Expected >=15 helper functions in active rules, got ${activeFns.length}`);

    const missingFns = activeFns.filter(
      (f) => !proposedFns.has(f) && !ALLOW_REMOVED_FUNCTIONS.has(f),
    );
    assert.deepEqual(missingFns, [], `Missing helper functions in firestore.rules.proposed: ${missingFns.join(', ')}`);
  });

  it('applies only the targeted security hardenings and adds orderCounters + pushLog', () => {
    // 1. Direct customer orders create closed
    const ordersBlock = proposed.match(/match \/orders\/\{orderId\} \{[\s\S]*?allow delete: if isOwner\(\);/);
    assert.ok(ordersBlock, 'orders block must exist');
    assert.equal(
      ordersBlock[0].includes('isValidNewCustomerOrder'),
      false,
      'direct customer orders create must be closed in proposed rules',
    );
    assert.match(ordersBlock[0], /allow create: if \(isAdmin\(\) \|\| isOperationalRole\(\) \|\| isWaiterRole\(\)\)/);

    // 2. orderCounters (server-only) and pushLog (server-only write, owner read)
    assert.match(proposed, /match \/orderCounters\/\{dateKey\} \{\s*allow read, write: if false;\s*\}/);
    assert.match(proposed, /match \/pushLog\/\{logId\} \{\s*allow get, list: if isOwner\(\);\s*allow write: if false;\s*\}/);

    // 3. publicOrderTracking create/update tightened to staff/server only
    assert.match(proposed, /match \/publicOrderTracking\/\{orderId\} \{[\s\S]*?allow create: if isStaff\(\) && trackingHasNoSensitiveFields\(request\.resource\.data\);/);

    // 4. Owner allowed to delete order event history during wipe
    assert.match(proposed, /match \/events\/\{eventId\} \{[\s\S]*?allow delete: if isOwner\(\);/);

    // 5. Private PIN doc kept owner-only
    assert.match(proposed, /match \/private\/\{privDoc\} \{\s*allow read, write: if isOwner\(\);\s*\}/);

    // 6. Legacy roles list check, admins, approved waiters/riders, menuManagers, canReleaseTables preserved
    assert.match(proposed, /'roles' in get\(staffAuthDocPath\(\)\)\.data/);
    assert.match(proposed, /get\(staffAuthDocPath\(\)\)\.data\.roles is list/);
    assert.match(proposed, /menuManagers/);
    assert.match(proposed, /canReleaseTables/);

    // 7. RULES_CHANGES.md contains a real unified diff
    const changesMd = fs.readFileSync(path.join(ROOT, 'RULES_CHANGES.md'), 'utf8');
    assert.match(changesMd, /--- firestore\.rules/);
    assert.match(changesMd, /\+\+\+ firestore\.rules\.proposed/);
  });
});

describe('Prompt 4 Addendum — Hard-coded hex colour ratchet', () => {
  // Per-file ceiling that may only ever go down.
  const MAX_HEX_BY_FILE: Record<string, number> = {
    'src/components/CounterApp.tsx': 0,
    'src/components/OrdersView.tsx': 0,
    'src/components/WaiterApp.tsx': 0,
    'src/components/RiderApp.tsx': 0,
    'src/components/AdminLayout.tsx': 0,
    'src/components/DashboardView.tsx': 0,
  };

  it('keeps hard-coded hex colour counts at or below per-file design-token ceilings', () => {
    for (const [relPath, maxAllowed] of Object.entries(MAX_HEX_BY_FILE)) {
      const content = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
      const matches = content.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
      assert.ok(
        matches.length <= maxAllowed,
        `${relPath} has ${matches.length} hard-coded hex colours (max allowed: ${maxAllowed}): ${[...new Set(matches)].join(', ')}`,
      );
    }
  });
});

describe('Admin unrestricted order deletion & Staff portals collapse toggle', () => {
  it('allows Super Admin to permanently delete any order (paid, completed, unpaid, cancelled)', () => {
    const modalSrc = fs.readFileSync(path.join(ROOT, 'src/components/DeleteOrderPinModal.tsx'), 'utf8');
    const ctxSrc = fs.readFileSync(path.join(ROOT, 'src/context/AdminDataContext.tsx'), 'utf8');
    const ordersSrc = fs.readFileSync(path.join(ROOT, 'src/components/OrdersView.tsx'), 'utf8');

    assert.equal(modalSrc.includes('isFinanciallyProtected'), false, 'Modal must not block paid/completed orders');
    assert.equal(modalSrc.includes('cannot be deleted'), false);
    assert.equal(ctxSrc.includes('paid or completed orders cannot be deleted'), false);
    assert.match(ctxSrc, /await safeDeleteDoc\('orders', orderDocId\);/);
    assert.match(ordersSrc, /<span>Delete Order<\/span>/);
  });

  it('keeps Staff portals tiles hidden by default until Staff portals is clicked', () => {
    const panelSrc = fs.readFileSync(path.join(ROOT, 'src/components/CustomerSettingsPanel.tsx'), 'utf8');
    assert.match(panelSrc, /useState\(false\)/);
    assert.match(panelSrc, /aria-expanded=\{staffExpanded\}/);
    assert.match(panelSrc, /\{staffExpanded && \(\s*<div data-testid="staff-portals-panel"/);
  });
});
