import React, {useMemo, useRef, useState} from 'react';
import {
  CheckCircle2,
  Clock,
  Crown,
  Edit3,
  History,
  KeyRound,
  Mail,
  PauseCircle,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  Tag,
  UserCheck,
  UserX,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import {useAdminData} from '../context/AdminDataContext';
import {OWNER_EMAILS} from '../firebase';
import {formatKarachiTime} from '../lib/format';
import {isValidStaffEmailFormat, normalizeAuthorizedEmailKey} from '../lib/orderStateMachine';
import {pickPrimaryRole, resolveEffectiveRoles} from '../lib/staffRoles';
import type {AuthorizedStaffEmail, PermissionAuditLog, StaffAccessStatus, StaffRoleOption} from '../types';

const ROLE_OPTIONS: {value: StaffRoleOption; label: string; shortLabel: string; desc: string}[] = [
  {
    value: 'counter',
    label: 'Counter / POS',
    shortLabel: 'Counter',
    desc: 'Order Board, local POS, KOT/bill printing, rider dispatch & COD handover',
  },
  {
    value: 'waiter',
    label: 'Waiter',
    shortLabel: 'Waiter',
    desc: 'Dine-in table ordering & add-ons (cannot force-release tables unless granted)',
  },
  {
    value: 'rider',
    label: 'Rider',
    shortLabel: 'Rider',
    desc: 'Delivery assignments, GPS updates & COD cash handover',
  },
  {
    value: 'manager',
    label: 'Manager',
    shortLabel: 'Manager',
    desc: 'Admin monitoring dashboard, operations oversight, offers & reports',
  },
  {
    value: 'cashier',
    label: 'Cashier',
    shortLabel: 'Cashier',
    desc: 'Counter billing, cash drawer & payment collection oversight',
  },
  {
    value: 'accountant',
    label: 'Accountant',
    shortLabel: 'Accountant',
    desc: 'Finance, khata ledger, daily closing & profit reports',
  },
];

function roleBadgeClass(role: string): string {
  switch (role) {
    case 'owner':
      return 'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-500/20 dark:text-amber-200 dark:border-amber-500/45';
    case 'manager':
      return 'bg-purple-50 text-purple-800 border-purple-200 dark:bg-purple-500/15 dark:text-purple-200 dark:border-purple-500/40';
    case 'counter':
      return 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/40';
    case 'waiter':
      return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/40';
    case 'rider':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/40';
    case 'cashier':
      return 'bg-cyan-50 text-cyan-800 border-cyan-200 dark:bg-cyan-500/15 dark:text-cyan-300 dark:border-cyan-500/40';
    case 'accountant':
      return 'bg-indigo-50 text-indigo-800 border-indigo-200 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/40';
    default:
      return 'bg-stone-100 text-slate-700 border-stone-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
  }
}

function statusBadgeClass(status: StaffAccessStatus): string {
  if (status === 'active') {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/40';
  }
  if (status === 'suspended') {
    return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/40';
  }
  return 'bg-red-50 text-red-700 border-red-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/40';
}

export const StaffAccessView: React.FC = () => {
  const {
    user,
    adminProfile,
    authorizedEmails,
    permissionAuditLogs,
    grantOrUpdateStaffEmail,
    setStaffEmailStatus,
    revokeStaffEmail,
    pushToast,
  } = useAdminData();

  const formRef = useRef<HTMLFormElement | null>(null);
  const [editingEmailId, setEditingEmailId] = useState<string | null>(null);
  const [emailInput, setEmailInput] = useState('');
  const [nameInput, setNameInput] = useState('');
  const [selectedRoles, setSelectedRoles] = useState<StaffRoleOption[]>(['counter']);
  const [canManageOffersInput, setCanManageOffersInput] = useState(false);
  const [canReleaseTablesInput, setCanReleaseTablesInput] = useState(false);
  const [notesInput, setNotesInput] = useState('');
  const [saving, setSaving] = useState(false);

  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | StaffRoleOption>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | StaffAccessStatus>('all');
  const [auditSearch, setAuditSearch] = useState('');
  const [auditActionFilter, setAuditActionFilter] = useState<'all' | PermissionAuditLog['action']>('all');

  const [busyEmail, setBusyEmail] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<AuthorizedStaffEmail | null>(null);
  const [revokeReason, setRevokeReason] = useState('');

  const ownerEmailsList = useMemo(() => Array.from(OWNER_EMAILS), []);
  const activeOwnerEmail = useMemo(() => {
    const current = (user?.email || adminProfile?.email || '').toLowerCase();
    if (current && OWNER_EMAILS.has(current)) return current;
    return ownerEmailsList[0] || 'derashanwariresturantfastfood@gmail.com';
  }, [user?.email, adminProfile?.email, ownerEmailsList]);

  const summary = useMemo(() => {
    let active = 0;
    let counter = 0;
    let waiter = 0;
    let rider = 0;
    let multiRole = 0;
    let suspendedOrRevoked = 0;
    for (const entry of authorizedEmails) {
      const roles = resolveEffectiveRoles(entry);
      const isAct = entry.status === 'active' && entry.active;
      if (isAct) {
        active += 1;
        if (roles.includes('counter') || roles.includes('cashier')) counter += 1;
        if (roles.includes('waiter')) waiter += 1;
        if (roles.includes('rider')) rider += 1;
        if (roles.length > 1) multiRole += 1;
      } else {
        suspendedOrRevoked += 1;
      }
    }
    return {
      total: authorizedEmails.length,
      active,
      counter,
      waiter,
      rider,
      multiRole,
      suspendedOrRevoked,
    };
  }, [authorizedEmails]);

  const filteredEmails = useMemo(() => {
    const q = search.trim().toLowerCase();
    return authorizedEmails.filter((entry) => {
      const roles = resolveEffectiveRoles(entry);
      if (roleFilter !== 'all' && !roles.includes(roleFilter)) return false;
      if (statusFilter !== 'all' && entry.status !== statusFilter) return false;
      if (!q) return true;
      return (
        entry.email.toLowerCase().includes(q) ||
        entry.name.toLowerCase().includes(q) ||
        roles.some((r) => r.toLowerCase().includes(q)) ||
        (entry.notes || '').toLowerCase().includes(q)
      );
    });
  }, [authorizedEmails, roleFilter, search, statusFilter]);

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return permissionAuditLogs.filter((log) => {
      if (auditActionFilter !== 'all' && log.action !== auditActionFilter) return false;
      if (!q) return true;
      return (
        log.targetEmail.toLowerCase().includes(q) ||
        (log.targetName || '').toLowerCase().includes(q) ||
        log.actorEmail.toLowerCase().includes(q) ||
        (log.reason || '').toLowerCase().includes(q) ||
        (log.newRole || '').toLowerCase().includes(q) ||
        (log.previousRole || '').toLowerCase().includes(q) ||
        log.action.toLowerCase().includes(q)
      );
    });
  }, [permissionAuditLogs, auditSearch, auditActionFilter]);

  const toggleRoleOption = (role: StaffRoleOption) => {
    setSelectedRoles((prev) => {
      if (prev.includes(role)) {
        if (prev.length === 1) return prev; // require at least 1 role
        return prev.filter((r) => r !== role);
      }
      return [...prev, role];
    });
  };

  const resetForm = () => {
    setEditingEmailId(null);
    setEmailInput('');
    setNameInput('');
    setSelectedRoles(['counter']);
    setCanManageOffersInput(false);
    setCanReleaseTablesInput(false);
    setNotesInput('');
  };

  const startEditStaff = (entry: AuthorizedStaffEmail) => {
    const roles = resolveEffectiveRoles(entry).filter((r) => r !== 'owner');
    setEditingEmailId(entry.id);
    setEmailInput(entry.email);
    setNameInput(entry.name);
    setSelectedRoles(roles.length > 0 ? roles : ['counter']);
    setCanManageOffersInput(Boolean(entry.canManageOffers));
    setCanReleaseTablesInput(Boolean(entry.canReleaseTables));
    setNotesInput(entry.notes || '');
    formRef.current?.scrollIntoView({behavior: 'smooth', block: 'start'});
  };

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
    if (selectedRoles.length === 0) {
      pushToast('warning', 'Select at least one role for this staff member.');
      return;
    }
    const primaryRole = pickPrimaryRole(selectedRoles, selectedRoles[0]);
    setSaving(true);
    try {
      await grantOrUpdateStaffEmail({
        email: normalized,
        name: nameInput.trim(),
        role: primaryRole,
        roles: selectedRoles,
        canManageOffers: canManageOffersInput,
        canReleaseTables: canReleaseTablesInput,
        notes: notesInput.trim() || undefined,
      });
      resetForm();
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
          ? 'Re-enabled by Admin'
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

  const hasCounterLikeRole = selectedRoles.includes('counter') || selectedRoles.includes('cashier') || selectedRoles.includes('manager');

  return (
    <div className="space-y-4">
      {/* Super Admin / Owner Gmail Account Banner */}
      <div className="bg-gradient-to-r from-slate-900 via-slate-900 to-amber-950/90 dark:from-[#0F1623] dark:via-[#141D2F] dark:to-amber-950/40 border border-amber-500/40 rounded-xl p-4 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-white">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-400/50 text-amber-300 flex items-center justify-center shrink-0">
            <Crown className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="px-2 py-0.5 rounded-md bg-amber-500 text-slate-950 text-[10px] font-extrabold uppercase tracking-wider">
                Super Admin / Owner
              </span>
              <span className="text-[11px] text-amber-200/90 font-medium">Protected Root Authority</span>
            </div>
            <div className="font-mono text-sm sm:text-base font-bold text-white truncate mt-0.5">
              {activeOwnerEmail}
            </div>
            <p className="text-[11px] text-slate-300 mt-0.5">
              Full unrestricted control across Admin, Counter, Waiter, Rider, Daily Offers &amp; Staff Gmail RBAC. Cannot be suspended or revoked.
            </p>
          </div>
        </div>
        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-400/35 text-emerald-200 text-xs font-medium shrink-0">
          <ShieldCheck className="w-4 h-4 shrink-0" />
          <span>Firebase Google Sign-In · Zero Passwords Stored</span>
        </div>
      </div>

      {/* Header & Summary KPI Row */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
        {[
          {label: 'Total Accounts', value: summary.total, tone: 'text-slate-900 dark:text-white'},
          {label: 'Active Access', value: summary.active, tone: 'text-emerald-600 dark:text-emerald-400'},
          {label: 'Counter / POS', value: summary.counter, tone: 'text-blue-600 dark:text-blue-400'},
          {label: 'Waiters', value: summary.waiter, tone: 'text-amber-600 dark:text-amber-400'},
          {label: 'Riders', value: summary.rider, tone: 'text-emerald-700 dark:text-emerald-300'},
          {label: 'Multi-Role Staff', value: summary.multiRole, tone: 'text-purple-700 dark:text-purple-300'},
          {label: 'Suspended / Revoked', value: summary.suspendedOrRevoked, tone: 'text-red-600 dark:text-rose-400'},
        ].map((card) => (
          <div
            key={card.label}
            className="bg-white dark:bg-[#0F1623] border border-stone-200 dark:border-slate-800 rounded-xl p-3 shadow-xs"
          >
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">{card.label}</div>
            <div className={`text-xl font-bold tabular-nums mt-0.5 ${card.tone}`}>{card.value}</div>
          </div>
        ))}
      </div>

      {/* Grant / Edit Multi-Role Authorized Gmail Form */}
      <form
        ref={formRef}
        onSubmit={handleGrantSubmit}
        className="bg-white dark:bg-[#0F1623] border border-stone-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 shadow-xs space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
            {editingEmailId ? (
              <Edit3 className="w-4 h-4 text-amber-600 dark:text-amber-400" />
            ) : (
              <Plus className="w-4 h-4 text-amber-600 dark:text-amber-400" />
            )}
            <span>
              {editingEmailId ? `Edit Staff Roles & Permissions (${emailInput})` : 'Grant or Update Staff Gmail Access'}
            </span>
          </h3>
          <div className="flex items-center gap-2">
            {editingEmailId && (
              <button
                type="button"
                onClick={resetForm}
                className="h-7 px-2.5 rounded-lg border border-stone-200 dark:border-slate-700 text-[11px] font-semibold text-slate-600 dark:text-slate-300 inline-flex items-center gap-1 cursor-pointer hover:bg-stone-50 dark:hover:bg-slate-800"
              >
                <X className="w-3 h-3" />
                <span>Cancel Edit</span>
              </button>
            )}
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Immediate Firestore RBAC enforcement
            </span>
          </div>
        </div>

        {/* Identity Inputs */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-5">
            <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Staff Gmail Address *
            </label>
            <div className="relative">
              <Mail className="w-3.5 h-3.5 text-slate-400 absolute start-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="email"
                required
                disabled={Boolean(editingEmailId)}
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="staff.member@gmail.com"
                className="w-full h-9 ps-8 pe-3 rounded-lg bg-white dark:bg-slate-950 border border-stone-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white disabled:opacity-60"
              />
            </div>
          </div>
          <div className="md:col-span-4">
            <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Full Name *
            </label>
            <input
              type="text"
              required
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              placeholder="e.g. Bilal Ahmed"
              className="w-full h-9 px-3 rounded-lg bg-white dark:bg-slate-950 border border-stone-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
            />
          </div>
          <div className="md:col-span-3">
            <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Shift / Note (Optional)
            </label>
            <input
              type="text"
              value={notesInput}
              onChange={(e) => setNotesInput(e.target.value)}
              placeholder="e.g. Evening Counter + Waiter"
              className="w-full h-9 px-3 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-200"
            />
          </div>
        </div>

        {/* Multi-Role Checkboxes */}
        <div className="space-y-2">
          <div className="flex items-center justify-between flex-wrap gap-1">
            <label className="text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
              Assigned Portal Roles (Multi-Role Supported — select 1 or more) *
            </label>
            <span className="text-[11px] text-amber-700 dark:text-amber-400 font-medium">
              Example: select Counter + Waiter for dual-portal access
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {ROLE_OPTIONS.map((opt) => {
              const checked = selectedRoles.includes(opt.value);
              return (
                <label
                  key={opt.value}
                  className={`flex items-start gap-2.5 p-2.5 rounded-xl border cursor-pointer transition ${
                    checked
                      ? 'bg-amber-50/80 dark:bg-amber-500/15 border-amber-400 dark:border-amber-500/50'
                      : 'bg-stone-50/60 dark:bg-slate-950/60 border-stone-200 dark:border-slate-800 hover:border-stone-300 dark:hover:border-slate-700'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleRoleOption(opt.value)}
                    className="mt-0.5 w-4 h-4 accent-amber-600 dark:accent-amber-500 rounded cursor-pointer shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <span>{opt.label}</span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5">
                      {opt.desc}
                    </div>
                  </div>
                </label>
              );
            })}
          </div>
        </div>

        {/* Granular Permission Toggles */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          <label
            className={`flex items-center justify-between gap-3 p-3 rounded-xl border cursor-pointer transition ${
              canManageOffersInput
                ? 'bg-amber-50/70 dark:bg-amber-500/10 border-amber-300 dark:border-amber-500/40'
                : 'bg-stone-50/70 dark:bg-slate-950/60 border-stone-200 dark:border-slate-800'
            }`}
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <Tag className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-900 dark:text-white">
                  Can Manage Daily Offers
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {hasCounterLikeRole
                    ? 'Allows Counter staff to create, edit, publish & expire Daily Offers.'
                    : 'Applies to Counter/Cashier users (Managers & Owners always have access).'}
                </div>
              </div>
            </div>
            <input
              type="checkbox"
              checked={canManageOffersInput}
              onChange={(e) => setCanManageOffersInput(e.target.checked)}
              className="w-4 h-4 accent-amber-600 dark:accent-amber-500 shrink-0 cursor-pointer"
            />
          </label>

          <label
            className={`flex items-center justify-between gap-3 p-3 rounded-xl border cursor-pointer transition ${
              canReleaseTablesInput
                ? 'bg-amber-50/70 dark:bg-amber-500/10 border-amber-300 dark:border-amber-500/40'
                : 'bg-stone-50/70 dark:bg-slate-950/60 border-stone-200 dark:border-slate-800'
            }`}
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <UtensilsCrossed className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-900 dark:text-white">
                  Can Release Occupied Tables
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Explicit override allowing this staff account to force-release occupied tables.
                </div>
              </div>
            </div>
            <input
              type="checkbox"
              checked={canReleaseTablesInput}
              onChange={(e) => setCanReleaseTablesInput(e.target.checked)}
              className="w-4 h-4 accent-amber-600 dark:accent-amber-500 shrink-0 cursor-pointer"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            Selected roles:{' '}
            <strong className="text-slate-900 dark:text-slate-200 uppercase">
              {selectedRoles.join(' + ')}
            </strong>
            {canManageOffersInput ? ' · Offers Manager' : ''}
            {canReleaseTablesInput ? ' · Table Release' : ''}
          </div>
          <button
            type="submit"
            disabled={saving}
            className="h-9 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-amber-500 dark:hover:bg-amber-400 text-white dark:text-slate-950 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition"
          >
            <UserCheck className="w-3.5 h-3.5" />
            <span>{saving ? 'Saving...' : editingEmailId ? 'Save Updated Roles' : 'Authorize Staff Gmail'}</span>
          </button>
        </div>
      </form>

      {/* Authorized Accounts Directory */}
      <div className="bg-white dark:bg-[#0F1623] border border-stone-200 dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
        <div className="p-3.5 border-b border-stone-200 dark:border-slate-800 flex flex-col sm:flex-row gap-2 justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute start-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search Gmail, staff name, role, or notes..."
              className="w-full h-8 ps-8 pe-3 rounded-lg bg-white dark:bg-slate-950 border border-stone-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
            />
          </div>
          <div className="flex items-center gap-2">
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value as 'all' | StaffRoleOption)}
              className="h-8 px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-stone-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-200"
            >
              <option value="all">All Roles</option>
              <option value="owner">Owner</option>
              {ROLE_OPTIONS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | StaffAccessStatus)}
              className="h-8 px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-stone-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-200"
            >
              <option value="all">All Statuses</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
              <option value="revoked">Revoked</option>
            </select>
          </div>
        </div>

        {filteredEmails.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            No authorized staff emails found matching your filters. Add a Counter, Waiter, Rider, or Manager Gmail address above.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 border-b border-stone-200 dark:border-slate-800 bg-stone-50 dark:bg-slate-800/60">
                  <th className="py-2.5 px-3">Staff &amp; Gmail</th>
                  <th className="py-2.5 px-3">Assigned Roles &amp; Permissions</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Last Login / Activity</th>
                  <th className="py-2.5 px-3">Granted By</th>
                  <th className="py-2.5 px-3 text-right">Quick Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-200 dark:divide-slate-800">
                {filteredEmails.map((entry) => {
                  const isPrimaryOwner = OWNER_EMAILS.has(entry.email.toLowerCase());
                  const isBusy = busyEmail === entry.id;
                  const roles = resolveEffectiveRoles(entry);
                  return (
                    <tr key={entry.id} className="hover:bg-stone-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                          <span>{entry.name}</span>
                          {isPrimaryOwner && <Crown className="w-3.5 h-3.5 text-amber-500" />}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">{entry.email}</div>
                        {entry.notes && (
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{entry.notes}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex flex-wrap gap-1">
                          {roles.map((r) => (
                            <span
                              key={r}
                              className={`px-2 py-0.5 rounded-md border text-[10px] font-bold uppercase ${roleBadgeClass(r)}`}
                            >
                              {r}
                            </span>
                          ))}
                        </div>
                        {(entry.canManageOffers || entry.canReleaseTables) && (
                          <div className="flex flex-wrap gap-1 mt-1">
                            {entry.canManageOffers && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 text-[9px] font-semibold border border-amber-200 dark:border-amber-500/30">
                                <Tag className="w-2.5 h-2.5" />
                                Offers
                              </span>
                            )}
                            {entry.canReleaseTables && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[9px] font-semibold border border-stone-200 dark:border-slate-700">
                                <UtensilsCrossed className="w-2.5 h-2.5" />
                                Release Tables
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold uppercase ${statusBadgeClass(entry.status)}`}>
                          {entry.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {entry.lastLoginAt ? (
                          <div>Login: {formatKarachiTime(entry.lastLoginAt)}</div>
                        ) : (
                          <div>Never signed in</div>
                        )}
                        {entry.lastActivityAt ? (
                          <div className="text-[10px]">Activity: {formatKarachiTime(entry.lastActivityAt)}</div>
                        ) : (
                          <div className="text-[10px] opacity-70">Activity: —</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-[11px] text-slate-500 dark:text-slate-400">
                        <div className="truncate max-w-[160px]">{entry.createdBy}</div>
                        <div className="text-[10px]">{formatKarachiTime(entry.updatedAt || entry.createdAt)}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        {isPrimaryOwner ? (
                          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/35 text-[11px] font-bold text-amber-800 dark:text-amber-300">
                            <Crown className="w-3 h-3" />
                            Protected Owner
                          </span>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => startEditStaff(entry)}
                              className="h-7 px-2.5 rounded-lg bg-stone-100 hover:bg-stone-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-stone-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <Edit3 className="w-3 h-3" />
                              <span>Edit Roles</span>
                            </button>
                            {entry.status !== 'active' && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleStatusChange(entry, 'active')}
                                className="h-7 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                <span>Re-enable</span>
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
                                className="h-7 px-2.5 rounded-lg bg-red-50 hover:bg-red-100 dark:bg-rose-500/15 border border-red-200 dark:border-rose-500/40 text-red-700 dark:text-rose-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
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

      {/* Searchable Immutable Permission Audit Trail */}
      <div className="bg-white dark:bg-[#0F1623] border border-stone-200 dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
        <div className="p-3.5 border-b border-stone-200 dark:border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Permission Audit Log (Immutable)
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Showing {Math.min(100, filteredAuditLogs.length)} of {permissionAuditLogs.length} recorded access events
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute start-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="Search email, actor, reason..."
                className="h-8 ps-8 pe-3 rounded-lg bg-white dark:bg-slate-950 border border-stone-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white w-52"
              />
            </div>
            <select
              value={auditActionFilter}
              onChange={(e) => setAuditActionFilter(e.target.value as 'all' | PermissionAuditLog['action'])}
              className="h-8 px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-stone-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-200"
            >
              <option value="all">All Actions</option>
              <option value="grant">Grants</option>
              <option value="role_change">Role Changes</option>
              <option value="activate">Re-enabled</option>
              <option value="suspend">Suspensions</option>
              <option value="revoke">Revocations</option>
            </select>
          </div>
        </div>
        {filteredAuditLogs.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
            No permission audit events match your filter.
          </div>
        ) : (
          <div className="divide-y divide-stone-200 dark:divide-slate-800 max-h-80 overflow-y-auto">
            {filteredAuditLogs.slice(0, 100).map((log) => (
              <div key={log.id} className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span
                      className={`px-1.5 py-0.5 rounded font-bold uppercase text-[10px] ${
                        log.action === 'revoke'
                          ? 'bg-red-100 text-red-800 dark:bg-rose-500/20 dark:text-rose-200'
                          : log.action === 'suspend'
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-200'
                            : log.action === 'grant' || log.action === 'activate'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200'
                              : 'bg-stone-100 text-slate-800 dark:bg-slate-800 dark:text-slate-200'
                      }`}
                    >
                      {log.action.replace(/_/g, ' ')}
                    </span>
                    <span className="font-mono font-semibold text-slate-900 dark:text-white">{log.targetEmail}</span>
                    {log.newRole && (
                      <span className="text-slate-500 dark:text-slate-400">
                        Role: {log.previousRole ? `${log.previousRole} → ` : ''}
                        <strong className="text-slate-900 dark:text-slate-200">{log.newRole}</strong>
                      </span>
                    )}
                    {log.newStatus && (
                      <span className="text-slate-500 dark:text-slate-400">
                        Status: {log.previousStatus ? `${log.previousStatus} → ` : ''}
                        <strong className="text-slate-900 dark:text-slate-200">{log.newStatus}</strong>
                      </span>
                    )}
                  </div>
                  {log.reason && (
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Reason / Note: {log.reason}</div>
                  )}
                </div>
                <div className="text-right text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                  <div>
                    by <span className="font-mono">{log.actorEmail}</span>
                  </div>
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

      {/* Revoke Confirmation Modal (Mandatory Reason) */}
      {revokeTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setRevokeTarget(null)}
        >
          <div
            className="bg-white dark:bg-[#0F1623] border border-red-200 dark:border-rose-500/40 rounded-xl shadow-xl max-w-md w-full p-5 space-y-3.5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Revoke Staff Access Immediately?
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  <strong>{revokeTarget.name}</strong> ({revokeTarget.email}) will immediately lose access on their active device and will be signed out.
                </p>
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Mandatory Revocation Reason (Logged in Audit Trail) *
              </label>
              <input
                type="text"
                value={revokeReason}
                onChange={(e) => setRevokeReason(e.target.value)}
                placeholder="e.g. Shift ended / staff left restaurant"
                className="w-full h-9 px-3 rounded-lg bg-white dark:bg-slate-950 border border-stone-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRevokeTarget(null)}
                className="h-8 px-3 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyEmail === revokeTarget.id || revokeReason.trim().length < 3}
                onClick={() => void handleConfirmRevoke()}
                className="h-8 px-3.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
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
