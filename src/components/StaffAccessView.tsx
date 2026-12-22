import React, {useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Crown,
  Edit3,
  History,
  KeyRound,
  Mail,
  PauseCircle,
  Plus,
  RefreshCw,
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
import {isPrimaryOwnerEmail, PRIMARY_OWNER_EMAIL} from '../firebase';
import {compareDateDesc, formatKarachiTime} from '../lib/format';
import {isValidStaffEmailFormat, normalizeAuthorizedEmailKey} from '../lib/orderStateMachine';
import {buildDefaultPermissionsForRoles, pickPrimaryRole, resolveEffectivePermissions, resolveEffectiveRoles} from '../lib/staffRoles';
import {
  StaffActionButton,
  StaffEmptyState,
  StaffFriendlyErrorBanner,
  StaffStatusIndicator,
  STAFF_UI_TOKENS,
  mapOrderStatusToTone,
} from './staff-ui/StaffDesignSystem';
import type {AuthorizedStaffEmail, PermissionAuditLog, StaffAccessStatus, StaffPermissionKey, StaffPermissions, StaffRoleOption} from '../types';

const GRANULAR_PERM_OPTIONS: {key: StaffPermissionKey; label: string}[] = [
  {key: 'readOrders', label: 'Read Orders'},
  {key: 'acceptOrders', label: 'Accept Orders'},
  {key: 'updateOrderStatus', label: 'Update Order Status'},
  {key: 'kitchenAccess', label: 'Kitchen Access'},
  {key: 'printReceipts', label: 'Print KOT / Bill'},
  {key: 'updateOrderInfo', label: 'Edit Order Info'},
  {key: 'managePos', label: 'POS & Billing'},
  {key: 'manageTables', label: 'Manage Tables'},
  {key: 'assignRiders', label: 'Assign Riders'},
  {key: 'confirmCod', label: 'Confirm COD'},
];

const ROLE_OPTIONS: {value: StaffRoleOption; label: string; shortLabel: string; desc: string}[] = [
  {
    value: 'counter',
    label: 'Counter / POS',
    shortLabel: 'Counter',
    desc: 'Order Board, local POS, KOT/bill printing, rider dispatch & COD handover',
  },
  {
    value: 'kitchen',
    label: 'Kitchen / KDS',
    shortLabel: 'Kitchen',
    desc: 'Kitchen Display, accept & prepare orders, mark Ready & print KOT slips',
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
    desc: 'Counter operations oversight, Daily Offers & Kitchen monitor (Admin Portal remains Owner-only)',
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
    desc: 'Operational billing records only (Admin Portal & system config remain Owner-only)',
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
    case 'kitchen':
      return 'bg-orange-50 text-orange-800 border-orange-200 dark:bg-orange-500/15 dark:text-orange-300 dark:border-orange-500/40';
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
  if (status === 'pending') {
    return 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/40';
  }
  if (status === 'suspended') {
    return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/40';
  }
  return 'bg-red-50 text-red-700 border-red-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/40';
}

interface PendingApprovalItem {
  key: string;
  email: string;
  name: string;
  defaultRole: StaffRoleOption;
  sourceType: 'waiter' | 'rider' | 'email';
  sourceUid?: string;
  notes?: string;
  createdAt?: string;
}

export const StaffAccessView: React.FC = () => {
  const {
    user,
    adminProfile,
    authorizedEmails,
    permissionAuditLogs,
    securityAlerts,
    waiters,
    riders,
    grantOrUpdateStaffEmail,
    setStaffEmailStatus,
    revokeStaffEmail,
    reviewSecurityAlert,
    approveStaffRequest,
    rejectStaffRequest,
    refreshOrdersNow,
    lastSyncError,
    pushToast,
  } = useAdminData();
  const [refreshingStaff, setRefreshingStaff] = useState(false);
  const [busyAlertId, setBusyAlertId] = useState<string | null>(null);
  const openSecurityAlerts = useMemo(
    () => securityAlerts.filter((a) => a.status === 'open'),
    [securityAlerts],
  );

  const formRef = useRef<HTMLFormElement | null>(null);
  const [editingEmailId, setEditingEmailId] = useState<string | null>(null);
  const [emailInput, setEmailInput] = useState('');
  const [nameInput, setNameInput] = useState('');
  const [selectedRoles, setSelectedRoles] = useState<StaffRoleOption[]>(['counter']);
  const [canManageOffersInput, setCanManageOffersInput] = useState(false);
  const [canReleaseTablesInput, setCanReleaseTablesInput] = useState(false);
  const [granularPerms, setGranularPerms] = useState<StaffPermissions>(() =>
    buildDefaultPermissionsForRoles(['counter']),
  );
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
  const [approvalRolesMap, setApprovalRolesMap] = useState<Record<string, StaffRoleOption>>({});
  const [busyRequestKey, setBusyRequestKey] = useState<string | null>(null);

  const activeOwnerEmail = useMemo(() => {
    const current = normalizeAuthorizedEmailKey(user?.email || adminProfile?.email || '');
    if (current && isPrimaryOwnerEmail(current)) return current;
    return PRIMARY_OWNER_EMAIL;
  }, [user?.email, adminProfile?.email]);

  const pendingRequests = useMemo<PendingApprovalItem[]>(() => {
    const map = new Map<string, PendingApprovalItem>();
    const activeSet = new Set(
      authorizedEmails
        .filter((e) => e.status === 'active' && e.active)
        .map((e) => normalizeAuthorizedEmailKey(e.email || e.id)),
    );

    for (const entry of authorizedEmails) {
      if (entry.status !== 'pending') continue;
      const emailKey = normalizeAuthorizedEmailKey(entry.email || entry.id);
      if (!emailKey) continue;
      const roles = resolveEffectiveRoles(entry).filter((r) => r !== 'owner');
      map.set(emailKey, {
        key: `email:${emailKey}`,
        email: emailKey,
        name: entry.name || emailKey.split('@')[0],
        defaultRole: roles[0] || 'counter',
        sourceType: 'email',
        sourceUid: entry.uid,
        notes: entry.notes,
        createdAt: entry.updatedAt || entry.createdAt,
      });
    }

    for (const w of waiters) {
      if (w.status !== 'pending') continue;
      const emailKey = normalizeAuthorizedEmailKey(w.email || '');
      if (!emailKey || activeSet.has(emailKey)) continue;
      if (!map.has(emailKey)) {
        map.set(emailKey, {
          key: `waiter:${w.id}`,
          email: emailKey,
          name: w.name || emailKey.split('@')[0],
          defaultRole: 'waiter',
          sourceType: 'waiter',
          sourceUid: w.uid || w.id,
          notes: w.phone ? `Phone: ${w.phone}` : 'Requested Waiter App access',
          createdAt: w.createdAt,
        });
      }
    }

    for (const r of riders) {
      if (r.status !== 'pending') continue;
      const emailKey = normalizeAuthorizedEmailKey(r.email || '');
      if (!emailKey || activeSet.has(emailKey)) continue;
      if (!map.has(emailKey)) {
        map.set(emailKey, {
          key: `rider:${r.id}`,
          email: emailKey,
          name: r.name || emailKey.split('@')[0],
          defaultRole: 'rider',
          sourceType: 'rider',
          sourceUid: r.uid || r.id,
          notes: r.phone ? `Phone: ${r.phone} · ${r.vehicleType || 'Bike'}` : 'Requested Rider App access',
          createdAt: r.createdAt,
        });
      }
    }

    return Array.from(map.values()).sort((a, b) => compareDateDesc(a.createdAt, b.createdAt));
  }, [authorizedEmails, waiters, riders]);

  const summary = useMemo(() => {
    let active = 0;
    let pending = pendingRequests.length;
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
      } else if (entry.status === 'suspended' || entry.status === 'revoked') {
        suspendedOrRevoked += 1;
      }
    }
    return {
      total: authorizedEmails.length,
      active,
      pending,
      counter,
      waiter,
      rider,
      multiRole,
      suspendedOrRevoked,
    };
  }, [authorizedEmails, pendingRequests.length]);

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
        const next = prev.filter((r) => r !== role);
        setGranularPerms(
          buildDefaultPermissionsForRoles(next, {
            canManageOffers: canManageOffersInput,
            canReleaseTables: canReleaseTablesInput,
          }),
        );
        return next;
      }
      const next = [...prev, role];
      setGranularPerms(
        buildDefaultPermissionsForRoles(next, {
          canManageOffers: canManageOffersInput,
          canReleaseTables: canReleaseTablesInput,
        }),
      );
      return next;
    });
  };

  const resetForm = () => {
    setEditingEmailId(null);
    setEmailInput('');
    setNameInput('');
    setSelectedRoles(['counter']);
    setCanManageOffersInput(false);
    setCanReleaseTablesInput(false);
    setGranularPerms(buildDefaultPermissionsForRoles(['counter']));
    setNotesInput('');
  };

  const startEditStaff = (entry: AuthorizedStaffEmail) => {
    const roles = resolveEffectiveRoles(entry).filter((r) => r !== 'owner');
    const safeRoles = roles.length > 0 ? roles : (['counter'] as StaffRoleOption[]);
    setEditingEmailId(entry.id);
    setEmailInput(entry.email);
    setNameInput(entry.name);
    setSelectedRoles(safeRoles);
    setCanManageOffersInput(Boolean(entry.canManageOffers));
    setCanReleaseTablesInput(Boolean(entry.canReleaseTables));
    setGranularPerms(
      entry.permissions
        ? {...buildDefaultPermissionsForRoles(safeRoles, {canManageOffers: entry.canManageOffers, canReleaseTables: entry.canReleaseTables}), ...entry.permissions}
        : resolveEffectivePermissions(entry, false),
    );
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
    if (selectedRoles.length === 0) {
      pushToast('warning', 'Select at least one role for this staff member.');
      return;
    }
    const derivedName = (() => {
      const explicit = nameInput.trim();
      if (explicit) return explicit.slice(0, 120);
      const local = normalized.split('@')[0] || 'Staff';
      const cleaned = local
        .replace(/[._-]+/g, ' ')
        .trim()
        .replace(/\b\w/g, (ch) => ch.toUpperCase());
      return (cleaned || 'Staff Member').slice(0, 120);
    })();
    const primaryRole = pickPrimaryRole(selectedRoles, selectedRoles[0]);
    setSaving(true);
    try {
      await grantOrUpdateStaffEmail({
        email: normalized,
        name: derivedName,
        role: primaryRole,
        roles: selectedRoles,
        canManageOffers: canManageOffersInput,
        canReleaseTables: canReleaseTablesInput,
        permissions: {
          ...granularPerms,
          manageOffers: canManageOffersInput,
          releaseTables: Boolean(canReleaseTablesInput || granularPerms.releaseTables),
          forceFreeTable: Boolean(canReleaseTablesInput || granularPerms.forceFreeTable),
        },
        notes: notesInput.trim() || undefined,
      });
      resetForm();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to save staff permissions.');
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (
    entry: AuthorizedStaffEmail,
    nextStatus: StaffAccessStatus,
  ) => {
    if (isPrimaryOwnerEmail(entry.email)) {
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
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to update staff status.');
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
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to revoke access.');
    } finally {
      setBusyEmail(null);
    }
  };

  const handleApproveRequest = async (req: PendingApprovalItem) => {
    const chosenRole = approvalRolesMap[req.key] || req.defaultRole;
    setBusyRequestKey(req.key);
    try {
      await approveStaffRequest({
        email: req.email,
        name: req.name,
        roles: [chosenRole],
        sourceUid: req.sourceUid,
        sourceType: req.sourceType,
        notes: req.notes || `Approved ${req.sourceType} access request`,
      });
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to approve staff request.');
    } finally {
      setBusyRequestKey(null);
    }
  };

  const handleRejectRequest = async (req: PendingApprovalItem) => {
    setBusyRequestKey(req.key);
    try {
      await rejectStaffRequest({
        email: req.email,
        name: req.name,
        reason: 'Request rejected by Admin',
        sourceUid: req.sourceUid,
        sourceType: req.sourceType,
      });
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to reject staff request.');
    } finally {
      setBusyRequestKey(null);
    }
  };

  const hasCounterLikeRole = selectedRoles.includes('counter') || selectedRoles.includes('cashier') || selectedRoles.includes('manager');

  return (
    <div className="space-y-4">
      {/* Super Admin / Owner Gmail Account Banner */}
      <div className="dark-banner bg-gradient-to-r from-slate-900 via-slate-900 to-amber-950/90 dark:from-[#0F1623] dark:via-[#141D2F] dark:to-amber-950/40 border border-amber-500/40 rounded-xl p-4 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-white">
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
              Exclusive Master Super Admin for Admin Portal, Firebase RBAC, Financial Reports &amp; System Config. Staff accounts never receive Admin Portal access.
            </p>
          </div>
        </div>
        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-400/35 text-emerald-200 text-xs font-medium shrink-0">
          <ShieldCheck className="w-4 h-4 shrink-0" />
          <span>Firebase Google Sign-In · Zero Passwords Stored</span>
        </div>
      </div>

      {/* Live Unauthorized Access Attempt Security Alerts (Reported Automatically from Staff Portals) */}
      {openSecurityAlerts.length > 0 && (
        <div
          role="alert"
          className="rounded-xl border border-rose-300 dark:border-rose-500/50 bg-rose-50 dark:bg-rose-950/35 p-4 space-y-3 shadow-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0" />
              <div>
                <h3 className="text-sm font-bold text-rose-900 dark:text-rose-100">
                  Unauthorized Portal Access Alerts ({openSecurityAlerts.length})
                </h3>
                <p className="text-[11px] text-rose-700 dark:text-rose-300">
                  Accounts that attempted to enter a staff portal without authorization. Repeated attempts (3+) are flagged Critical.
                </p>
              </div>
            </div>
          </div>
          <div className="divide-y divide-rose-200 dark:divide-rose-500/25 max-h-64 overflow-y-auto rounded-lg bg-white/90 dark:bg-slate-950/70 border border-rose-200 dark:border-rose-500/30">
            {openSecurityAlerts.map((alert) => (
              <div
                key={alert.id}
                className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`px-1.5 py-0.5 rounded font-bold uppercase text-[10px] ${
                        alert.severity === 'critical' || alert.attemptCount >= 3
                          ? 'bg-rose-600 text-white'
                          : 'bg-amber-200 text-amber-900 dark:bg-amber-500/25 dark:text-amber-200'
                      }`}
                    >
                      {alert.attemptCount >= 3 ? `CRITICAL · ${alert.attemptCount}x` : `${alert.attemptCount}x Attempt`}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold uppercase text-[10px]">
                      {alert.portal}
                    </span>
                    <span className="font-mono font-bold text-slate-900 dark:text-white break-all">
                      {alert.email}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 break-words">
                    {alert.reason}
                  </p>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                    Last attempt: {formatKarachiTime(alert.lastAttemptAt)}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={busyAlertId === alert.id}
                    onClick={async () => {
                      setBusyAlertId(alert.id);
                      try {
                        await reviewSecurityAlert(alert.id, 'reviewed');
                      } catch (err) {
                        pushToast('error', err instanceof Error ? err.message : 'Unable to update alert.');
                      } finally {
                        setBusyAlertId(null);
                      }
                    }}
                    className="h-8 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] cursor-pointer disabled:opacity-60"
                  >
                    Reviewed
                  </button>
                  <button
                    type="button"
                    disabled={busyAlertId === alert.id}
                    onClick={async () => {
                      setBusyAlertId(alert.id);
                      try {
                        await reviewSecurityAlert(alert.id, 'dismissed');
                      } catch (err) {
                        pushToast('error', err instanceof Error ? err.message : 'Unable to dismiss alert.');
                      } finally {
                        setBusyAlertId(null);
                      }
                    }}
                    className="h-8 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-[11px] cursor-pointer disabled:opacity-60"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Header & Summary KPI Row */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
        {[
          {label: 'Total Accounts', value: summary.total, tone: 'text-slate-900 dark:text-white'},
          {label: 'Active Access', value: summary.active, tone: 'text-emerald-600 dark:text-emerald-400'},
          {label: 'Pending Approval', value: summary.pending, tone: 'text-sky-600 dark:text-sky-400'},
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

      {/* Pending Staff Approval Requests */}
      {pendingRequests.length > 0 && (
        <div className="bg-white dark:bg-[#0F1623] border border-sky-300 dark:border-sky-500/40 rounded-xl p-4 shadow-xs space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-sky-600 dark:text-sky-400" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Pending Staff Approval Requests ({pendingRequests.length})
              </h3>
            </div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Approve with assigned role or reject request immediately
            </span>
          </div>
          <div className="divide-y divide-stone-200 dark:divide-slate-800">
            {pendingRequests.map((req) => {
              const selectedRole = approvalRolesMap[req.key] || req.defaultRole;
              const isReqBusy = busyRequestKey === req.key;
              return (
                <div
                  key={req.key}
                  className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-bold text-slate-900 dark:text-white">{req.name}</span>
                      <span className="px-2 py-0.5 rounded-md border text-[10px] font-bold uppercase bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/40">
                        pending · {req.sourceType}
                      </span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">{req.email}</div>
                    {req.notes && (
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{req.notes}</div>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    <select
                      value={selectedRole}
                      disabled={isReqBusy}
                      onChange={(e) =>
                        setApprovalRolesMap((prev) => ({
                          ...prev,
                          [req.key]: e.target.value as StaffRoleOption,
                        }))
                      }
                      aria-label={`Select role for ${req.email}`}
                      className="h-8 px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-stone-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-200"
                    >
                      {ROLE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={isReqBusy}
                      onClick={() => void handleApproveRequest(req)}
                      className="h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Approve</span>
                    </button>
                    <button
                      type="button"
                      disabled={isReqBusy}
                      onClick={() => void handleRejectRequest(req)}
                      className="h-8 px-3 rounded-lg bg-red-50 hover:bg-red-100 dark:bg-rose-500/15 border border-red-200 dark:border-rose-500/40 text-red-700 dark:text-rose-300 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <UserX className="w-3.5 h-3.5" />
                      <span>Reject</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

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
              Full Name (Optional)
            </label>
            <input
              type="text"
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              placeholder="Auto-filled from Gmail if blank"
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
              Staff receive Counter / Waiter / Rider access only — Admin Portal is Super Admin only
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
                  Allows Waiter or Staff accounts to force-release occupied tables (Counter, Cashier &amp; Manager have access by default).
                </div>
              </div>
            </div>
            <input
              type="checkbox"
              checked={canReleaseTablesInput}
              onChange={(e) => {
                const checked = e.target.checked;
                setCanReleaseTablesInput(checked);
                setGranularPerms((prev) => ({
                  ...prev,
                  releaseTables: checked || prev.releaseTables,
                  forceFreeTable: checked || prev.forceFreeTable,
                }));
              }}
              className="w-4 h-4 accent-amber-600 dark:accent-amber-500 shrink-0 cursor-pointer"
            />
          </label>
        </div>

        {/* Dynamic Granular Permissions (Enforced Server-Side by Firestore Rules) */}
        <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-stone-50/70 dark:bg-slate-950/50 p-3 space-y-2">
          <div className="text-[11px] font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
            Granular Permissions (No Rule Redeploy Required)
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {GRANULAR_PERM_OPTIONS.map((perm) => (
              <label
                key={perm.key}
                className="flex items-center gap-2 text-[11px] font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={granularPerms[perm.key] === true}
                  onChange={(e) =>
                    setGranularPerms((prev) => ({...prev, [perm.key]: e.target.checked}))
                  }
                  className="w-3.5 h-3.5 accent-amber-600 dark:accent-amber-500 shrink-0 cursor-pointer"
                />
                <span>{perm.label}</span>
              </label>
            ))}
          </div>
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
      {lastSyncError && (
        <StaffFriendlyErrorBanner
          title="Staff directory sync notice"
          error={lastSyncError}
          onRetry={async () => {
            setRefreshingStaff(true);
            try {
              await refreshOrdersNow();
            } finally {
              setRefreshingStaff(false);
            }
          }}
          retryLabel={refreshingStaff ? 'Refreshing...' : 'Retry'}
        />
      )}

      <div className={`${STAFF_UI_TOKENS.card} overflow-hidden`}>
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row gap-2.5 justify-between sm:items-center">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search Gmail, staff name, role, or notes..."
              className={`${STAFF_UI_TOKENS.input} ps-9`}
            />
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value as 'all' | StaffRoleOption)}
              aria-label="Filter staff by role"
              className={STAFF_UI_TOKENS.select}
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
              aria-label="Filter staff by status"
              className={STAFF_UI_TOKENS.select}
            >
              <option value="all">All Statuses</option>
              <option value="pending">Pending Approval</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
              <option value="revoked">Revoked</option>
            </select>
            <StaffActionButton
              variant="secondary"
              size="sm"
              disabled={refreshingStaff}
              onClick={async () => {
                setRefreshingStaff(true);
                try {
                  await refreshOrdersNow();
                } finally {
                  setRefreshingStaff(false);
                }
              }}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshingStaff ? 'animate-spin' : ''}`} />
              <span>{refreshingStaff ? 'Syncing...' : 'Refresh'}</span>
            </StaffActionButton>
          </div>
        </div>

        {filteredEmails.length === 0 ? (
          <StaffEmptyState
            icon={<KeyRound className="w-5 h-5" />}
            title="No authorized staff emails found matching your filters"
            description="Add a Counter, Waiter, Rider, Kitchen, or Manager Gmail address above, or reset your active search and role filters."
            action={
              search || roleFilter !== 'all' || statusFilter !== 'all' ? (
                <StaffActionButton
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setSearch('');
                    setRoleFilter('all');
                    setStatusFilter('all');
                  }}
                >
                  Clear Filters
                </StaffActionButton>
              ) : undefined
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70">
                  <th className="py-3 px-4">Staff &amp; Gmail</th>
                  <th className="py-3 px-4">Assigned Roles &amp; Permissions</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Last Login / Activity</th>
                  <th className="py-3 px-4">Granted By</th>
                  <th className="py-3 px-4 text-right">Quick Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-200 dark:divide-slate-800">
                {filteredEmails.map((entry) => {
                  const isPrimaryOwner = isPrimaryOwnerEmail(entry.email);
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
                      <td className="py-3 px-4 whitespace-nowrap">
                        <StaffStatusIndicator
                          label={entry.status}
                          tone={mapOrderStatusToTone(entry.status)}
                        />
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
              <option value="approve">Approvals</option>
              <option value="reject">Rejections</option>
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
                      {String(log.action || 'update').replace(/_/g, ' ')}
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
