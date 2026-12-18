/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React, {useMemo, useState} from 'react';
import {
  CheckCircle2,
  ChefHat,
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

export const WaitersView: React.FC<WaitersViewProps> = ({onNavigate}) => {
  const {waiters, authorizedEmails, orders, user, language, safeUpdateDoc, safeDeleteDoc, grantOrUpdateStaffEmail, setStaffEmailStatus, pushToast} = useAdminData();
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
      const emailKey = (waiter.email || '').trim().toLowerCase();
      if (emailKey && emailKey.includes('@')) {
        const existingAuth = authorizedEmails.find(
          (e) => e.id === emailKey || e.email.toLowerCase() === emailKey,
        );
        if (nextStatus === 'approved') {
          const existingRoles = existingAuth
            ? Array.from(
                new Set([
                  ...(Array.isArray(existingAuth.roles) ? existingAuth.roles : [existingAuth.role]),
                  'waiter' as const,
                ]),
              )
            : ['waiter' as const];
          await grantOrUpdateStaffEmail({
            email: emailKey,
            name: waiter.name || existingAuth?.name || 'Waiter',
            role: existingAuth?.role || 'waiter',
            roles: existingRoles,
            canManageOffers: existingAuth?.canManageOffers,
            canReleaseTables: existingAuth?.canReleaseTables,
            notes: 'Approved via Waiters & Approvals',
          }).catch(() => {});
        } else if (nextStatus === 'suspended' && existingAuth) {
          await setStaffEmailStatus(emailKey, 'suspended', 'Suspended via Waiters & Approvals').catch(
            () => {},
          );
        }
      }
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
      {/* Header */}
      <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/35 text-[#2563EB] dark:text-blue-300 flex items-center justify-center shrink-0">
            <ChefHat className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm sm:text-base font-bold text-[#172033] dark:text-white tracking-tight">
              {t('Waiter Staff & Approvals', 'ویٹر اسٹاف اور منظوری', language)}
            </h2>
            <p className="text-xs text-[#667085] dark:text-slate-400 mt-0.5">
              {t(
                'Only Admin-approved waiters can open the Waiter Website. New Google sign-in requests appear here instantly.',
                'صرف ایڈمن سے منظور شدہ ویٹر ہی ویٹر ویب سائٹ استعمال کر سکتے ہیں۔ نئی ریکویسٹ یہاں فوراً نظر آئیں گی۔',
                language,
              )}
            </p>
          </div>
        </div>
        {onNavigate && (
          <button
            type="button"
            onClick={() => onNavigate('waiter')}
            className="h-9 px-3.5 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer transition"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{t('Open Waiter App', 'ویٹر ایپ کھولیں', language)}</span>
          </button>
        )}
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div
          className={`rounded-xl p-3.5 border shadow-xs ${
            pendingWaiters.length > 0
              ? 'bg-amber-50/70 dark:bg-amber-500/12 border-amber-200 dark:border-amber-400/45'
              : 'bg-white dark:bg-slate-900 border-[#E5E7EB] dark:border-slate-800'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-medium text-[#667085] dark:text-slate-400">
            <span>{t('Pending Requests', 'منظوری کی درخواستیں', language)}</span>
            <Clock className={`w-4 h-4 ${pendingWaiters.length > 0 ? 'text-[#D97706]' : 'text-[#667085]'}`} />
          </div>
          <div className="mt-1 text-2xl font-bold font-mono text-[#172033] dark:text-white tabular-nums">
            {pendingWaiters.length}
          </div>
          <div className="text-[11px] text-[#D97706] dark:text-amber-300 mt-0.5">
            {pendingWaiters.length > 0 ? 'Waiting for approval' : 'All requests handled'}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-3.5">
          <div className="flex items-center justify-between text-xs font-medium text-[#667085] dark:text-slate-400">
            <span>{t('Approved Waiters', 'منظور شدہ ویٹر', language)}</span>
            <ShieldCheck className="w-4 h-4 text-[#16A34A]" />
          </div>
          <div className="mt-1 text-2xl font-bold font-mono text-[#16A34A] dark:text-emerald-400 tabular-nums">
            {approvedWaiters.length}
          </div>
          <div className="text-[11px] text-[#667085] dark:text-slate-400 mt-0.5">Active online &amp; offline access</div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-3.5">
          <div className="flex items-center justify-between text-xs font-medium text-[#667085] dark:text-slate-400">
            <span>{t('Suspended / Blocked', 'بلاک / معطل', language)}</span>
            <ShieldAlert className="w-4 h-4 text-[#DC2626]" />
          </div>
          <div className="mt-1 text-2xl font-bold font-mono text-[#DC2626] dark:text-rose-400 tabular-nums">
            {suspendedWaiters.length}
          </div>
          <div className="text-[11px] text-[#667085] dark:text-slate-400 mt-0.5">Blocked from Waiter App</div>
        </div>
      </div>

      {/* Priority Pending Approval Requests */}
      {pendingWaiters.length > 0 && (
        <div className="rounded-xl bg-amber-50/70 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-400/40 p-4 space-y-3">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-[#D97706] animate-pulse" />
            <h3 className="text-sm font-bold text-[#172033] dark:text-amber-100">
              {t('New Waiter Access Requests', 'نئی ویٹر درخواستیں', language)} ({pendingWaiters.length})
            </h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {pendingWaiters.map((w) => {
              const isBusy = busyId === w.id;
              return (
                <div
                  key={w.id}
                  className="rounded-xl bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-500/40 p-3.5 flex flex-col gap-3 shadow-xs"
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
                      <div className="text-sm font-bold text-[#172033] dark:text-white truncate">{w.name}</div>
                      {w.email && (
                        <div className="text-xs text-[#667085] dark:text-slate-400 truncate flex items-center gap-1">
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
                      className="flex-1 h-8 rounded-lg bg-[#16A34A] hover:bg-emerald-700 text-white font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{t('Approve Access', 'منظور کریں', language)}</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleSetStatus(w, 'suspended')}
                      className="h-8 px-3 rounded-lg bg-red-50 dark:bg-rose-500/15 hover:bg-red-100 border border-red-200 dark:border-rose-500/40 text-[#DC2626] dark:text-rose-200 font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <UserX className="w-3.5 h-3.5" />
                      <span>{t('Reject', 'رد کریں', language)}</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleDeleteWaiter(w)}
                      className="w-8 h-8 rounded-lg bg-[#F8FAFC] dark:bg-slate-800 hover:bg-red-50 border border-[#E5E7EB] dark:border-slate-700 text-[#667085] hover:text-[#DC2626] flex items-center justify-center cursor-pointer disabled:opacity-50 shrink-0"
                      title="Delete request"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Search + Filter + Full Waiter Staff Directory */}
      <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="relative flex-1 max-w-md">
            <Search className="w-3.5 h-3.5 text-[#667085] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('Search waiters by name, email, or phone...', 'نام، ای میل یا فون سے تلاش کریں...', language)}
              className="w-full h-9 pl-8 pr-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-xs text-[#172033] dark:text-white placeholder:text-[#667085] focus:outline-none focus:border-[#2563EB]"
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
                    : 'bg-[#F8FAFC] dark:bg-slate-800 text-[#344054] dark:text-slate-300 border-[#E5E7EB] dark:border-slate-700 hover:bg-slate-100'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>

        {filteredWaiters.length === 0 ? (
          <div className="rounded-xl bg-[#F8FAFC] dark:bg-slate-950/60 border border-[#E5E7EB] dark:border-slate-800 p-8 text-center space-y-2">
            <div className="w-10 h-10 rounded-xl bg-white dark:bg-slate-800 border border-[#E5E7EB] dark:border-slate-700 text-[#667085] flex items-center justify-center mx-auto">
              <Users className="w-5 h-5" />
            </div>
            <div className="text-sm font-bold text-[#172033] dark:text-slate-200">
              {waiters.length === 0
                ? t('No waiter sign-in requests yet', 'ابھی تک کسی ویٹر کی درخواست نہیں آئی', language)
                : t('No waiters match your filter', 'اس فلٹر میں کوئی ویٹر نہیں ملا', language)}
            </div>
            <p className="text-xs text-[#667085] dark:text-slate-400 max-w-md mx-auto leading-relaxed">
              {t(
                'When a waiter opens your Waiter Website and taps "Sign in with Google", their profile will appear here automatically for your 1-tap approval.',
                'جب بھی کوئی ویٹر ویٹر ویب سائٹ کھول کر سائن ان ود گوگل پر کلک کرے گا تو اس کی درخواست خودبخود یہاں آ جائے گی۔',
                language,
              )}
            </p>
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
                        <div className="text-sm font-bold text-[#172033] dark:text-white truncate">{w.name}</div>
                        {w.email && (
                          <div className="text-xs text-[#667085] dark:text-slate-400 truncate">{w.email}</div>
                        )}
                        <div className="flex flex-wrap items-center gap-2 mt-0.5 text-[11px] text-[#667085] dark:text-slate-400">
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

                  {/* Live Waiter Activity Metrics */}
                  <div className="grid grid-cols-3 gap-2 rounded-lg bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 p-2 text-center">
                    <div>
                      <div className="text-[10px] text-[#667085] dark:text-slate-400 uppercase font-semibold">Orders</div>
                      <div className="text-sm font-bold font-mono text-[#172033] dark:text-white tabular-nums">
                        {stats.orders}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#667085] dark:text-slate-400 uppercase font-semibold">Active</div>
                      <div className="text-sm font-bold font-mono text-[#2563EB] dark:text-blue-400 tabular-nums">
                        {stats.active}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#667085] dark:text-slate-400 uppercase font-semibold">Sales</div>
                      <div className="text-xs sm:text-sm font-bold font-mono text-[#16A34A] dark:text-emerald-400 truncate tabular-nums">
                        {formatPkr(stats.salesPkr)}
                      </div>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-2">
                    {w.status !== 'approved' ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleSetStatus(w, 'approved')}
                        className="flex-1 h-8 rounded-lg bg-[#16A34A] hover:bg-emerald-700 text-white font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <UserCheck className="w-3.5 h-3.5" />
                        <span>{t('Approve Waiter', 'منظور کریں', language)}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleSetStatus(w, 'suspended')}
                        className="flex-1 h-8 rounded-lg bg-red-50 dark:bg-rose-500/15 hover:bg-red-100 border border-red-200 dark:border-rose-500/40 text-[#DC2626] dark:text-rose-200 font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <UserX className="w-3.5 h-3.5" />
                        <span>{t('Suspend Access', 'بلاک کریں', language)}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleDeleteWaiter(w)}
                      className="h-8 px-3 rounded-lg bg-white dark:bg-slate-800 hover:bg-red-50 border border-[#E5E7EB] dark:border-slate-700 text-[#667085] hover:text-[#DC2626] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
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
    </div>
  );
};
