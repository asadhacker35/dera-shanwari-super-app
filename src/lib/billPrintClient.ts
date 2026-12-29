import {auth} from '../firebase';
import {apiUrl} from './apiClient';

/**
 * Bill print backend client (Counter/Admin only).
 *
 * Contract (server.ts /api/orders/bill-print/*):
 * 1. claimBillPrint() pehle backend se claim lo. canPrint true ho tab hi
 *    asal printer chalao. Claim ke baghair print kabhi nahi.
 * 2. Kagaz pakka nikle to confirmBillPrint(), fail ho to failBillPrint().
 *    Sent-to-RawBT jaisi unconfirmed haalat mein confirm NA karo, staff se
 *    "bill nikla?" pooch kar phir confirm/fail karo.
 * 3. already_printed aaye to BILL PRINTED dikhao, dobara print na karo.
 *    Revised bill (items/total badla) par backend khud naya print ID dega.
 * 4. backend_unavailable aaye to chup chaap local print NA karo. Staff ko
 *    saaf warning dikhao ke backend band hai aur duplicate rok pakki nahi,
 *    phir un ki saaf haan par hi local printOnceGuard ke saath print karo.
 */

export type BillPrintChannel =
  | 'browser'
  | 'rawbt'
  | 'usb_serial'
  | 'bluetooth_ble'
  | 'wifi_lan_tcp'
  | 'local_bridge';

export interface BillPrintSnapshot {
  orderId: string;
  orderNumber: string;
  tableId?: string;
  totalPkr: number;
  itemCount: number;
  orderRevision: number;
}

export interface BillPrintClaimOk {
  kind: 'claimed';
  ok: true;
  canPrint: true;
  /** Counter contract naam, printTransactionId ka hi doosra naam. */
  printId: string;
  status: 'printing';
  alreadyPrinted: false;
  revised: boolean;
  message: string;
  printTransactionId: string;
  claimToken: string;
  clientRequestId: string;
  billHash: string;
  billSnapshot: BillPrintSnapshot;
  attempts: number;
  isRevised: boolean;
  isReprint: boolean;
  previousPrintTransactionId?: string;
  claimExpiresAt: string;
  /** Lease khatam honay par purana claim liya gaya, pehla kagaz nikla ho sakta hai. Staff se aankh se check karwao. */
  takeoverAfterExpiredClaim?: boolean;
  recoveredSameRequest?: boolean;
}

export type BillPrintClaimResult =
  | BillPrintClaimOk
  | {
      kind: 'already_printed';
      ok: true;
      canPrint: false;
      printId: string;
      status: 'printed';
      alreadyPrinted: true;
      revised: false;
      duplicateBlocked: true;
      printTransactionId: string;
      billHash: string;
      printedAt?: string;
      printedBy?: string;
      message: string;
    }
  | {
      kind: 'in_progress';
      ok: false;
      canPrint: false;
      status: 'printing';
      alreadyPrinted: false;
      printTransactionId?: string;
      claimedBy?: string;
      claimExpiresAt?: string;
      retryAfterSeconds?: number;
      message: string;
    }
  | {kind: 'backend_unavailable'; ok: false; canPrint: false; status: 'failed'; alreadyPrinted: false; fallbackAllowed: false; message: string}
  | {kind: 'error'; ok: false; canPrint: false; status: 'failed'; alreadyPrinted: false; statusCode?: number; code?: string; message: string};

/**
 * Counter contract ki bunyad: har claim jawab mein ye field lazmi hain.
 * ok true aur printId mile tab hi printer chalega, alreadyPrinted par
 * BILL PRINTED band, revised par naya print ID.
 */
export interface BillPrintClaimBase {
  ok: boolean;
  printId?: string;
  status?: string;
  alreadyPrinted?: boolean;
  revised?: boolean;
  message?: string;
}

export interface BillPrintConfirmResult {
  ok: boolean;
  billPrintStatus?: 'printed' | 'failed' | 'printing';
  printTransactionId?: string;
  printedAt?: string;
  alreadyConfirmed?: boolean;
  retryAllowed?: boolean;
  attempts?: number;
  statusCode?: number;
  code?: string;
  message?: string;
}

export interface BillPrintHistoryEntry {
  printTransactionId: string;
  billHash: string;
  status: 'printing' | 'printed' | 'failed';
  attempts: number;
  isReprint: boolean;
  reprintReason?: string;
  previousPrintTransactionId?: string;
  totalPkr: number;
  claimedBy?: string;
  claimedAt?: string;
  printedAt?: string;
  failedAt?: string;
  lastError?: string;
}

export interface BillPrintStatusResult {
  ok: boolean;
  orderId: string;
  orderNumber?: string;
  state:
    | 'not_printed'
    | 'printing'
    | 'printed'
    | 'revised_pending'
    | 'failed'
    | 'unknown';
  /** UI label: state printed ho to 'BILL PRINTED', revised_pending ho to 'REVISED BILL PRINT KARO'. */
  label: string;
  currentBillHash?: string;
  printedBillHash?: string;
  printTransactionId?: string;
  printedAt?: string;
  attempts?: number;
  retryAllowed?: boolean;
  history: BillPrintHistoryEntry[];
  message?: string;
}

const BILL_PRINT_TIMEOUT_MS = 9000;
const BILL_PRINT_DEVICE_KEY = 'dera_bill_print_device_v1';
const BILL_PRINT_CLAIMS_KEY = 'dera_bill_print_claims_v1';

export function getBillPrintDeviceId(): string {
  try {
    const existing = window.localStorage.getItem(BILL_PRINT_DEVICE_KEY);
    if (existing) return existing;
    const created = `counter_${createBillPrintClientRequestId()}`;
    window.localStorage.setItem(BILL_PRINT_DEVICE_KEY, created);
    return created;
  } catch {
    return 'counter_device';
  }
}

function rememberBillPrintClaim(printTransactionId: string, claimToken: string): void {
  try {
    const raw = window.sessionStorage.getItem(BILL_PRINT_CLAIMS_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    map[printTransactionId] = claimToken;
    const keys = Object.keys(map).slice(-20);
    const trimmed: Record<string, string> = {};
    for (const key of keys) trimmed[key] = map[key];
    window.sessionStorage.setItem(BILL_PRINT_CLAIMS_KEY, JSON.stringify(trimmed));
  } catch {
    // Yaad na rahe to confirm par claimToken seedha dena hoga.
  }
}

function recallBillPrintClaim(printTransactionId: string): string {
  try {
    const raw = window.sessionStorage.getItem(BILL_PRINT_CLAIMS_KEY);
    if (!raw) return '';
    const map = JSON.parse(raw) as Record<string, string>;
    return String(map[printTransactionId] || '');
  } catch {
    return '';
  }
}

function forgetBillPrintClaim(printTransactionId: string): void {
  try {
    const raw = window.sessionStorage.getItem(BILL_PRINT_CLAIMS_KEY);
    if (!raw) return;
    const map = JSON.parse(raw) as Record<string, string>;
    delete map[printTransactionId];
    window.sessionStorage.setItem(BILL_PRINT_CLAIMS_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

export function createBillPrintClientRequestId(): string {
  const rand =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now()}${Math.random().toString(36).slice(2, 12)}`;
  return `bp_${rand}`.slice(0, 80);
}

async function getBearerHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {'Content-Type': 'application/json'};
  let user = auth.currentUser;
  if (!user) {
    await Promise.race([
      auth.authStateReady(),
      new Promise((resolve) => setTimeout(resolve, 2500)),
    ]).catch(() => {});
    user = auth.currentUser;
  }
  if (user) {
    try {
      const token = await Promise.race([
        user.getIdToken(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
      ]);
      if (token) headers.Authorization = `Bearer ${token}`;
    } catch {
      // Server 401 dega, UI login ka saaf message dikhaye.
    }
  }
  return headers;
}

interface RawBillPrintResponse {
  statusCode: number;
  json: Record<string, unknown> | null;
  backendUnavailable: boolean;
  networkError?: string;
}

async function postBillPrint(path: string, body: Record<string, unknown>): Promise<RawBillPrintResponse> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), BILL_PRINT_TIMEOUT_MS) : null;
  try {
    const headers = await getBearerHeaders();
    const resolvedUrl = apiUrl(path);
    const resp = await fetch(resolvedUrl, {
      method: 'POST',
      ...(resolvedUrl.startsWith('/') ? {credentials: 'same-origin' as const} : {}),
      headers,
      body: JSON.stringify(body),
      signal: controller?.signal,
    });
    const contentType = (resp.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('application/json')) {
      return {statusCode: resp.status, json: null, backendUnavailable: true};
    }
    const json = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
    return {statusCode: resp.status, json, backendUnavailable: false};
  } catch (err) {
    return {
      statusCode: 0,
      json: null,
      backendUnavailable: true,
      networkError: err instanceof Error ? err.message : 'Network error',
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function claimBillPrint(params: {
  orderId: string;
  tableId?: string;
  deviceId?: string;
  /** Client ka andaza, server kabhi nahi manta. Sirf purane contract ke liye. */
  orderRevision?: number;
  totalPkr?: number;
  channel?: BillPrintChannel;
  paperWidth?: string;
  printerTarget?: string;
  explicitReprint?: boolean;
  reprintReason?: string;
  /** Network retry par wahi id dobara bhejo, naya claim nahi banega. */
  clientRequestId?: string;
}): Promise<BillPrintClaimResult> {
  const clientRequestId = params.clientRequestId || createBillPrintClientRequestId();
  const {statusCode, json, backendUnavailable, networkError} = await postBillPrint(
    '/api/orders/bill-print/claim',
    {
      orderId: params.orderId,
      tableId: params.tableId,
      deviceId: params.deviceId || getBillPrintDeviceId(),
      channel: params.channel || 'browser',
      paperWidth: params.paperWidth,
      printerTarget: params.printerTarget,
      explicitReprint: params.explicitReprint === true,
      reprintReason: params.reprintReason,
      clientRequestId,
    },
  );

  if (backendUnavailable || !json) {
    return {
      kind: 'backend_unavailable',
      ok: false,
      status: 'failed',
      alreadyPrinted: false,
      canPrint: false,
      fallbackAllowed: false,
      message:
        networkError ||
        'Bill print backend tak rasai nahi. Duplicate print ki rok pakki nahi hai.',
    };
  }

  if (json.canPrint === true && typeof json.printTransactionId === 'string') {
    rememberBillPrintClaim(json.printTransactionId, String(json.claimToken || ''));
    return {
      kind: 'claimed',
      ok: true,
      status: 'printing',
      alreadyPrinted: false,
      revised: json.isRevised === true,
      message: json.isRevised === true ? 'Revised bill print karo.' : 'Bill print claim mil gaya.',
      printId: json.printTransactionId,
      canPrint: true,
      printTransactionId: json.printTransactionId,
      claimToken: String(json.claimToken || ''),
      clientRequestId,
      billHash: String(json.billHash || ''),
      billSnapshot: (json.billSnapshot || {}) as BillPrintSnapshot,
      attempts: Number(json.attempts || 1),
      isRevised: json.isRevised === true,
      isReprint: json.isReprint === true,
      previousPrintTransactionId:
        typeof json.previousPrintTransactionId === 'string'
          ? json.previousPrintTransactionId
          : undefined,
      claimExpiresAt: String(json.claimExpiresAt || ''),
      takeoverAfterExpiredClaim: json.takeoverAfterExpiredClaim === true,
      recoveredSameRequest: json.recoveredSameRequest === true,
    };
  }

  if (json.duplicateBlocked === true || json.billPrintStatus === 'printed') {
    return {
      kind: 'already_printed',
      ok: true,
      status: 'printed',
      alreadyPrinted: true,
      revised: false,
      printId: String(json.printTransactionId || ''),
      canPrint: false,
      duplicateBlocked: true,
      printTransactionId: String(json.printTransactionId || ''),
      billHash: String(json.billHash || ''),
      printedAt: typeof json.printedAt === 'string' ? json.printedAt : undefined,
      printedBy: typeof json.printedBy === 'string' ? json.printedBy : undefined,
      message: String(json.message || json.error || 'Bill pehle print ho chuka hai.'),
    };
  }

  if (json.code === 'BILL_PRINT_IN_PROGRESS') {
    return {
      kind: 'in_progress',
      ok: false,
      status: 'printing',
      alreadyPrinted: false,
      canPrint: false,
      printTransactionId:
        typeof json.printTransactionId === 'string' ? json.printTransactionId : undefined,
      claimedBy: typeof json.claimedBy === 'string' ? json.claimedBy : undefined,
      claimExpiresAt: typeof json.claimExpiresAt === 'string' ? json.claimExpiresAt : undefined,
      retryAfterSeconds:
        typeof json.retryAfterSeconds === 'number' ? json.retryAfterSeconds : undefined,
      message: String(json.error || 'Bill print doosri jagah chal raha hai.'),
    };
  }

  if (json.code === 'BILL_PRINT_BACKEND_UNAVAILABLE') {
    return {
      kind: 'backend_unavailable',
      ok: false,
      status: 'failed',
      alreadyPrinted: false,
      canPrint: false,
      fallbackAllowed: false,
      message: String(json.error || 'Bill print backend configured nahi hai.'),
    };
  }

  return {
    kind: 'error',
    ok: false,
    status: 'failed',
    alreadyPrinted: false,
    canPrint: false,
    statusCode,
    code: typeof json.code === 'string' ? json.code : undefined,
    message: String(json.error || `Bill print claim fail (HTTP ${statusCode}).`),
  };
}

export async function confirmBillPrint(params: {
  printTransactionId?: string;
  /** Counter contract naam. */
  printId?: string;
  orderId?: string;
  claimToken?: string;
  channel?: BillPrintChannel;
  /**
   * 'sent_to_rawbt' par backend confirm NAHI hota, claim printing rehta hai.
   * Kagaz nikle to staff 'printed' confirm kare, na nikle to fail kare.
   */
  status?: 'printed' | 'sent_to_rawbt';
}): Promise<BillPrintConfirmResult> {
  const printTransactionId = params.printTransactionId || params.printId || '';
  if (params.status === 'sent_to_rawbt') {
    return {
      ok: true,
      billPrintStatus: 'printing',
      printTransactionId,
      message: 'Bill printer ko bheja gaya hai, printed confirm baqi hai.',
    };
  }
  const claimToken = params.claimToken || recallBillPrintClaim(printTransactionId);
  const {statusCode, json, backendUnavailable} = await postBillPrint(
    '/api/orders/bill-print/confirm',
    {
      printTransactionId,
      claimToken,
      channel: params.channel,
    },
  );
  if (backendUnavailable || !json) {
    return {
      ok: false,
      statusCode,
      code: 'BILL_PRINT_BACKEND_UNAVAILABLE',
      message:
        'Print confirm backend tak nahi gaya. Bill dobara print na karo, pehle status check karo.',
    };
  }
  if (json.ok === true) forgetBillPrintClaim(printTransactionId);
  return {
    ok: json.ok === true,
    billPrintStatus: json.billPrintStatus as BillPrintConfirmResult['billPrintStatus'],
    printTransactionId:
      typeof json.printTransactionId === 'string' ? json.printTransactionId : undefined,
    printedAt: typeof json.printedAt === 'string' ? json.printedAt : undefined,
    alreadyConfirmed: json.alreadyConfirmed === true,
    attempts: typeof json.attempts === 'number' ? json.attempts : undefined,
    statusCode,
    code: typeof json.code === 'string' ? json.code : undefined,
    message: typeof json.message === 'string' ? json.message : typeof json.error === 'string' ? json.error : undefined,
  };
}

export async function failBillPrint(params: {
  printTransactionId?: string;
  /** Counter contract naam. */
  printId?: string;
  orderId?: string;
  claimToken?: string;
  error?: string;
  /** Counter contract naam. */
  reason?: string;
}): Promise<BillPrintConfirmResult> {
  const printTransactionId = params.printTransactionId || params.printId || '';
  const claimToken = params.claimToken || recallBillPrintClaim(printTransactionId);
  const {statusCode, json, backendUnavailable} = await postBillPrint('/api/orders/bill-print/fail', {
    printTransactionId,
    claimToken,
    error: params.error || params.reason || 'Printer fail',
  });
  if (backendUnavailable || !json) {
    return {
      ok: false,
      statusCode,
      code: 'BILL_PRINT_BACKEND_UNAVAILABLE',
      message: 'Print fail record backend tak nahi gaya. Lease khatam honay par retry khulega.',
    };
  }
  if (json.ok === true) forgetBillPrintClaim(printTransactionId);
  return {
    ok: json.ok === true,
    billPrintStatus: json.billPrintStatus as BillPrintConfirmResult['billPrintStatus'],
    printTransactionId:
      typeof json.printTransactionId === 'string' ? json.printTransactionId : undefined,
    retryAllowed: json.retryAllowed === true,
    attempts: typeof json.attempts === 'number' ? json.attempts : undefined,
    statusCode,
    code: typeof json.code === 'string' ? json.code : undefined,
    message: typeof json.message === 'string' ? json.message : typeof json.error === 'string' ? json.error : undefined,
  };
}

export async function getBillPrintStatus(orderId: string): Promise<BillPrintStatusResult> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), BILL_PRINT_TIMEOUT_MS) : null;
  try {
    const headers = await getBearerHeaders();
    const resolvedUrl = apiUrl(`/api/orders/${encodeURIComponent(orderId)}/bill-print-status`);
    const resp = await fetch(resolvedUrl, {
      method: 'GET',
      ...(resolvedUrl.startsWith('/') ? {credentials: 'same-origin' as const} : {}),
      headers,
      signal: controller?.signal,
    });
    const contentType = (resp.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('application/json')) {
      return {
        ok: false,
        orderId,
        state: 'unknown',
        label: 'PRINT STATUS MALOOM NAHI',
        history: [],
        message: 'Bill print backend tak rasai nahi.',
      };
    }
    const json = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
    if (!json || json.ok !== true) {
      return {
        ok: false,
        orderId,
        state: 'unknown',
        label: 'PRINT STATUS MALOOM NAHI',
        history: [],
        message: String(json?.error || `Status fail (HTTP ${resp.status}).`),
      };
    }
    return {
      ok: true,
      orderId,
      orderNumber: typeof json.orderNumber === 'string' ? json.orderNumber : undefined,
      state: (json.state as BillPrintStatusResult['state']) || 'unknown',
      label: String(json.label || ''),
      currentBillHash: typeof json.currentBillHash === 'string' ? json.currentBillHash : undefined,
      printedBillHash: typeof json.printedBillHash === 'string' ? json.printedBillHash : undefined,
      printTransactionId:
        typeof json.printTransactionId === 'string' ? json.printTransactionId : undefined,
      printedAt: typeof json.printedAt === 'string' ? json.printedAt : undefined,
      attempts: typeof json.attempts === 'number' ? json.attempts : undefined,
      retryAllowed: json.retryAllowed === true,
      history: Array.isArray(json.history) ? (json.history as BillPrintHistoryEntry[]) : [],
    };
  } catch (err) {
    return {
      ok: false,
      orderId,
      state: 'unknown',
      label: 'PRINT STATUS MALOOM NAHI',
      history: [],
      message: err instanceof Error ? err.message : 'Network error',
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export type BillPrintFlowResult =
  | {kind: 'printed'; claim: BillPrintClaimOk; confirm: BillPrintConfirmResult}
  | {kind: 'sent_unconfirmed'; claim: BillPrintClaimOk; message: string}
  | {kind: 'print_failed'; claim: BillPrintClaimOk; fail: BillPrintConfirmResult; message: string}
  | {kind: 'confirm_failed'; claim: BillPrintClaimOk; confirm: BillPrintConfirmResult; message: string}
  | {kind: 'not_claimed'; claim: Exclude<BillPrintClaimResult, BillPrintClaimOk>};

/**
 * Poora mehfooz flow: claim, print, confirm/fail.
 * print() ko confirmedPrinted sirf tab true dena jab kagaz pakka nikla ho.
 * Browser dialog ya RawBT sent par confirmedPrinted false rakho, flow
 * sent_unconfirmed dega aur staff ke jawab par confirm/fail tum karoge.
 */
export async function runBillPrintFlow(params: {
  orderId: string;
  tableId?: string;
  deviceId?: string;
  channel?: BillPrintChannel;
  paperWidth?: string;
  printerTarget?: string;
  explicitReprint?: boolean;
  reprintReason?: string;
  clientRequestId?: string;
  print: (claim: BillPrintClaimOk) => Promise<{
    ok: boolean;
    confirmedPrinted?: boolean;
    error?: string;
  }>;
}): Promise<BillPrintFlowResult> {
  const claim = await claimBillPrint(params);
  if (claim.kind !== 'claimed') {
    return {kind: 'not_claimed', claim};
  }

  let printResult: {ok: boolean; confirmedPrinted?: boolean; error?: string};
  try {
    printResult = await params.print(claim);
  } catch (err) {
    printResult = {ok: false, error: err instanceof Error ? err.message : 'Printer error'};
  }

  if (!printResult.ok) {
    const fail = await failBillPrint({
      printTransactionId: claim.printTransactionId,
      claimToken: claim.claimToken,
      error: printResult.error || 'Printer fail',
    });
    return {
      kind: 'print_failed',
      claim,
      fail,
      message: printResult.error || 'Bill print fail ho gaya. Retry kar sakte ho.',
    };
  }

  if (printResult.confirmedPrinted !== true) {
    return {
      kind: 'sent_unconfirmed',
      claim,
      message: 'Bill printer ko bheja gaya hai. Kagaz nikle to Confirm Printed dabao.',
    };
  }

  const confirm = await confirmBillPrint({
    printTransactionId: claim.printTransactionId,
    claimToken: claim.claimToken,
    channel: params.channel,
  });
  if (!confirm.ok) {
    return {
      kind: 'confirm_failed',
      claim,
      confirm,
      message:
        confirm.message ||
        'Kagaz nikla lekin confirm record nahi hua. Dobara print na karo, status check karo.',
    };
  }
  return {kind: 'printed', claim, confirm};
}
