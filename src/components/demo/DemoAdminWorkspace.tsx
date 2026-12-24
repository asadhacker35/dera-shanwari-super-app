/**
 * Dera Shanwari — Demo Admin Workspace (Connected Isolated Sandbox).
 * Uses the unified StaffDesignSystem + shared DemoStore.
 */

import React, {useMemo, useState} from 'react';
import {
  BarChart3,
  CheckCircle2,
  ClipboardList,
  CreditCard,
  LayoutDashboard,
  ShieldCheck,
  Truck,
  Users,
  UtensilsCrossed,
} from 'lucide-react';
import {
  demoAssignRider,
  demoCollectPayment,
  demoSettleAndReleaseTable,
  demoToggleStaffPermission,
  demoToggleStaffStatus,
  demoUpdateOrderStatus,
  type DemoOrder,
  type DemoOrderStatus,
  type DemoPaymentMethod,
} from '../../lib/demoStore';
import {useDemoStore} from '../../hooks/useDemoStore';
import {
  mapOrderStatusToTone,
  STAFF_UI_TOKENS,
  StaffActionButton,
  StaffEmptyState,
  StaffKpiStrip,
  StaffModal,
  StaffSectionHeader,
  StaffSelect,
  StaffStatusIndicator,
  StaffSurfaceCard,
  StaffToastStack,
} from '../staff-ui/StaffDesignSystem';
import {StaffDemoBanner} from '../staff-ui/StaffDemoBanner';
import type {InternalStaffPortal} from '../staff-ui/StaffLoginShell';
import {TableFloorPlan} from '../tables/TableFloorPlan';
import {TableCustomizerModal} from '../tables/TableCustomizerModal';
import {
  DEMO_FLOORS,
  demoTableToDiningTable,
  mapFloorIdToDemoFloor,
  resolveDemoTables,
} from './demoTableAdapter';
import type {DiningTable} from '../../types';

type AdminDemoTab = 'overview' | 'orders' | 'tables' | 'riders' | 'payments' | 'staff' | 'reports';

const NAV_TABS: {id: AdminDemoTab; label: string; icon: React.ReactNode}[] = [
  {id: 'overview', label: 'Overview', icon: <LayoutDashboard className="w-4 h-4 shrink-0" />},
  {id: 'orders', label: 'Orders', icon: <ClipboardList className="w-4 h-4 shrink-0" />},
  {id: 'tables', label: 'Tables', icon: <UtensilsCrossed className="w-4 h-4 shrink-0" />},
  {id: 'riders', label: 'Riders & COD', icon: <Truck className="w-4 h-4 shrink-0" />},
  {id: 'payments', label: 'Payments', icon: <CreditCard className="w-4 h-4 shrink-0" />},
  {id: 'staff', label: 'Staff & Counters', icon: <Users className="w-4 h-4 shrink-0" />},
  {id: 'reports', label: 'Reports', icon: <BarChart3 className="w-4 h-4 shrink-0" />},
];

const ORDER_STATUS_FILTERS: {id: 'all' | DemoOrderStatus; label: string}[] = [
  {id: 'all', label: 'All'},
  {id: 'new', label: 'New'},
  {id: 'preparing', label: 'Preparing'},
  {id: 'ready', label: 'Ready'},
  {id: 'dispatched', label: 'On Way'},
  {id: 'delivered', label: 'Delivered'},
  {id: 'completed', label: 'Complete'},
];

function formatPkr(amount: number): string {
  return `Rs ${Math.round(amount).toLocaleString()}`;
}

function formatShortTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
  } catch {
    return '';
  }
}

export const DemoAdminWorkspace: React.FC<{
  onSwitchPortal?: (portal: InternalStaffPortal) => void;
  onExitDemo: () => void;
}> = ({onSwitchPortal, onExitDemo}) => {
  const {state, updateState, resetDemo, toasts, pushDemoToast, dismissDemoToast} = useDemoStore();
  const [activeTab, setActiveTab] = useState<AdminDemoTab>('overview');
  const [statusFilter, setStatusFilter] = useState<'all' | DemoOrderStatus>('all');
  const [assignModalOrder, setAssignModalOrder] = useState<DemoOrder | null>(null);
  const [selectedRiderId, setSelectedRiderId] = useState<string>(state.riders[0]?.id || '');
  const [selectedDemoTableId, setSelectedDemoTableId] = useState<string | null>(
    state.tables[0]?.id || null,
  );
  const [tableCustomizer, setTableCustomizer] = useState<
    {mode: 'create'} | {mode: 'edit'; table: DiningTable} | null
  >(null);

  const resolvedDemoTables = useMemo(
    () => resolveDemoTables(state.tables, state.orders),
    [state.tables, state.orders],
  );
  const existingDiningTables = useMemo(
    () => state.tables.map(demoTableToDiningTable),
    [state.tables],
  );
  const selectedDemoTable = useMemo(
    () => state.tables.find((t) => t.id === selectedDemoTableId) || state.tables[0] || null,
    [state.tables, selectedDemoTableId],
  );

  const metrics = useMemo(() => {
    const activeOrders = state.orders.filter(
      (o) => !['completed', 'cancelled'].includes(o.status),
    );
    const grossSales = state.orders
      .filter((o) => o.status !== 'cancelled')
      .reduce((sum, o) => sum + o.totalPkr, 0);
    const collectedTotal = state.orders.reduce((sum, o) => sum + o.paidPkr, 0);
    const occupiedTables = state.tables.filter((t) => t.status === 'occupied').length;
    const codPendingPkr = state.orders
      .filter((o) => o.codStatus === 'collected_by_rider' || o.codStatus === 'pending_collection')
      .reduce((sum, o) => sum + Math.max(0, o.totalPkr - o.paidPkr), 0);
    return {
      totalOrders: state.orders.length,
      activeCount: activeOrders.length,
      grossSales,
      collectedTotal,
      occupiedTables,
      codPendingPkr,
    };
  }, [state.orders, state.tables]);

  const filteredOrders = useMemo(() => {
    if (statusFilter === 'all') return state.orders;
    return state.orders.filter((o) => o.status === statusFilter);
  }, [state.orders, statusFilter]);

  const departmentSales = useMemo(() => {
    const totals = new Map<string, {qty: number; revenuePkr: number}>();
    for (const order of state.orders) {
      if (order.status === 'cancelled') continue;
      for (const item of order.items) {
        const current = totals.get(item.category) || {qty: 0, revenuePkr: 0};
        current.qty += item.quantity;
        current.revenuePkr += item.unitPricePkr * item.quantity;
        totals.set(item.category, current);
      }
    }
    return Array.from(totals.entries())
      .map(([category, data]) => ({category, ...data}))
      .sort((a, b) => b.revenuePkr - a.revenuePkr);
  }, [state.orders]);

  const handleStatusChange = (order: DemoOrder, nextStatus: DemoOrderStatus) => {
    updateState((prev) => demoUpdateOrderStatus(prev, order.id, nextStatus, 'admin'));
    pushDemoToast('success', `${order.orderNumber} updated to ${nextStatus.toUpperCase()}.`);
  };

  const handleAssignRider = () => {
    if (!assignModalOrder || !selectedRiderId) return;
    const rider = state.riders.find((r) => r.id === selectedRiderId);
    updateState((prev) => demoAssignRider(prev, assignModalOrder.id, selectedRiderId, 'admin'));
    pushDemoToast(
      'success',
      `Assigned ${assignModalOrder.orderNumber} to ${rider?.name || 'Demo Rider'}.`,
    );
    setAssignModalOrder(null);
  };

  const handleCollectFullPayment = (order: DemoOrder, method: DemoPaymentMethod = 'Cash') => {
    const due = Math.max(0, order.totalPkr - order.paidPkr);
    if (due <= 0) return;
    updateState((prev) =>
      demoCollectPayment(prev, {
        orderId: order.id,
        amountPkr: due,
        method,
        actorPortal: 'admin',
      }),
    );
    pushDemoToast('success', `Recorded ${formatPkr(due)} (${method}) on ${order.orderNumber}.`);
  };

  return (
    <div className={`staff-portal-root min-h-screen flex flex-col ${STAFF_UI_TOKENS.canvas}`}>
      <StaffDemoBanner
        activePortal="admin"
        onSwitchPortal={onSwitchPortal}
        onResetDemo={resetDemo}
        onExitDemo={onExitDemo}
      />

      <div className="flex-1 flex min-w-0">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:flex lg:flex-col w-60 shrink-0 bg-white dark:bg-[#111827] border-r border-slate-200 dark:border-slate-800">
          <div className="px-4 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-[#0F172A] text-white flex items-center justify-center font-bold text-sm shrink-0">
              DS
            </div>
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                Dera Shanwari
              </div>
              <div className="text-[11px] font-medium text-teal-700 dark:text-teal-400 truncate">
                Admin Control · Demo
              </div>
            </div>
          </div>

          <nav className="flex-1 p-2.5 space-y-1 overflow-y-auto" aria-label="Admin demo navigation">
            {NAV_TABS.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`w-full min-h-[38px] px-3 rounded-lg text-xs flex items-center gap-2.5 cursor-pointer transition-colors ${
                    active
                      ? 'bg-[#0F172A] text-white dark:bg-teal-600 font-semibold'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium'
                  }`}
                >
                  {tab.icon}
                  <span className="truncate">{tab.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="p-3 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
            <div className="font-semibold text-slate-700 dark:text-slate-200 truncate">
              owner.demo@example.test
            </div>
            <div>Isolated Demo Owner</div>
          </div>
        </aside>

        {/* Main Content Area */}
        <div className="flex-1 min-w-0 flex flex-col">
          {/* Mobile Tab Strip */}
          <div className="lg:hidden bg-white dark:bg-[#111827] border-b border-slate-200 dark:border-slate-800 px-3 py-2 overflow-x-auto no-scrollbar">
            <div className="flex items-center gap-1.5 min-w-max">
              {NAV_TABS.map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`min-h-[38px] px-3 rounded-lg text-xs inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#0F172A] text-white dark:bg-teal-600 font-semibold'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-medium'
                    }`}
                  >
                    {tab.icon}
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto space-y-5">
            {activeTab === 'overview' && (
              <>
                <StaffSectionHeader
                  eyebrow="Executive Monitoring"
                  title="Restaurant Operations Overview"
                  subtitle="Live connected simulation — actions in Demo Waiter, Counter, and Rider appear here immediately."
                  action={
                    <StaffActionButton
                      variant="secondary"
                      size="sm"
                      onClick={() => setActiveTab('orders')}
                    >
                      Inspect All Orders
                    </StaffActionButton>
                  }
                />

                <StaffKpiStrip
                  items={[
                    {
                      label: 'Demo Revenue',
                      value: formatPkr(metrics.grossSales),
                      hint: `${metrics.totalOrders} total orders`,
                    },
                    {
                      label: 'Active Orders',
                      value: metrics.activeCount,
                      tone: metrics.activeCount > 0 ? 'warning' : 'success',
                      hint: 'New, Preparing, Ready, On Way',
                    },
                    {
                      label: 'Occupied Tables',
                      value: `${metrics.occupiedTables} / ${state.tables.length}`,
                      tone: 'accent',
                      hint: 'Main Hall & Family Lounge',
                    },
                    {
                      label: 'Pending COD',
                      value: formatPkr(metrics.codPendingPkr),
                      tone: metrics.codPendingPkr > 0 ? 'info' : 'success',
                      hint: `Collected ${formatPkr(metrics.collectedTotal)}`,
                    },
                  ]}
                />

                <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
                  <StaffSurfaceCard className="xl:col-span-2 space-y-3" padded={false}>
                    <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                        Live Order Queue
                      </h3>
                      <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {state.orders.length} records
                      </span>
                    </div>
                    <div className="divide-y divide-slate-200 dark:divide-slate-800">
                      {state.orders.slice(0, 6).map((order) => (
                        <div
                          key={order.id}
                          className="px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-900/40"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-mono text-xs font-bold text-slate-900 dark:text-white">
                                {order.orderNumber}
                              </span>
                              <StaffStatusIndicator
                                label={order.status.toUpperCase()}
                                tone={mapOrderStatusToTone(order.status)}
                              />
                              <span className="text-xs text-slate-500 dark:text-slate-400">
                                · {order.tableLabel || order.orderType.replace('_', ' ')} ·{' '}
                                {order.customerName}
                              </span>
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-xl">
                              {order.items.map((i) => `${i.quantity}x ${i.name}`).join(', ')}
                            </div>
                          </div>

                          <div className="flex items-center gap-3 shrink-0">
                            <div className="text-right tabular-nums">
                              <div className="text-sm font-bold text-slate-900 dark:text-white">
                                {formatPkr(order.totalPkr)}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {order.paymentStatus.toUpperCase()}
                              </div>
                            </div>
                            {order.status === 'new' && (
                              <StaffActionButton
                                variant="primary"
                                size="sm"
                                onClick={() => handleStatusChange(order, 'preparing')}
                              >
                                Approve
                              </StaffActionButton>
                            )}
                            {order.status === 'ready' && order.orderType === 'delivery' && !order.riderId && (
                              <StaffActionButton
                                variant="accent"
                                size="sm"
                                onClick={() => {
                                  setSelectedRiderId(state.riders[0]?.id || '');
                                  setAssignModalOrder(order);
                                }}
                              >
                                Assign Rider
                              </StaffActionButton>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </StaffSurfaceCard>

                  <StaffSurfaceCard className="space-y-3" padded={false}>
                    <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                        Connected Activity Feed
                      </h3>
                    </div>
                    <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-[380px] overflow-y-auto">
                      {state.activityLog.slice(0, 10).map((evt) => (
                        <div key={evt.id} className="px-4 sm:px-5 py-3 text-xs space-y-1">
                          <div className="flex items-center justify-between gap-2 text-slate-500 dark:text-slate-400">
                            <span className="font-semibold uppercase text-teal-700 dark:text-teal-400">
                              {evt.portal}
                            </span>
                            <span className="tabular-nums">{formatShortTime(evt.createdAt)}</span>
                          </div>
                          <p className="text-slate-700 dark:text-slate-200 leading-snug">
                            {evt.summary}
                          </p>
                        </div>
                      ))}
                    </div>
                  </StaffSurfaceCard>
                </div>
              </>
            )}

            {activeTab === 'orders' && (
              <>
                <StaffSectionHeader
                  eyebrow="Order Monitoring"
                  title="All Demo Orders"
                  subtitle="Filter by lifecycle stage, approve incoming orders, assign demo riders, or settle balances."
                />

                <div className="overflow-x-auto no-scrollbar">
                  <div className={STAFF_UI_TOKENS.segmentedWrap} role="tablist" aria-label="Filter orders">
                    {ORDER_STATUS_FILTERS.map((f) => {
                      const active = statusFilter === f.id;
                      const count =
                        f.id === 'all'
                          ? state.orders.length
                          : state.orders.filter((o) => o.status === f.id).length;
                      return (
                        <button
                          key={f.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setStatusFilter(f.id)}
                          className={`min-h-[36px] px-3 rounded-md text-xs whitespace-nowrap cursor-pointer transition-colors tabular-nums ${
                            active
                              ? STAFF_UI_TOKENS.segmentedItemActive
                              : STAFF_UI_TOKENS.segmentedItemIdle
                          }`}
                        >
                          {f.label} ({count})
                        </button>
                      );
                    })}
                  </div>
                </div>

                {filteredOrders.length === 0 ? (
                  <StaffSurfaceCard>
                    <StaffEmptyState
                      icon={<ClipboardList className="w-5 h-5" />}
                      title="No demo orders in this stage"
                      description="Create a new order from Demo Waiter or Demo Counter, or switch to All orders."
                      action={
                        <StaffActionButton
                          variant="secondary"
                          size="sm"
                          onClick={() => setStatusFilter('all')}
                        >
                          Show All Orders
                        </StaffActionButton>
                      }
                    />
                  </StaffSurfaceCard>
                ) : (
                  <div className="space-y-3">
                    {filteredOrders.map((order) => {
                      const balanceDue = Math.max(0, order.totalPkr - order.paidPkr);
                      return (
                        <StaffSurfaceCard key={order.id} className="space-y-3">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="space-y-1 min-w-0">
                              <div className="flex items-center gap-2.5 flex-wrap">
                                <span className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                                  {order.orderNumber}
                                </span>
                                <StaffStatusIndicator
                                  label={order.status.toUpperCase()}
                                  tone={mapOrderStatusToTone(order.status)}
                                />
                                <span className="text-xs text-slate-500 dark:text-slate-400">
                                  · {order.channel.replace('_', ' ')} ·{' '}
                                  {order.tableLabel || order.orderType.replace('_', ' ')}
                                </span>
                              </div>
                              <div className="text-xs text-slate-600 dark:text-slate-300">
                                {order.customerName} · {order.customerPhone}
                                {order.deliveryAddress ? ` · ${order.deliveryAddress}` : ''}
                              </div>
                              <div className="text-xs text-slate-500 dark:text-slate-400">
                                {order.items.map((i) => `${i.quantity}x ${i.name}`).join(', ')}
                              </div>
                              {order.riderName && (
                                <div className="text-xs font-medium text-teal-700 dark:text-teal-400">
                                  Rider: {order.riderName} · COD: {order.codStatus.replace(/_/g, ' ')}
                                </div>
                              )}
                            </div>

                            <div className="text-right tabular-nums shrink-0">
                              <div className="text-base font-bold text-slate-900 dark:text-white">
                                {formatPkr(order.totalPkr)}
                              </div>
                              <div className="text-xs text-slate-500 dark:text-slate-400">
                                Paid {formatPkr(order.paidPkr)}
                                {balanceDue > 0 ? ` · Due ${formatPkr(balanceDue)}` : ''}
                              </div>
                            </div>
                          </div>

                          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2">
                            {order.status === 'new' && (
                              <StaffActionButton
                                variant="primary"
                                size="sm"
                                onClick={() => handleStatusChange(order, 'preparing')}
                              >
                                Approve &amp; Prepare
                              </StaffActionButton>
                            )}
                            {order.status === 'preparing' && (
                              <StaffActionButton
                                variant="accent"
                                size="sm"
                                onClick={() => handleStatusChange(order, 'ready')}
                              >
                                Mark Ready
                              </StaffActionButton>
                            )}
                            {order.orderType === 'delivery' &&
                              ['preparing', 'ready'].includes(order.status) && (
                                <StaffActionButton
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => {
                                    setSelectedRiderId(order.riderId || state.riders[0]?.id || '');
                                    setAssignModalOrder(order);
                                  }}
                                >
                                  {order.riderId ? 'Reassign Rider' : 'Assign Rider'}
                                </StaffActionButton>
                              )}
                            {balanceDue > 0 && order.status !== 'cancelled' && (
                              <StaffActionButton
                                variant="secondary"
                                size="sm"
                                onClick={() => handleCollectFullPayment(order, 'Cash')}
                              >
                                Record Cash ({formatPkr(balanceDue)})
                              </StaffActionButton>
                            )}
                            {!['completed', 'cancelled'].includes(order.status) && (
                              <StaffActionButton
                                variant="success"
                                size="sm"
                                onClick={() => handleStatusChange(order, 'completed')}
                              >
                                Complete Order
                              </StaffActionButton>
                            )}
                          </div>
                        </StaffSurfaceCard>
                      );
                    })}
                  </div>
                )}
              </>
            )}

            {activeTab === 'tables' && (
              <div className="space-y-4">
                <StaffSectionHeader
                  eyebrow="3D Floor Monitoring"
                  title="3D Table Occupancy & Configuration"
                  subtitle="Monitor Main Hall and Family Lounge in 3D, customize round/square tables and exact chair counts, and settle open dine-in tabs."
                  action={
                    <StaffActionButton
                      variant="primary"
                      size="sm"
                      onClick={() => setTableCustomizer({mode: 'create'})}
                    >
                      + Add 3D Table
                    </StaffActionButton>
                  }
                />

                <TableFloorPlan
                  tables={resolvedDemoTables}
                  floors={DEMO_FLOORS}
                  selectedTableId={selectedDemoTable?.id || null}
                  onSelectTable={(st) => setSelectedDemoTableId(st.table.id)}
                  defaultViewMode="hall"
                  canEditLayout={true}
                  onSaveTablePosition={async (tableId, patch) => {
                    updateState((prev) => ({
                      ...prev,
                      tables: prev.tables.map((t) =>
                        t.id === tableId
                          ? {
                              ...t,
                              posX: patch.posX,
                              posY: patch.posY,
                              ...(typeof patch.rotationDeg === 'number' ? {rotationDeg: patch.rotationDeg} : {}),
                            }
                          : t,
                      ),
                    }));
                  }}
                  onResetFloorLayout={async () => {
                    updateState((prev) => ({
                      ...prev,
                      tables: prev.tables.map((t) => ({...t, posX: undefined, posY: undefined, rotationDeg: 0})),
                    }));
                    pushDemoToast('success', '3D hall layout reset.');
                  }}
                  showFinancialTotal={true}
                  showReservationDetails={true}
                />

                {selectedDemoTable && (() => {
                  const activeOrder = selectedDemoTable.activeOrderId
                    ? state.orders.find((o) => o.id === selectedDemoTable.activeOrderId)
                    : undefined;
                  return (
                    <StaffSurfaceCard className="flex flex-wrap items-center justify-between gap-3">
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-bold text-slate-900 dark:text-white">
                            {selectedDemoTable.label}
                          </span>
                          <StaffStatusIndicator
                            label={selectedDemoTable.status.toUpperCase()}
                            tone={mapOrderStatusToTone(selectedDemoTable.status)}
                          />
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            {selectedDemoTable.floor} · {selectedDemoTable.seats} exact chairs ·{' '}
                            {selectedDemoTable.shape === 'round' ? 'Round' : 'Square'}
                          </span>
                        </div>
                        {activeOrder && (
                          <div className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                            <span className="font-mono font-semibold">{activeOrder.orderNumber}</span> ·{' '}
                            {formatPkr(activeOrder.totalPkr)}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <StaffActionButton
                          variant="secondary"
                          size="sm"
                          onClick={() =>
                            setTableCustomizer({
                              mode: 'edit',
                              table: demoTableToDiningTable(selectedDemoTable),
                            })
                          }
                        >
                          Edit 3D Table
                        </StaffActionButton>
                        {selectedDemoTable.status === 'occupied' && (
                          <StaffActionButton
                            variant="success"
                            size="sm"
                            onClick={() => {
                              updateState((prev) =>
                                demoSettleAndReleaseTable(prev, selectedDemoTable.id, 'Cash', 'admin'),
                              );
                              pushDemoToast('success', `${selectedDemoTable.label} settled and released.`);
                            }}
                          >
                            Settle &amp; Free
                          </StaffActionButton>
                        )}
                      </div>
                    </StaffSurfaceCard>
                  );
                })()}

                {tableCustomizer && (
                  <TableCustomizerModal
                    open={true}
                    mode={tableCustomizer.mode}
                    initialTable={tableCustomizer.mode === 'edit' ? tableCustomizer.table : null}
                    existingTables={existingDiningTables}
                    floors={DEMO_FLOORS}
                    onClose={() => setTableCustomizer(null)}
                    onSaveCreate={async (record) => {
                      updateState((prev) => ({
                        ...prev,
                        tables: [
                          ...prev.tables,
                          {
                            id: record.id,
                            number: record.number,
                            label: record.label || `Table T${record.number}`,
                            floor: mapFloorIdToDemoFloor(record.floorId),
                            shape: record.shape === 'round' ? 'round' : 'square',
                            seats: record.seats,
                            status: 'free',
                            rotationDeg: record.rotationDeg || 0,
                          },
                        ],
                      }));
                      setSelectedDemoTableId(record.id);
                      pushDemoToast('success', `Added 3D Table ${record.number}.`);
                      setTableCustomizer(null);
                    }}
                    onSaveEdit={async (tableId, patch) => {
                      updateState((prev) => ({
                        ...prev,
                        tables: prev.tables.map((t) =>
                          t.id === tableId
                            ? {
                                ...t,
                                number: patch.number || t.number,
                                label: patch.label || `Table T${patch.number || t.number}`,
                                floor: patch.floorId
                                  ? mapFloorIdToDemoFloor(patch.floorId)
                                  : t.floor,
                                shape:
                                  patch.shape === 'round' || patch.shape === 'square'
                                    ? patch.shape
                                    : t.shape,
                                seats: patch.seats ?? t.seats,
                                rotationDeg: patch.rotationDeg ?? t.rotationDeg,
                              }
                            : t,
                        ),
                      }));
                      pushDemoToast('success', 'Updated 3D table configuration.');
                      setTableCustomizer(null);
                    }}
                    canDelete={true}
                    isOccupied={
                      tableCustomizer.mode === 'edit'
                        ? Boolean(
                            state.tables.find((t) => t.id === tableCustomizer.table.id)?.status ===
                              'occupied',
                          )
                        : false
                    }
                    onDelete={async (tableId) => {
                      const target = state.tables.find((t) => t.id === tableId);
                      if (target?.status === 'occupied') {
                        throw new Error('Settle or transfer active order before deleting this table.');
                      }
                      updateState((prev) => ({
                        ...prev,
                        tables: prev.tables.filter((t) => t.id !== tableId),
                      }));
                      setSelectedDemoTableId((prevId) => (prevId === tableId ? '' : prevId));
                      pushDemoToast(
                        'success',
                        `Deleted ${target?.label || `Table ${target?.number || ''}`}.`,
                      );
                      setTableCustomizer(null);
                    }}
                  />
                )}
              </div>
            )}

            {activeTab === 'riders' && (
              <>
                <StaffSectionHeader
                  eyebrow="Fleet & Cash on Delivery"
                  title="Demo Riders & Delivery Monitoring"
                  subtitle="Track active demo riders, delivery statuses, and COD cash collection."
                />
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {state.riders.map((rider) => {
                    const assigned = state.orders.filter(
                      (o) =>
                        o.riderId === rider.id && !['completed', 'cancelled'].includes(o.status),
                    );
                    const codHeld = state.orders
                      .filter((o) => o.riderId === rider.id && o.codStatus === 'collected_by_rider')
                      .reduce((sum, o) => sum + (o.codCollectedPkr || 0), 0);
                    return (
                      <StaffSurfaceCard key={rider.id} className="space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                              {rider.name}
                            </h3>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              {rider.phone} · {rider.vehicle}
                            </p>
                          </div>
                          <StaffStatusIndicator
                            label={rider.isOnline ? 'ONLINE' : 'OFFLINE'}
                            tone={rider.isOnline ? 'success' : 'neutral'}
                          />
                        </div>
                        <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs tabular-nums">
                          <div>
                            <div className="text-slate-500 dark:text-slate-400">Active</div>
                            <div className="font-bold text-slate-900 dark:text-white">
                              {assigned.length}
                            </div>
                          </div>
                          <div>
                            <div className="text-slate-500 dark:text-slate-400">Delivered</div>
                            <div className="font-bold text-slate-900 dark:text-white">
                              {rider.deliveriesCompletedToday}
                            </div>
                          </div>
                          <div>
                            <div className="text-slate-500 dark:text-slate-400">COD Held</div>
                            <div className="font-bold text-amber-700 dark:text-amber-400">
                              {formatPkr(codHeld)}
                            </div>
                          </div>
                        </div>
                      </StaffSurfaceCard>
                    );
                  })}
                </div>
              </>
            )}

            {activeTab === 'payments' && (
              <>
                <StaffSectionHeader
                  eyebrow="Payments & Reconciliation"
                  title="Demo Payment Ledger"
                  subtitle="All sample settlements recorded across Admin, Counter, and Rider COD handovers."
                />
                <StaffSurfaceCard padded={false} className="overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className={STAFF_UI_TOKENS.tableHeader}>
                        <tr>
                          <th className="px-4 py-3">Order</th>
                          <th className="px-4 py-3">Method</th>
                          <th className="px-4 py-3">Recorded By</th>
                          <th className="px-4 py-3">Note</th>
                          <th className="px-4 py-3 text-right">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                        {state.payments.map((pay) => (
                          <tr key={pay.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40">
                            <td className="px-4 py-3 font-mono font-semibold text-slate-900 dark:text-white">
                              {pay.orderNumber}
                            </td>
                            <td className="px-4 py-3 text-slate-700 dark:text-slate-300">{pay.method}</td>
                            <td className="px-4 py-3 text-slate-600 dark:text-slate-400">
                              {pay.recordedBy}
                            </td>
                            <td className="px-4 py-3 text-slate-500 dark:text-slate-400">
                              {pay.note || '—'}
                            </td>
                            <td className="px-4 py-3 text-right font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                              {formatPkr(pay.amountPkr)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </StaffSurfaceCard>
              </>
            )}

            {activeTab === 'staff' && (
              <>
                <StaffSectionHeader
                  eyebrow="Access & Permissions"
                  title="Demo Staff & Counter Permissions"
                  subtitle="Toggle operational roles and counter permissions safely in demo mode."
                />
                <div className="space-y-3">
                  {state.staff.map((member) => (
                    <StaffSurfaceCard key={member.id} className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-bold text-slate-900 dark:text-white">
                              {member.name}
                            </span>
                            <StaffStatusIndicator
                              label={member.status.toUpperCase()}
                              tone={mapOrderStatusToTone(member.status)}
                            />
                            <span className="text-xs text-slate-500 dark:text-slate-400 uppercase">
                              · {member.role}
                            </span>
                          </div>
                          <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                            {member.email}
                          </div>
                        </div>

                        {member.role !== 'owner' ? (
                          <StaffActionButton
                            variant={member.status === 'active' ? 'secondary' : 'accent'}
                            size="sm"
                            onClick={() => {
                              updateState((prev) => demoToggleStaffStatus(prev, member.id));
                              pushDemoToast('info', `Updated ${member.name} access status.`);
                            }}
                          >
                            {member.status === 'active' ? 'Suspend' : 'Activate'}
                          </StaffActionButton>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 dark:text-teal-400">
                            <ShieldCheck className="w-4 h-4" /> Protected Owner
                          </span>
                        )}
                      </div>

                      <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap gap-2">
                        {(
                          [
                            ['acceptOrders', 'Accept Orders'],
                            ['collectPayments', 'Collect Payments'],
                            ['releaseTables', 'Release Tables'],
                            ['assignRiders', 'Assign Riders'],
                            ['viewReports', 'View Reports'],
                          ] as const
                        ).map(([key, label]) => {
                          const enabled = member.permissions[key];
                          return (
                            <button
                              key={key}
                              type="button"
                              disabled={member.role === 'owner'}
                              onClick={() => {
                                updateState((prev) =>
                                  demoToggleStaffPermission(prev, member.id, key),
                                );
                                pushDemoToast('info', `Toggled "${label}" for ${member.name}.`);
                              }}
                              className={`min-h-[34px] px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 disabled:cursor-default transition-colors ${
                                enabled
                                  ? 'bg-teal-50 dark:bg-teal-950/40 border-teal-300 dark:border-teal-700 text-teal-800 dark:text-teal-300'
                                  : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>{label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </StaffSurfaceCard>
                  ))}
                </div>
              </>
            )}

            {activeTab === 'reports' && (
              <>
                <StaffSectionHeader
                  eyebrow="Business Intelligence"
                  title="Demo Department & Daily Sales Report"
                  subtitle="Computed live from the shared demo order ledger."
                />
                <StaffKpiStrip
                  items={[
                    {label: 'Gross Demo Sales', value: formatPkr(metrics.grossSales)},
                    {label: 'Settled Payments', value: formatPkr(metrics.collectedTotal), tone: 'success'},
                    {
                      label: 'Completed Orders',
                      value: state.orders.filter((o) => o.status === 'completed').length,
                    },
                    {
                      label: 'Avg Order Value',
                      value: formatPkr(
                        metrics.totalOrders > 0 ? metrics.grossSales / metrics.totalOrders : 0,
                      ),
                    },
                  ]}
                />
                <StaffSurfaceCard padded={false} className="overflow-hidden">
                  <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Sales by Kitchen Department
                    </h3>
                  </div>
                  <div className="divide-y divide-slate-200 dark:divide-slate-800">
                    {departmentSales.map((dept) => (
                      <div
                        key={dept.category}
                        className="px-4 sm:px-5 py-3 flex items-center justify-between gap-4 text-sm"
                      >
                        <div>
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {dept.category}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                            {dept.qty} items sold
                          </div>
                        </div>
                        <div className="font-bold tabular-nums text-slate-900 dark:text-white">
                          {formatPkr(dept.revenuePkr)}
                        </div>
                      </div>
                    ))}
                  </div>
                </StaffSurfaceCard>
              </>
            )}
          </main>
        </div>
      </div>

      <StaffModal
        open={Boolean(assignModalOrder)}
        onClose={() => setAssignModalOrder(null)}
        title="Assign Demo Rider"
        subtitle={assignModalOrder ? `${assignModalOrder.orderNumber} · ${assignModalOrder.customerName}` : undefined}
        maxWidthClass="max-w-md"
        footer={
          <>
            <StaffActionButton variant="secondary" size="sm" onClick={() => setAssignModalOrder(null)}>
              Cancel
            </StaffActionButton>
            <StaffActionButton variant="primary" size="sm" onClick={handleAssignRider}>
              Confirm Assignment
            </StaffActionButton>
          </>
        }
      >
        <StaffSelect
          label="Select Demo Rider"
          value={selectedRiderId}
          onChange={(e) => setSelectedRiderId(e.target.value)}
        >
          {state.riders.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name} ({r.isOnline ? 'Online' : 'Offline'}) · {r.vehicle}
            </option>
          ))}
        </StaffSelect>
      </StaffModal>

      <StaffToastStack toasts={toasts} onDismiss={dismissDemoToast} />
    </div>
  );
};
