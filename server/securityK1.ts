// K1 security helpers (27 Dec 2026, J6 S1/S2/S3 bandish).
// Rider PIN hash, rider token expiry, signed table QR token, TID normalize.
// Secret yahan nahi: secret server env se aata hai, ye file sirf logic hai.
import crypto from 'crypto';

// ---------------------------------------------------------------------------
// Rider PIN (muft raasta, Admin set/reset kare, OTP kharcha Zahid faisla)
// ---------------------------------------------------------------------------
const COMMON_PINS = new Set([
  '0000', '1111', '2222', '3333', '4444', '5555', '6666', '7777', '8888', '9999',
  '1234', '4321', '1212', '1122', '1000', '2000', '12345', '123456', '654321',
  '111111', '000000', '121212', '112233',
]);

export function isValidRiderPin(pin: unknown): pin is string {
  const clean = String(pin ?? '').trim();
  return /^\d{4,6}$/.test(clean) && !COMMON_PINS.has(clean);
}

export function hashRiderPin(pin: string): string {
  const salt = crypto.randomBytes(16).toString('base64url');
  const hash = crypto.scryptSync(pin, salt, 32, {N: 16384, r: 8, p: 1}).toString('base64url');
  return `scrypt$16384$8$1$${salt}$${hash}`;
}

export function verifyRiderPin(pin: unknown, stored: unknown): boolean {
  try {
    const clean = String(pin ?? '').trim();
    if (!/^\d{4,6}$/.test(clean)) return false;
    const parts = String(stored || '').split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const [, n, r, p, salt, hash] = parts;
    const expected = Buffer.from(hash, 'base64url');
    const actual = crypto.scryptSync(clean, salt, expected.length, {
      N: Number(n) || 16384,
      r: Number(r) || 8,
      p: Number(p) || 1,
    });
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Rider session token: expiry lazmi, pinVersion (pv) PIN reset par purana
// token band kar deta hai. Purana token jis mein exp nahi, woh reject hai,
// rider PIN ke saath dobara login karega.
// ---------------------------------------------------------------------------
export const RIDER_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface RiderTokenClaims {
  riderId: string;
  phone: string;
  iat: number;
  exp: number;
  pv: number;
}

export function signRiderToken(
  secret: string,
  riderId: string,
  phone: string,
  pinVersion: number,
  nowMs: number = Date.now(),
): string {
  const payload = Buffer.from(
    JSON.stringify({riderId, phone, iat: nowMs, exp: nowMs + RIDER_TOKEN_TTL_MS, pv: pinVersion}),
    'utf8',
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyRiderToken(
  secret: string,
  token: string,
  nowMs: number = Date.now(),
): RiderTokenClaims | null {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 2) return null;
    const [payload, sig] = parts;
    const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Partial<RiderTokenClaims>;
    if (!parsed.riderId || !parsed.phone) return null;
    if (typeof parsed.exp !== 'number' || parsed.exp <= nowMs) return null;
    if (typeof parsed.iat !== 'number' || parsed.iat > nowMs + 5 * 60_000) return null;
    return {
      riderId: parsed.riderId,
      phone: parsed.phone,
      iat: parsed.iat,
      exp: parsed.exp,
      pv: typeof parsed.pv === 'number' ? parsed.pv : 0,
    };
  } catch {
    return null;
  }
}

// Approved rider login faisla.
// - PIN set hai: sahi PIN lazmi, warna token nahi.
// - PIN set nahi (purana rider): grace muddat tak login chale taake live par
//   band na ho, lekin pinSetupRequired saaf mile. Grace guzar jaye to Admin
//   se PIN set karwana lazmi, phone akela kaafi nahi.
// - Pending/suspended: status dekhne ke liye token mil sakta hai, delivery
//   kaam approved ke baghair server pehle hi rokta hai.
export type RiderPinDecision =
  | {allowed: true; pinSetupRequired: boolean}
  | {allowed: false; code: 'pin_required' | 'pin_invalid' | 'pin_not_set'; error: string};

export function decideRiderPinLogin(params: {
  status: string;
  hasPin: boolean;
  pinProvided: boolean;
  pinCorrect: boolean;
  nowMs?: number;
  graceUntilMs?: number | null;
}): RiderPinDecision {
  if (params.status !== 'approved') return {allowed: true, pinSetupRequired: false};
  if (params.hasPin) {
    if (!params.pinProvided) {
      return {
        allowed: false,
        code: 'pin_required',
        error: 'Enter your Rider PIN. Admin gave you this PIN. / اپنا رائڈر پن لکھیں، یہ پن ایڈمن نے دیا ہے۔',
      };
    }
    if (!params.pinCorrect) {
      return {
        allowed: false,
        code: 'pin_invalid',
        error: 'Wrong Rider PIN. Try again or ask Admin to reset it. / غلط پن ہے، دوبارہ کوشش کریں یا ایڈمن سے نیا پن لیں۔',
      };
    }
    return {allowed: true, pinSetupRequired: false};
  }
  const nowMs = params.nowMs ?? Date.now();
  // Security High 29 Dec: grace tareekh likhi hi na ho to phone-only login
  // hamesha khula nahi rahega. Owner RIDER_PIN_GRACE_UNTIL mein aane wali
  // tareekh likhe tab hi purana rider bina PIN chalega, warna Admin PIN lazmi.
  if (typeof params.graceUntilMs !== 'number' || nowMs > params.graceUntilMs) {
    return {
      allowed: false,
      code: 'pin_not_set',
      error: 'Your Rider PIN is not set. Ask Admin to set your PIN, then sign in. / آپ کا پن نہیں لگا، ایڈمن سے پن لگوائیں پھر لاگ ان کریں۔',
    };
  }
  return {allowed: true, pinSetupRequired: true};
}

// PIN ghalat koshish had: aik phone par baar baar andaza band.
export class PinAttemptLimiter {
  private attempts = new Map<string, {count: number; lockedUntil: number; windowStart: number}>();

  constructor(
    private maxAttempts = 5,
    private windowMs = 15 * 60_000,
    private lockMs = 15 * 60_000,
  ) {}

  isLocked(key: string, nowMs: number = Date.now()): boolean {
    const entry = this.attempts.get(key);
    return Boolean(entry && entry.lockedUntil > nowMs);
  }

  recordFailure(key: string, nowMs: number = Date.now()): void {
    const entry = this.attempts.get(key);
    if (!entry || nowMs - entry.windowStart > this.windowMs) {
      this.attempts.set(key, {count: 1, lockedUntil: 0, windowStart: nowMs});
      return;
    }
    entry.count += 1;
    if (entry.count >= this.maxAttempts) entry.lockedUntil = nowMs + this.lockMs;
  }

  recordSuccess(key: string): void {
    this.attempts.delete(key);
  }

  clear(): void {
    this.attempts.clear();
  }
}

// ---------------------------------------------------------------------------
// Signed table QR token: QR card par tableId ke saath HMAC token.
// Client ka qrVerifiedTable boolean kabhi saboot nahi, sirf ye token hai.
// ---------------------------------------------------------------------------
export function signTableQrToken(secret: string, tableId: string): string {
  const clean = String(tableId || '').trim();
  const sig = crypto.createHmac('sha256', secret).update(`table-qr:v1:${clean}`).digest('base64url');
  return `v1.${Buffer.from(clean, 'utf8').toString('base64url')}.${sig}`;
}

export function verifyTableQrToken(secret: string, token: unknown): string | null {
  try {
    const parts = String(token || '').trim().split('.');
    if (parts.length !== 3 || parts[0] !== 'v1') return null;
    const tableId = Buffer.from(parts[1], 'base64url').toString('utf8').trim();
    if (!tableId || tableId.length > 60) return null;
    const expected = crypto
      .createHmac('sha256', secret)
      .update(`table-qr:v1:${tableId}`)
      .digest('base64url');
    const sigBuf = Buffer.from(parts[2]);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
    return tableId;
  } catch {
    return null;
  }
}

// Dine-in table faisla.
// - Token sahi aur wahi table: verified, phone lazmi nahi (asal QR flow).
// - Token doosri table ka: reject, table badalna band.
// - Table asal mein hai hi nahi (server jaanch): reject, farzi table band.
// - Token nahi (purana QR card): grace tak order chale lekin verified nahi,
//   qrTableVerification legacy_unverified rahega. Grace ke baad asal phone
//   lazmi, phir bhi verified nahi, Counter tasdeeq karega.
export type QrTableDecision =
  | {allowed: true; verified: boolean; verification: 'signed_token' | 'legacy_unverified' | 'phone_unverified'; phoneBypass: boolean}
  | {allowed: false; code: 'qr_table_mismatch' | 'table_not_found' | 'qr_token_or_phone_required'; error: string};

export function decideQrTable(params: {
  tokenTableId: string | null;
  requestedTableId: string;
  tableExists: boolean | null;
  hasValidPhone: boolean;
  nowMs?: number;
  tokenRequiredFromMs?: number | null;
}): QrTableDecision {
  const requested = String(params.requestedTableId || '').trim();
  if (params.tokenTableId && requested && params.tokenTableId !== requested) {
    return {
      allowed: false,
      code: 'qr_table_mismatch',
      error: 'This QR code is for another table. Scan the QR on your own table. / یہ کیو آر دوسری میز کا ہے، اپنی میز کا کیو آر اسکین کریں۔',
    };
  }
  if (params.tableExists === false) {
    return {
      allowed: false,
      code: 'table_not_found',
      error: 'This table was not found. Scan the QR on your table or ask staff. / یہ میز نہیں ملی، اپنی میز کا کیو آر اسکین کریں یا عملے سے پوچھیں۔',
    };
  }
  if (params.tokenTableId) {
    return {allowed: true, verified: true, verification: 'signed_token', phoneBypass: true};
  }
  const nowMs = params.nowMs ?? Date.now();
  const tokenRequired =
    typeof params.tokenRequiredFromMs === 'number' && nowMs >= params.tokenRequiredFromMs;
  if (tokenRequired && !params.hasValidPhone) {
    return {
      allowed: false,
      code: 'qr_token_or_phone_required',
      error: 'Scan the QR code on your table, or enter your mobile number. / اپنی میز کا کیو آر اسکین کریں یا اپنا موبائل نمبر لکھیں۔',
    };
  }
  if (params.hasValidPhone) {
    return {allowed: true, verified: false, verification: 'phone_unverified', phoneBypass: false};
  }
  return {allowed: true, verified: false, verification: 'legacy_unverified', phoneBypass: true};
}

// ---------------------------------------------------------------------------
// Transaction ID (TID): aik TID sirf aik order par.
// Normalize taake space, dash aur chhoti bari likhai se dhoka na ho.
// ---------------------------------------------------------------------------
export function normalizeTransactionId(raw: unknown): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 80);
}

export function parseEnvDateMs(value: unknown): number | null {
  const clean = String(value || '').trim();
  if (!clean) return null;
  const ms = Date.parse(clean);
  return Number.isFinite(ms) ? ms : null;
}
