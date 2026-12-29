// J10 perf: ye do function firebase.ts se alag rakhe hain taake ErrorBoundary
// (entry chunk) poora Firebase SDK pehle load mein na kheenche.

export function isFirestoreInternalError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error || '');
  return (
    msg.includes('INTERNAL ASSERTION FAILED') ||
    msg.includes('Unexpected state (ID:') ||
    msg.includes('ID: b815') ||
    msg.includes('ID: ca9')
  );
}

/**
 * Formats any raw Firebase/network/JSON exception into a clean, actionable staff message.
 * Never exposes stack traces, minified bundle URLs, or internal SDK assertions in UI alerts.
 */
export function formatStaffFriendlyError(
  error: unknown,
  fallback = 'Operation could not be completed. Please try again.',
): string {
  const raw = error instanceof Error ? error.message : String(error || '');
  const lower = raw.toLowerCase();

  if (isFirestoreInternalError(error)) {
    return 'Database sync hit a temporary browser state conflict. Please refresh the page and retry.';
  }
  if (lower.includes('missing or insufficient permissions') || lower.includes('permission-denied')) {
    return 'Permission denied. Please sign in with an authorized account.';
  }
  if (lower.includes('resource-exhausted') || lower.includes('quota exceeded')) {
    return 'Daily Firestore free-tier quota reached. Showing cached offline data until quota resets at midnight Pacific.';
  }
  if (
    lower.includes('network_timeout') ||
    lower.includes('unavailable') ||
    lower.includes('offline') ||
    lower.includes('failed to fetch')
  ) {
    return 'Network connection is slow or offline. Changes will sync automatically once online.';
  }
  if (lower.includes('not-found') || lower.includes('no document to update')) {
    return 'This record was already removed or updated on another device.';
  }
  if (raw.trim().startsWith('{') && raw.includes('"operationType"')) {
    try {
      const parsed = JSON.parse(raw) as {error?: string};
      if (parsed.error) {
        return formatStaffFriendlyError(parsed.error, fallback);
      }
    } catch {
      return fallback;
    }
  }
  const firstLine = raw.split('\n')[0]?.trim() || '';
  if (!firstLine || firstLine.length > 180 || firstLine.includes('https://') || firstLine.includes('at ')) {
    return fallback;
  }
  return firstLine;
}
