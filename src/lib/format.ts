import type {LanguageMode} from '../types';

export function formatPkr(amount: number): string {
  const safe = Math.round(Number.isFinite(amount) ? amount : 0);
  return `Rs ${safe.toLocaleString('en-PK')}`;
}

export function toSafeDate(input: unknown): Date | null {
  if (input === null || input === undefined || input === '') return null;
  if (input instanceof Date) {
    return Number.isNaN(input.getTime()) ? null : input;
  }
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input <= 0) return null;
    const ms = input < 1e12 ? input * 1000 : input;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) return null;
    if (/^\d{10,13}$/.test(trimmed)) {
      const n = Number(trimmed);
      const ms = trimmed.length === 10 ? n * 1000 : n;
      const d = new Date(ms);
      return Number.isNaN(d.getTime()) ? null : d;
    }
    const normalizedNaivePg = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(trimmed)
      ? `${trimmed.replace(' ', 'T')}Z`
      : trimmed;
    const d = new Date(normalizedNaivePg);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof input === 'object') {
    const obj = input as {toDate?: () => Date; seconds?: unknown; _seconds?: unknown};
    if (typeof obj.toDate === 'function') {
      try {
        const d = obj.toDate();
        return d instanceof Date && !Number.isNaN(d.getTime()) ? d : null;
      } catch {
        return null;
      }
    }
    const secs = typeof obj.seconds === 'number' ? obj.seconds : typeof obj._seconds === 'number' ? obj._seconds : null;
    if (secs !== null && Number.isFinite(secs)) {
      const d = new Date(secs * 1000);
      return Number.isNaN(d.getTime()) ? null : d;
    }
  }
  return null;
}

export function toSafeIsoString(input: unknown, fallback = ''): string {
  const d = toSafeDate(input);
  return d ? d.toISOString() : fallback;
}

export function compareDateAsc(a: unknown, b: unknown): number {
  return toSafeIsoString(a).localeCompare(toSafeIsoString(b));
}

export function compareDateDesc(a: unknown, b: unknown): number {
  return toSafeIsoString(b).localeCompare(toSafeIsoString(a));
}

// J10 perf: Intl.DateTimeFormat banana mehnga hai aur ye function har order
// row par chalta tha. Formatter aik dafa banao, hamesha wahi istemal karo.
const karachiDateKeyFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Karachi',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const karachiDateTimeFmt = new Intl.DateTimeFormat('en-PK', {
  timeZone: 'Asia/Karachi',
  dateStyle: 'medium',
  timeStyle: 'short',
});
const karachiTimeOnlyFmt = new Intl.DateTimeFormat('en-PK', {
  timeZone: 'Asia/Karachi',
  hour: '2-digit',
  minute: '2-digit',
});

export function getKarachiDateKey(input?: unknown): string {
  const date = input === undefined ? new Date() : toSafeDate(input);
  if (!date) return '';
  try {
    const parts = karachiDateKeyFmt.formatToParts(date);
    const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
    const m = parts.find((p) => p.type === 'month')?.value ?? '01';
    const d = parts.find((p) => p.type === 'day')?.value ?? '01';
    return `${y}-${m}-${d}`;
  } catch {
    return '';
  }
}

export function formatKarachiTime(input?: unknown): string {
  const d = toSafeDate(input);
  if (!d) return '—';
  try {
    return karachiDateTimeFmt.format(d);
  } catch {
    return '—';
  }
}

export function formatTimeOnly(input?: unknown): string {
  const d = toSafeDate(input);
  if (!d) return '—';
  try {
    return karachiTimeOnlyFmt.format(d);
  } catch {
    return '—';
  }
}

export function normalizePkPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.startsWith('92') && digits.length >= 12) {
    return `0${digits.slice(2)}`;
  }
  if (digits.startsWith('3') && digits.length === 10) {
    return `0${digits}`;
  }
  return digits;
}

export function toWhatsAppNumber(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.startsWith('03') && digits.length === 11) {
    return `92${digits.slice(1)}`;
  }
  return digits;
}

export function sanitizeId(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 120) || `id_${Date.now()}`;
}

export function safeExternalUrl(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

const SAFE_RASTER_DATA_URL_RE = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i;
const SAFE_LOCAL_ASSET_RE = /^\/assets\/[A-Za-z0-9._/-]+\.(jpg|jpeg|png|webp)$/i;

export function safeImageSrc(url?: string): string | undefined {
  if (!url || typeof url !== 'string') return undefined;
  const trimmed = url.trim();
  if (!trimmed) return undefined;
  if (trimmed.length <= 450000 && SAFE_RASTER_DATA_URL_RE.test(trimmed)) {
    return trimmed;
  }
  if (SAFE_LOCAL_ASSET_RE.test(trimmed)) {
    return trimmed;
  }
  return safeExternalUrl(trimmed);
}

export function t(en: string, ur: string, lang: LanguageMode): string {
  return lang === 'ur' ? ur : en;
}

export function generateOrderNumber(): string {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const rand = Math.floor(100 + Math.random() * 900);
  return `DS-${hh}${mm}-${rand}`;
}
