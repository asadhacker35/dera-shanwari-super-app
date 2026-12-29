import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildPendingStaffRecord,
  buildStaffApprovalNotification,
  pendingApprovalMessage,
  requestedRoleForPortal,
  resolveStaffApprovalState,
  staffApprovalAllowsPortalData,
  staffApprovalNotificationId,
  STAFF_APPROVAL_PORTALS,
} from '../../src/lib/staffApproval';
import {hasPortalAccess, hasStaffPermission} from '../../src/lib/staffRoles';

function readText(relPath: string): string {
  return fs.readFileSync(path.resolve(relPath), 'utf8');
}

const URDU = /[\u0600-\u06FF]/;

test('Team F: har portal ka naya sign-in pending, active false, saari permissions band', () => {
  for (const portal of STAFF_APPROVAL_PORTALS) {
    const record = buildPendingStaffRecord({
      uid: 'uid_new_1',
      email: 'New.Staff@Gmail.com',
      name: 'New Staff',
      portal,
      nowIso: '2026-12-29T12:00:00.000Z',
    });
    assert.equal(record.status, 'pending', portal);
    assert.equal(record.active, false, portal);
    assert.equal(record.requestedPortal, portal);
    assert.equal(record.createdBy, 'self-sign-in');
    assert.equal(record.canManageOffers, false);
    assert.equal(record.canReleaseTables, false);
    assert.ok(record.permissions);
    for (const [key, value] of Object.entries(record.permissions || {})) {
      assert.equal(value, false, `${portal} permission ${key} band honi chahiye`);
    }
    assert.equal(staffApprovalAllowsPortalData(record), false, portal);
    assert.equal(hasPortalAccess(record, 'counter'), false, portal);
    assert.equal(hasStaffPermission(record, 'readOrders'), false, portal);
    assert.equal(hasStaffPermission(record, 'viewReports'), false, portal);
  }
});

test('Team F: Admin portal ki darkhwast manager mangti hai, owner/admin kabhi nahi', () => {
  assert.equal(requestedRoleForPortal('admin'), 'manager');
  assert.equal(requestedRoleForPortal('counter'), 'counter');
  assert.equal(requestedRoleForPortal('waiter'), 'waiter');
  assert.equal(requestedRoleForPortal('rider'), 'rider');
  assert.equal(requestedRoleForPortal('kitchen'), 'kitchen');
});

test('Team F: Admin notification deterministic, admin target, English aur Urdu script', () => {
  const a = buildStaffApprovalNotification({
    uid: 'uid_new_1',
    email: 'new.staff@gmail.com',
    name: 'New Staff',
    portal: 'counter',
    nowIso: '2026-12-29T12:00:00.000Z',
  });
  const b = buildStaffApprovalNotification({
    uid: 'uid_new_1',
    email: 'new.staff@gmail.com',
    name: 'New Staff',
    portal: 'counter',
    nowIso: '2026-12-29T13:00:00.000Z',
  });
  assert.equal(a.id, 'staff_approval_uid_new_1_counter');
  assert.equal(a.id, b.id, 'dobara sign-in par dohra notification nahi');
  assert.equal(staffApprovalNotificationId('uid_new_1', 'rider'), 'staff_approval_uid_new_1_rider');
  assert.equal(a.type, 'staff_approval_request');
  assert.equal(a.targetRole, 'admin');
  assert.equal(a.targetAudience, 'admin');
  assert.equal(a.read, false);
  assert.match(String(a.message), URDU);
  assert.match(String(a.title), /waiting for approval/);
});

test('Team F: pending page ka pegham English aur Urdu script dono, total sale band saaf likha', () => {
  for (const portal of STAFF_APPROVAL_PORTALS) {
    const msg = pendingApprovalMessage(portal, 'new.staff@gmail.com');
    assert.match(msg, /Waiting for Admin Approval/);
    assert.match(msg, /total sale/);
    assert.match(msg, URDU);
  }
});

test('Team F: approve par access, reject par band, purana approved staff na toote', () => {
  assert.equal(resolveStaffApprovalState({active: true, status: 'active'}), 'approved');
  assert.equal(resolveStaffApprovalState({active: true, status: undefined as never}), 'approved');
  assert.equal(staffApprovalAllowsPortalData({active: true, status: 'active'}), true);
  assert.equal(resolveStaffApprovalState({active: false, status: 'pending'}), 'pending');
  assert.equal(resolveStaffApprovalState({active: true, status: 'pending'}), 'pending');
  assert.equal(staffApprovalAllowsPortalData({active: true, status: 'pending'}), false);
  assert.equal(resolveStaffApprovalState({active: false, status: 'revoked'}), 'rejected');
  assert.equal(resolveStaffApprovalState({active: false, status: 'suspended'}), 'rejected');
  assert.equal(resolveStaffApprovalState(null), 'none');
});

test('Team F web: chaaron portal pending screen, provider portal, notification aur push request', () => {
  const app = readText('src/App.tsx');
  assert.match(app, /portal="admin"/);
  assert.match(app, /portal="counter"/);
  assert.match(app, /portal="waiter"/);
  assert.match(app, /portal="kitchen"/);

  const ctx = readText('src/context/AdminDataContext.tsx');
  assert.match(ctx, /buildPendingStaffRecord/);
  assert.match(ctx, /runTransaction/);
  assert.match(ctx, /buildStaffApprovalNotification/);
  assert.match(ctx, /\/api\/notifications\/staff-approval-request/);
  assert.match(ctx, /portal !== 'waiter'/);

  for (const file of [
    'src/components/CounterApp.tsx',
    'src/components/LoginScreen.tsx',
    'src/components/KitchenDisplayView.tsx',
  ]) {
    assert.match(readText(file), /StaffApprovalPendingScreen/, file);
  }
  assert.match(readText('src/components/WaiterApp.tsx'), URDU);
  assert.match(readText('src/components/RiderApp.tsx'), /ensureRiderPendingApprovalRequest/);
  assert.match(readText('src/components/RiderApp.tsx'), URDU);

  const screen = readText('src/components/StaffApprovalPendingScreen.tsx');
  assert.match(screen, /dir="rtl"/);
  assert.match(screen, /lang="ur"/);
  assert.match(screen, /staff-approval-pending/);

  const layout = readText('src/components/AdminLayout.tsx');
  assert.match(layout, /staff_approval_request/);
  assert.match(layout, /authorizedEmails/);

  const staffAccess = readText('src/components/StaffAccessView.tsx');
  assert.match(staffAccess, /approveStaffRequest/);
  assert.match(staffAccess, /rejectStaffRequest/);
});

test('Team F rules: pending sirf apni darkhwast, update/delete Owner, data access nahi', () => {
  const rules = readText('firestore.rules');
  assert.match(rules, /isValidSelfPendingStaffRequest/);
  assert.match(rules, /isValidSelfStaffApprovalNotification/);
  assert.match(rules, /data\.status == 'pending'/);
  assert.match(rules, /data\.active == false/);
  assert.match(rules, /allow update, delete: if isOwner\(\)/);
  // Pending notification bana sakta hai, parh nahi sakta.
  assert.match(
    rules,
    /match \/notifications\/\{notifId\} \{\s*\n\s*allow get, list: if isAdmin\(\) \|\| isOperationalRole\(\) \|\| isWaiterRole\(\);/,
  );
  // Waiter/Rider apni tafseel badal sakta hai, status nahi.
  assert.match(rules, /'name', 'phone', 'photoUrl', 'isOnline'/);
  assert.match(rules, /'name', 'phone', 'vehicleType', 'plateNumber', 'photoUrl'/);
  // Finance Admin-only rehta hai.
  assert.match(rules, /match \/khataTransactions/);
  assert.match(rules, /hasActiveStaffAuth/);
  const proposed = readText('firestore.rules.proposed');
  assert.match(proposed, /isValidSelfPendingStaffRequest\(emailId, request\.resource\.data\)/);
  assert.match(proposed, /isValidSelfStaffApprovalNotification\(notifId, request\.resource\.data\)/);
});

test('Team F server: push request sirf asal pending ko, deterministic event, staff API band', () => {
  const server = readText('server.ts');
  assert.match(server, /\/api\/notifications\/staff-approval-request/);
  assert.match(server, /verifyAnyFirebaseCustomerToken\(req\)/);
  assert.match(server, /staffDoc\?\.status === 'pending'/);
  assert.match(server, /staff_approval_\$\{caller\.uid\}_\$\{portal\}/);
  assert.match(server, /Only a pending staff approval request can notify Admin/);

  const supabase = readText('server/supabaseAdmin.ts');
  assert.match(supabase, /status.*approved|approved.*status/);
});

test('Team F native: chaaron apps pending guard, pending record, Urdu, Check Again', () => {
  const helpers = [
    'Dera-Shanwari-Admin/app/src/main/java/com/shanwari/admin/auth/StaffApprovalRequest.java',
    'Dera-Shanwari-Counter/app/src/main/java/com/derashanwari/counter/auth/StaffApprovalRequest.java',
    'Dera-Shanwari-Waiter/app/src/main/java/com/derashanwari/waiter/auth/StaffApprovalRequest.java',
    'Dera-Shanwari-Rider/app/src/main/java/com/shanwari/rider/auth/StaffApprovalRequest.java',
  ];
  for (const file of helpers) {
    const src = readText(file);
    assert.match(src, /ensurePendingBlocking/, file);
    assert.match(src, /"status", "pending"/, file);
    assert.match(src, /"active", false/, file);
    assert.match(src, /staff_approval_/, file);
    assert.match(src, URDU, file);
    assert.match(src, /total sale/, file);
  }

  const counter = readText(
    'Dera-Shanwari-Counter/app/src/main/java/com/derashanwari/counter/auth/CounterAuthManager.java',
  );
  assert.match(counter, /onPendingApproval/);
  assert.match(counter, /"pending"\.equalsIgnoreCase\(status\)/);
  assert.match(counter, /staff-approval-request/);

  const waiter = readText(
    'Dera-Shanwari-Waiter/app/src/main/java/com/derashanwari/waiter/auth/WaiterAuthManager.java',
  );
  assert.match(waiter, /staffStatus = staffDoc\.getString\("status"\)/);
  assert.match(waiter, /onPendingApproval/);
  assert.match(waiter, /createPendingWaiterDocBlocking/);

  const admin = readText(
    'Dera-Shanwari-Admin/app/src/main/java/com/shanwari/admin/auth/AuthSessionManager.java',
  );
  assert.match(admin, /onPendingApproval/);
  assert.match(admin, /requestPendingApproval/);

  const rider = readText(
    'Dera-Shanwari-Rider/app/src/main/java/com/shanwari/rider/auth/RiderAuthManager.java',
  );
  assert.match(rider, /StaffApprovalRequest\.ensurePendingBlocking/);
  assert.doesNotMatch(rider, /rider_reg_/);
  assert.match(rider, /verifyPhoneSessionOnlineBlocking/, 'phone rider flow maujood rahe');

  // 9.5 round: Check Approval Again likhai string resource mein hai.
  // Code mein resource ka istemal, English strings mein asal lafz aur
  // Urdu strings mein Urdu script, teeno pin hain, pehle se sakht hai.
  for (const [file, stringsEn, stringsUr] of [
    [
      'Dera-Shanwari-Admin/app/src/main/java/com/shanwari/admin/activities/LoginActivity.java',
      'Dera-Shanwari-Admin/app/src/main/res/values/strings.xml',
      'Dera-Shanwari-Admin/app/src/main/res/values-ur/strings.xml',
    ],
    [
      'Dera-Shanwari-Counter/app/src/main/java/com/derashanwari/counter/ui/activities/LoginActivity.java',
      'Dera-Shanwari-Counter/app/src/main/res/values/strings.xml',
      'Dera-Shanwari-Counter/app/src/main/res/values-ur/strings.xml',
    ],
    [
      'Dera-Shanwari-Waiter/app/src/main/java/com/derashanwari/waiter/ui/activities/LoginActivity.java',
      'Dera-Shanwari-Waiter/app/src/main/res/values/strings.xml',
      'Dera-Shanwari-Waiter/app/src/main/res/values-ur/strings.xml',
    ],
  ]) {
    assert.match(readText(file), /R\.string\.java_check_approval_again/, file);
    assert.match(readText(stringsEn), /java_check_approval_again">Check Approval Again</, stringsEn);
    assert.match(readText(stringsUr), /java_check_approval_again">[^<]*[\u0600-\u06FF]/, stringsUr);
  }

  const riderStrings = readText('Dera-Shanwari-Rider/app/src/main/res/values/strings.xml');
  assert.match(riderStrings, /waiting_approval_title">Waiting for Admin Approval \//);
  assert.match(riderStrings, URDU);
});
