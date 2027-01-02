import React, {useEffect, useMemo, useState} from 'react';
import {ChefHat, Clock, LogOut} from 'lucide-react';
import {useAdminData} from '../context/AdminDataContext';
import {Button, EmptyState, StatusBadge} from '../design';
import {ThemeToggleButton} from '../lib/theme';
import {computeStartPreparingPatch} from '../lib/orderFlowHardening';
import {reportUnauthorizedAccessAttempt} from '../lib/securityAlerts';
import {hasPortalAccess} from '../lib/staffRoles';
import {StaffLoginShell} from './staff-ui/StaffLoginShell';
import {StaffActionButton, StaffLoadingScreen} from './staff-ui/StaffDesignSystem';
import type {PortalKey} from '../types';

/**
 * Optional dedicated Kitchen Display Screen (/?mode=kitchen).
 * Enabled in Settings -> kitchenModeEnabled.
 * Single-owner rule: when enabled, Preparing -> Ready actions live ONLY here.
 */
export const KitchenDisplayView: React.FC<{
  onBackToCustomer?: () => void;
  onSwitchPortal?: (portal: PortalKey | 'kitchen') => void;
}> = ({onBackToCustomer}) => {
  const {
    authReady,
    authRoleVerifying,
    user,
    isOwner,
    adminProfile,
    currentAuthRecord,
    authError,
    refreshAuthAccess,
    signInWithGoogle,
    logout,
    orders,
    transitionOrderStage,
    safeUpdateDoc,
    pushToast,
  } = useAdminData();
  const [busyId, setBusyId] = useState<string | null>(null);

  const authorized = useMemo(() => {
    if (!user) return false;
    if (isOwner) return true;
    if (currentAuthRecord && hasPortalAccess(currentAuthRecord, 'kitchen', false)) {
      return true;
    }
    if (adminProfile?.active) {
      const role = String(adminProfile.role || '').toLowerCase();
      const roles = Array.isArray(adminProfile.roles)
        ? adminProfile.roles.map((r) => String(r).toLowerCase())
        : [];
      return (
        ['owner', 'admin', 'manager', 'kitchen', 'counter'].includes(role) ||
        roles.some((r) => ['owner', 'admin', 'manager', 'kitchen', 'counter'].includes(r))
      );
    }
    return false;
  }, [user, isOwner, adminProfile, currentAuthRecord]);

  useEffect(() => {
    if (!authReady || authRoleVerifying || !user || authorized || !user.email) return;
    void reportUnauthorizedAccessAttempt({
      user,
      portal: 'kitchen',
      reason: `Unauthorized Gmail (${user.email}) attempted to enter the Kitchen Display.`,
      source: 'kitchen_login_gate',
    });
  }, [authReady, authRoleVerifying, user, authorized]);

  const tickets = useMemo(() => {
    return orders
      .filter((o) =>
        ['new', 'pending', 'accepted', 'confirmed', 'preparing'].includes(
          String(o.status || '').toLowerCase(),
        ),
      )
      .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  }, [orders]);

  if (!authReady || (user && authRoleVerifying && !authorized)) {
    return <StaffLoadingScreen label="Loading kitchen screen..." />;
  }

  if (!authorized) {
    return (
      <StaffLoginShell
        portal="counter"
        passwordPortal="kitchen"
        title="Dera Shanwari Kitchen"
        subtitle="Kitchen tickets"
        logoSrc="./branding/counter/counter-logo.svg"
        logoFallbackSrc="./branding/counter/counter-icon-192.png"
        signInLabel="Sign in with Google"
        onSignIn={() => void signInWithGoogle()}
        onBackToCustomer={onBackToCustomer}
        extraAlerts={
          <div className="space-y-2">
            {authError && (
              <p role="alert" className="text-xs text-[var(--ds-danger)] text-center">
                {authError}
              </p>
            )}
            {user && (
              <div className="rounded-lg bg-red-50 dark:bg-red-950/35 border border-red-200 dark:border-red-500/40 px-3 py-2.5 text-xs text-red-800 dark:text-red-200 space-y-2">
                <div className="font-bold text-red-900 dark:text-red-100">Access Denied</div>
                <p>
                  Signed in as <strong>{user.email}</strong>, which is not authorized for the Kitchen Display. This attempt has been logged for the Owner.
                </p>
                <div className="flex flex-wrap gap-2">
                  <StaffActionButton variant="secondary" size="sm" onClick={() => void refreshAuthAccess()}>
                    Re-check Access
                  </StaffActionButton>
                  <StaffActionButton variant="danger" size="sm" onClick={() => void logout()}>
                    Sign Out
                  </StaffActionButton>
                </div>
              </div>
            )}
          </div>
        }
      />
    );
  }

  const handleStartPreparing = async (order: (typeof orders)[number]) => {
    setBusyId(order.id);
    try {
      const patch = computeStartPreparingPatch(order, user?.email || 'kitchen');
      await safeUpdateDoc('orders', order.id, patch);
      pushToast('success', `${order.orderNumber} preparing.`);
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkReady = async (order: (typeof orders)[number]) => {
    setBusyId(order.id);
    try {
      const res = await transitionOrderStage(order, 'READY');
      if (res?.ok) pushToast('success', `${order.orderNumber} ready.`);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="staff-portal-root ds-glass-canvas min-h-screen text-[var(--ds-text)] flex flex-col">
      <header className="sticky top-0 z-20 h-14 px-3 sm:px-4 ds-glass-header border-b flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <ChefHat className="w-5 h-5 text-[var(--ds-accent-text)] shrink-0" />
          <h1 className="text-base font-semibold truncate">Kitchen</h1>
          <span className="text-xs text-[var(--ds-text-muted)] tabular-nums">
            {tickets.length} open
          </span>
        </div>
        <div className="flex items-center gap-2">
          <ThemeToggleButton
            defaultMode="light"
            className="inline-flex items-center justify-center w-9 h-9 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface)] text-[var(--ds-text)] hover:border-[var(--ds-accent)] cursor-pointer shrink-0 transition"
          />
          <Button variant="ghost" size="sm" onClick={() => void logout()} leftIcon={<LogOut className="w-4 h-4" />}>
            Sign out
          </Button>
        </div>
      </header>

      <main className="flex-1 p-4">
        {tickets.length === 0 ? (
          <EmptyState
            icon={<ChefHat className="w-6 h-6" />}
            title="All caught up"
            description="New kitchen tickets appear here automatically."
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
            {tickets.map((order) => {
              const isPreparing = String(order.status || '').toLowerCase() === 'preparing';
              const createdMs = Date.parse(String(order.createdAt || '')) || Date.now();
              const ageMin = Math.max(0, Math.floor((Date.now() - createdMs) / 60_000));
              return (
                <div
                  key={order.id}
                  className="rounded-[var(--ds-radius-card)] border border-[var(--ds-border)] bg-[var(--ds-surface)] p-4 flex flex-col gap-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-lg font-bold tabular-nums">{order.orderNumber}</div>
                      <div className="text-xs text-[var(--ds-text-muted)] capitalize flex items-center gap-1.5 mt-0.5">
                        <span>{order.orderType.replace('_', ' ')}</span>
                        {order.tableLabel ? <span>· {order.tableLabel}</span> : null}
                        <span>·</span>
                        <Clock className="w-3.5 h-3.5" />
                        <span className="tabular-nums">{ageMin}m</span>
                      </div>
                    </div>
                    <StatusBadge
                      status={order.status}
                      operationalState={order.operationalState}
                      paymentStatus={order.paymentStatus}
                    />
                  </div>

                  <div className="flex-1 divide-y divide-[var(--ds-border)] border-t border-[var(--ds-border)] pt-2">
                    {(order.items || []).map((it, idx) => (
                      <div key={it.lineId || idx} className="py-1.5 text-sm">
                        <div className="flex items-baseline gap-2">
                          <span className="font-semibold tabular-nums">{it.quantity}×</span>
                          <span className="font-medium">{it.name}</span>
                        </div>
                        {it.note && (
                          <div className="text-xs text-[var(--ds-warning)] mt-0.5">{it.note}</div>
                        )}
                      </div>
                    ))}
                    {order.notes && (
                      <p className="text-xs text-[var(--ds-warning)] pt-2">{order.notes}</p>
                    )}
                  </div>

                  {isPreparing ? (
                    <Button
                      variant="primary"
                      size="lg"
                      fullWidth
                      loading={busyId === order.id}
                      onClick={() => void handleMarkReady(order)}
                    >
                      Ready
                    </Button>
                  ) : (
                    <Button
                      variant="primary"
                      size="lg"
                      fullWidth
                      loading={busyId === order.id}
                      onClick={() => void handleStartPreparing(order)}
                    >
                      Start preparing
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </main>
      {onBackToCustomer && (
        <footer className="py-4 text-center">
          <button
            type="button"
            onClick={onBackToCustomer}
            className="text-[11px] font-medium text-[var(--ds-text-muted)] hover:text-[var(--ds-text)] underline-offset-4 hover:underline cursor-pointer transition"
          >
            Return to Customer Website
          </button>
        </footer>
      )}
    </div>
  );
};

export default KitchenDisplayView;
