/**
 * Pure server-side helpers for Admin-created custom Gmail + Password staff accounts.
 * Password hashes use salted Node crypto.scryptSync and constant-time verification.
 * Plaintext passwords and hashes are never returned in public API responses.
 */

import crypto from 'node:crypto';

export const STAFF_PASSWORD_MIN_LENGTH = 6;
export const STAFF_PASSWORD_MAX_LENGTH = 128;
export const STAFF_ALLOWED_PORTALS = ['counter', 'waiter', 'rider', 'kitchen'] as const;
export type StaffLoginPortal = (typeof STAFF_ALLOWED_PORTALS)[number];

export const ALLOWED_STAFF_ROLES = [
  'counter',
  'waiter',
  'rider',
  'kitchen',
  'manager',
  'cashier',
  'accountant',
] as const;
export type StaffCredentialRole = (typeof ALLOWED_STAFF_ROLES)[number];

export interface StaffActiveSessionRecord {
  id: string;
  portal: string;
  deviceLabel: string;
  ipHint: string;
  loggedInAt: string;
}

export interface StaffCredentialRecord {
  emailKey: string;
  email: string;
  name: string;
  phone?: string;
  role: string;
  roles: string[];
  active: boolean;
  status: 'active' | 'suspended' | 'revoked';
  passwordHash: string;
  passwordEncrypted?: string;
  uid?: string;
  notes?: string;
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
  lastLoginAt?: string;
  lastForceLogoutAt?: string;
  activeSessions?: StaffActiveSessionRecord[];
}

export interface StaffCredentialPublic {
  emailKey: string;
  email: string;
  name: string;
  phone: string;
  role: string;
  roles: string[];
  active: boolean;
  status: 'active' | 'suspended' | 'revoked';
  uid: string;
  notes: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string;
  lastForceLogoutAt: string;
  activeSessions: StaffActiveSessionRecord[];
  hasPassword: boolean;
  hasViewablePassword: boolean;
}

export interface StaffSessionTokenPayload {
  uid: string;
  email: string;
  role: string;
  roles: string[];
  name: string;
  iat: number;
  exp: number;
}

const SCRYPT_KEYLEN = 64;
const SCRYPT_COST = 16384;
const SCRYPT_BLOCK_SIZE = 8;
const SCRYPT_PARALLEL = 1;
const DEFAULT_TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

export function normalizeStaffEmail(raw: unknown): string {
  return String(raw || '').trim().toLowerCase();
}

export function isValidStaffEmail(raw: unknown): boolean {
  const email = normalizeStaffEmail(raw);
  if (!email || email.length > 254) return false;
  return /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email);
}

export function validateStaffPassword(raw: unknown): {ok: true; password: string} | {ok: false; error: string} {
  const password = typeof raw === 'string' ? raw : '';
  if (password.length < STAFF_PASSWORD_MIN_LENGTH) {
    return {ok: false, error: `Password must be at least ${STAFF_PASSWORD_MIN_LENGTH} characters.`};
  }
  if (password.length > STAFF_PASSWORD_MAX_LENGTH) {
    return {ok: false, error: `Password must be at most ${STAFF_PASSWORD_MAX_LENGTH} characters.`};
  }
  return {ok: true, password};
}

export function normalizeStaffRoles(rawRoles: unknown, fallbackRole?: unknown): StaffCredentialRole[] {
  const candidates: string[] = [];
  if (Array.isArray(rawRoles)) {
    for (const r of rawRoles) candidates.push(String(r || '').trim().toLowerCase());
  }
  if (fallbackRole) candidates.push(String(fallbackRole).trim().toLowerCase());
  const allowedSet = new Set<string>(ALLOWED_STAFF_ROLES);
  const unique = Array.from(new Set(candidates.filter((r) => allowedSet.has(r)))) as StaffCredentialRole[];
  return unique.length > 0 ? unique : ['counter'];
}

export function pickPrimaryStaffRole(roles: readonly string[]): StaffCredentialRole {
  const priority: StaffCredentialRole[] = [
    'manager',
    'counter',
    'cashier',
    'kitchen',
    'waiter',
    'rider',
    'accountant',
  ];
  for (const p of priority) {
    if (roles.includes(p)) return p;
  }
  return 'counter';
}

export function hashStaffPassword(password: string): string {
  const validation = validateStaffPassword(password);
  if (!validation.ok) {
    throw new Error(validation.error);
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto
    .scryptSync(validation.password, salt, SCRYPT_KEYLEN, {
      N: SCRYPT_COST,
      r: SCRYPT_BLOCK_SIZE,
      p: SCRYPT_PARALLEL,
    })
    .toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyStaffPassword(password: string, storedHash: string): boolean {
  if (typeof password !== 'string' || typeof storedHash !== 'string') return false;
  if (!password || password.length > STAFF_PASSWORD_MAX_LENGTH) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, saltHex, hashHex] = parts;
  if (!saltHex || !hashHex || !/^[0-9a-f]+$/i.test(saltHex) || !/^[0-9a-f]+$/i.test(hashHex)) {
    return false;
  }
  try {
    const expected = Buffer.from(hashHex, 'hex');
    if (expected.length === 0) return false;
    const derived = crypto.scryptSync(password, saltHex, expected.length, {
      N: SCRYPT_COST,
      r: SCRYPT_BLOCK_SIZE,
      p: SCRYPT_PARALLEL,
    });
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function deriveStaffVaultKey(secretInput: string): Buffer {
  return crypto.createHash('sha256').update(String(secretInput || '')).digest();
}

/**
 * Encrypts a staff password with AES-256-GCM strictly for server-side storage
 * in the Owner-only staffCredentials vault (never exposed in list responses).
 */
export function encryptStaffPasswordForVault(plaintext: string, keyMaterial: Buffer): string {
  const validation = validateStaffPassword(plaintext);
  if (!validation.ok) {
    throw new Error(validation.error);
  }
  if (!Buffer.isBuffer(keyMaterial) || keyMaterial.length !== 32) {
    throw new Error('Vault key must be 32 bytes.');
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyMaterial, iv);
  const encrypted = Buffer.concat([cipher.update(validation.password, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1$${iv.toString('hex')}$${tag.toString('hex')}$${encrypted.toString('hex')}`;
}

export function decryptStaffPasswordFromVault(encoded: unknown, keyMaterial: Buffer): string | null {
  if (typeof encoded !== 'string' || !encoded.startsWith('v1$')) return null;
  if (!Buffer.isBuffer(keyMaterial) || keyMaterial.length !== 32) return null;
  const parts = encoded.split('$');
  if (parts.length !== 4) return null;
  const [, ivHex, tagHex, dataHex] = parts;
  if (
    !ivHex ||
    !tagHex ||
    !dataHex ||
    !/^[0-9a-f]+$/i.test(ivHex) ||
    !/^[0-9a-f]+$/i.test(tagHex) ||
    !/^[0-9a-f]+$/i.test(dataHex)
  ) {
    return null;
  }
  try {
    const iv = Buffer.from(ivHex, 'hex');
    const tag = Buffer.from(tagHex, 'hex');
    const ciphertext = Buffer.from(dataHex, 'hex');
    if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', keyMaterial, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

export function canRolesAccessPortal(
  roles: readonly string[],
  primaryRole: string,
  portal: string,
): boolean {
  const target = String(portal || '').trim().toLowerCase();
  if (target === 'admin') return false; // Admin portal is strictly Google Sign-In only

  const all = new Set(
    [primaryRole, ...roles].map((r) => String(r || '').trim().toLowerCase()).filter(Boolean),
  );
  if (all.has('owner') || all.has('admin') || all.has('manager')) {
    return true;
  }
  if (target === 'counter') {
    return all.has('counter') || all.has('cashier') || all.has('accountant') || all.has('kitchen');
  }
  if (target === 'kitchen') {
    return all.has('kitchen') || all.has('counter');
  }
  if (target === 'waiter') {
    return all.has('waiter') || all.has('counter');
  }
  if (target === 'rider') {
    return all.has('rider');
  }
  return false;
}

export function buildDeterministicStaffUid(email: string): string {
  const hash = crypto.createHash('sha256').update(normalizeStaffEmail(email)).digest('hex').slice(0, 24);
  return `staff_${hash}`;
}

export function signStaffSessionToken(
  payload: Omit<StaffSessionTokenPayload, 'iat' | 'exp'>,
  secret: string,
  ttlMs = DEFAULT_TOKEN_TTL_MS,
): string {
  const now = Date.now();
  const full: StaffSessionTokenPayload = {
    uid: payload.uid,
    email: normalizeStaffEmail(payload.email),
    role: payload.role,
    roles: [...payload.roles],
    name: payload.name,
    iat: now,
    exp: now + Math.max(60_000, ttlMs),
  };
  const encoded = Buffer.from(JSON.stringify(full), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyStaffSessionToken(
  token: string,
  secret: string,
  nowMs = Date.now(),
): StaffSessionTokenPayload | null {
  try {
    const parts = String(token || '').trim().split('.');
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    if (!encoded || !sig || !secret) return null;
    const expected = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as StaffSessionTokenPayload;
    if (!parsed || typeof parsed.uid !== 'string' || typeof parsed.email !== 'string') return null;
    if (typeof parsed.exp !== 'number' || nowMs > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function sanitizeStaffCredentialPublic(
  doc: Partial<StaffCredentialRecord>,
): StaffCredentialPublic {
  const email = normalizeStaffEmail(doc.email || doc.emailKey || '');
  const roles = Array.isArray(doc.roles) && doc.roles.length > 0
    ? doc.roles.map((r) => String(r).toLowerCase())
    : doc.role
      ? [String(doc.role).toLowerCase()]
      : ['counter'];
  const status =
    doc.status === 'suspended' || doc.status === 'revoked' ? doc.status : 'active';
  return {
    emailKey: doc.emailKey || email,
    email,
    name: String(doc.name || email.split('@')[0] || 'Staff').slice(0, 120),
    phone: String(doc.phone || ''),
    role: String(doc.role || roles[0] || 'counter').toLowerCase(),
    roles,
    active: doc.active !== false && status === 'active',
    status,
    uid: String(doc.uid || ''),
    notes: String(doc.notes || ''),
    createdBy: String(doc.createdBy || ''),
    createdAt: String(doc.createdAt || ''),
    updatedAt: String(doc.updatedAt || ''),
    lastLoginAt: String(doc.lastLoginAt || ''),
    lastForceLogoutAt: String(doc.lastForceLogoutAt || ''),
    activeSessions: Array.isArray(doc.activeSessions)
      ? doc.activeSessions.slice(0, 15).map((s) => ({
          id: String(s?.id || ''),
          portal: String(s?.portal || 'counter'),
          deviceLabel: String(s?.deviceLabel || 'Browser'),
          ipHint: String(s?.ipHint || ''),
          loggedInAt: String(s?.loggedInAt || ''),
        }))
      : [],
    hasPassword: typeof doc.passwordHash === 'string' && doc.passwordHash.startsWith('scrypt$'),
    hasViewablePassword: typeof doc.passwordEncrypted === 'string' && doc.passwordEncrypted.startsWith('v1$'),
  };
}

export function summarizeUserAgent(ua: string): string {
  const s = String(ua || '');
  const os = /Android/i.test(s)
    ? 'Android'
    : /iPhone|iPad|iOS/i.test(s)
      ? 'iPhone'
      : /Windows/i.test(s)
        ? 'Windows'
        : /Mac OS X|Macintosh/i.test(s)
          ? 'Mac'
          : /Linux/i.test(s)
            ? 'Linux'
            : 'Device';
  const browser = /Edg\//i.test(s)
    ? 'Edge'
    : /Chrome\//i.test(s) && !/Edg\//i.test(s)
      ? 'Chrome'
      : /Firefox\//i.test(s)
        ? 'Firefox'
        : /Safari\//i.test(s) && !/Chrome\//i.test(s)
          ? 'Safari'
          : 'Browser';
  return `${os} · ${browser}`;
}

export function appendStaffActiveSession(
  existing: readonly StaffActiveSessionRecord[] | undefined,
  next: StaffActiveSessionRecord,
  maxSessions = 12,
): StaffActiveSessionRecord[] {
  const list = Array.isArray(existing) ? existing.filter((s) => s && s.id !== next.id) : [];
  return [next, ...list].slice(0, Math.max(1, maxSessions));
}

export interface StaffLoginRateLimiter {
  checkAllowed: (key: string, nowMs?: number) => {allowed: boolean; retryAfterSec: number};
  recordFailure: (key: string, nowMs?: number) => void;
  reset: (key: string) => void;
}

export function createStaffLoginRateLimiter(options?: {
  maxAttempts?: number;
  windowMs?: number;
}): StaffLoginRateLimiter {
  const maxAttempts = options?.maxAttempts ?? 10;
  const windowMs = options?.windowMs ?? 10 * 60_000;
  const buckets = new Map<string, number[]>();

  const prune = (key: string, nowMs: number): number[] => {
    const list = (buckets.get(key) || []).filter((ts) => nowMs - ts < windowMs);
    if (list.length === 0) buckets.delete(key);
    else buckets.set(key, list);
    return list;
  };

  return {
    checkAllowed(key: string, nowMs = Date.now()) {
      const list = prune(key, nowMs);
      if (list.length < maxAttempts) {
        return {allowed: true, retryAfterSec: 0};
      }
      const oldest = list[0] ?? nowMs;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
      return {allowed: false, retryAfterSec};
    },
    recordFailure(key: string, nowMs = Date.now()) {
      const list = prune(key, nowMs);
      list.push(nowMs);
      buckets.set(key, list);
    },
    reset(key: string) {
      buckets.delete(key);
    },
  };
}
