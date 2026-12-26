import React, {useEffect, useMemo, useState} from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Database,
  RefreshCw,
  ShieldCheck,
  Wrench,
  XCircle,
} from 'lucide-react';
import {useAdminData} from '../context/AdminDataContext';
import {firebaseConfig, testConnection} from '../firebase';
import {
  clearOpsErrors,
  getRecentOpsErrors,
  subscribeOpsErrors,
  type OpsErrorEntry,
} from '../lib/opsDiagnostics';
import {buildOrphanRepairPlan} from '../lib/tableOperations';

export const BackendHealthView: React.FC = () => {
  const {user, isOwner, adminProfile, tables, orders, pendingSyncCount, safeUpdateDoc, pushToast} =
    useAdminData();
  const [recentErrors, setRecentErrors] = useState<OpsErrorEntry[]>(() => getRecentOpsErrors());
  const [checking, setChecking] = useState(false);
  const [repairing, setRepairing] = useState(false);
  const [probe, setProbe] = useState<{reachable: boolean; latencyMs: number; error?: string} | null>(
    null,
  );

  const orphanPlan = useMemo(() => buildOrphanRepairPlan(tables, orders), [tables, orders]);

  useEffect(() => {
    return subscribeOpsErrors(() => setRecentErrors(getRecentOpsErrors()));
  }, []);

  const runProbe = async () => {
    setChecking(true);
    const start = performance.now();
    try {
      const res = await testConnection();
      const latencyMs = Math.max(1, Math.round(performance.now() - start));
      setProbe({reachable: res.ok, latencyMs, error: res.message});
    } catch (err) {
      const latencyMs = Math.max(1, Math.round(performance.now() - start));
      setProbe({
        reachable: false,
        latencyMs,
        error: err instanceof Error ? err.message : 'Unable to reach Firestore',
      });
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    void runProbe();
  }, []);

  const handleRepair = async () => {
    if (
      orphanPlan.tablesToFree.length === 0 &&
      orphanPlan.tablesToRelink.length === 0 &&
      orphanPlan.tablesToSyncGuests.length === 0
    ) {
      pushToast('success', 'All dining tables are already cleanly synchronized.');
      return;
    }
    setRepairing(true);
    try {
      const nowIso = new Date().toISOString();
      const actor = user?.email || adminProfile?.email || 'admin';
      for (const tbl of orphanPlan.tablesToFree) {
        await safeUpdateDoc('tables', tbl.id, {
          status: 'free',
          activeOrderId: '',
          guestCount: 0,
          serverName: '',
          occupiedSince: '',
          updatedBy: actor,
          updatedAt: nowIso,
        });
      }
      for (const relink of orphanPlan.tablesToRelink) {
        await safeUpdateDoc('tables', relink.table.id, {
          status: 'occupied',
          activeOrderId: relink.order.id,
          updatedBy: actor,
          updatedAt: nowIso,
        });
      }
      for (const g of orphanPlan.tablesToSyncGuests) {
        await safeUpdateDoc('tables', g.table.id, {
          guestCount: g.expectedGuests,
          updatedBy: actor,
          updatedAt: nowIso,
        });
      }
      pushToast(
        'success',
        `Table repair complete: ${orphanPlan.tablesToFree.length} freed, ${orphanPlan.tablesToRelink.length} relinked, ${orphanPlan.tablesToSyncGuests.length} guest count synced.`,
      );
      await runProbe();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to repair tables.');
    } finally {
      setRepairing(false);
    }
  };

  const hasVapidKey = Boolean((import.meta.env.VITE_FIREBASE_VAPID_KEY || '').trim());

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-extrabold flex items-center gap-2">
            <Activity className="w-5 h-5 text-amber-600 dark:text-amber-400" />
            <span>Backend Health &amp; Table Diagnostics</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Firebase-Only Architecture: Auth + Cloud Firestore + Real-Time Sync + Storage
          </p>
        </div>
        <button
          type="button"
          onClick={() => void runProbe()}
          disabled={checking}
          className="h-9 px-3 rounded-lg bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
          <span>{checking ? 'Checking...' : 'Re-Check Health'}</span>
        </button>
      </div>

      {/* Status Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 p-3.5 space-y-1">
          <div className="text-[11px] font-semibold text-slate-500 flex items-center gap-1.5">
            <Database className="w-3.5 h-3.5" />
            <span>Active Database</span>
          </div>
          <div className="text-base font-black uppercase text-emerald-700 dark:text-emerald-400">
            Firebase Firestore
          </div>
          <div className="text-[10px] text-slate-500 truncate" title={firebaseConfig.firestoreDatabaseId}>
            {firebaseConfig.projectId} · {firebaseConfig.firestoreDatabaseId.slice(0, 22)}...
          </div>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 p-3.5 space-y-1">
          <div className="text-[11px] font-semibold text-slate-500">Firestore Reachable</div>
          <div
            className={`text-base font-black flex items-center gap-1.5 ${
              probe?.reachable
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-red-600 dark:text-rose-400'
            }`}
          >
            {probe?.reachable ? (
              <CheckCircle2 className="w-4 h-4" />
            ) : (
              <XCircle className="w-4 h-4" />
            )}
            <span>
              {probe ? (probe.reachable ? `OK (${probe.latencyMs}ms)` : 'Unreachable') : 'Checking...'}
            </span>
          </div>
          <div className="text-[10px] text-slate-500 truncate">
            {probe?.error || `Offline Queue: ${pendingSyncCount} · Push VAPID: ${hasVapidKey ? 'Set' : 'Missing'}`}
          </div>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 p-3.5 space-y-1">
          <div className="text-[11px] font-semibold text-slate-500 flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Firebase Auth</span>
          </div>
          <div className="text-base font-black text-slate-900 dark:text-white">
            {user ? 'Signed In' : 'Signed Out'}
          </div>
          <div className="text-[10px] text-slate-500 truncate">
            {user?.email || 'No session'} · Role:{' '}
            <strong>{isOwner ? 'owner' : adminProfile?.role || 'guest'}</strong>
          </div>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 p-3.5 space-y-1">
          <div className="text-[11px] font-semibold text-slate-500">Orphan / Mismatch Tables</div>
          <div
            className={`text-base font-black ${
              orphanPlan.issues.length > 0
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {orphanPlan.issues.length}
          </div>
          <button
            type="button"
            disabled={repairing}
            onClick={() => void handleRepair()}
            className="mt-1 h-7 px-2.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-800 dark:text-amber-300 text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
          >
            <Wrench className="w-3 h-3" />
            <span>{repairing ? 'Repairing...' : 'Fix table states'}</span>
          </button>
        </div>
      </div>

      {/* Orphan Issues Preview */}
      {orphanPlan.issues.length > 0 && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-950/40 p-4 space-y-2">
          <div className="text-xs font-extrabold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4" />
            <span>Detected Table State Issues ({orphanPlan.issues.length})</span>
          </div>
          <ul className="space-y-1 text-xs text-amber-900/90 dark:text-amber-100/90">
            {orphanPlan.issues.map((it, idx) => (
              <li key={`${it.tableId}_${it.kind}_${idx}`}>
                • <strong>{it.tableLabel}</strong> ({it.kind}): {it.detail}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Last 5 Failed Operations */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-extrabold">Last 5 Failed Operations</h3>
          {recentErrors.length > 0 && (
            <button
              type="button"
              onClick={clearOpsErrors}
              className="text-[11px] font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              Clear Log
            </button>
          )}
        </div>
        {recentErrors.length === 0 ? (
          <div className="text-xs text-slate-500 py-4 text-center">
            No failed operational requests recorded in this session.
          </div>
        ) : (
          <div className="space-y-2">
            {recentErrors.map((err) => (
              <div
                key={err.id}
                className="rounded-lg border border-red-200 dark:border-rose-500/30 bg-red-50/70 dark:bg-rose-950/30 p-2.5 text-xs space-y-0.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-red-800 dark:text-rose-200">
                    [{err.step}:{err.code}] {err.operation}
                  </span>
                  <span className="text-[10px] text-slate-500">
                    {new Date(err.timestamp).toLocaleTimeString()}
                  </span>
                </div>
                <p className="text-red-700/90 dark:text-rose-200/80 break-words">{err.message}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
