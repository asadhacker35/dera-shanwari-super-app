import {commonText, looksLikeRomanUrdu, readStoredLanguage, type AppLanguage} from './i18n';

/**
 * User-facing error sanitization for Staff Portals (Counter, Waiter, Rider, Admin).
 * Strips raw PostgreSQL/PostgREST error codes, stack traces, and internal technical
 * strings so staff see calm, actionable guidance instead of cryptic SQL errors.
 */

export function sanitizeStaffErrorMessage(
  raw: unknown,
  fallback?: string,
  language: AppLanguage = readStoredLanguage(),
): string {
  const effectiveFallback =
    fallback && !looksLikeRomanUrdu(fallback)
      ? fallback
      : commonText('somethingWentWrong', language);
  const ur = language === 'ur';
  const text =
    raw instanceof Error
      ? raw.message
      : typeof raw === 'string'
        ? raw
        : raw && typeof raw === 'object' && 'message' in raw
          ? String((raw as {message?: unknown}).message || '')
          : '';

  const trimmed = text.trim();
  if (!trimmed) return effectiveFallback;

  // Hide PostgreSQL permission / RLS codes
  if (/\b42501\b|row-level security|permission denied for (table|relation|schema)|insufficient_privilege/i.test(trimmed)) {
    return ur
      ? 'آپ کو اس عمل کی اجازت نہیں ہے۔ مالک سے کہیں کہ اسٹاف رسائی میں آپ کا کردار دیکھیں۔'
      : 'You do not have permission for this action. Ask the Restaurant Owner to review your role in Staff Access Control.';
  }

  // Hide PostgreSQL invalid UUID / type syntax errors
  if (/\b22P02\b|invalid input syntax for type uuid|syntax error at or near/i.test(trimmed)) {
    return ur ? 'یہ ریکارڈ ابھی تصدیق نہیں ہو سکا۔ صفحہ تازہ کر کے دوبارہ کوشش کریں۔' : 'Unable to verify this record right now. Please refresh and try again.';
  }

  // Hide PostgreSQL duplicate key / unique violation technical output
  if (/\b23505\b|duplicate key value violates unique constraint/i.test(trimmed)) {
    return ur ? 'یہ ریکارڈ پہلے سے موجود ہے۔ تبدیلیاں نقل کے بغیر محفوظ ہیں۔' : 'This record already exists. Any changes have been kept safely without duplicates.';
  }

  // Hide PostgREST PGRST codes
  if (/\bPGRST\d+\b/i.test(trimmed)) {
    return ur ? 'درخواست ابھی مکمل نہیں ہو سکی۔ صفحہ تازہ کر کے دوبارہ کوشش کریں۔' : 'Could not complete the request right now. Please refresh and try again.';
  }

  // Auth / expired session errors
  if (/JWT expired|invalid JWT|Invalid or expired Firebase session|Authorization Bearer token/i.test(trimmed)) {
    return ur ? commonText('sessionExpired', 'ur') : 'Your sign-in session expired. Please sign in again with your Google account.';
  }

  // Network / fetch errors
  if (/Failed to fetch|NetworkError|ERR_NETWORK|ECONNREFUSED|Load failed/i.test(trimmed)) {
    return commonText('connectionInterrupted', language);
  }

  // Strip raw SQL fragments or stack traces if any slipped into a custom error
  const firstLine = trimmed.split('\n')[0].trim();
  if (/SELECT\s+.+\s+FROM|INSERT\s+INTO|UPDATE\s+.+\s+SET|at\s+\S+\s+\(.+:\d+:\d+\)/i.test(firstLine)) {
    return effectiveFallback;
  }

  // Server ya purana code Roman Urdu error bheje to screen par nahi jayega.
  // Staff ko chuni hui language mein saaf paigham milega, English ya Urdu script.
  if (looksLikeRomanUrdu(firstLine)) return effectiveFallback;

  return firstLine.length > 220 ? `${firstLine.slice(0, 217)}...` : firstLine;
}
