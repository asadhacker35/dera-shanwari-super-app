/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React, {useMemo, useState} from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ChefHat,
  ChevronRight,
  Clock,
  Mail,
  Phone,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCheck,
  UserX,
  Users,
} from 'lucide-react';
import {useAdminData} from '../context/AdminDataContext';
import {formatKarachiTime, formatPkr, t} from '../lib/format';
import type {AdminTab, WaiterRecord} from '../types';

interface WaitersViewProps {
  onNavigate?: (tab: AdminTab) => void;
}

type WaiterSubScreen = 'home' | 'pending' | 'directory';

export const WaitersView: React.FC<WaitersViewProps> = ({onNavigate}) => {
  const {waiters, orders, user, language, safeUpdateDoc, safeDeleteDoc, pushToast} = useAdminData();
  const [subScreen, setSubScreen] = useState<WaiterSubScreen>('home');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'approved' | 'suspended'>('all');
  const [busyId, setBusyId] = useState<string | null>(null);

  const pendingWaiters = useMemo(
    () => waiters.filter((w) => w.status === 'pending'),
    [waiters],
  );
  const approvedWaiters = useMemo(
    () => waiters.filter((w) => w.status === 'approved'),
    [waiters],
  );
  const suspendedWaiters = useMemo(
    () => waiters.filter((w) => w.status === 'suspended'),
    [waiters],
  );

  const waiterStatsMap = useMemo(() => {
    const map = new Map<string, {orders: number; active: number; salesPkr: number}>();
    const waiterOrders = orders.filter(
      (o) => o.channel === 'waiter_app' || o.orderType === 'dine_in',
    );
    for (const w of waiters) {
      const nameLower = (w.name || '').trim().toLowerCase();
      const emailLower = (w.email || '').trim().toLowerCase();
      let count = 0;
      let active = 0;
      let sales = 0;
      for (const o of waiterOrders) {
        const srv = (o.serverName || '').trim().toLowerCase();
        const creator = (o.createdBy || '').trim().toLowerCase();
        const match =
          (nameLower && (srv === nameLower || creator === nameLower)) ||
          (emailLower && creator === emailLower);
        if (match && o.status !== 'cancelled') {
          count++;
          sales += Number(o.totalPkr) || 0;
          if (o.status !== 'completed') active++;
        }
      }
      map.set(w.id, {orders: count, active, salesPkr: sales});
    }
    return map;
  }, [waiters, orders]);

  const filteredWaiters = useMemo(() => {
    const q = search.trim().toLowerCase();
    return waiters.filter((w) => {
      if (statusFilter !== 'all' && w.status !== statusFilter) return false;
      if (!q) return true;
      return (
        (w.name || '').toLowerCase().includes(q) ||
        (w.email || '').toLowerCase().includes(q) ||
        (w.phone || '').toLowerCase().includes(q)
      );
    });
  }, [waiters, search, statusFilter]);

  const handleSetStatus = async (waiter: WaiterRecord, nextStatus: WaiterRecord['status']) => {
    setBusyId(waiter.id);
    try {
      const nowIso = new Date().toISOString();
      const patch: Record<string, unknown> = {
        status: nextStatus,
        updatedAt: nowIso,
      };
      if (nextStatus === 'approved') {
        patch.approvedBy = user?.email || 'admin';
        patch.approvedAt = nowIso;
      }
      await safeUpdateDoc('waiters', waiter.id, patch);
      if (nextStatus === 'approved') {
        pushToast('success', `${waiter.name} approved — Waiter App is now unlocked for them!`);
      } else if (nextStatus === 'suspended') {
        pushToast('warning', `${waiter.name} suspended — Waiter App access blocked immediately.`);
      } else {
        pushToast('info', `${waiter.name} moved back to pending.`);
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to update waiter status.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteWaiter = async (waiter: WaiterRecord) => {
    setBusyId(waiter.id);
    try {
      await safeDeleteDoc('waiters', waiter.id);
      pushToast('info', `Removed waiter record for ${waiter.name}.`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to delete waiter.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      {subScreen !== 'home' && (
        <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl p-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setSubScreen('home')}
              className="h-9 px-3 rounded-lg bg-[var(--ds-surface-2)] hover:bg-[var(--ds-border)] text-[var(--ds-text)] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>{t('Waiters', 'ویٹر', language)}</span>
            </button>
            <h2 className="text-sm font-bold text-[var(--ds-text)] truncate">
              {subScreen === 'pending'
                ? t('Pending Waiter Requests', 'منظوری کی درخواستیں', language)
                : t('Waiter List & Stats', 'ویٹر لسٹ', language)}
            </h2>
          </div>
        </div>
      )}

      {subScreen === 'home' && (
        <>
          <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl shadow-xs p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/35 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                <ChefHat className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
                  {t('Waiter Staff & Approvals', 'ویٹر اسٹاف اور منظوری', language)}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  {t('Tap a section below to review requests or manage waiters.', 'کسی سیکشن پر کلک کریں۔', language)}
                </p>
              </div>
            </div>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('waiter')}
                className="h-9 px-3.5 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer transition"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{t('Open Waiter App', 'ویٹر ایپ کھولیں', language)}</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 p-3 shadow-xs">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Pending</div>
              <div className={`text-xl font-bold tabular-nums mt-0.5 ${pendingWaiters.length > 0 ? 'text-[#D97706]' : 'text-slate-900 dark:text-white'}`}>
                {pendingWaiters.length}
              </div>
            </div>
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 p-3 shadow-xs">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Approved</div>
              <div className="text-xl font-bold tabular-nums text-[#16A34A] dark:text-emerald-400 mt-0.5">
                {approvedWaiters.length}
              </div>
            </div>
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 p-3 shadow-xs">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Suspended</div>
              <div className="text-xl font-bold tabular-nums text-[#DC2626] dark:text-rose-400 mt-0.5">
                {suspendedWaiters.length}
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl divide-y divide-stone-200 dark:divide-slate-800 overflow-hidden shadow-xs">
            <button
              type="button"
              onClick={() => setSubScreen('pending')}
              className="w-full px-4 py-3.5 hover:bg-stone-50 dark:hover:bg-slate-800/70 flex items-center justify-between gap-3 text-left cursor-pointer transition"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${pendingWaiters.length > 0 ? 'bg-amber-50 dark:bg-amber-500/20 text-[#D97706]' : 'bg-stone-100 dark:bg-slate-800 text-slate-500'}`}>
                  <Clock className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                    Pending Approval Requests ({pendingWaiters.length})
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {pendingWaiters.length > 0 ? 'Approve or reject waiting waiters' : 'No pending requests'}
                  </div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => setSubScreen('directory')}
              className="w-full px-4 py-3.5 hover:bg-stone-50 dark:hover:bg-slate-800/70 flex items-center justify-between gap-3 text-left cursor-pointer transition"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-500/15 text-[#2563EB] dark:text-blue-400 flex items-center justify-center shrink-0">
                  <Users className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                    Waiter List ({waiters.length})
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {approvedWaiters.length} approved · View orders, sales &amp; access
                  </div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
            </button>
          </div>
        </>
      )}

      {subScreen === 'pending' && (
        <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl shadow-xs p-4 space-y-3">
          {pendingWaiters.length === 0 ? (
            <div className="py-10 text-center space-y-1.5">
              <ShieldCheck className="w-8 h-8 text-[#16A34A] mx-auto" />
              <div className="text-sm font-bold text-slate-900 dark:text-white">All requests handled</div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                New waiter sign-in requests appear here automatically.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {pendingWaiters.map((w) => {
                const isBusy = busyId === w.id;
                return (
                  <div
                    key={w.id}
                    className="rounded-xl bg-amber-50/50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/40 p-3.5 flex flex-col gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {w.photoUrl ? (
                        <img
                          src={w.photoUrl}
                          alt={w.name}
                          referrerPolicy="no-referrer"
                          className="w-10 h-10 rounded-xl object-cover border border-amber-200 shrink-0"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded-xl bg-amber-100 dark:bg-amber-500/20 text-[#D97706] dark:text-amber-200 font-bold flex items-center justify-center shrink-0">
                          {(w.name || 'W')[0].toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-bold text-slate-900 dark:text-white truncate">{w.name}</div>
                        {w.email && (
                          <div className="text-xs text-slate-500 dark:text-slate-400 truncate flex items-center gap-1">
                            <Mail className="w-3 h-3 shrink-0" />
                            <span className="truncate">{w.email}</span>
                          </div>
                        )}
                        {w.phone && (
                          <div className="text-xs text-[#2563EB] flex items-center gap-1 mt-0.5">
                            <Phone className="w-3 h-3 shrink-0" />
                            <span>{w.phone}</span>
                          </div>
                        )}
                      </div>
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 dark:bg-amber-500/20 text-[#D97706] dark:text-amber-200 shrink-0">
                        PENDING
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleSetStatus(w, 'approved')}
                        className="flex-1 h-9 rounded-lg bg-[#16A34A] hover:bg-emerald-700 text-white font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{t('Approve', 'منظور کریں', language)}</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleSetStatus(w, 'suspended')}
                        className="h-9 px-3 rounded-lg bg-red-50 dark:bg-rose-500/15 hover:bg-red-100 border border-red-200 dark:border-rose-500/40 text-[#DC2626] dark:text-rose-200 font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <UserX className="w-3.5 h-3.5" />
                        <span>{t('Reject', 'رد کریں', language)}</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDeleteWaiter(w)}
                        className="w-9 h-9 rounded-lg bg-white dark:bg-slate-800 hover:bg-red-50 border border-stone-200 dark:border-slate-700 text-slate-500 hover:text-[#DC2626] flex items-center justify-center cursor-pointer disabled:opacity-50 shrink-0"
                        title="Delete request"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {subScreen === 'directory' && (
        <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl shadow-xs p-4 space-y-3.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="relative flex-1 max-w-md">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('Search waiters by name, email, or phone...', 'نام، ای میل یا فون سے تلاش کریں...', language)}
                className="w-full h-9 pl-8 pr-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
              />
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              {(['all', 'approved', 'pending', 'suspended'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setStatusFilter(tab)}
                  className={`h-8 px-3 rounded-lg text-xs font-semibold capitalize border transition cursor-pointer ${
                    statusFilter === tab
                      ? 'bg-[#2563EB] text-white border-[#2563EB]'
                      : 'bg-[#F8FAFC] dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-[#E5E7EB] dark:border-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>
          </div>

          {filteredWaiters.length === 0 ? (
            <div className="rounded-xl bg-[#F8FAFC] dark:bg-slate-950/60 border border-[#E5E7EB] dark:border-slate-800 p-8 text-center space-y-2">
              <div className="w-10 h-10 rounded-xl bg-white dark:bg-slate-800 border border-[#E5E7EB] dark:border-slate-700 text-slate-500 flex items-center justify-center mx-auto">
                {waiters.length === 0 ? <Users className="w-5 h-5" /> : <ShieldAlert className="w-5 h-5" />}
              </div>
              <div className="text-sm font-bold text-slate-900 dark:text-slate-200">
                {waiters.length === 0
                  ? t('No waiter sign-in requests yet', 'ابھی تک کسی ویٹر کی درخواست نہیں آئی', language)
                  : t('No waiters match your filter', 'اس فلٹر میں کوئی ویٹر نہیں ملا', language)}
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {filteredWaiters.map((w) => {
                const stats = waiterStatsMap.get(w.id) || {orders: 0, active: 0, salesPkr: 0};
                const isBusy = busyId === w.id;
                const statusBadge =
                  w.status === 'approved'
                    ? 'bg-emerald-50 dark:bg-emerald-500/15 text-[#16A34A] dark:text-emerald-300 border-emerald-200 dark:border-emerald-400/40'
                    : w.status === 'pending'
                      ? 'bg-amber-50 dark:bg-amber-500/15 text-[#D97706] dark:text-amber-300 border-amber-200 dark:border-amber-400/40'
                      : 'bg-red-50 dark:bg-rose-500/15 text-[#DC2626] dark:text-rose-300 border-red-200 dark:border-rose-400/40';

                return (
                  <div
                    key={w.id}
                    className="rounded-xl bg-[#F8FAFC] dark:bg-slate-950/60 border border-[#E5E7EB] dark:border-slate-800 p-3.5 flex flex-col gap-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {w.photoUrl ? (
                          <img
                            src={w.photoUrl}
                            alt={w.name}
                            referrerPolicy="no-referrer"
                            className="w-10 h-10 rounded-xl object-cover border border-[#E5E7EB] dark:border-slate-700 shrink-0"
                          />
                        ) : (
                          <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/30 text-[#2563EB] dark:text-blue-300 font-bold flex items-center justify-center shrink-0">
                            {(w.name || 'W')[0].toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-slate-900 dark:text-white truncate">{w.name}</div>
                          {w.email && (
                            <div className="text-xs text-slate-500 dark:text-slate-400 truncate">{w.email}</div>
                          )}
                          <div className="flex flex-wrap items-center gap-2 mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                            {w.phone && <span className="text-[#2563EB] font-medium">{w.phone}</span>}
                            {w.createdAt && <span>Requested: {formatKarachiTime(w.createdAt)}</span>}
                          </div>
                        </div>
                      </div>

                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold border uppercase shrink-0 ${statusBadge}`}
                      >
                        {w.status}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-2 rounded-lg bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 p-2 text-center">
                      <div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 uppercase font-semibold">Orders</div>
                        <div className="text-sm font-bold font-mono text-slate-900 dark:text-white tabular-nums">
                          {stats.orders}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 uppercase font-semibold">Active</div>
                        <div className="text-sm font-bold font-mono text-[#2563EB] dark:text-blue-400 tabular-nums">
                          {stats.active}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 uppercase font-semibold">Sales</div>
                        <div className="text-xs sm:text-sm font-bold font-mono text-[#16A34A] dark:text-emerald-400 truncate tabular-nums">
                          {formatPkr(stats.salesPkr)}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {w.status !== 'approved' ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleSetStatus(w, 'approved')}
                          className="flex-1 h-9 rounded-lg bg-[#16A34A] hover:bg-emerald-700 text-white font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <UserCheck className="w-3.5 h-3.5" />
                          <span>{t('Approve Waiter', 'منظور کریں', language)}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleSetStatus(w, 'suspended')}
                          className="flex-1 h-9 rounded-lg bg-red-50 dark:bg-rose-500/15 hover:bg-red-100 border border-red-200 dark:border-rose-500/40 text-[#DC2626] dark:text-rose-200 font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <UserX className="w-3.5 h-3.5" />
                          <span>{t('Suspend Access', 'بلاک کریں', language)}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDeleteWaiter(w)}
                        className="h-9 px-3 rounded-lg bg-white dark:bg-slate-800 hover:bg-red-50 border border-[#E5E7EB] dark:border-slate-700 text-slate-600 hover:text-[#DC2626] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        title="Delete waiter"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{t('Remove', 'حذف', language)}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
