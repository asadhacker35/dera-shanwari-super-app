// Hostinger Unlimited (shared hosting) cron tick helpers, Team J9.
//
// Shared hosting had: inbound WebSocket nahi, hamesha chalne wala
// background worker nahi, aik request takreeban 120 second par rukti hai,
// process limit shared hai. Is liye automation setInterval par nahi,
// Hostinger cron ke bulaye hue aik band endpoint par chalti hai:
//   POST /api/cron/tick   header: x-cron-secret: <CRON_SECRET>
// Ye file sirf jaanch aur hifazat hai, asal kaam server.ts ke maujooda
// runOnlineAutomationCycle / WhatsApp report raaste karte hain.
import crypto from 'node:crypto';

/** Hostinger request had 120s hai, tick is se pehle jawab de. */
export const CRON_TICK_MAX_DEADLINE_MS = 100_000;
export const CRON_TICK_DEFAULT_DEADLINE_MS = 90_000;
export const CRON_SECRET_MIN_LENGTH = 24;

export type CronJobName = 'automation' | 'whatsapp-report';

/** CRON_TICK_DEADLINE_MS parho, 5s se 100s ke andar band rakho. */
export function cronTickDeadlineMs(raw: string | undefined): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return CRON_TICK_DEFAULT_DEADLINE_MS;
  return Math.min(CRON_TICK_MAX_DEADLINE_MS, Math.max(5_000, Math.floor(parsed)));
}

/**
 * Secret jaanch, timing-safe. Env secret ghayab ya chhota ho to band
 * (fail closed): endpoint kabhi khula na chale.
 */
export function checkCronSecret(
  configured: string | undefined,
  presented: string | undefined,
): {ok: true} | {ok: false; status: 401 | 503; error: string} {
  const secret = String(configured || '').trim();
  if (secret.length < CRON_SECRET_MIN_LENGTH) {
    return {
      ok: false,
      status: 503,
      error: 'Cron is not configured on the server. Set a long CRON_SECRET environment variable.',
    };
  }
  const given = String(presented || '').trim();
  if (!given) return {ok: false, status: 401, error: 'Cron secret required.'};
  const a = crypto.createHash('sha256').update(secret).digest();
  const b = crypto.createHash('sha256').update(given).digest();
  if (!crypto.timingSafeEqual(a, b)) {
    return {ok: false, status: 401, error: 'Cron secret is not correct.'};
  }
  return {ok: true};
}

/** Header se secret lo: x-cron-secret, ya Authorization: Bearer <secret>. Query string kabhi nahi (log mein reh jata hai). */
export function presentedCronSecret(headers: {
  'x-cron-secret'?: string | string[];
  authorization?: string | string[];
}): string | undefined {
  const direct = Array.isArray(headers['x-cron-secret'])
    ? headers['x-cron-secret'][0]
    : headers['x-cron-secret'];
  if (direct && String(direct).trim()) return String(direct).trim();
  const auth = Array.isArray(headers.authorization)
    ? headers.authorization[0]
    : headers.authorization;
  const match = /^Bearer\s+(.+)$/i.exec(String(auth || '').trim());
  return match ? match[1].trim() : undefined;
}

/**
 * Body se job list. Default sirf automation hai. WhatsApp report sirf
 * tab jab cron saaf maange, taake har minute wali tick report na bheje.
 * Na-maloom job naam reject, chup chaap ignore nahi.
 */
export function parseCronJobs(body: unknown): {ok: true; jobs: CronJobName[]} | {ok: false; error: string} {
  if (!body || typeof body !== 'object') return {ok: true, jobs: ['automation']};
  const raw = (body as {jobs?: unknown}).jobs;
  if (raw === undefined) return {ok: true, jobs: ['automation']};
  if (!Array.isArray(raw) || raw.length === 0) {
    return {ok: false, error: 'jobs must be a non-empty list.'};
  }
  const jobs: CronJobName[] = [];
  for (const item of raw) {
    const name = String(item || '').trim().toLowerCase();
    if (name !== 'automation' && name !== 'whatsapp-report') {
      return {ok: false, error: `Unknown cron job: ${name || '(empty)'}`};
    }
    if (!jobs.includes(name)) jobs.push(name);
  }
  return {ok: true, jobs};
}

/**
 * Aik waqt mein aik tick. Doosri tick aaye to naya kaam shuru nahi hota,
 * wohi chal raha kaam jawab mein milta hai (duplicate kaam rok).
 * Note: ye rok aik process ke andar hai. Automation cycle ke andar bhi
 * cycleRunningPromise wali rok aur print/assignment idempotency hai.
 * Alag process par pakki rok ke liye database claim chahiye, woh abhi
 * NOT VERIFIED hai, guide mein saaf likha hai.
 */
export class CronTickGuard {
  private running: Promise<unknown> | null = null;
  private lastWhatsAppReportDateKey: string | null = null;

  get isRunning(): boolean {
    return this.running !== null;
  }

  async run<T>(work: () => Promise<T>): Promise<{deduped: boolean; result: T}> {
    if (this.running) {
      return {deduped: true, result: (await this.running) as T};
    }
    const promise = work();
    this.running = promise;
    try {
      return {deduped: false, result: await promise};
    } finally {
      if (this.running === promise) this.running = null;
    }
  }

  /** WhatsApp sham report aik Karachi din mein aik dafa (is process mein). */
  claimWhatsAppReport(dateKey: string): boolean {
    if (this.lastWhatsAppReportDateKey === dateKey) return false;
    this.lastWhatsAppReportDateKey = dateKey;
    return true;
  }

  releaseWhatsAppReport(dateKey: string): void {
    if (this.lastWhatsAppReportDateKey === dateKey) {
      this.lastWhatsAppReportDateKey = null;
    }
  }
}

export class CronTickTimeoutError extends Error {
  constructor(deadlineMs: number) {
    super(`Cron tick did not finish within ${deadlineMs}ms.`);
    this.name = 'CronTickTimeoutError';
  }
}

/**
 * Deadline se pehle jawab do. Sach ye hai ke peeche wala kaam zabardasti
 * band nahi hota, woh apni idempotent haalat par rukta hai aur agli tick
 * wahi se aage barhti hai. Isi liye har job chhota aur dobara chalane
 * par mehfooz hona lazmi hai.
 */
export async function withCronDeadline<T>(work: Promise<T>, deadlineMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new CronTickTimeoutError(deadlineMs)), deadlineMs);
        if (typeof (timer as {unref?: () => void}).unref === 'function') {
          (timer as {unref: () => void}).unref();
        }
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Hostinger Unlimited mode: HOSTING_MODE=hostinger-unlimited ya HOSTINGER_UNLIMITED=true. */
export function isHostingerUnlimitedMode(env: NodeJS.ProcessEnv): boolean {
  return (
    String(env.HOSTING_MODE || '').trim().toLowerCase() === 'hostinger-unlimited' ||
    String(env.HOSTINGER_UNLIMITED || '').trim().toLowerCase() === 'true'
  );
}
