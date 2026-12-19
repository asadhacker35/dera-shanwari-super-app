import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildSecurityAlertDocId,
  buildUnauthorizedReasonMessage,
  computeAlertSeverity,
  getLocalAttemptCount,
  incrementLocalAttemptCount,
  REPEATED_ATTEMPT_THRESHOLD,
  reportUnauthorizedAccessAttempt,
  sanitizeUidForDocId,
  shouldEscalateToAdminAlert,
} from '../../src/lib/securityAlerts.ts';
import {SUPER_ADMIN_EMAIL} from '../../src/firebase.ts';

const ROOT_DIR = path.resolve(import.meta.dirname, '../..');

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

test('securityAlerts: sanitizes UID and builds deterministic doc IDs', () => {
  assert.equal(sanitizeUidForDocId('  abc-123_XYZ/bad!  '), 'abc-123_XYZbad');
  assert.equal(buildSecurityAlertDocId('uid_42', 'admin'), 'sec_uid_42_admin');
  assert.equal(buildSecurityAlertDocId('uid_42', 'counter'), 'sec_uid_42_counter');
  assert.equal(buildSecurityAlertDocId('uid_42', 'waiter'), 'sec_uid_42_waiter');
  assert.equal(buildSecurityAlertDocId('uid_42', 'rider'), 'sec_uid_42_rider');
  const longUid = 'u'.repeat(140);
  assert.equal(sanitizeUidForDocId(longUid).length, 96);
});

test('securityAlerts: escalates to critical at REPEATED_ATTEMPT_THRESHOLD (3+)', () => {
  assert.equal(REPEATED_ATTEMPT_THRESHOLD, 3);
  assert.equal(computeAlertSeverity(1), 'warning');
  assert.equal(computeAlertSeverity(2), 'warning');
  assert.equal(computeAlertSeverity(3), 'critical');
  assert.equal(computeAlertSeverity(10), 'critical');

  assert.equal(shouldEscalateToAdminAlert(1), false);
  assert.equal(shouldEscalateToAdminAlert(2), false);
  assert.equal(shouldEscalateToAdminAlert(3), true);
  assert.equal(shouldEscalateToAdminAlert(5), true);
});

test('securityAlerts: builds bounded unauthorized reason messages per portal', () => {
  const defaultMsg = buildUnauthorizedReasonMessage({
    portal: 'counter',
    email: 'intruder@example.com',
    attemptCount: 1,
  });
  assert.match(defaultMsg, /intruder@example\.com/);
  assert.match(defaultMsg, /Counter Portal/);

  const customLong = buildUnauthorizedReasonMessage({
    portal: 'admin',
    email: 'intruder@example.com',
    attemptCount: 4,
    detail: 'X'.repeat(500),
  });
  assert.equal(customLong.length, 380);
});

test('securityAlerts: increments local attempt count deterministically per uid+portal', () => {
  const uid = `unit_test_${Date.now()}`;
  assert.equal(getLocalAttemptCount(uid, 'admin'), 0);
  assert.equal(incrementLocalAttemptCount(uid, 'admin'), 1);
  assert.equal(incrementLocalAttemptCount(uid, 'admin'), 2);
  assert.equal(incrementLocalAttemptCount(uid, 'admin'), 3);
  assert.equal(getLocalAttemptCount(uid, 'admin'), 3);
  assert.equal(getLocalAttemptCount(uid, 'counter'), 0);
});

test('securityAlerts: never raises unauthorized alert for unverified or Master Super Admin email', async () => {
  const nullRes = await reportUnauthorizedAccessAttempt({user: null, portal: 'admin'});
  assert.equal(nullRes.reported, false);
  assert.equal(nullRes.attemptCount, 0);

  const unverifiedRes = await reportUnauthorizedAccessAttempt({
    user: {uid: 'unver1', email: 'guest@gmail.com', emailVerified: false},
    portal: 'counter',
  });
  assert.equal(unverifiedRes.reported, false);
  assert.equal(unverifiedRes.attemptCount, 0);

  const ownerRes = await reportUnauthorizedAccessAttempt({
    user: {uid: 'owner1', email: SUPER_ADMIN_EMAIL.toUpperCase(), emailVerified: true},
    portal: 'admin',
  });
  assert.equal(ownerRes.reported, false);
  assert.equal(ownerRes.attemptCount, 0);
});

test('Staff Portals UI: all four portal cards remain clickable and route through sign-in gate', () => {
  const panel = readRepoFile('src/components/CustomerSettingsPanel.tsx');
  assert.equal(panel.includes('disabled={!isAllowed}'), false);
  assert.match(panel, /if \(!isSignedInVerified\) \{\s*setPortalAccessError\(null\);\s*handleNavigatePortal\(p\.key\);\s*return;\s*\}/);
  assert.match(panel, /reportUnauthorizedAccessAttempt\(/);
  assert.match(panel, /role="alert"/);
  assert.match(panel, /Repeated Unauthorized Attempts — Reported to Admin/);
});

test('Admin App & Portal Gates: report and surface unauthorized attempts cleanly', () => {
  const staffView = readRepoFile('src/components/StaffAccessView.tsx');
  assert.match(staffView, /Unauthorized Portal Access Alerts/);
  assert.match(staffView, /reviewSecurityAlert\(/);
  assert.match(staffView, /CRITICAL · \$\{alert\.attemptCount\}x/);

  for (const gatePath of [
    'src/components/LoginScreen.tsx',
    'src/components/CounterApp.tsx',
    'src/components/WaiterApp.tsx',
    'src/components/RiderApp.tsx',
  ]) {
    const src = readRepoFile(gatePath);
    assert.match(src, /reportUnauthorizedAccessAttempt\(/, `${gatePath} must report unauthorized attempts`);
  }
});

test('firestore.rules: locks securityAlerts reads/deletes strictly to Master Super Admin and rejects misspelled owner', () => {
  const rules = readRepoFile('firestore.rules');
  assert.match(rules, /match \/securityAlerts\/\{alertId\}/);
  assert.match(rules, /allow list:\s*if isAdmin\(\);/);
  assert.match(rules, /allow delete:\s*if isValidId\(alertId\) && isAdmin\(\);/);
  assert.match(rules, /derashanwariresturantfastfood@gmail\.com/);
  assert.equal(
    rules.includes('derashanwarirestaurantfastfood@gmail.com'),
    false,
    'firestore.rules must authorize only the confirmed main owner Gmail',
  );
  // Ensure strict monotonic increment and exact self-ID check
  assert.match(rules, /incoming\(\)\.attemptCount == existing\(\)\.attemptCount \+ 1/);
  assert.match(rules, /alertId == 'sec_' \+ request\.auth\.uid \+ '_admin'/);
  assert.match(rules, /alertId == 'sec_' \+ request\.auth\.uid \+ '_counter'/);
  assert.match(rules, /alertId == 'sec_' \+ request\.auth\.uid \+ '_waiter'/);
  assert.match(rules, /alertId == 'sec_' \+ request\.auth\.uid \+ '_rider'/);
});
