import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildGoogleRiderOnlineWrite,
  formatRiderClientError,
  formatRiderPhoneServerError,
  isFirestoreAdminPermissionError,
  resolveRiderApprovalState,
} from '../../src/lib/riderAccountState';
import type {AuthorizedStaffEmail, RiderRecord} from '../../src/types';

function makeAuthEntry(overrides: Partial<AuthorizedStaffEmail> = {}): AuthorizedStaffEmail {
  return {
    id: 'rider@example.com',
    email: 'rider@example.com',
    name: 'Test Rider',
    role: 'rider',
    roles: ['rider'],
    status: 'active',
    active: true,
    createdBy: 'owner@example.com',
    createdAt: '2026-12-23T00:00:00Z',
    updatedAt: '2026-12-23T00:00:00Z',
    ...overrides,
  };
}

function makeRider(overrides: Partial<RiderRecord> = {}): RiderRecord {
  return {
    id: 'uid_rider_1',
    uid: 'uid_rider_1',
    name: 'Nasir',
    phone: '03435757677',
    vehicleType: 'Bike',
    plateNumber: '17348',
    status: 'approved',
    isOnline: false,
    totalDeliveries: 0,
    createdAt: '2026-12-23T00:00:00Z',
    updatedAt: '2026-12-23T00:00:00Z',
    ...overrides,
  };
}

test('resolveRiderApprovalState approves owner even before riders/{uid} doc exists', () => {
  const res = resolveRiderApprovalState({
    hasUser: true,
    isOwnerEmail: true,
    effectiveProfile: null,
    gmailAuthEntry: null,
  });
  assert.equal(res.isEffectiveApproved, true);
  assert.equal(res.isSuspended, false);
  assert.equal(res.canSelfHealStatus, false);
});

test('resolveRiderApprovalState allows owner self-heal of paused doc, blocks non-admin self-heal', () => {
  const ownerPaused = resolveRiderApprovalState({
    hasUser: true,
    isOwnerEmail: true,
    effectiveProfile: {status: 'suspended'},
    gmailAuthEntry: null,
  });
  assert.equal(ownerPaused.isEffectiveApproved, true);
  assert.equal(ownerPaused.isSuspended, false);
  assert.equal(ownerPaused.canSelfHealStatus, true);

  const staffPaused = resolveRiderApprovalState({
    hasUser: true,
    isOwnerEmail: false,
    effectiveProfile: {status: 'suspended'},
    gmailAuthEntry: makeAuthEntry(),
  });
  assert.equal(staffPaused.isGmailPreAuthorizedRider, true);
  assert.equal(staffPaused.isEffectiveApproved, true);
  assert.equal(staffPaused.isSuspended, false);
  assert.equal(staffPaused.canSelfHealStatus, false);
});

test('resolveRiderApprovalState marks unauthorized suspended rider as paused and pending rider as pending', () => {
  const paused = resolveRiderApprovalState({
    hasUser: false,
    isOwnerEmail: false,
    effectiveProfile: {status: 'suspended'},
    gmailAuthEntry: null,
  });
  assert.equal(paused.isEffectiveApproved, false);
  assert.equal(paused.isSuspended, true);

  const pending = resolveRiderApprovalState({
    hasUser: false,
    isOwnerEmail: false,
    effectiveProfile: {status: 'pending'},
    gmailAuthEntry: null,
  });
  assert.equal(pending.isEffectiveApproved, false);
  assert.equal(pending.isSuspended, false);
});

test('buildGoogleRiderOnlineWrite uses set(merge) for first-time authorized rider without doc', () => {
  const nowIso = '2026-12-24T07:15:00.000Z';
  const created = buildGoogleRiderOnlineWrite({
    uid: 'owner_uid_123',
    email: 'DeraShanwariResturantFastFood@gmail.com',
    displayName: 'Nasir',
    existingProfile: null,
    nextOnline: true,
    nowIso,
  });
  assert.equal(created.mode, 'set');
  assert.equal(created.riderId, 'owner_uid_123');
  assert.equal(created.payload.status, 'approved');
  assert.equal(created.payload.isOnline, true);
  assert.equal(created.payload.name, 'Nasir');
  assert.equal(created.payload.email, 'derashanwariresturantfastfood@gmail.com');

  const updated = buildGoogleRiderOnlineWrite({
    uid: 'uid_rider_1',
    existingProfile: makeRider({isOnline: false}),
    nextOnline: true,
    nowIso,
  });
  assert.equal(updated.mode, 'update');
  assert.equal(updated.riderId, 'uid_rider_1');
  assert.deepEqual(Object.keys(updated.payload).sort(), ['isOnline', 'lastSeenAt', 'updatedAt']);
  assert.equal(updated.payload.isOnline, true);
});

test('Admin SDK 7 PERMISSION_DENIED errors map to friendly 503 guidance', () => {
  assert.equal(isFirestoreAdminPermissionError({code: 7, message: '7 PERMISSION_DENIED: Missing or insufficient permissions.'}), true);
  assert.equal(isFirestoreAdminPermissionError('7 PERMISSION_DENIED: Missing or insufficient permissions.'), true);
  assert.equal(isFirestoreAdminPermissionError(new Error('Network timeout')), false);

  const serverErr = formatRiderPhoneServerError(
    {code: 7, details: 'Missing or insufficient permissions.'},
    'Fallback',
  );
  assert.equal(serverErr.status, 503);
  assert.equal(serverErr.code, 'ADMIN_SDK_PERMISSION_DENIED');
  assert.match(serverErr.error, /FIREBASE_SERVICE_ACCOUNT_JSON|backend Firestore access/i);
  assert.doesNotMatch(serverErr.error, /7 PERMISSION_DENIED/);

  const clientErr = formatRiderClientError('7 PERMISSION_DENIED: Missing or insufficient permissions.');
  assert.match(clientErr, /backend Firestore access/i);
  assert.doesNotMatch(clientErr, /7 PERMISSION_DENIED/);
});

test('RiderApp and AdminDataContext preserve Go Online and approval-state safeguards', () => {
  const root = process.cwd();
  const riderSrc = fs.readFileSync(path.join(root, 'src/components/RiderApp.tsx'), 'utf8');
  const adminSrc = fs.readFileSync(path.join(root, 'src/context/AdminDataContext.tsx'), 'utf8');
  const serverSrc = fs.readFileSync(path.join(root, 'server.ts'), 'utf8');

  assert.match(riderSrc, /buildGoogleRiderOnlineWrite/);
  assert.match(riderSrc, /authEntryLoaded/);
  assert.match(riderSrc, /data-testid="rider-online-toggle-btn"/);
  assert.match(riderSrc, /Check Status/);
  assert.match(riderSrc, /signInStaffWithPassword/);
  assert.match(adminSrc, /currentStatus === 'pending'/);
  assert.match(adminSrc, /Could not update rider approval in Firestore/);
  assert.match(serverSrc, /formatRiderPhoneServerError/);
});
