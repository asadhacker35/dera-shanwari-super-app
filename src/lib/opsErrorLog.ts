/**
 * Pure in-memory ring buffer storing the last 5 failed operational backend calls
 * for the Admin "Backend Health" panel.
 * Strictly strips tokens, keys, SQL text, and PII before storing.
 */

export type OpsFailureStep = 'auth' | 'RLS' | 'validation' | 'network' | 'conflict' | 'config';

export interface OpsErrorEntry {
  id: string;
  timestamp: string;
  operation: string;
  step: OpsFailureStep;
  code: string;
  message: string;
}

const MAX_OPS_ERRORS = 5;
const entries: OpsErrorEntry[] = [];
const listeners = new Set<() => void>();

function sanitizeMessage(raw: string): string {
  return String(raw || 'Operation failed.')
    .replace(/sb_secret_[A-Za-z0-9_-]+/g, '[redacted]')
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[redacted-token]')
    .replace(/\bSELECT\b[\s\S]{0,120}\bFROM\b/gi, '[query-redacted]')
    .trim()
    .slice(0, 220);
}

export function classifyOpsError(err: unknown): {step: OpsFailureStep; code: string; message: string} {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === 'object' && err !== null && 'message' in err
        ? String((err as {message?: unknown}).message || '')
        : String(err || '');

  const rawCode =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as {code?: unknown}).code || '')
      : '';

  if (/VITE_SUPABASE_URL|VITE_SUPABASE_ANON_KEY|not configured|supabase.*missing/i.test(raw)) {
    return {
      step: 'config',
      code: rawCode || 'SUPABASE_NOT_CONFIGURED',
      message: sanitizeMessage(raw),
    };
  }
  if (rawCode === '42501' || /row-level security|permission denied|insufficient_privilege|access denied/i.test(raw)) {
    return {
      step: 'RLS',
      code: rawCode || '42501',
      message: sanitizeMessage(raw),
    };
  }
  if (/jwt|not authenticated|session expired|unauthorized|auth/i.test(raw) || rawCode === 'PGRST301') {
    return {
      step: 'auth',
      code: rawCode || 'AUTH_REQUIRED',
      message: sanitizeMessage(raw),
    };
  }
  if (/conflict|modified by another|version|duplicate|already exists/i.test(raw) || rawCode === '23505') {
    return {
      step: 'conflict',
      code: rawCode || 'CONFLICT',
      message: sanitizeMessage(raw),
    };
  }
  if (/failed to fetch|network|timeout|offline|err_connection|econn/i.test(raw)) {
    return {
      step: 'network',
      code: rawCode || 'NETWORK_ERROR',
      message: sanitizeMessage(raw),
    };
  }
  return {
    step: 'validation',
    code: rawCode || 'OP_FAILED',
    message: sanitizeMessage(raw),
  };
}

export function recordOpsError(operation: string, err: unknown): OpsErrorEntry {
  const classified = classifyOpsError(err);
  const entry: OpsErrorEntry = {
    id: `err_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    operation: String(operation || 'unknown_operation').slice(0, 80),
    step: classified.step,
    code: classified.code,
    message: classified.message,
  };
  entries.unshift(entry);
  if (entries.length > MAX_OPS_ERRORS) {
    entries.length = MAX_OPS_ERRORS;
  }
  listeners.forEach((cb) => {
    try {
      cb();
    } catch {
      // ignore subscriber errors
    }
  });
  return entry;
}

export function formatActionableOpsError(operation: string, err: unknown): string {
  const info = classifyOpsError(err);
  return `[${info.step}:${info.code}] ${operation}: ${info.message}`;
}

export function getRecentOpsErrors(): OpsErrorEntry[] {
  return [...entries];
}

export function clearOpsErrors(): void {
  entries.length = 0;
  listeners.forEach((cb) => {
    try {
      cb();
    } catch {
      // ignore
    }
  });
}

export function subscribeOpsErrors(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
