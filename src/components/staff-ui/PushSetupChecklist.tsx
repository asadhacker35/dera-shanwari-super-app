import React, {useState} from 'react';
import {Battery, Bell, Check, Download, ShieldAlert, X} from 'lucide-react';
import {getNotificationPermissionState, requestSystemNotificationPermission} from '../../lib/notifications';

const STORAGE_PREFIX = 'dera_push_checklist_done_v1_';

export type AlertsChipState = 'ok' | 'blocked' | 'unset';

export function resolveAlertsChipState(
  permission: NotificationPermission | 'unsupported',
  tokenRegistered = false,
): AlertsChipState {
  if (permission === 'denied') return 'blocked';
  if (permission === 'granted' && tokenRegistered) return 'ok';
  if (permission === 'granted') return 'ok';
  return 'unset';
}

export function hasDismissedPushChecklist(portal: 'rider' | 'counter'): boolean {
  try {
    if (typeof localStorage === 'undefined') return true;
    return localStorage.getItem(`${STORAGE_PREFIX}${portal}`) === '1';
  } catch {
    return true;
  }
}

export function markPushChecklistDone(portal: 'rider' | 'counter'): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(`${STORAGE_PREFIX}${portal}`, '1');
    }
  } catch {
    // ignore
  }
}

export const AlertsStatusChip: React.FC<{
  state: AlertsChipState;
  onClick?: () => void;
}> = ({state, onClick}) => {
  const label =
    state === 'ok' ? 'Alerts: OK' : state === 'blocked' ? 'Alerts: Blocked' : 'Alerts: Not set up';
  const cls =
    state === 'ok'
      ? 'border-[var(--ds-success)]/40 bg-[var(--ds-success-bg)] text-[var(--ds-success)]'
      : state === 'blocked'
        ? 'border-[var(--ds-danger)]/40 bg-[var(--ds-danger-bg)] text-[var(--ds-danger)]'
        : 'border-[var(--ds-warning)]/40 bg-[var(--ds-warning-bg)] text-[var(--ds-warning)]';

  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-[11px] font-semibold cursor-pointer whitespace-nowrap ${cls}`}
    >
      <Bell className="w-3.5 h-3.5 shrink-0" />
      <span>{label}</span>
    </button>
  );
};

export const PushSetupChecklist: React.FC<{
  portal: 'rider' | 'counter';
  onPermissionUpdated?: (perm: NotificationPermission | 'unsupported') => void;
  onEnablePush?: () => Promise<void> | void;
}> = ({portal, onPermissionUpdated, onEnablePush}) => {
  const [dismissed, setDismissed] = useState<boolean>(() => hasDismissedPushChecklist(portal));
  const [perm, setPerm] = useState(() => getNotificationPermissionState());
  const [busy, setBusy] = useState(false);

  if (dismissed) return null;

  const isStandalone =
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(display-mode: standalone)').matches ||
      (window.navigator as Navigator & {standalone?: boolean}).standalone === true);

  const handleAllow = async () => {
    setBusy(true);
    try {
      const next = await requestSystemNotificationPermission();
      setPerm(next);
      onPermissionUpdated?.(next);
      if (next === 'granted' && onEnablePush) {
        await onEnablePush();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleFinish = () => {
    markPushChecklistDone(portal);
    setDismissed(true);
  };

  return (
    <div
      data-testid={`${portal}-push-checklist`}
      className="rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface)] p-4 space-y-3 text-xs text-[var(--ds-text)]"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 text-[var(--ds-accent-text)] shrink-0" />
          <h3 className="font-semibold text-sm">Set up background alerts (once per device)</h3>
        </div>
        <button
          type="button"
          aria-label="Dismiss checklist"
          onClick={handleFinish}
          className="p-1 rounded-md text-[var(--ds-text-muted)] hover:bg-[var(--ds-surface-2)] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <ol className="space-y-2">
        <li className="flex items-center justify-between gap-2 rounded-lg border border-[var(--ds-border)] px-3 py-2">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-[var(--ds-accent-text)] shrink-0" />
            <span>1. Allow notifications</span>
          </div>
          {perm === 'granted' ? (
            <span className="inline-flex items-center gap-1 text-[var(--ds-success)] font-semibold">
              <Check className="w-3.5 h-3.5" /> Allowed
            </span>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleAllow()}
              className="h-8 px-3 rounded-lg bg-[var(--ds-accent)] text-slate-950 font-semibold cursor-pointer disabled:opacity-50"
            >
              {perm === 'denied' ? 'Blocked' : busy ? 'Checking...' : 'Allow'}
            </button>
          )}
        </li>

        <li className="flex items-center justify-between gap-2 rounded-lg border border-[var(--ds-border)] px-3 py-2">
          <div className="flex items-center gap-2">
            <Download className="w-4 h-4 text-[var(--ds-accent-text)] shrink-0" />
            <span>2. Install to Home Screen (required on iPhone iOS 16.4+)</span>
          </div>
          <span className="text-[var(--ds-text-muted)] font-medium">
            {isStandalone ? 'Installed' : 'Browser menu'}
          </span>
        </li>

        <li className="flex items-center gap-2 rounded-lg border border-[var(--ds-border)] px-3 py-2">
          <Battery className="w-4 h-4 text-[var(--ds-accent-text)] shrink-0" />
          <span>3. On Android, set Battery usage to Unrestricted / allow background activity.</span>
        </li>

        <li className="flex items-center gap-2 rounded-lg border border-[var(--ds-border)] px-3 py-2">
          <Check className="w-4 h-4 text-[var(--ds-accent-text)] shrink-0" />
          <span>4. Ask the owner to send a test push from Admin → Settings → Notifications.</span>
        </li>
      </ol>

      <div className="flex justify-end">
        <button
          type="button"
          onClick={handleFinish}
          className="h-9 px-4 rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface-2)] text-[var(--ds-text)] font-semibold cursor-pointer"
        >
          Done
        </button>
      </div>
    </div>
  );
};
