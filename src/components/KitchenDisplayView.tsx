import React, {useMemo, useState} from 'react';
import {ChefHat, Clock, LayoutGrid, LogOut} from 'lucide-react';
import {useAdminData} from '../context/AdminDataContext';
import {Button, EmptyState, StatusBadge} from '../design';
import {ThemeSegmentedControl} from '../design/theme';
import {computeStartPreparingPatch} from '../lib/orderFlowHardening';
import {StaffLoginShell} from './staff-ui/StaffLoginShell';
import {StaffApprovalPendingScreen} from './StaffApprovalPendingScreen';
import {isTestMode} from '../lib/testMode';
import {StaffLoadingScreen} from './staff-ui/StaffDesignSystem';
import {PortalExitButton} from './PortalExitButton';
import {PortalSwitcherModal} from './PortalSwitcherModal';
import type {PortalKey} from '../types';

/**
 * Optional dedicated Kitchen Display Screen (/?mode=kitchen).
 * Enabled in Settings -> kitchenModeEnabled.
 * Single-owner rule: when enabled, Preparing -> Ready actions live ONLY here.
 */
export const KitchenDisplayView: React.FC<{
  onBackToCustomer?: () => void;
  onSwitchPortal?: (portal: PortalKey | 'kitchen') => void;
}> = ({onBackToCustomer, onSwitchPortal}) => {
  const {
    authReady,
    user,
    isOwner,
    adminProfile,
    currentAuthRecord,
    authError,
    signInWithGoogle,
    logout,
    orders,
    transitionOrderStage,
    safeUpdateDoc,
    pushToast,
  } = useAdminData();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [portalSwitcherOpen, setPortalSwitcherOpen] = useState(false);

  const authorized = useMemo(() => {
    if (!user) return false;
    if (isOwner) return true;
    // Pending/rejected ko kitchen ticket bhi nahi, sirf pending page.
    if (currentAuthRecord && currentAuthRecord.status !== 'active') return false;
    if (currentAuthRecord && !currentAuthRecord.active) return false;
    const role = String(currentAuthRecord?.role || (adminProfile?.active ? adminProfile.role : '') || '').toLowerCase();
    const rawRoles = Array.isArray(currentAuthRecord?.roles)
      ? currentAuthRecord.roles
      : adminProfile?.active && Array.isArray(adminProfile.roles)
        ? adminProfile.roles
        : [];
    const roles = rawRoles.map((r) => String(r).toLowerCase());
    return ['owner', 'admin', 'manager', 'kitchen', 'counter'].includes(role) ||
      roles.some((r) => ['owner', 'admin', 'manager', 'kitchen', 'counter'].includes(r));
  }, [user, isOwner, adminProfile, currentAuthRecord]);

  // Zahid hukum 27 Dec: Kitchen sirf chal raha ticket dekhe, complete/purana
  // order aur payment hisaab Kitchen par nahi, sirf Admin mein.
  const tickets = useMemo(() => {
    return orders
      .filter(
        (o) =>
          !o.deletedAt &&
          ['new', 'pending', 'accepted', 'confirmed', 'preparing'].includes(
            String(o.status || '').toLowerCase(),
          ),
      )
      .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  }, [orders]);

  if (!authReady && !isTestMode()) {
    return <StaffLoadingScreen label="Loading kitchen screen..." />;
  }

  if (!authorized && !isTestMode()) {
    if (user && currentAuthRecord?.status === 'pending') {
      return (
        <StaffApprovalPendingScreen
          portal="kitchen"
          email={user.email}
          name={currentAuthRecord.name || user.displayName}
          onSignOut={() => void logout()}
        />
      );
    }
    return (
      <StaffLoginShell
        portal="counter"
        title="Dera Shanwari Kitchen"
        subtitle="Kitchen tickets"
        logoSrc="./branding/counter/counter-logo.svg"
        logoFallbackSrc="./branding/counter/counter-icon-192.png"
        signInLabel="Sign in with Google"
        onSignIn={() => void signInWithGoogle()}
        onBackToCustomer={onBackToCustomer}
        extraAlerts={
          authError ? (
            <p role="alert" className="text-xs text-[var(--ds-danger)] text-center">
              {authError}
            </p>
          ) : undefined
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
      <header className="sticky top-0 z-20 min-h-14 px-3 sm:px-4 py-2 ds-glass-header border-b flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <PortalExitButton onClick={onBackToCustomer} compact />
          <ChefHat className="w-5 h-5 text-[var(--ds-accent-text)] shrink-0" />
          <h1 className="text-base font-semibold truncate">Kitchen</h1>
          <span className="text-xs text-[var(--ds-text-muted)] tabular-nums">
            {tickets.length} open
          </span>
        </div>
        <div className="flex items-center gap-2">
          {(onSwitchPortal || onBackToCustomer) && (
            <Button
              variant="secondary"
              size="sm"
              data-testid="kitchen-switch-app-btn"
              onClick={() => setPortalSwitcherOpen(true)}
              leftIcon={<LayoutGrid className="w-4 h-4" />}
            >
              Apps
            </Button>
          )}
          <div className="hidden sm:block w-[230px] shrink-0"><ThemeSegmentedControl /></div>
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
                    <StatusBadge status={order.status} operationalState={order.operationalState} />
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

      <PortalSwitcherModal
        open={portalSwitcherOpen}
        currentPortal="kitchen"
        onClose={() => setPortalSwitcherOpen(false)}
        onSelectPortal={(p) => {
          if (onSwitchPortal) onSwitchPortal(p);
          else if (p === 'customer' && onBackToCustomer) onBackToCustomer();
        }}
      />
    </div>
  );
};

export default KitchenDisplayView;
