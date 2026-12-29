/**
 * Counter device pairing — Dera Shanwari apna roop (27 Dec 2026).
 *
 * Idea sirf itna liya hai: Admin pairing code banaye, Counter tablet QR scan
 * ya code likh kar aik dafa connect ho, device naam aur pehchan save ho,
 * Admin approve ya band kar sakay, offline order usi device pehchan se
 * sync ho, band device sync na kar sakay. Kisi doosri app ka code nahi.
 *
 * Qawaneen:
 * - Pairing ordering nahi rokti. Code na ho, pending ho ya backend band ho,
 *   Counter order leta rahega aur offline cache mein save hoga.
 * - Sync sirf approved device ki hogi. Pending ya revoked (band) device ka
 *   sync rukega, lekin cache ke order delete nahi honge, Admin approve ya
 *   dobara pairing par wahi order sync honge.
 * - Kabhi pair na hua device abhi sync kar sakta hai taake maujooda counter
 *   achanak na ruke. Admin ko unpaired ishara milta hai. Sakht mode
 *   (pairing lazmi) coordinator/Zahid ke faislay par baad mein on hoga.
 * - Device pehchan wahi deviceId hai jo offlineOutbox pehle se har offline
 *   order par lagata hai (dera_ops_device_id_v1), taake offline order aur
 *   paired device ki pehchan aik hi ho, do pehchanain na banein.
 * - Pairing code aur device token server par sirf hash mein rehte hain.
 *   Tablet par token localStorage mein hai, code kahin save nahi hota.
 * - Counter ko total sale ya paisa hisaab is file se kabhi nahi milta,
 *   sirf device naam, store naam aur sync haalat.
 */

import {apiUrl} from './apiClient';
import {getOrCreateDeviceId} from './offlineOutbox';

export type PairedDeviceStatus = 'pending' | 'approved' | 'revoked';

export interface PairedDeviceRecord {
  deviceId: string;
  deviceName: string;
  storeName: string;
  status: PairedDeviceStatus;
  pairedByUid?: string;
  pairedByEmail?: string;
  pairedAt: string;
  approvedAt?: string;
  approvedBy?: string;
  revokedAt?: string;
  revokedBy?: string;
  lastSeenAt?: string;
  platform?: string;
}

export interface PairingCodeInfo {
  code: string;
  storeName: string;
  expiresAt: string;
  qrPayload: string;
}

export interface LocalPairingState {
  deviceId: string;
  deviceName: string;
  storeName: string;
  status: PairedDeviceStatus | 'unpaired';
  /** Server se mila device token, sirf is tablet par. */
  deviceToken?: string;
  pairedAt?: string;
  lastVerifiedAt?: string;
  /** Aakhri server verify par sync ijazat thi ya nahi. */
  canSync?: boolean;
}

export const PAIRING_CODE_TTL_MS = 10 * 60_000;
export const PAIRING_CODE_MAX_ATTEMPTS = 5;
/** Uljhan wale harf nahi: 0, O, 1, I bahir hain. */
export const PAIRING_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const PAIRING_CODE_LENGTH = 8;

const LS_PAIRING_KEY = 'dera_counter_pairing_v1';

/* ---------------- Code format (pure, server bhi yehi istemal karta hai) --- */

/** Code ko saaf roop do: bare harf, dash aur space bahir. */
export function normalizePairingCode(raw: string): string {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, PAIRING_CODE_LENGTH);
}

/** Dikhane ke liye XXXX-XXXX. */
export function formatPairingCode(raw: string): string {
  const clean = normalizePairingCode(raw);
  if (clean.length <= 4) return clean;
  return `${clean.slice(0, 4)}-${clean.slice(4)}`;
}

export function isWellFormedPairingCode(raw: string): boolean {
  const clean = normalizePairingCode(raw);
  if (clean.length !== PAIRING_CODE_LENGTH) return false;
  return [...clean].every((ch) => PAIRING_CODE_ALPHABET.includes(ch));
}

export function isPairingCodeExpired(expiresAtIso: string, nowMs = Date.now()): boolean {
  const exp = Date.parse(expiresAtIso || '');
  if (!Number.isFinite(exp)) return true;
  return nowMs >= exp;
}

/* ---------------- QR payload ---------------- */

export interface PairingQrPayload {
  type: 'dera-pairing';
  v: 1;
  storeName: string;
  code: string;
  expiresAt: string;
}

export function buildPairingQrPayload(info: {
  storeName: string;
  code: string;
  expiresAt: string;
}): string {
  const payload: PairingQrPayload = {
    type: 'dera-pairing',
    v: 1,
    storeName: String(info.storeName || 'Dera Shanwari').slice(0, 80),
    code: formatPairingCode(info.code),
    expiresAt: info.expiresAt,
  };
  return JSON.stringify(payload);
}

/**
 * Scan ki hui cheez se code nikalo. Teen roop qabool hain:
 * apna JSON payload, URL mein ?pair=CODE, ya seedha likha hua code.
 * Galat ya ajnabi QR par null, andaza nahi lagaya jata.
 */
export function parsePairingQrPayload(raw: string): {code: string; storeName?: string} | null {
  const text = String(raw || '').trim();
  if (!text) return null;
  if (text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      if (parsed.type !== 'dera-pairing') return null;
      const code = normalizePairingCode(String(parsed.code || ''));
      if (!isWellFormedPairingCode(code)) return null;
      return {
        code,
        storeName:
          typeof parsed.storeName === 'string' ? parsed.storeName.slice(0, 80) : undefined,
      };
    } catch {
      return null;
    }
  }
  if (/^https?:\/\//i.test(text)) {
    try {
      const url = new URL(text);
      const code = normalizePairingCode(url.searchParams.get('pair') || '');
      if (!isWellFormedPairingCode(code)) return null;
      return {code};
    } catch {
      return null;
    }
  }
  const code = normalizePairingCode(text);
  return isWellFormedPairingCode(code) ? {code} : null;
}

/* ---------------- Sync gate (pure faisla) ---------------- */

export type PairingSyncDecision =
  | {canSync: true; reason: 'approved' | 'unpaired_legacy'}
  | {canSync: false; reason: 'pending_approval' | 'revoked' | 'unknown_device'};

/**
 * Sync ijazat ka aik hi faisla, client aur server dono yehi istemal karte
 * hain taake do jagah do rule na banein.
 * - approved: sync haan.
 * - pending/revoked: sync nahi, order cache mein mehfooz.
 * - record hi nahi (kabhi pair nahi hua): abhi haan, maujooda counter na
 *   ruke. pairingRequired true ho to ghair device bhi rukega.
 */
export function decidePairingSync(
  status: PairedDeviceStatus | 'unpaired' | null | undefined,
  pairingRequired = false,
): PairingSyncDecision {
  if (status === 'approved') return {canSync: true, reason: 'approved'};
  if (status === 'pending') return {canSync: false, reason: 'pending_approval'};
  if (status === 'revoked') return {canSync: false, reason: 'revoked'};
  if (pairingRequired) return {canSync: false, reason: 'unknown_device'};
  return {canSync: true, reason: 'unpaired_legacy'};
}

export function pairingStatusLabel(status: PairedDeviceStatus | 'unpaired'): string {
  if (status === 'approved') return 'Connected, Admin approved';
  if (status === 'pending') return 'Waiting for Admin approval';
  if (status === 'revoked') return 'Device blocked, contact the Admin';
  return 'Not paired';
}

/* ---------------- Local pehchan aur haalat ---------------- */

/** Wahi deviceId jo offline order par lagta hai. */
export function getPairingDeviceId(): string {
  return getOrCreateDeviceId('counter');
}

export function readLocalPairingState(): LocalPairingState {
  const deviceId = getPairingDeviceId();
  try {
    const raw = localStorage.getItem(LS_PAIRING_KEY);
    if (!raw) {
      return {deviceId, deviceName: '', storeName: '', status: 'unpaired'};
    }
    const parsed = JSON.parse(raw) as Partial<LocalPairingState>;
    return {
      deviceId,
      deviceName: String(parsed.deviceName || ''),
      storeName: String(parsed.storeName || ''),
      status:
        parsed.status === 'pending' ||
        parsed.status === 'approved' ||
        parsed.status === 'revoked'
          ? parsed.status
          : 'unpaired',
      deviceToken: typeof parsed.deviceToken === 'string' ? parsed.deviceToken : undefined,
      pairedAt: typeof parsed.pairedAt === 'string' ? parsed.pairedAt : undefined,
      lastVerifiedAt:
        typeof parsed.lastVerifiedAt === 'string' ? parsed.lastVerifiedAt : undefined,
      canSync: typeof parsed.canSync === 'boolean' ? parsed.canSync : undefined,
    };
  } catch {
    return {deviceId, deviceName: '', storeName: '', status: 'unpaired'};
  }
}

export function writeLocalPairingState(state: LocalPairingState): void {
  try {
    localStorage.setItem(LS_PAIRING_KEY, JSON.stringify(state));
  } catch {
    // Save na ho to status server se dobara verify ho jayega, order nahi rukta.
  }
}

export function clearLocalPairingState(): void {
  try {
    localStorage.removeItem(LS_PAIRING_KEY);
  } catch {
    // ignore
  }
}

/**
 * Offline flush se pehle ka gate. Cache ki aakhri maloom haalat par faisla
 * hota hai taake network na ho tab bhi band device sync ki koshish na kare
 * aur approved device ka sync network ke baghair na atke.
 * Offline team ke liye: planOfflineFlush se pehle ye check karo, false ho
 * to ops cache mein rakho, dead-letter bilkul na karo.
 */
export function assertPairingAllowsSync(pairingRequired = false): PairingSyncDecision {
  const local = readLocalPairingState();
  return decidePairingSync(local.status, pairingRequired);
}

/* ---------------- Server API client ---------------- */

export type PairingTokenGetter = () => Promise<string | null>;

async function pairingFetch<T>(
  path: string,
  getToken: PairingTokenGetter,
  body?: Record<string, unknown>,
): Promise<{ok: boolean; statusCode: number; data?: T; error?: string; code?: string}> {
  try {
    const token = await getToken().catch(() => null);
    const headers: Record<string, string> = {'Content-Type': 'application/json'};
    if (token) headers.Authorization = `Bearer ${token}`;
    const resolvedUrl = apiUrl(path);
    const resp = await fetch(resolvedUrl, {
      method: body ? 'POST' : 'GET',
      ...(resolvedUrl.startsWith('/') ? {credentials: 'same-origin' as const} : {}),
      headers,
      ...(body ? {body: JSON.stringify(body)} : {}),
    });
    const contentType = (resp.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('application/json')) {
      return {
        ok: false,
        statusCode: resp.status,
        error: 'Pairing server not found. Orders will keep saving in the cache.',
        code: 'PAIRING_BACKEND_UNAVAILABLE',
      };
    }
    const json = (await resp.json().catch(() => null)) as
      | (T & {error?: string; code?: string})
      | null;
    if (!resp.ok) {
      return {
        ok: false,
        statusCode: resp.status,
        error: json?.error || `Pairing request fail (HTTP ${resp.status})`,
        code: json?.code,
      };
    }
    return {ok: true, statusCode: resp.status, data: (json || undefined) as T | undefined};
  } catch (err) {
    return {
      ok: false,
      statusCode: 0,
      error: err instanceof Error ? err.message : 'Network error',
      code: 'PAIRING_BACKEND_UNAVAILABLE',
    };
  }
}

/** Admin: naya pairing code banao. Code sirf is jawab mein aata hai, save nahi hota. */
export async function adminCreatePairingCode(
  getToken: PairingTokenGetter,
  storeName?: string,
): Promise<{ok: boolean; info?: PairingCodeInfo; error?: string}> {
  const result = await pairingFetch<PairingCodeInfo & {ok: boolean}>(
    '/api/pairing/code',
    getToken,
    {storeName: storeName || 'Dera Shanwari'},
  );
  if (!result.ok || !result.data) return {ok: false, error: result.error};
  return {ok: true, info: result.data};
}

/** Admin: saare paired device, approve ya band karne ke liye. */
export async function adminListPairedDevices(
  getToken: PairingTokenGetter,
): Promise<{ok: boolean; devices: PairedDeviceRecord[]; error?: string}> {
  const result = await pairingFetch<{ok: boolean; devices: PairedDeviceRecord[]}>(
    '/api/pairing/devices',
    getToken,
  );
  if (!result.ok || !result.data) return {ok: false, devices: [], error: result.error};
  return {ok: true, devices: Array.isArray(result.data.devices) ? result.data.devices : []};
}

export async function adminSetDeviceStatus(
  getToken: PairingTokenGetter,
  deviceId: string,
  action: 'approve' | 'revoke',
): Promise<{ok: boolean; device?: PairedDeviceRecord; error?: string}> {
  const result = await pairingFetch<{ok: boolean; device: PairedDeviceRecord}>(
    `/api/pairing/devices/${encodeURIComponent(deviceId)}/${action}`,
    getToken,
    {},
  );
  if (!result.ok || !result.data) return {ok: false, error: result.error};
  return {ok: true, device: result.data.device};
}

/**
 * Counter: code ya QR se aik dafa connect karo. Staff login pehle se lazmi
 * hai, pairing us ke upar device pehchan hai, login ka badal nahi.
 */
export async function counterConnectDevice(
  getToken: PairingTokenGetter,
  params: {code: string; deviceName: string},
): Promise<{ok: boolean; state?: LocalPairingState; error?: string; code?: string}> {
  const deviceId = getPairingDeviceId();
  const result = await pairingFetch<{
    ok: boolean;
    device: PairedDeviceRecord;
    deviceToken: string;
  }>('/api/pairing/connect', getToken, {
    code: normalizePairingCode(params.code),
    deviceId,
    deviceName: String(params.deviceName || 'Counter Tablet').slice(0, 60),
    platform:
      typeof navigator !== 'undefined' ? String(navigator.userAgent || '').slice(0, 160) : '',
  });
  if (!result.ok || !result.data) {
    return {ok: false, error: result.error, code: result.code};
  }
  const state: LocalPairingState = {
    deviceId,
    deviceName: result.data.device.deviceName,
    storeName: result.data.device.storeName,
    status: result.data.device.status,
    deviceToken: result.data.deviceToken,
    pairedAt: result.data.device.pairedAt,
    canSync: decidePairingSync(result.data.device.status).canSync,
  };
  writeLocalPairingState(state);
  return {ok: true, state};
}

/**
 * Server se haalat pakki karo (approve hua, band hua). Network na ho to
 * cache wali haalat rehti hai, ordering aur cache dono chalte rehte hain.
 */
export async function verifyPairingWithServer(
  getToken: PairingTokenGetter,
): Promise<{ok: boolean; state: LocalPairingState; canSync: boolean; error?: string}> {
  const local = readLocalPairingState();
  if (local.status === 'unpaired' || !local.deviceToken) {
    return {ok: true, state: local, canSync: decidePairingSync(local.status).canSync};
  }
  const result = await pairingFetch<{
    ok: boolean;
    status: PairedDeviceStatus;
    canSync: boolean;
    deviceName?: string;
    storeName?: string;
  }>('/api/pairing/verify', getToken, {
    deviceId: local.deviceId,
    deviceToken: local.deviceToken,
  });
  if (!result.ok || !result.data) {
    return {
      ok: false,
      state: local,
      canSync: decidePairingSync(local.status).canSync,
      error: result.error,
    };
  }
  const next: LocalPairingState = {
    ...local,
    status: result.data.status,
    deviceName: result.data.deviceName || local.deviceName,
    storeName: result.data.storeName || local.storeName,
    canSync: result.data.canSync,
    lastVerifiedAt: new Date().toISOString(),
  };
  writeLocalPairingState(next);
  return {ok: true, state: next, canSync: result.data.canSync};
}

/** QR scan browser mein mumkin hai ya nahi (Chrome Android BarcodeDetector). */
export function isQrScanSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'BarcodeDetector' in window &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia)
  );
}
