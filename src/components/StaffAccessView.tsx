import React, {useMemo, useState} from 'react';
import {
  CheckCircle2,
  Clock,
  History,
  KeyRound,
  Mail,
  PauseCircle,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  UserX,
} from 'lucide-react';
import {useAdminData} from '../context/AdminDataContext';
import {OWNER_EMAILS} from '../firebase';
import {formatKarachiTime} from '../lib/format';
import {isValidStaffEmailFormat, normalizeAuthorizedEmailKey} from '../lib/orderStateMachine';
import type {AuthorizedStaffEmail, StaffAccessStatus} from '../types';

const ROLE_OPTIONS: {value: AuthorizedStaffEmail['role']; label: string; desc: string}[] = [
  {value: 'counter', label: 'Counter / POS', desc: '5-stage Order Board, local POS, KOT/bill printing, rider dispatch & COD receipt'},
  {value: 'waiter', label: 'Waiter', desc: 'Dine-in table ordering & add-ons only'},
  {value: 'rider', label: 'Rider', desc: 'Delivery assignments, GPS updates, COD cash handover'},
  {value: 'manager', label: 'Manager (Admin)', desc: 'Monitoring dashboard, operations oversight & reports'},
  {value: 'cashier', label: 'Cashier (Admin)', desc: 'Monitoring & finance oversight'},
  {value: 'accountant', label: 'Accountant (Admin)', desc: 'Finance, daily closing & reports'},
  {value: 'owner', label: 'Owner (Full Admin)', desc: 'Full system access & permission management'},
];

function roleBadgeClass(role: string): string {
  switch (role) {
    case 'owner':
      return 'bg-purple-50 text-purple-800 border-purple-200 dark:bg-purple-500/15 dark:text-purple-200 dark:border-purple-500/40';
    case 'counter':
      return 'bg-blue-50 text-[#2563EB] border-blue-200 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/40';
    case 'waiter':
      return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/40';
    case 'rider':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/40';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
  }
}

function statusBadgeClass(status: StaffAccessStatus): string {
  if (status === 'active') {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/40';
  }
  if (status === 'suspended') {
    return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/40';
  }
  return 'bg-red-50 text-[#DC2626] border-red-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/40';
}

export const StaffAccessView: React.FC = () => {
  const {
    authorizedEmails,
    permissionAuditLogs,
    grantOrUpdateStaffEmail,
    setStaffEmailStatus,
    revokeStaffEmail,
    pushToast,
  } = useAdminData();

  const [emailInput, setEmailInput] = useState('');
  const [nameInput, setNameInput] = useState('');
  const [roleInput, setRoleInput] = useState<AuthorizedStaffEmail['role']>('counter');
  const [notesInput, setNotesInput] = useState('');
  const [saving, setSaving] = useState(false);

  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | AuthorizedStaffEmail['role']>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | StaffAccessStatus>('all');
  const [busyEmail, setBusyEmail] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<AuthorizedStaffEmail | null>(null);
  const [revokeReason, setRevokeReason] = useState('');

  const summary = useMemo(() => {
    return {
      total: authorizedEmails.length,
      active: authorizedEmails.filter((e) => e.status === 'active' && e.active).length,
      counter: authorizedEmails.filter((e) => e.role === 'counter' && e.status === 'active').length,
      waiter: authorizedEmails.filter((e) => e.role === 'waiter' && e.status === 'active').length,
      rider: authorizedEmails.filter((e) => e.role === 'rider' && e.status === 'active').length,
      suspendedOrRevoked: authorizedEmails.filter((e) => e.status !== 'active').length,
    };
  }, [authorizedEmails]);

  const filteredEmails = useMemo(() => {
    const q = search.trim().toLowerCase();
    return authorizedEmails.filter((entry) => {
      if (roleFilter !== 'all' && entry.role !== roleFilter) return false;
      if (statusFilter !== 'all' && entry.status !== statusFilter) return false;
      if (!q) return true;
      return (
        entry.email.toLowerCase().includes(q) ||
        entry.name.toLowerCase().includes(q) ||
        entry.role.toLowerCase().includes(q)
      );
    });
  }, [authorizedEmails, roleFilter, search, statusFilter]);

  const handleGrantSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const normalized = normalizeAuthorizedEmailKey(emailInput);
    if (!isValidStaffEmailFormat(normalized)) {
      pushToast('warning', 'Please enter a valid Gmail or Google account email address.');
      return;
    }
    if (!nameInput.trim()) {
      pushToast('warning', 'Please enter the staff member full name.');
      return;
    }
    setSaving(true);
    try {
      await grantOrUpdateStaffEmail({
        email: normalized,
        name: nameInput.trim(),
        role: roleInput,
        notes: notesInput.trim() || undefined,
      });
      setEmailInput('');
      setNameInput('');
      setNotesInput('');
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (
    entry: AuthorizedStaffEmail,
    nextStatus: StaffAccessStatus,
  ) => {
    if (OWNER_EMAILS.has(entry.email.toLowerCase())) {
      pushToast('warning', 'Primary owner accounts cannot be suspended or revoked here.');
      return;
    }
    setBusyEmail(entry.id);
    try {
      await setStaffEmailStatus(
        entry.id,
        nextStatus,
        nextStatus === 'active'
          ? 'Re-activated by Admin'
          : nextStatus === 'suspended'
            ? 'Suspended by Admin'
            : 'Revoked by Admin',
      );
    } finally {
      setBusyEmail(null);
    }
  };

  const handleConfirmRevoke = async () => {
    if (!revokeTarget) return;
    if (revokeReason.trim().length < 3) {
      pushToast('warning', 'Enter a short revocation reason for the audit log.');
      return;
    }
    setBusyEmail(revokeTarget.id);
    try {
      await revokeStaffEmail(revokeTarget.id, revokeReason.trim());
      setRevokeTarget(null);
      setRevokeReason('');
    } finally {
      setBusyEmail(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header & Security Notice */}
      <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl p-4 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-500/15 text-[#2563EB] dark:text-blue-300 flex items-center justify-center">
              <KeyRound className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#172033] dark:text-white">
                Staff Access &amp; Counter Permission Control (Gmail RBAC)
              </h2>
              <p className="text-xs text-[#667085] dark:text-slate-400">
                Authorize staff Gmail accounts for Counter, Waiter, Rider, or Admin roles. Changes take effect in real time across active devices.
              </p>
            </div>
          </div>
        </div>
        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-200 text-xs font-medium shrink-0">
          <ShieldCheck className="w-4 h-4 shrink-0" />
          <span>Firebase Google Sign-In · Zero Passwords Stored</span>
        </div>
      </div>

      {/* Summary KPI Row */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        {[
          {label: 'Total Accounts', value: summary.total, tone: 'text-[#172033] dark:text-white'},
          {label: 'Active Access', value: summary.active, tone: 'text-[#16A34A] dark:text-emerald-400'},
          {label: 'Counter / POS', value: summary.counter, tone: 'text-[#2563EB] dark:text-blue-400'},
          {label: 'Waiters', value: summary.waiter, tone: 'text-[#D97706] dark:text-amber-400'},
          {label: 'Riders', value: summary.rider, tone: 'text-emerald-700 dark:text-emerald-300'},
          {label: 'Suspended / Revoked', value: summary.suspendedOrRevoked, tone: 'text-[#DC2626] dark:text-rose-400'},
        ].map((card) => (
          <div
            key={card.label}
            className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl p-3 shadow-xs"
          >
            <div className="text-[11px] font-medium text-[#667085] dark:text-slate-400">{card.label}</div>
            <div className={`text-xl font-bold tabular-nums mt-0.5 ${card.tone}`}>{card.value}</div>
          </div>
        ))}
      </div>

      {/* Add / Update Authorized Gmail Form */}
      <form
        onSubmit={handleGrantSubmit}
        className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl p-4 shadow-xs space-y-3"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-[#172033] dark:text-white flex items-center gap-1.5">
            <Plus className="w-4 h-4 text-[#2563EB]" />
            <span>Grant or Update Staff Gmail Access</span>
          </h3>
          <span className="text-[11px] text-[#667085] dark:text-slate-400">
            Immediate Firestore RBAC enforcement
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
          <div className="md:col-span-4">
            <label className="block text-[11px] font-semibold text-[#344054] dark:text-slate-300 mb-1">
              Staff Gmail Address *
            </label>
            <div className="relative">
              <Mail className="w-3.5 h-3.5 text-[#667085] absolute start-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="email"
                required
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="counter.staff@gmail.com"
                className="w-full h-9 ps-8 pe-3 rounded-lg bg-white dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-xs text-[#172033] dark:text-white"
              />
            </div>
          </div>
          <div className="md:col-span-3">
            <label className="block text-[11px] font-semibold text-[#344054] dark:text-slate-300 mb-1">
              Full Name *
            </label>
            <input
              type="text"
              required
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              placeholder="e.g. Bilal Ahmed"
              className="w-full h-9 px-3 rounded-lg bg-white dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-xs text-[#172033] dark:text-white"
            />
          </div>
          <div className="md:col-span-3">
            <label className="block text-[11px] font-semibold text-[#344054] dark:text-slate-300 mb-1">
              Assigned Role *
            </label>
            <select
              value={roleInput}
              onChange={(e) => setRoleInput(e.target.value as AuthorizedStaffEmail['role'])}
              className="w-full h-9 px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-xs font-medium text-[#172033] dark:text-white"
            >
              {ROLE_OPTIONS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-2 flex items-end">
            <button
              type="submit"
              disabled={saving}
              className="w-full h-9 px-3 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition"
            >
              <UserCheck className="w-3.5 h-3.5" />
              <span>{saving ? 'Saving...' : 'Authorize'}</span>
            </button>
          </div>
          <div className="md:col-span-12">
            <input
              type="text"
              value={notesInput}
              onChange={(e) => setNotesInput(e.target.value)}
              placeholder="Optional note (e.g. Evening Shift Counter, Floor 1 Waiter, Main Rider)..."
              className="w-full h-8 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-xs text-[#172033] dark:text-slate-200"
            />
          </div>
        </div>
        <div className="text-[11px] text-[#667085] dark:text-slate-400">
          Selected role scope:{' '}
          <strong className="text-[#344054] dark:text-slate-200">
            {ROLE_OPTIONS.find((r) => r.value === roleInput)?.desc}
          </strong>
        </div>
      </form>

      {/* Authorized Accounts Directory */}
      <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
        <div className="p-3.5 border-b border-[#E5E7EB] dark:border-slate-800 flex flex-col sm:flex-row gap-2 justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="w-3.5 h-3.5 text-[#667085] absolute start-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search Gmail, staff name, or role..."
              className="w-full h-8 ps-8 pe-3 rounded-lg bg-white dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-xs text-[#172033] dark:text-white"
            />
          </div>
          <div className="flex items-center gap-2">
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value as 'all' | AuthorizedStaffEmail['role'])}
              className="h-8 px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-xs text-[#172033] dark:text-slate-200"
            >
              <option value="all">All Roles</option>
              {ROLE_OPTIONS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | StaffAccessStatus)}
              className="h-8 px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-xs text-[#172033] dark:text-slate-200"
            >
              <option value="all">All Statuses</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
              <option value="revoked">Revoked</option>
            </select>
          </div>
        </div>

        {filteredEmails.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#667085] dark:text-slate-400">
            No authorized staff emails found yet. Add a Counter, Waiter, or Rider Gmail address above to grant immediate sign-in access.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-[11px] font-semibold uppercase tracking-wider text-[#667085] dark:text-slate-400 border-b border-[#E5E7EB] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-800/60">
                  <th className="py-2.5 px-3">Staff &amp; Gmail</th>
                  <th className="py-2.5 px-3">Role</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Last Login / Activity</th>
                  <th className="py-2.5 px-3">Granted By</th>
                  <th className="py-2.5 px-3 text-right">Access Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB] dark:divide-slate-800">
                {filteredEmails.map((entry) => {
                  const isPrimaryOwner = OWNER_EMAILS.has(entry.email.toLowerCase());
                  const isBusy = busyEmail === entry.id;
                  return (
                    <tr key={entry.id} className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-[#172033] dark:text-white">{entry.name}</div>
                        <div className="font-mono text-[11px] text-[#667085] dark:text-slate-400">{entry.email}</div>
                        {entry.notes && (
                          <div className="text-[11px] text-[#667085] dark:text-slate-400 mt-0.5">{entry.notes}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold uppercase ${roleBadgeClass(entry.role)}`}>
                          {entry.role}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold uppercase ${statusBadgeClass(entry.status)}`}>
                          {entry.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-[11px] text-[#667085] dark:text-slate-400 whitespace-nowrap">
                        {entry.lastLoginAt ? (
                          <div>Login: {formatKarachiTime(entry.lastLoginAt)}</div>
                        ) : (
                          <div>Never signed in</div>
                        )}
                        {entry.lastActivityAt && (
                          <div className="text-[10px]">Active: {formatKarachiTime(entry.lastActivityAt)}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-[11px] text-[#667085] dark:text-slate-400">
                        <div className="truncate max-w-[160px]">{entry.createdBy}</div>
                        <div className="text-[10px]">{formatKarachiTime(entry.updatedAt || entry.createdAt)}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        {isPrimaryOwner ? (
                          <span className="text-[11px] font-semibold text-purple-700 dark:text-purple-300">
                            Protected Owner
                          </span>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            {entry.status !== 'active' && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleStatusChange(entry, 'active')}
                                className="h-7 px-2.5 rounded-lg bg-[#16A34A] hover:bg-emerald-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                <span>Activate</span>
                              </button>
                            )}
                            {entry.status === 'active' && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleStatusChange(entry, 'suspended')}
                                className="h-7 px-2.5 rounded-lg bg-amber-50 hover:bg-amber-100 dark:bg-amber-500/15 border border-amber-300 dark:border-amber-500/40 text-amber-800 dark:text-amber-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                              >
                                <PauseCircle className="w-3 h-3" />
                                <span>Suspend</span>
                              </button>
                            )}
                            {entry.status !== 'revoked' && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => {
                                  setRevokeTarget(entry);
                                  setRevokeReason('');
                                }}
                                className="h-7 px-2.5 rounded-lg bg-red-50 hover:bg-red-100 dark:bg-rose-500/15 border border-red-200 dark:border-rose-500/40 text-[#DC2626] dark:text-rose-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                              >
                                <UserX className="w-3 h-3" />
                                <span>Revoke</span>
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Immutable Permission Audit Trail */}
      <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
        <div className="p-3.5 border-b border-[#E5E7EB] dark:border-slate-800 flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#172033] dark:text-white flex items-center gap-1.5">
            <History className="w-4 h-4 text-[#2563EB]" />
            <span>Permission Audit Log (Immutable)</span>
          </h3>
          <span className="text-[11px] text-[#667085] dark:text-slate-400">
            Showing latest {Math.min(50, permissionAuditLogs.length)} events
          </span>
        </div>
        {permissionAuditLogs.length === 0 ? (
          <div className="p-6 text-center text-xs text-[#667085] dark:text-slate-400">
            No permission changes recorded yet.
          </div>
        ) : (
          <div className="divide-y divide-[#E5E7EB] dark:divide-slate-800 max-h-80 overflow-y-auto">
            {permissionAuditLogs.slice(0, 50).map((log) => (
              <div key={log.id} className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[#172033] dark:text-slate-200 font-bold uppercase text-[10px]">
                      {log.action.replace(/_/g, ' ')}
                    </span>
                    <span className="font-mono font-semibold text-[#172033] dark:text-white">{log.targetEmail}</span>
                    {log.newRole && (
                      <span className="text-[#667085] dark:text-slate-400">
                        Role: {log.previousRole ? `${log.previousRole} → ` : ''}
                        <strong className="text-[#172033] dark:text-slate-200">{log.newRole}</strong>
                      </span>
                    )}
                    {log.newStatus && (
                      <span className="text-[#667085] dark:text-slate-400">
                        Status: {log.previousStatus ? `${log.previousStatus} → ` : ''}
                        <strong className="text-[#172033] dark:text-slate-200">{log.newStatus}</strong>
                      </span>
                    )}
                  </div>
                  {log.reason && (
                    <div className="text-[11px] text-[#667085] dark:text-slate-400">Note: {log.reason}</div>
                  )}
                </div>
                <div className="text-right text-[11px] text-[#667085] dark:text-slate-400 shrink-0">
                  <div>by {log.actorEmail}</div>
                  <div className="inline-flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    <span>{formatKarachiTime(log.createdAt)}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Revoke Confirmation Modal */}
      {revokeTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setRevokeTarget(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-red-200 dark:border-rose-500/40 rounded-xl shadow-xl max-w-md w-full p-5 space-y-3.5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="w-5 h-5 text-[#DC2626] shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                  Revoke Staff Access Immediately?
                </h3>
                <p className="text-xs text-[#667085] dark:text-slate-400 mt-1">
                  <strong>{revokeTarget.name}</strong> ({revokeTarget.email}) will immediately lose access on their active device and will be signed out.
                </p>
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#344054] dark:text-slate-300 mb-1">
                Revocation Reason (Logged) *
              </label>
              <input
                type="text"
                value={revokeReason}
                onChange={(e) => setRevokeReason(e.target.value)}
                placeholder="e.g. Shift ended / staff left restaurant"
                className="w-full h-9 px-3 rounded-lg bg-white dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-xs text-[#172033] dark:text-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRevokeTarget(null)}
                className="h-8 px-3 rounded-lg border border-[#E5E7EB] dark:border-slate-700 text-xs font-semibold text-[#344054] dark:text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyEmail === revokeTarget.id}
                onClick={() => void handleConfirmRevoke()}
                className="h-8 px-3.5 rounded-lg bg-[#DC2626] hover:bg-red-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                Confirm Revoke
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
