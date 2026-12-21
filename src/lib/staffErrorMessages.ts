/**
 * User-facing error sanitization for Staff Portals (Counter, Waiter, Rider, Admin).
 * Strips raw PostgreSQL/PostgREST error codes, stack traces, and internal technical
 * strings so staff see calm, actionable guidance instead of cryptic SQL errors.
 */

export function sanitizeStaffErrorMessage(raw: unknown, fallback = 'Something went wrong. Please try again.'): string {
  const text =
    raw instanceof Error
      ? raw.message
      : typeof raw === 'string'
        ? raw
        : raw && typeof raw === 'object' && 'message' in raw
          ? String((raw as {message?: unknown}).message || '')
          : '';

  const trimmed = text.trim();
  if (!trimmed) return fallback;

  // Hide PostgreSQL permission / RLS codes
  if (/\b42501\b|row-level security|permission denied for (table|relation|schema)|insufficient_privilege/i.test(trimmed)) {
    return 'You do not have permission for this action. Ask the Restaurant Owner to review your role in Staff Access Control.';
  }

  // Hide PostgreSQL invalid UUID / type syntax errors
  if (/\b22P02\b|invalid input syntax for type uuid|syntax error at or near/i.test(trimmed)) {
    return 'Unable to verify this record right now. Please refresh and try again.';
  }

  // Hide PostgreSQL duplicate key / unique violation technical output
  if (/\b23505\b|duplicate key value violates unique constraint/i.test(trimmed)) {
    return 'This record already exists. Any changes have been kept safely without duplicates.';
  }

  // Hide PostgREST PGRST codes
  if (/\bPGRST\d+\b/i.test(trimmed)) {
    return 'Could not complete the request right now. Please refresh and try again.';
  }

  // Auth / expired session errors
  if (/JWT expired|invalid JWT|Invalid or expired Firebase session|Authorization Bearer token/i.test(trimmed)) {
    return 'Your sign-in session expired. Please sign in again with your Google account.';
  }

  // Network / fetch errors
  if (/Failed to fetch|NetworkError|ERR_NETWORK|ECONNREFUSED|Load failed/i.test(trimmed)) {
    return 'Connection interrupted. Check your internet connection and retry.';
  }

  // Strip raw SQL fragments or stack traces if any slipped into a custom error
  const firstLine = trimmed.split('\n')[0].trim();
  if (/SELECT\s+.+\s+FROM|INSERT\s+INTO|UPDATE\s+.+\s+SET|at\s+\S+\s+\(.+:\d+:\d+\)/i.test(firstLine)) {
    return fallback;
  }

  return firstLine.length > 220 ? `${firstLine.slice(0, 217)}...` : firstLine;
}
