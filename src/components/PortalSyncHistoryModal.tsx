import React, {useEffect, useState} from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  CloudOff,
  History,
  Printer,
  RefreshCw,
  X,
} from 'lucide-react';
import {formatKarachiTime} from '../lib/format';
import {
  listSyncHistoryEntries,
  type LocalPrintState,
  type PortalSyncHistoryEntry,
  type SyncHistoryPortal,
  type SyncHistoryState,
} from '../lib/offlineSyncEngine';

interface PortalSyncHistoryModalProps {
  open: boolean;
  portal: SyncHistoryPortal;
  title: string;
  onClose: () => void;
  onRetryPrint?: (entry: PortalSyncHistoryEntry) => void;
}

function syncStatusBadge(status: SyncHistoryState): {label: string; cls: string} {
  switch (status) {
    case 'synced_to_admin':
      return {
        label: 'Synced to Admin Database',
        cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
      };
    case 'syncing':
      return {
        label: 'Syncing',
        cls: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
      };
    case 'waiting_for_internet':
      return {
        label: 'Waiting for Internet',
        cls: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
      };
    case 'sync_failed':
      return {
        label: 'Sync Failed',
        cls: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
      };
    case 'conflict':
      return {
        label: 'Server Conflict',
        cls: 'bg-purple-500/15 text-purple-300 border-purple-500/35',
      };
    default:
      return {
        label: 'Saved Locally',
        cls: 'bg-slate-700/70 text-slate-200 border-slate-600',
      };
  }
}

function printStatusBadge(status: LocalPrintState): {label: string; cls: string} {
  switch (status) {
    case 'printed_locally':
      return {
        label: 'Printed Locally',
        cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
      };
    case 'printing':
      return {
        label: 'Printing...',
        cls: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
      };
    case 'print_failed':
      return {
        label: 'Print Failed',
        cls: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
      };
    case 'not_printed':
      return {
        label: 'Not Printed',
        cls: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
      };
    default:
      return {
        label: 'N/A',
        cls: 'bg-slate-800 text-slate-400 border-slate-700',
      };
  }
}

export const PortalSyncHistoryModal: React.FC<PortalSyncHistoryModalProps> = ({
  open,
  portal,
  title,
  onClose,
  onRetryPrint,
}) => {
  const [entries, setEntries] = useState<PortalSyncHistoryEntry[]>([]);
  const [loading, setLoading] = useState(false);

  const loadEntries = async () => {
    setLoading(true);
    try {
      const list = await listSyncHistoryEntries(portal);
      setEntries(list);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    void loadEntries();
    const timer = window.setInterval(() => {
      void loadEntries();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [open, portal]);

  if (!open) return null;

  const syncedCount = entries.filter((e) => e.syncStatus === 'synced_to_admin').length;
  const pendingCount = entries.filter(
    (e) => e.syncStatus === 'saved_locally' || e.syncStatus === 'waiting_for_internet' || e.syncStatus === 'syncing',
  ).length;
  const failedCount = entries.filter((e) => e.syncStatus === 'sync_failed' || e.syncStatus === 'conflict').length;

  return (
    <div className="fixed inset-0 z-[80] bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
      <div className="w-full max-w-3xl max-h-[88vh] flex flex-col rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl overflow-hidden text-slate-100">
        <div className="flex items-center justify-between gap-3 px-4 py-3.5 border-b border-slate-800 bg-slate-950/70">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/35 flex items-center justify-center text-amber-300">
              <History className="w-4.5 h-4.5" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-white">{title}</h2>
              <p className="text-[11px] text-slate-400">
                Automatic background synchronization log — no manual sync button required
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadEntries()}
              className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200 flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh View</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Sync History"
              className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 px-4 py-3 border-b border-slate-800 bg-slate-900/70 text-xs">
          <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 px-3 py-2 flex items-center justify-between">
            <span className="text-emerald-300 font-medium">Synced</span>
            <span className="font-mono font-bold text-emerald-200 text-sm">{syncedCount}</span>
          </div>
          <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-3 py-2 flex items-center justify-between">
            <span className="text-amber-300 font-medium">Pending / Waiting</span>
            <span className="font-mono font-bold text-amber-200 text-sm">{pendingCount}</span>
          </div>
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2 flex items-center justify-between">
            <span className="text-rose-300 font-medium">Failed / Conflict</span>
            <span className="font-mono font-bold text-rose-200 text-sm">{failedCount}</span>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {entries.length === 0 ? (
            <div className="py-14 text-center text-slate-400 space-y-2">
              <CheckCircle2 className="w-8 h-8 mx-auto text-slate-600" />
              <p className="text-sm font-medium text-slate-300">No local sync events recorded on this device yet.</p>
              <p className="text-xs text-slate-500">
                Orders, prints, and bump events saved on this device will appear here automatically.
              </p>
            </div>
          ) : (
            entries.map((entry) => {
              const sBadge = syncStatusBadge(entry.syncStatus);
              const pBadge = printStatusBadge(entry.printStatus);
              return (
                <div
                  key={entry.eventId}
                  className="rounded-xl bg-slate-950/70 border border-slate-800 p-3.5 space-y-2 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-white">
                        {entry.orderNumber || entry.localRecordId}
                      </span>
                      {entry.tableLabel && (
                        <span className="px-2 py-0.5 rounded-md bg-slate-800 border border-slate-700 text-slate-200 font-semibold">
                          {entry.tableLabel}
                        </span>
                      )}
                      {entry.source && (
                        <span className="px-2 py-0.5 rounded-md bg-slate-800/80 border border-slate-700 text-slate-300 uppercase text-[10px] font-semibold">
                          {entry.source}
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded-md bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 text-[10px] font-semibold uppercase">
                        {entry.operationType.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <span className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold ${sBadge.cls}`}>
                      {sBadge.label}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] text-slate-400">
                    <div>
                      Local ID: <span className="font-mono text-slate-200">{entry.localRecordId}</span>
                    </div>
                    <div>
                      Server ID:{' '}
                      <span className="font-mono text-slate-200">
                        {entry.serverRecordId || 'Pending server acknowledgement'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      <Clock className="w-3 h-3 text-slate-500" />
                      <span>Created: {formatKarachiTime(entry.createdAt)}</span>
                    </div>
                    <div>
                      Retries: <span className="font-mono text-slate-200">{entry.retryCount}</span>
                      {entry.lastRetryAt ? ` · Last retry ${formatKarachiTime(entry.lastRetryAt)}` : ''}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-800/80">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] text-slate-400">Local Save:</span>
                      <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-[10px] font-semibold">
                        Saved Locally
                      </span>
                      {entry.printStatus !== 'not_applicable' && (
                        <>
                          <span className="text-[11px] text-slate-400">Print:</span>
                          <span className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${pBadge.cls}`}>
                            {pBadge.label}
                          </span>
                        </>
                      )}
                      {entry.bumpSyncStatus && entry.bumpSyncStatus !== 'none' && (
                        <>
                          <span className="text-[11px] text-slate-400">Bump Sync:</span>
                          <span className="px-2 py-0.5 rounded-md bg-amber-500/10 border border-amber-500/30 text-amber-300 text-[10px] font-semibold uppercase">
                            {entry.bumpSyncStatus}
                          </span>
                        </>
                      )}
                    </div>
                    {onRetryPrint &&
                      (entry.printStatus === 'print_failed' || entry.printStatus === 'not_printed') && (
                        <button
                          type="button"
                          onClick={() => onRetryPrint(entry)}
                          className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-[11px] flex items-center gap-1 cursor-pointer"
                        >
                          <Printer className="w-3 h-3" />
                          <span>Retry Print</span>
                        </button>
                      )}
                  </div>

                  {entry.failureReason && (
                    <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-2.5 py-1.5 text-[11px] text-rose-200 flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                      <span>{entry.failureReason}</span>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="px-4 py-2.5 border-t border-slate-800 bg-slate-950/60 text-[11px] text-slate-400 flex items-center justify-between">
          <span className="flex items-center gap-1.5">
            <CloudOff className="w-3.5 h-3.5 text-amber-400" />
            <span>Operational sync log only — financial reports and payment ledgers are Admin-only.</span>
          </span>
        </div>
      </div>
    </div>
  );
};
