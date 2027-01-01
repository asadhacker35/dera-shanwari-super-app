import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  decryptStaffPasswordFromVault,
  deriveStaffVaultKey,
  encryptStaffPasswordForVault,
  hashStaffPassword,
  sanitizeStaffCredentialPublic,
} from '../../server/staffCredentials';

test('staff password vault encrypts and decrypts round-trip with valid key', () => {
  const key = deriveStaffVaultKey('test-secret-key-for-unit-test');
  const encrypted = encryptStaffPasswordForVault('Dera@2027', key);
  assert.ok(encrypted.startsWith('v1$'));
  assert.equal(encrypted.includes('Dera@2027'), false);
  assert.equal(decryptStaffPasswordFromVault(encrypted, key), 'Dera@2027');
});

test('staff password vault rejects wrong key and tampered ciphertext', () => {
  const keyA = deriveStaffVaultKey('key-alpha');
  const keyB = deriveStaffVaultKey('key-beta');
  const encrypted = encryptStaffPasswordForVault('StrongPass#9', keyA);
  assert.equal(decryptStaffPasswordFromVault(encrypted, keyB), null);

  const parts = encrypted.split('$');
  const badByte = parts[3].slice(0, 2) === 'ff' ? '00' : 'ff';
  const tampered = [parts[0], parts[1], parts[2], badByte + parts[3].slice(2)].join('$');
  assert.equal(decryptStaffPasswordFromVault(tampered, keyA), null);
  assert.equal(decryptStaffPasswordFromVault('plain-not-encrypted', keyA), null);
});

test('sanitizeStaffCredentialPublic strips hashes and ciphertext while reporting boolean flags', () => {
  const key = crypto.randomBytes(32);
  const sanitized = sanitizeStaffCredentialPublic({
    emailKey: 'waiter1@gmail.com',
    email: 'waiter1@gmail.com',
    name: 'Waiter One',
    phone: '03001234567',
    role: 'waiter',
    roles: ['waiter'],
    active: true,
    status: 'active',
    passwordHash: hashStaffPassword('Secret123'),
    passwordEncrypted: encryptStaffPasswordForVault('Secret123', key),
  });
  assert.equal(sanitized.hasPassword, true);
  assert.equal(sanitized.hasViewablePassword, true);
  assert.equal('passwordHash' in sanitized, false);
  assert.equal('passwordEncrypted' in sanitized, false);
});
