import type {AppLanguage} from './i18n';

/**
 * Instagram concept reels se seekha, copy nahi: dish share aur deep-link.
 * Koi backend, koi network, koi kharcha nahi. Share URL hamesha saaf
 * banti hai taake table QR ka signed token kabhi share na ho.
 */
const DISH_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

export function cleanDishId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  const id = decoded.trim();
  return DISH_ID_RE.test(id) ? id : null;
}

export function buildDishShareUrl(origin: string, pathname: string, dishId: unknown): string | null {
  const id = cleanDishId(dishId);
  if (!id) return null;
  const safePath = pathname && pathname.startsWith('/') ? pathname : '/';
  return `${origin.replace(/\/$/, '')}${safePath}?dish=${encodeURIComponent(id)}`;
}

export function parseDishIdParam(search: string): string | null {
  try {
    return cleanDishId(new URLSearchParams(search).get('dish'));
  } catch {
    return null;
  }
}

export function buildDishShareText(name: unknown, language: AppLanguage): string {
  const clean = String(name ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  if (language === 'ur') {
    return clean ? `ڈیرا شنواری میں یہ آزمائیں: ${clean}` : 'ڈیرا شنواری میں یہ آزمائیں';
  }
  return clean ? `Try this at Dera Shanwari: ${clean}` : 'Try this at Dera Shanwari';
}

export type DishShareResult = 'shared' | 'copied' | 'cancelled' | 'failed';

export interface DishShareDeps {
  share?: (data: {title: string; text: string; url: string}) => Promise<void>;
  writeClipboard?: (text: string) => Promise<void>;
}

export async function shareDish(
  input: {name: unknown; language: AppLanguage; url: string | null},
  deps: DishShareDeps,
): Promise<DishShareResult> {
  if (!input.url) return 'failed';
  const text = buildDishShareText(input.name, input.language);
  if (deps.share) {
    try {
      await deps.share({title: 'Dera Shanwari', text, url: input.url});
      return 'shared';
    } catch (err) {
      if (err && typeof err === 'object' && (err as {name?: string}).name === 'AbortError') {
        return 'cancelled';
      }
      return 'failed';
    }
  }
  if (deps.writeClipboard) {
    try {
      await deps.writeClipboard(input.url);
      return 'copied';
    } catch {
      return 'failed';
    }
  }
  return 'failed';
}
