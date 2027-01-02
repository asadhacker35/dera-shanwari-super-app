import React, {useMemo, useState} from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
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
  Trash2,
  UserCheck,
  UserPlus,
  UserX,
  Users,
  UtensilsCrossed,
} from 'lucide-react';
import {useAdminData} from '../context/AdminDataContext';
import {isPrimaryOwnerEmail, PRIMARY_OWNER_EMAIL} from '../firebase';
import {
  deleteAllNonOwnerAccountsInFirestore,
  deleteStaffAccountCompletely,
} from '../lib/adminResetActions';
import {filterNonOwnerAccountIds, LOCKED_OWNER_EMAIL} from '../lib/adminResetHelpers';
import {compareDateDesc, formatKarachiTime} from '../lib/format';
import {isValidStaffEmailFormat, normalizeAuthorizedEmailKey} from '../lib/orderStateMachine';
import {
  buildDefaultPermissionsForRoles,
  pickPrimaryRole,
  resolveEffectivePermissions,
  resolveEffectiveRoles,
} from '../lib/staffRoles';
import {
  StaffActionButton,
  StaffEmptyState,
  StaffFriendlyErrorBanner,
  StaffStatusIndicator,
  STAFF_UI_TOKENS,
  mapOrderStatusToTone,
} from './staff-ui/StaffDesignSystem';
import {StaffPasswordAccountsPanel} from './StaffPasswordAccountsPanel';
import type {
  AuthorizedStaffEmail,
  PermissionAuditLog,
  StaffAccessStatus,
  StaffPermissionKey,
  StaffPermissions,
  StaffRoleOption,
} from '../types';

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
  {value: 'counter', label: 'Counter / POS', shortLabel: 'Counter', desc: 'Orders, POS, printing, dispatch & COD'},
  {value: 'kitchen', label: 'Kitchen / KDS', shortLabel: 'Kitchen', desc: 'Kitchen display, mark Ready & KOT'},
  {value: 'waiter', label: 'Waiter', shortLabel: 'Waiter', desc: 'Dine-in table ordering & add-ons'},
  {value: 'rider', label: 'Rider', shortLabel: 'Rider', desc: 'Delivery assignments & GPS tracking'},
  {value: 'manager', label: 'Manager', shortLabel: 'Manager', desc: 'Counter oversight & Daily Offers'},
  {value: 'cashier', label: 'Cashier', shortLabel: 'Cashier', desc: 'Counter billing & cash drawer'},
  {value: 'accountant', label: 'Accountant', shortLabel: 'Accountant', desc: 'Operational billing records only'},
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
    default:
      return 'bg-stone-100 text-slate-700 border-stone-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
  }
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

type AccessSubScreen = 'home' | 'passwords' | 'pending' | 'directory' | 'grant' | 'audit' | 'alerts';

export const StaffAccessView: React.FC = () => {
  const {
    user,
    adminProfile,
    isOwner,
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

  const [subScreen, setSubScreen] = useState<AccessSubScreen>('home');
  const [refreshingStaff, setRefreshingStaff] = useState(false);
  const [busyAlertId, setBusyAlertId] = useState<string | null>(null);
  const openSecurityAlerts = useMemo(
    () => securityAlerts.filter((a) => a.status === 'open'),
    [securityAlerts],
  );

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
  const [expandedEmailId, setExpandedEmailId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AuthorizedStaffEmail | null>(null);
  const [showResetAllModal, setShowResetAllModal] = useState(false);
  const [resettingAll, setResettingAll] = useState(false);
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
      if (emailKey && activeSet.has(emailKey)) continue;
      const mapKey = emailKey || `phone_rider:${r.id}`;
      if (!map.has(mapKey)) {
        map.set(mapKey, {
          key: `rider:${r.id}`,
          email: emailKey,
          name: r.name || (emailKey ? emailKey.split('@')[0] : r.phone || 'Rider'),
          defaultRole: 'rider',
          sourceType: 'rider',
          sourceUid: r.uid || r.id,
          notes: [
            r.phone ? `Phone: ${r.phone}` : '',
            r.vehicleType || 'Bike',
            r.plateNumber ? `Plate: ${r.plateNumber}` : '',
            !emailKey ? 'Phone-only login' : '',
          ]
            .filter(Boolean)
            .join(' · '),
          createdAt: r.createdAt,
        });
      }
    }

    return Array.from(map.values()).sort((a, b) => compareDateDesc(a.createdAt, b.createdAt));
  }, [authorizedEmails, waiters, riders]);

  const summary = useMemo(() => {
    let active = 0;
    let suspendedOrRevoked = 0;
    for (const entry of authorizedEmails) {
      if (entry.status === 'active' && entry.active) {
        active += 1;
      } else if (entry.status === 'suspended' || entry.status === 'revoked') {
        suspendedOrRevoked += 1;
      }
    }
    return {
      total: authorizedEmails.length,
      active,
      pending: pendingRequests.length,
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
        log.action.toLowerCase().includes(q)
      );
    });
  }, [permissionAuditLogs, auditSearch, auditActionFilter]);

  const toggleRoleOption = (role: StaffRoleOption) => {
    setSelectedRoles((prev) => {
      if (prev.includes(role)) {
        if (prev.length === 1) return prev;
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
        ? {
            ...buildDefaultPermissionsForRoles(safeRoles, {
              canManageOffers: entry.canManageOffers,
              canReleaseTables: entry.canReleaseTables,
            }),
            ...entry.permissions,
          }
        : resolveEffectivePermissions(entry, false),
    );
    setNotesInput(entry.notes || '');
    setSubScreen('grant');
  };

  const handleGrantSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const normalized = normalizeAuthorizedEmailKey(emailInput);
    if (!isValidStaffEmailFormat(normalized)) {
      pushToast('warning', 'Please enter a valid Gmail or Google account email address.');
      return;
    }
    if (selectedRoles.length === 0) {
      pushToast('warning', 'Select at least one role.');
      return;
    }
    const derivedName = (() => {
      const explicit = nameInput.trim();
      if (explicit) return explicit.slice(0, 120);
      const local = normalized.split('@')[0] || 'Staff';
      return (local.replace(/[._-]+/g, ' ').trim().replace(/\b\w/g, (ch) => ch.toUpperCase()) || 'Staff Member').slice(
        0,
        120,
      );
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
      setSubScreen('directory');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to save staff permissions.');
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (entry: AuthorizedStaffEmail, nextStatus: StaffAccessStatus) => {
    if (isPrimaryOwnerEmail(entry.email)) return;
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
    if (!revokeTarget || revokeReason.trim().length < 3) return;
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

  const handleConfirmDeleteAccount = async () => {
    if (!deleteTarget || isPrimaryOwnerEmail(deleteTarget.email)) return;
    setBusyEmail(deleteTarget.id);
    try {
      await deleteStaffAccountCompletely({
        docId: deleteTarget.id,
        email: deleteTarget.email,
        waiters,
        riders,
      });
      pushToast(
        'success',
        `Deleted ${deleteTarget.name} (${deleteTarget.email}). Next login will require Admin approval.`,
      );
      setDeleteTarget(null);
      if (expandedEmailId === deleteTarget.id) setExpandedEmailId(null);
      await refreshOrdersNow().catch(() => {});
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to delete account.');
    } finally {
      setBusyEmail(null);
    }
  };

  const handleConfirmResetAllNonOwner = async () => {
    setResettingAll(true);
    try {
      const res = await deleteAllNonOwnerAccountsInFirestore();
      pushToast(
        'success',
        `Deleted ${res.deletedCount} non-owner account record(s). Protected owner ${LOCKED_OWNER_EMAIL} kept safe.`,
      );
      setShowResetAllModal(false);
      setExpandedEmailId(null);
      await refreshOrdersNow().catch(() => {});
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to reset non-owner accounts.');
    } finally {
      setResettingAll(false);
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

  const subTitles: Record<Exclude<AccessSubScreen, 'home'>, string> = {
    passwords: 'Custom Gmail + Password Logins',
    pending: `Pending Approval (${pendingRequests.length})`,
    directory: `Staff Directory (${authorizedEmails.length})`,
    grant: editingEmailId ? `Edit Roles (${emailInput})` : 'Grant Staff Gmail Access',
    audit: 'Permission Audit Log',
    alerts: `Security Alerts (${openSecurityAlerts.length})`,
  };

  return (
    <div className="space-y-4">
      {subScreen !== 'home' && (
        <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl p-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => {
                if (subScreen === 'grant' && editingEmailId) resetForm();
                setSubScreen('home');
              }}
              className="h-9 px-3 rounded-lg bg-[var(--ds-surface-2)] hover:bg-[var(--ds-border)] text-[var(--ds-text)] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Access</span>
            </button>
            <h2 className="text-sm font-bold text-[var(--ds-text)] truncate">{subTitles[subScreen]}</h2>
          </div>
        </div>
      )}

      {/* HOME HUB */}
      {subScreen === 'home' && (
        <>
          <div className="dark-banner bg-gradient-to-r from-slate-900 via-slate-900 to-amber-950/90 border border-amber-500/40 rounded-2xl p-4 shadow-sm flex items-center justify-between gap-3 text-white">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-400/50 text-amber-300 flex items-center justify-center shrink-0">
                <Crown className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <span className="px-2 py-0.5 rounded bg-amber-500 text-slate-950 text-[10px] font-extrabold uppercase">
                  Super Admin / Owner
                </span>
                <div className="font-mono text-xs sm:text-sm font-bold text-white truncate mt-0.5">
                  {activeOwnerEmail}
                </div>
              </div>
            </div>
            <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="bg-white dark:bg-[#0F1623] border border-stone-200 dark:border-slate-800 rounded-xl p-3 shadow-xs">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Active Access</div>
              <div className="text-xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5">
                {summary.active}
              </div>
            </div>
            <div className="bg-white dark:bg-[#0F1623] border border-stone-200 dark:border-slate-800 rounded-xl p-3 shadow-xs">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Pending</div>
              <div className={`text-xl font-bold tabular-nums mt-0.5 ${summary.pending > 0 ? 'text-sky-600 dark:text-sky-400' : 'text-slate-900 dark:text-white'}`}>
                {summary.pending}
              </div>
            </div>
            <div className="bg-white dark:bg-[#0F1623] border border-stone-200 dark:border-slate-800 rounded-xl p-3 shadow-xs">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Total Accounts</div>
              <div className="text-xl font-bold tabular-nums text-slate-900 dark:text-white mt-0.5">
                {summary.total}
              </div>
            </div>
            <div className="bg-white dark:bg-[#0F1623] border border-stone-200 dark:border-slate-800 rounded-xl p-3 shadow-xs">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Suspended / Revoked</div>
              <div className="text-xl font-bold tabular-nums text-red-600 dark:text-rose-400 mt-0.5">
                {summary.suspendedOrRevoked}
              </div>
            </div>
          </div>

          {openSecurityAlerts.length > 0 && (
            <button
              type="button"
              onClick={() => setSubScreen('alerts')}
              className="w-full rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-500/50 px-4 py-3 flex items-center justify-between gap-3 text-left cursor-pointer"
            >
              <div className="flex items-center gap-2.5 text-rose-800 dark:text-rose-200 min-w-0">
                <AlertTriangle className="w-5 h-5 shrink-0" />
                <div className="min-w-0">
                  <div className="text-sm font-bold truncate">
                    Security Alerts ({openSecurityAlerts.length})
                  </div>
                  <div className="text-xs opacity-90 truncate">Unauthorized sign-in attempts detected</div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-rose-600 shrink-0" />
            </button>
          )}

          <div className="bg-white dark:bg-[#0F1623] border border-stone-200 dark:border-slate-800 rounded-2xl divide-y divide-stone-200 dark:divide-slate-800 overflow-hidden shadow-xs">
            {[
              {
                id: 'passwords' as const,
                label: 'Custom Gmail + Password Logins',
                sub: 'Create login & password for Counter, Waiter, Kitchen & Rider (multi-device)',
                icon: <KeyRound className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />,
                bg: 'bg-emerald-50 dark:bg-emerald-500/15',
              },
              {
                id: 'pending' as const,
                label: `Pending Approval Requests (${pendingRequests.length})`,
                sub: pendingRequests.length > 0 ? 'Approve or reject waiting staff & riders' : 'All requests handled',
                icon: <KeyRound className="w-4 h-4 text-sky-600 dark:text-sky-400" />,
                bg: 'bg-sky-50 dark:bg-sky-500/15',
              },
              {
                id: 'directory' as const,
                label: `Authorized Staff Directory (${authorizedEmails.length})`,
                sub: 'Search, edit roles, suspend or revoke Gmail access',
                icon: <Users className="w-4 h-4 text-blue-600 dark:text-blue-400" />,
                bg: 'bg-blue-50 dark:bg-blue-500/15',
              },
              {
                id: 'grant' as const,
                label: 'Grant New Staff Gmail Access',
                sub: 'Assign Counter, Kitchen, Waiter, Rider or Manager roles',
                icon: <UserPlus className="w-4 h-4 text-amber-600 dark:text-amber-400" />,
                bg: 'bg-amber-50 dark:bg-amber-500/15',
                onOpen: () => {
                  resetForm();
                  setSubScreen('grant');
                },
              },
              {
                id: 'audit' as const,
                label: `Permission Audit Log (${permissionAuditLogs.length})`,
                sub: 'Immutable record of grants, approvals & revocations',
                icon: <History className="w-4 h-4 text-purple-600 dark:text-purple-400" />,
                bg: 'bg-purple-50 dark:bg-purple-500/15',
              },
            ].map((row) => (
              <button
                key={row.id}
                type="button"
                onClick={row.onOpen ?? (() => setSubScreen(row.id))}
                className="w-full px-4 py-3.5 hover:bg-stone-50 dark:hover:bg-slate-800/70 flex items-center justify-between gap-3 text-left cursor-pointer transition"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${row.bg}`}>
                    {row.icon}
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-slate-900 dark:text-white truncate">{row.label}</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate">{row.sub}</div>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
              </button>
            ))}
          </div>
        </>
      )}

      {/* SUB-SCREEN: CUSTOM GMAIL + PASSWORD ACCOUNTS */}
      {subScreen === 'passwords' && (
        <StaffPasswordAccountsPanel
          onToast={pushToast}
          onOpenDirectoryTab={() => setSubScreen('directory')}
        />
      )}

      {/* SUB-SCREEN: SECURITY ALERTS */}
      {subScreen === 'alerts' && (
        <div className="bg-white dark:bg-[#0F1623] border border-rose-200 dark:border-rose-500/40 rounded-2xl p-4 space-y-2.5 overflow-hidden">
          <div className="flex items-center justify-between gap-2 pb-1 border-b border-rose-100 dark:border-rose-500/20">
            <h3 className="text-sm font-bold text-rose-800 dark:text-rose-200">
              Unauthorized Portal Access Alerts
            </h3>
            <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-300 whitespace-nowrap">
              {openSecurityAlerts.length} open
            </span>
          </div>
          {openSecurityAlerts.length === 0 ? (
            <p className="text-xs text-slate-500 py-8 text-center">No open security alerts.</p>
          ) : (
            openSecurityAlerts.map((alert) => {
              const fallbackRole: StaffRoleOption =
                alert.portal === 'waiter'
                  ? 'waiter'
                  : alert.portal === 'rider'
                    ? 'rider'
                    : alert.portal === 'kitchen'
                      ? 'kitchen'
                      : 'counter';
              const alertRoleKey = `alert:${alert.id}`;
              const chosenRole = approvalRolesMap[alertRoleKey] || fallbackRole;
              const isBusy = busyAlertId === alert.id;
              return (
                <div
                  key={alert.id}
                  className="rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50/50 dark:bg-rose-950/30 p-3 flex flex-col gap-2.5 text-xs min-w-0 overflow-hidden"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white font-bold uppercase text-[10px] whitespace-nowrap">
                        {alert.attemptCount >= 3 ? `CRITICAL · ${alert.attemptCount}x` : `${alert.attemptCount}x`} · {alert.portal}
                      </span>
                      <span className="font-mono font-bold text-slate-900 dark:text-white break-all">{alert.email}</span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 break-words">{alert.reason}</p>
                    {alert.lastAttemptAt && (
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">
                        Last try: {formatKarachiTime(alert.lastAttemptAt)}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-rose-200/60 dark:border-rose-500/20">
                    {alert.portal !== 'admin' && isValidStaffEmailFormat(alert.email || '') && !isPrimaryOwnerEmail(alert.email || '') && (
                      <>
                        <select
                          aria-label={`Select role for ${alert.email}`}
                          value={chosenRole}
                          disabled={isBusy}
                          onChange={(e) =>
                            setApprovalRolesMap((prev) => ({
                              ...prev,
                              [alertRoleKey]: e.target.value as StaffRoleOption,
                            }))
                          }
                          className="h-8 px-2 rounded-lg bg-white dark:bg-slate-950 border border-stone-300 dark:border-slate-700 text-[11px] text-slate-900 dark:text-slate-200"
                        >
                          {ROLE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.shortLabel}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={async () => {
                            setBusyAlertId(alert.id);
                            try {
                              await grantOrUpdateStaffEmail({
                                email: alert.email,
                                name: alert.displayName || alert.email.split('@')[0],
                                role: chosenRole,
                                roles: [chosenRole],
                                canManageOffers: chosenRole === 'manager',
                                canReleaseTables: chosenRole === 'manager' || chosenRole === 'counter' || chosenRole === 'cashier',
                                notes: `Approved from Security Alert (${alert.portal} portal attempt).`,
                              });
                              await reviewSecurityAlert(alert.id, 'reviewed');
                              pushToast('success', `Approved ${alert.email} as ${chosenRole.toUpperCase()}.`);
                            } catch (err) {
                              pushToast('error', err instanceof Error ? err.message : 'Failed to approve access.');
                            } finally {
                              setBusyAlertId(null);
                            }
                          }}
                          className="h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] inline-flex items-center gap-1 whitespace-nowrap cursor-pointer disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span>Approve</span>
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={async () => {
                        setBusyAlertId(alert.id);
                        try {
                          await reviewSecurityAlert(alert.id, 'dismissed');
                          pushToast('info', `Rejected attempt from ${alert.email}.`);
                        } finally {
                          setBusyAlertId(null);
                        }
                      }}
                      className="h-8 px-3 rounded-lg bg-red-50 dark:bg-rose-500/20 border border-red-200 dark:border-rose-500/40 text-red-700 dark:text-rose-200 font-bold text-[11px] inline-flex items-center gap-1 whitespace-nowrap cursor-pointer disabled:opacity-50"
                    >
                      <UserX className="w-3.5 h-3.5 shrink-0" />
                      <span>Reject</span>
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* SUB-SCREEN: PENDING REQUESTS */}
      {subScreen === 'pending' && (
        <div className="bg-white dark:bg-[#0F1623] border border-stone-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs space-y-3">
          {pendingRequests.length === 0 ? (
            <div className="py-10 text-center space-y-1.5">
              <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto" />
              <div className="text-sm font-bold text-slate-900 dark:text-white">All requests handled</div>
            </div>
          ) : (
            <div className="divide-y divide-stone-200 dark:divide-slate-800">
              {pendingRequests.map((req) => {
                const selectedRole = approvalRolesMap[req.key] || req.defaultRole;
                const isReqBusy = busyRequestKey === req.key;
                return (
                  <div
                    key={req.key}
                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-bold text-slate-900 dark:text-white">{req.name}</span>
                        <span className="px-2 py-0.5 rounded-md border text-[10px] font-bold uppercase bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-500/15 dark:text-sky-300">
                          pending · {req.sourceType}
                        </span>
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {req.email || 'Phone-only Rider'}
                      </div>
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
                        className="h-8 px-3 rounded-lg bg-red-50 dark:bg-rose-500/15 border border-red-200 dark:border-rose-500/40 text-red-700 dark:text-rose-300 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <UserX className="w-3.5 h-3.5" />
                        <span>Reject</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SUB-SCREEN: GRANT / EDIT FORM */}
      {subScreen === 'grant' && (
        <form
          onSubmit={handleGrantSubmit}
          className="bg-white dark:bg-[#0F1623] border border-stone-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xs space-y-4"
        >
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
                placeholder="Auto-filled from Gmail"
                className="w-full h-9 px-3 rounded-lg bg-white dark:bg-slate-950 border border-stone-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
              />
            </div>
            <div className="md:col-span-3">
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Shift / Note
              </label>
              <input
                type="text"
                value={notesInput}
                onChange={(e) => setNotesInput(e.target.value)}
                placeholder="Evening shift"
                className="w-full h-9 px-3 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-200"
              />
            </div>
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
                      : 'bg-stone-50/60 dark:bg-slate-950/60 border-stone-200 dark:border-slate-800'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleRoleOption(opt.value)}
                    className="mt-0.5 w-4 h-4 accent-amber-600 shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 dark:text-white">{opt.label}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">{opt.desc}</div>
                  </div>
                </label>
              );
            })}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <label className="flex items-center justify-between gap-2 p-3 rounded-xl border border-stone-200 dark:border-slate-800 bg-stone-50/70 dark:bg-slate-950/60 text-xs cursor-pointer">
              <span className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
                <Tag className="w-4 h-4 text-amber-600" />
                Can Manage Daily Offers
              </span>
              <input
                type="checkbox"
                checked={canManageOffersInput}
                onChange={(e) => setCanManageOffersInput(e.target.checked)}
                className="w-4 h-4 accent-amber-600"
              />
            </label>
            <label className="flex items-center justify-between gap-2 p-3 rounded-xl border border-stone-200 dark:border-slate-800 bg-stone-50/70 dark:bg-slate-950/60 text-xs cursor-pointer">
              <span className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
                <UtensilsCrossed className="w-4 h-4 text-amber-600" />
                Can Release Tables
              </span>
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
                className="w-4 h-4 accent-amber-600"
              />
            </label>
          </div>

          <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-stone-50/70 dark:bg-slate-950/50 p-3 space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
              Granular Permissions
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
                    onChange={(e) => setGranularPerms((prev) => ({...prev, [perm.key]: e.target.checked}))}
                    className="w-3.5 h-3.5 accent-amber-600"
                  />
                  <span>{perm.label}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2">
            {editingEmailId && (
              <button
                type="button"
                onClick={() => {
                  resetForm();
                  setSubScreen('directory');
                }}
                className="h-9 px-3.5 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
            )}
            <button
              type="submit"
              disabled={saving}
              className="h-9 px-4 rounded-lg bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {editingEmailId ? <UserCheck className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
              <span>{saving ? 'Saving...' : editingEmailId ? 'Save Roles' : 'Authorize Staff Gmail'}</span>
            </button>
          </div>
        </form>
      )}

      {/* SUB-SCREEN: AUTHORIZED DIRECTORY (Clean Name + Gmail Accordion — Zero Horizontal Scroll!) */}
      {subScreen === 'directory' && (
        <div className="space-y-3">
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
            <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row gap-2 justify-between sm:items-center">
              <div className="relative flex-1 max-w-md">
                <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search Gmail or name..."
                  className={`${STAFF_UI_TOKENS.input} ps-9`}
                />
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <select
                  value={roleFilter}
                  onChange={(e) => setRoleFilter(e.target.value as 'all' | StaffRoleOption)}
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
                  className={STAFF_UI_TOKENS.select}
                >
                  <option value="all">All Statuses</option>
                  <option value="active">Active</option>
                  <option value="pending">Pending</option>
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
                </StaffActionButton>
              </div>
            </div>

            {filteredEmails.length === 0 ? (
              <StaffEmptyState
                icon={<KeyRound className="w-5 h-5" />}
                title="No staff accounts match"
                description="Grant a Gmail address or clear your active filters."
              />
            ) : (
              <div className="divide-y divide-stone-200 dark:divide-slate-800">
                {filteredEmails.map((entry) => {
                  const isPrimaryOwner = isPrimaryOwnerEmail(entry.email);
                  const displayName =
                    isPrimaryOwner && (!entry.name || /^asad(\b|\s)/i.test(entry.name.trim()))
                      ? 'Nasir'
                      : entry.name || entry.email.split('@')[0];
                  const isBusy = busyEmail === entry.id;
                  const roles = resolveEffectiveRoles(entry);
                  const isExpanded = expandedEmailId === entry.id;
                  return (
                    <div key={entry.id} className="bg-white dark:bg-[#0F1623]">
                      {/* Closed Row: ONLY Name + Gmail + Crown/Chevron */}
                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        onClick={() => setExpandedEmailId(isExpanded ? null : entry.id)}
                        className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-stone-50 dark:hover:bg-slate-800/50 cursor-pointer transition"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5 min-w-0">
                            <span className="truncate">{displayName}</span>
                            {isPrimaryOwner && <Crown className="w-3.5 h-3.5 text-amber-500 shrink-0" />}
                          </div>
                          <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 break-all mt-0.5">
                            {entry.email}
                          </div>
                        </div>
                        <ChevronDown
                          className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-150 ${
                            isExpanded ? 'rotate-180 text-amber-500' : ''
                          }`}
                        />
                      </button>

                      {/* Expanded Details & Action Buttons */}
                      {isExpanded && (
                        <div className="px-4 pb-4 pt-2 border-t border-stone-100 dark:border-slate-800/80 bg-stone-50/70 dark:bg-slate-950/60 space-y-3 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Status:</span>
                              <StaffStatusIndicator
                                label={entry.status}
                                tone={mapOrderStatusToTone(entry.status)}
                              />
                            </div>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                              Last login: {entry.lastLoginAt ? formatKarachiTime(entry.lastLoginAt) : 'Never'}
                            </span>
                          </div>

                          <div className="space-y-1">
                            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                              Assigned Roles:
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {roles.map((r) => (
                                <span
                                  key={r}
                                  className={`px-2 py-0.5 rounded-md border text-[10px] font-bold uppercase ${roleBadgeClass(r)}`}
                                >
                                  {r}
                                </span>
                              ))}
                              {entry.canManageOffers && (
                                <span className="px-2 py-0.5 rounded-md border text-[10px] font-bold bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-500/40">
                                  Offers
                                </span>
                              )}
                              {entry.canReleaseTables && (
                                <span className="px-2 py-0.5 rounded-md border text-[10px] font-bold bg-sky-50 dark:bg-sky-500/15 text-sky-800 dark:text-sky-300 border-sky-200 dark:border-sky-500/40">
                                  Release Tables
                                </span>
                              )}
                            </div>
                          </div>

                          {entry.notes && (
                            <div className="text-[11px] text-slate-600 dark:text-slate-300 break-words">
                              <strong>Notes:</strong> {entry.notes}
                            </div>
                          )}

                          {isPrimaryOwner ? (
                            <div className="space-y-2">
                              <div className="rounded-lg bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/40 px-3 py-2 text-[11px] font-bold text-amber-800 dark:text-amber-200 flex items-center gap-1.5">
                                <Crown className="w-3.5 h-3.5 shrink-0" />
                                <span>Protected Master Super Admin — Cannot be suspended or deleted</span>
                              </div>
                              {isOwner && displayName !== 'Nasir' && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={async () => {
                                    setBusyEmail(entry.id);
                                    try {
                                      await grantOrUpdateStaffEmail({
                                        email: entry.email,
                                        name: 'Nasir',
                                        role: 'owner',
                                        roles: ['owner'],
                                        notes: entry.notes,
                                      });
                                      pushToast('success', 'Owner name updated to Nasir.');
                                    } finally {
                                      setBusyEmail(null);
                                    }
                                  }}
                                  className="h-9 px-3 rounded-lg bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                  Set Owner Name to Nasir
                                </button>
                              )}
                            </div>
                          ) : (
                            <div className="flex flex-wrap gap-2 pt-1">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => startEditStaff(entry)}
                                className="h-9 px-3 rounded-lg bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                Edit Roles
                              </button>
                              {entry.status !== 'active' ? (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleStatusChange(entry, 'active')}
                                  className="h-9 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  Approve / Renew
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleStatusChange(entry, 'suspended')}
                                  className="h-9 px-3 rounded-lg bg-amber-50 dark:bg-amber-500/15 border border-amber-300 dark:border-amber-500/40 text-amber-800 dark:text-amber-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                                >
                                  <PauseCircle className="w-3.5 h-3.5" />
                                  Suspend
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setDeleteTarget(entry)}
                                className="h-9 px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                Delete Account
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {filterNonOwnerAccountIds(authorizedEmails).length > 0 && (
            <button
              type="button"
              onClick={() => setShowResetAllModal(true)}
              className="w-full h-11 rounded-xl border border-red-300 dark:border-rose-500/40 bg-red-50/70 dark:bg-rose-950/30 hover:bg-red-100 dark:hover:bg-rose-950/50 text-red-700 dark:text-rose-300 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
              <span>Reset / Delete All Non-Owner Accounts ({filterNonOwnerAccountIds(authorizedEmails).length})</span>
            </button>
          )}
        </div>
      )}

      {/* SUB-SCREEN: AUDIT LOG */}
      {subScreen === 'audit' && (
        <div className="bg-white dark:bg-[#0F1623] border border-stone-200 dark:border-slate-800 rounded-2xl shadow-xs overflow-hidden">
          <div className="p-3.5 border-b border-stone-200 dark:border-slate-800 flex flex-wrap gap-2 items-center justify-between">
            <input
              type="text"
              value={auditSearch}
              onChange={(e) => setAuditSearch(e.target.value)}
              placeholder="Search email, actor, reason..."
              className="h-8 px-3 rounded-lg bg-white dark:bg-slate-950 border border-stone-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white flex-1 min-w-[180px]"
            />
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
              <option value="suspend">Suspensions</option>
              <option value="revoke">Revocations</option>
            </select>
          </div>
          {filteredAuditLogs.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">No audit events match your filter.</div>
          ) : (
            <div className="divide-y divide-stone-200 dark:divide-slate-800 max-h-[65vh] overflow-y-auto">
              {filteredAuditLogs.slice(0, 100).map((log) => (
                <div key={log.id} className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="px-1.5 py-0.5 rounded font-bold uppercase text-[10px] bg-stone-100 text-slate-800 dark:bg-slate-800 dark:text-slate-200">
                        {String(log.action || 'update').replace(/_/g, ' ')}
                      </span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-white break-all">{log.targetEmail}</span>
                    </div>
                    {log.reason && <div className="text-[11px] text-slate-500 dark:text-slate-400 break-words">{log.reason}</div>}
                  </div>
                  <div className="text-right text-[11px] text-slate-500 shrink-0 inline-flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    <span>{formatKarachiTime(log.createdAt)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Revoke Modal */}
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
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Revoke Staff Access?</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  <strong>{revokeTarget.name}</strong> ({revokeTarget.email}) will immediately lose access.
                </p>
              </div>
            </div>
            <input
              type="text"
              value={revokeReason}
              onChange={(e) => setRevokeReason(e.target.value)}
              placeholder="Revocation reason *"
              className="w-full h-9 px-3 rounded-lg bg-white dark:bg-slate-950 border border-stone-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRevokeTarget(null)}
                className="h-8 px-3 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyEmail === revokeTarget.id || revokeReason.trim().length < 3}
                onClick={() => void handleConfirmRevoke()}
                className="h-8 px-3.5 rounded-lg bg-red-600 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                Confirm Revoke
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Permanent Delete Single Account Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setDeleteTarget(null)}
        >
          <div
            className="bg-white dark:bg-[#0F1623] border border-red-200 dark:border-rose-500/40 rounded-xl shadow-xl max-w-md w-full p-5 space-y-3.5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-2.5">
              <Trash2 className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Delete Staff Account?</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 break-words">
                  Permanently deletes <strong>{deleteTarget.name}</strong> ({deleteTarget.email}) and any linked Waiter/Rider profiles. When they sign in again later, they will appear as a new pending Admin approval request.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="h-9 px-3 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyEmail === deleteTarget.id}
                onClick={() => void handleConfirmDeleteAccount()}
                className="h-9 px-4 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {busyEmail === deleteTarget.id ? 'Deleting...' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reset All Non-Owner Accounts Modal */}
      {showResetAllModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => !resettingAll && setShowResetAllModal(false)}
        >
          <div
            className="bg-white dark:bg-[#0F1623] border border-red-300 dark:border-rose-500/50 rounded-xl shadow-xl max-w-md w-full p-5 space-y-3.5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Delete All Non-Owner Accounts?</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 break-words">
                  Deletes every staff Gmail account, waiter profile, and rider profile except protected Super Admin{' '}
                  <strong className="font-mono break-all">{LOCKED_OWNER_EMAIL}</strong>. Every deleted user must request Admin approval again on next login.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={resettingAll}
                onClick={() => setShowResetAllModal(false)}
                className="h-9 px-3 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={resettingAll}
                onClick={() => void handleConfirmResetAllNonOwner()}
                className="h-9 px-4 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {resettingAll ? 'Deleting...' : 'Confirm Reset All'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
