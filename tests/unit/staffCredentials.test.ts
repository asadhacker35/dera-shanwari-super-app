import assert from 'node:assert/strict';
import test from 'node:test';
import {
  appendStaffActiveSession,
  buildDeterministicStaffUid,
  canRolesAccessPortal,
  createStaffLoginRateLimiter,
  hashStaffPassword,
  isValidStaffEmail,
  normalizeStaffEmail,
  normalizeStaffRoles,
  pickPrimaryStaffRole,
  sanitizeStaffCredentialPublic,
  signStaffSessionToken,
  summarizeUserAgent,
  validateStaffPassword,
  verifyStaffPassword,
  verifyStaffSessionToken,
} from '../../server/staffCredentials';

test('normalizeStaffEmail and isValidStaffEmail handle valid and invalid inputs', () => {
  assert.equal(normalizeStaffEmail('  Ali.Khan@Gmail.COM '), 'ali.khan@gmail.com');
  assert.equal(isValidStaffEmail('ali.khan@gmail.com'), true);
  assert.equal(isValidStaffEmail('not-an-email'), false);
  assert.equal(isValidStaffEmail(''), false);
});

test('validateStaffPassword enforces length bounds', () => {
  assert.equal(validateStaffPassword('12345').ok, false);
  assert.equal(validateStaffPassword('123456').ok, true);
  assert.equal(validateStaffPassword('a'.repeat(129)).ok, false);
});

test('hashStaffPassword and verifyStaffPassword use random salts and reject wrong passwords', () => {
  const h1 = hashStaffPassword('StrongPass!23');
  const h2 = hashStaffPassword('StrongPass!23');
  assert.match(h1, /^scrypt\$[0-9a-f]+\$[0-9a-f]+$/);
  assert.notEqual(h1, h2, 'each hash should use a unique random salt');
  assert.equal(verifyStaffPassword('StrongPass!23', h1), true);
  assert.equal(verifyStaffPassword('StrongPass!24', h1), false);
  assert.equal(verifyStaffPassword('', h1), false);
  assert.equal(verifyStaffPassword('StrongPass!23', 'plaintext'), false);
});

test('canRolesAccessPortal enforces strict Admin Google-only and portal role checks', () => {
  assert.equal(canRolesAccessPortal(['manager'], 'manager', 'admin'), false);
  assert.equal(canRolesAccessPortal(['counter'], 'counter', 'counter'), true);
  assert.equal(canRolesAccessPortal(['counter'], 'counter', 'rider'), false);
  assert.equal(canRolesAccessPortal(['waiter'], 'waiter', 'waiter'), true);
  assert.equal(canRolesAccessPortal(['waiter'], 'waiter', 'counter'), false);
  assert.equal(canRolesAccessPortal(['rider'], 'rider', 'rider'), true);
  assert.equal(canRolesAccessPortal(['rider'], 'rider', 'waiter'), false);
  assert.equal(canRolesAccessPortal(['manager'], 'manager', 'rider'), true);
  assert.equal(canRolesAccessPortal(['kitchen'], 'kitchen', 'kitchen'), true);
  assert.equal(canRolesAccessPortal(['cashier'], 'cashier', 'counter'), true);
});

test('normalizeStaffRoles and pickPrimaryStaffRole ignore unknown roles safely', () => {
  assert.deepEqual(normalizeStaffRoles(['rider', 'owner', 'invalid']), ['rider']);
  assert.deepEqual(normalizeStaffRoles(['owner']), ['counter']);
  assert.equal(pickPrimaryStaffRole(['waiter', 'manager']), 'manager');
});

test('signStaffSessionToken and verifyStaffSessionToken reject tampering and expiration', () => {
  const secret = 'unit-test-secret-key';
  const uid = buildDeterministicStaffUid('cashier1@gmail.com');
  assert.match(uid, /^staff_[0-9a-f]{24}$/);
  const token = signStaffSessionToken(
    {uid, email: 'cashier1@gmail.com', role: 'counter', roles: ['counter'], name: 'Cashier 1'},
    secret,
    60_000,
  );
  const ok = verifyStaffSessionToken(token, secret, Date.now());
  assert.ok(ok);
  assert.equal(ok.email, 'cashier1@gmail.com');
  assert.equal(verifyStaffSessionToken(`${token}x`, secret, Date.now()), null);
  assert.equal(verifyStaffSessionToken(token, 'wrong-secret', Date.now()), null);
  assert.equal(verifyStaffSessionToken(token, secret, Date.now() + 120_000), null);
});

test('sanitizeStaffCredentialPublic strips passwordHash completely', () => {
  const out = sanitizeStaffCredentialPublic({
    emailKey: 'test@gmail.com',
    email: 'TEST@gmail.com',
    name: 'Test Staff',
    role: 'counter',
    roles: ['counter'],
    active: true,
    status: 'active',
    passwordHash: hashStaffPassword('Secret123'),
  });
  assert.equal(out.hasPassword, true);
  assert.equal('passwordHash' in (out as unknown as Record<string, unknown>), false);
  assert.equal(out.email, 'test@gmail.com');
});

test('createStaffLoginRateLimiter blocks after threshold and resets on success', () => {
  const limiter = createStaffLoginRateLimiter({maxAttempts: 3, windowMs: 60_000});
  const base = 1_000_000;
  assert.equal(limiter.checkAllowed('k', base).allowed, true);
  limiter.recordFailure('k', base);
  limiter.recordFailure('k', base + 1000);
  limiter.recordFailure('k', base + 2000);
  const blocked = limiter.checkAllowed('k', base + 3000);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec > 0);
  assert.equal(limiter.checkAllowed('k', base + 61_000).allowed, true);
  limiter.recordFailure('k', base);
  limiter.reset('k');
  assert.equal(limiter.checkAllowed('k', base).allowed, true);
});

test('summarizeUserAgent and appendStaffActiveSession track devices and cap list size', () => {
  assert.equal(
    summarizeUserAgent('Mozilla/5.0 (Linux; Android 14) Chrome/120.0.0.0 Mobile'),
    'Android · Chrome',
  );
  assert.equal(
    summarizeUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/604.1'),
    'iPhone · Safari',
  );
  const s1 = {id: '1', portal: 'counter', deviceLabel: 'Windows · Chrome', ipHint: '10.0.0.*', loggedInAt: '2026-12-31T10:00:00Z'};
  const s2 = {id: '2', portal: 'rider', deviceLabel: 'Android · Chrome', ipHint: '10.0.0.*', loggedInAt: '2026-12-31T10:05:00Z'};
  const s3 = {id: '3', portal: 'waiter', deviceLabel: 'iPhone · Safari', ipHint: '10.0.0.*', loggedInAt: '2026-12-31T10:10:00Z'};
  const list = appendStaffActiveSession(appendStaffActiveSession([s1], s2, 2), s3, 2);
  assert.equal(list.length, 2);
  assert.equal(list[0].id, '3');
  assert.equal(list[1].id, '2');
});
