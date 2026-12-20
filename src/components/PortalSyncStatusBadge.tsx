import React, {useState} from 'react';
import {AlertTriangle, CheckCircle2, CloudOff, RefreshCw, X} from 'lucide-react';
import type {SyncConflictRecord} from '../lib/offlineWorkspaceIdb';

export type PortalSyncDisplayState = 'ONLINE' | 'OFFLINE' | 'SYNCING' | 'SYNC ERROR';

export interface PortalSyncStatusBadgeProps {
  isOnline: boolean;
  isSyncing: boolean;
  pendingCount: number;
  lastSyncError: string | null;
  syncConflicts?: SyncConflictRecord[];
  onDismissConflict?: (conflictId: string) => void;
  isDark?: boolean;
  compact?: boolean;
  testId?: string;
}

export function resolvePortalSyncDisplayState(params: {
  isOnline: boolean;
  isSyncing: boolean;
  pendingCount: number;
  lastSyncError: string | null;
  conflictCount: number;
}): PortalSyncDisplayState {
  if (!params.isOnline) return 'OFFLINE';
  if (params.conflictCount > 0 || Boolean(params.lastSyncError)) return 'SYNC ERROR';
  if (params.isSyncing || params.pendingCount > 0) return 'SYNCING';
  return 'ONLINE';
}

export const PortalSyncStatusBadge: React.FC<PortalSyncStatusBadgeProps> = ({
  isOnline,
  isSyncing,
  pendingCount,
  lastSyncError,
  syncConflicts = [],
  onDismissConflict,
  isDark = true,
  compact = false,
  testId = 'portal-sync-status-badge',
}) => {
  const [popoverOpen, setPopoverOpen] = useState(false);

  const displayState = resolvePortalSyncDisplayState({
    isOnline,
    isSyncing,
    pendingCount,
    lastSyncError,
    conflictCount: syncConflicts.length,
  });

  const badgeStyle =
    displayState === 'ONLINE'
      ? isDark
        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
        : 'bg-emerald-50 text-emerald-700 border-emerald-300'
      : displayState === 'OFFLINE'
        ? isDark
          ? 'bg-amber-500/15 text-amber-300 border-amber-400/40'
          : 'bg-amber-50 text-amber-800 border-amber-300'
        : displayState === 'SYNCING'
          ? isDark
            ? 'bg-sky-500/15 text-sky-300 border-sky-400/40'
            : 'bg-sky-50 text-sky-700 border-sky-300'
          : isDark
            ? 'bg-rose-500/20 text-rose-200 border-rose-500/50'
            : 'bg-rose-50 text-rose-700 border-rose-300';

  const hasDetails =
    displayState === 'SYNC ERROR' ||
    displayState === 'OFFLINE' ||
    pendingCount > 0 ||
    syncConflicts.length > 0;

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        data-testid={testId}
        data-sync-state={displayState}
        onClick={() => {
          if (hasDetails) setPopoverOpen((prev) => !prev);
        }}
        title={
          displayState === 'ONLINE'
            ? 'Connected & synchronized automatically'
            : displayState === 'OFFLINE'
              ? `Working locally offline${pendingCount > 0 ? ` (${pendingCount} queued for automatic sync)` : ''}`
              : displayState === 'SYNCING'
                ? `Automatically synchronizing ${pendingCount || 1} pending operation(s)...`
                : lastSyncError || `${syncConflicts.length} sync issue(s) need review`
        }
        aria-label={`Sync status: ${displayState}${pendingCount > 0 ? `, ${pendingCount} pending` : ''}`}
        className={`${
          compact ? 'h-5 px-1.5 text-[9px] gap-1' : 'h-7 px-2 text-[10px] gap-1.5'
        } rounded-full border font-extrabold tracking-wide flex items-center whitespace-nowrap transition ${badgeStyle} ${
          hasDetails ? 'cursor-pointer hover:brightness-110' : 'cursor-default'
        }`}
      >
        {displayState === 'ONLINE' && <CheckCircle2 className="w-3 h-3 shrink-0" />}
        {displayState === 'OFFLINE' && <CloudOff className="w-3 h-3 shrink-0" />}
        {displayState === 'SYNCING' && <RefreshCw className="w-3 h-3 shrink-0 animate-spin" />}
        {displayState === 'SYNC ERROR' && <AlertTriangle className="w-3 h-3 shrink-0" />}
        <span>{displayState}</span>
        {pendingCount > 0 && (
          <span
            data-testid={`${testId}-pending-count`}
            className={`px-1.5 py-[1px] rounded-full text-[9px] font-black leading-none ${
              isDark ? 'bg-black/35 text-current' : 'bg-white/90 text-current'
            }`}
          >
            {pendingCount}
          </span>
        )}
      </button>

      {popoverOpen && hasDetails && (
        <div
          role="dialog"
          aria-label="Synchronization status details"
          className={`absolute right-0 mt-2 w-72 sm:w-80 rounded-2xl border shadow-2xl p-3 z-50 text-xs ${
            isDark
              ? 'bg-[#131b29] border-white/15 text-slate-100'
              : 'bg-white border-slate-200 text-slate-900'
          }`}
        >
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-current/10">
            <span className="font-extrabold tracking-wide text-[11px]">
              {displayState === 'SYNC ERROR'
                ? 'Sync Attention Required'
                : displayState === 'OFFLINE'
                  ? 'Working Offline (Local Mode)'
                  : 'Automatic Background Sync'}
            </span>
            <button
              type="button"
              aria-label="Close sync details"
              onClick={() => setPopoverOpen(false)}
              className="p-1 rounded-lg hover:bg-white/10 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="mt-2 space-y-2">
            {displayState === 'OFFLINE' && (
              <p className="text-[11px] opacity-85 leading-relaxed">
                Orders, table bills, payments, and RawBT printing continue working locally. Pending
                changes ({pendingCount}) will synchronize automatically when internet reconnects.
              </p>
            )}

            {displayState === 'SYNCING' && (
              <p className="text-[11px] opacity-85 leading-relaxed">
                Uploading {pendingCount} queued operation(s) in the background automatically. No manual
                action needed.
              </p>
            )}

            {lastSyncError && (
              <div className="p-2 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-[11px] leading-snug">
                {lastSyncError}
              </div>
            )}

            {syncConflicts.length > 0 && (
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-rose-400">
                  Protected Financial Conflicts ({syncConflicts.length})
                </div>
                {syncConflicts.map((c) => (
                  <div
                    key={c.id}
                    className={`p-2 rounded-xl border text-[11px] space-y-1 ${
                      isDark
                        ? 'bg-[#0b0f17] border-rose-500/35 text-slate-200'
                        : 'bg-rose-50/70 border-rose-200 text-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <strong className="font-extrabold">#{c.orderNumber}</strong>
                      {onDismissConflict && (
                        <button
                          type="button"
                          onClick={() => onDismissConflict(c.id)}
                          className="text-[10px] font-bold text-rose-400 hover:underline cursor-pointer"
                        >
                          Acknowledge
                        </button>
                      )}
                    </div>
                    <p className="opacity-85 leading-snug">{c.reason}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
