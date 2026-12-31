/**
 * Dera Shanwari — Demo Counter POS Workspace (Connected Isolated Sandbox).
 *
 * Interactive features:
 *  - Active Order Board (New / Preparing / Ready / On Way / COD Collect / Complete)
 *  - Walk-in / Dine-In / Delivery POS Order Builder (table selection, menu items, qty, totals)
 *  - Table Management & Billing Settlement
 *  - Sample Payment Collection (Cash / EasyPaisa / JazzCash + partial & remaining balance)
 *  - Demo Rider Assignment & COD Handover Reconciliation (with discrepancy alerts)
 *  - Kitchen & Customer Receipt Print Preview modal (zero real printer commands)
 */

import React, {useMemo, useState} from 'react';
import {
  AlertTriangle,
  Bike,
  CheckCircle2,
  ClipboardList,
  CreditCard,
  Minus,
  Plus,
  Printer,
  ShoppingBag,
  UtensilsCrossed,
} from 'lucide-react';
import {
  buildDemoReceiptPreviewText,
  computeDemoOrderTotals,
  demoAssignRider,
  demoCollectPayment,
  demoConfirmRiderCodHandover,
  demoCreateOrder,
  demoSettleAndReleaseTable,
  demoUpdateOrderStatus,
  type DemoMenuItem,
  type DemoOrder,
  type DemoOrderItem,
  type DemoOrderStatus,
  type DemoOrderType,
  type DemoPaymentMethod,
} from '../../lib/demoStore';
import {useDemoStore} from '../../hooks/useDemoStore';
import {
  mapOrderStatusToTone,
  STAFF_UI_TOKENS,
  StaffActionButton,
  StaffEmptyState,
  StaffInput,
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

type CounterWorkspaceTab = 'board' | 'pos' | 'tables' | 'cod';
type OrderStageFilter = 'new' | 'preparing' | 'ready' | 'dispatched' | 'completed';

const STAGE_TABS: {id: OrderStageFilter; label: string}[] = [
  {id: 'new', label: 'New'},
  {id: 'preparing', label: 'Preparing'},
  {id: 'ready', label: 'Ready'},
  {id: 'dispatched', label: 'Dispatch / On Way'},
  {id: 'completed', label: 'Complete'},
];

function formatPkr(n: number): string {
  return `Rs ${Math.round(n).toLocaleString()}`;
}

export const DemoCounterWorkspace: React.FC<{
  onSwitchPortal?: (portal: InternalStaffPortal) => void;
  onExitDemo: () => void;
}> = ({onSwitchPortal, onExitDemo}) => {
  const {state, updateState, resetDemo, toasts, pushDemoToast, dismissDemoToast} = useDemoStore();
  const [activeTab, setActiveTab] = useState<CounterWorkspaceTab>('board');
  const [stageFilter, setStageFilter] = useState<OrderStageFilter>('new');

  // POS Builder State
  const [posOrderType, setPosOrderType] = useState<DemoOrderType>('takeaway');
  const [posTableId, setPosTableId] = useState<string>(state.tables[0]?.id || '');
  const [posGuestCount, setPosGuestCount] = useState<number>(2);
  const [posCustomerName, setPosCustomerName] = useState<string>('');
  const [posCustomerPhone, setPosCustomerPhone] = useState<string>('');
  const [posAddress, setPosAddress] = useState<string>('');
  const [posCategory, setPosCategory] = useState<string>('All');
  const [posCart, setPosCart] = useState<DemoOrderItem[]>([]);
  const [posPayNow, setPosPayNow] = useState<boolean>(true);
  const [posPayMethod, setPosPayMethod] = useState<DemoPaymentMethod>('Cash');

  // Interactive Modals
  const [detailOrder, setDetailOrder] = useState<DemoOrder | null>(null);
  const [payModalOrder, setPayModalOrder] = useState<DemoOrder | null>(null);
  const [payAmountInput, setPayAmountInput] = useState<string>('');
  const [payMethodInput, setPayMethodInput] = useState<DemoPaymentMethod>('Cash');

  const [assignOrder, setAssignOrder] = useState<DemoOrder | null>(null);
  const [assignRiderId, setAssignRiderId] = useState<string>(state.riders[0]?.id || '');

  const [handoverOrder, setHandoverOrder] = useState<DemoOrder | null>(null);
  const [handoverReceivedInput, setHandoverReceivedInput] = useState<string>('');

  const [printPreview, setPrintPreview] = useState<{
    order: DemoOrder;
    mode: 'kitchen' | 'customer';
  } | null>(null);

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

  const stageOrders = useMemo(() => {
    if (stageFilter === 'dispatched') {
      return state.orders.filter((o) => o.status === 'dispatched' || o.status === 'delivered');
    }
    return state.orders.filter((o) => o.status === stageFilter);
  }, [state.orders, stageFilter]);

  const codPendingOrders = useMemo(
    () =>
      state.orders.filter(
        (o) =>
          o.orderType === 'delivery' &&
          o.status !== 'cancelled' &&
          (o.codStatus === 'collected_by_rider' ||
            o.codStatus === 'pending_collection' ||
            o.codStatus === 'disputed'),
      ),
    [state.orders],
  );

  const posTotals = useMemo(
    () => computeDemoOrderTotals(posCart, posOrderType, 0),
    [posCart, posOrderType],
  );

  const menuCategories = useMemo(
    () => ['All', ...Array.from(new Set(state.menu.map((m) => m.category)))],
    [state.menu],
  );

  const filteredMenu = useMemo(
    () =>
      posCategory === 'All'
        ? state.menu
        : state.menu.filter((item) => item.category === posCategory),
    [state.menu, posCategory],
  );

  const addMenuItemToCart = (item: DemoMenuItem) => {
    setPosCart((prev) => {
      const existing = prev.find((p) => p.itemId === item.id);
      if (existing) {
        return prev.map((p) => (p.itemId === item.id ? {...p, quantity: p.quantity + 1} : p));
      }
      return [
        ...prev,
        {
          itemId: item.id,
          name: item.name,
          category: item.category,
          unitPricePkr: item.pricePkr,
          quantity: 1,
        },
      ];
    });
  };

  const adjustCartQty = (itemId: string, delta: number) => {
    setPosCart((prev) =>
      prev
        .map((p) => (p.itemId === itemId ? {...p, quantity: p.quantity + delta} : p))
        .filter((p) => p.quantity > 0),
    );
  };

  const handleSubmitPosOrder = () => {
    if (posCart.length === 0) {
      pushDemoToast('warning', 'Add at least one menu item to create a demo order.');
      return;
    }
    const result = demoCreateOrder(state, {
      portal: 'counter',
      channel: 'counter_app',
      orderType: posOrderType,
      tableId: posOrderType === 'dine_in' ? posTableId : undefined,
      guestCount: posOrderType === 'dine_in' ? posGuestCount : undefined,
      customerName: posCustomerName || undefined,
      customerPhone: posCustomerPhone || undefined,
      deliveryAddress: posOrderType === 'delivery' ? posAddress || undefined : undefined,
      items: posCart,
      paymentMethod: posPayMethod,
      paidPkr: posPayNow ? posTotals.totalPkr : 0,
    });
    if (result.createdOrder) {
      updateState(() => result.state);
      pushDemoToast(
        'success',
        `Created ${result.createdOrder.orderNumber} (${formatPkr(result.createdOrder.totalPkr)}).`,
      );
      setPosCart([]);
      setPosCustomerName('');
      setPosCustomerPhone('');
      setPosAddress('');
      setActiveTab('board');
      setStageFilter('new');
    }
  };

  const handleTransition = (order: DemoOrder, nextStatus: DemoOrderStatus) => {
    updateState((prev) => demoUpdateOrderStatus(prev, order.id, nextStatus, 'counter'));
    pushDemoToast('success', `${order.orderNumber} moved to ${nextStatus.toUpperCase()}.`);
    if (nextStatus === 'preparing') {
      setPrintPreview({order: {...order, status: nextStatus}, mode: 'kitchen'});
    }
  };

  const openPaymentModal = (order: DemoOrder) => {
    const due = Math.max(0, order.totalPkr - order.paidPkr);
    setPayModalOrder(order);
    setPayAmountInput(String(due));
    setPayMethodInput(order.paymentMethod || 'Cash');
  };

  const handleConfirmPayment = () => {
    if (!payModalOrder) return;
    const amount = Number.parseInt(payAmountInput, 10) || 0;
    if (amount <= 0) {
      pushDemoToast('warning', 'Enter a valid payment amount greater than 0.');
      return;
    }
    updateState((prev) =>
      demoCollectPayment(prev, {
        orderId: payModalOrder.id,
        amountPkr: amount,
        method: payMethodInput,
        actorPortal: 'counter',
      }),
    );
    pushDemoToast(
      'success',
      `Collected ${formatPkr(amount)} (${payMethodInput}) on ${payModalOrder.orderNumber}.`,
    );
    setPayModalOrder(null);
  };

  const handleConfirmRiderAssign = () => {
    if (!assignOrder || !assignRiderId) return;
    const rider = state.riders.find((r) => r.id === assignRiderId);
    updateState((prev) => demoAssignRider(prev, assignOrder.id, assignRiderId, 'counter'));
    pushDemoToast(
      'success',
      `${assignOrder.orderNumber} assigned to ${rider?.name || 'Demo Rider'}. Switch to Demo Rider to deliver it.`,
    );
    setAssignOrder(null);
  };

  const handleConfirmCodHandover = () => {
    if (!handoverOrder) return;
    const received = Number.parseInt(handoverReceivedInput, 10) || 0;
    const expected = Math.max(0, handoverOrder.totalPkr - handoverOrder.paidPkr);
    updateState((prev) => demoConfirmRiderCodHandover(prev, handoverOrder.id, received));
    if (received < expected) {
      pushDemoToast(
        'warning',
        `COD Discrepancy logged on ${handoverOrder.orderNumber}: Short by ${formatPkr(expected - received)}.`,
      );
    } else {
      pushDemoToast('success', `COD Handover settled on ${handoverOrder.orderNumber}.`);
    }
    setHandoverOrder(null);
  };

  return (
    <div className={`staff-portal-root min-h-screen flex flex-col ${STAFF_UI_TOKENS.canvas}`}>
      <StaffDemoBanner
        activePortal="counter"
        onSwitchPortal={onSwitchPortal}
        onResetDemo={resetDemo}
        onExitDemo={onExitDemo}
      />

      {/* Counter Navigation Bar */}
      <header className={`sticky top-0 z-30 px-4 sm:px-6 py-3 ${STAFF_UI_TOKENS.header}`}>
        <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-[#0F172A] text-white flex items-center justify-center font-bold text-sm shrink-0">
              CP
            </div>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
                Dera Shanwari Counter POS
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Cashier, Kitchen Dispatch &amp; Table Billing · Demo Mode
              </p>
            </div>
          </div>

          <nav className="flex items-center gap-1.5 overflow-x-auto no-scrollbar" aria-label="Counter sections">
            {(
              [
                {
                  id: 'board' as const,
                  label: `Order Board (${state.orders.filter((o) => !['completed', 'cancelled'].includes(o.status)).length})`,
                  icon: <ClipboardList className="w-4 h-4" />,
                },
                {
                  id: 'pos' as const,
                  label: 'New POS Order',
                  icon: <ShoppingBag className="w-4 h-4" />,
                },
                {
                  id: 'tables' as const,
                  label: `Tables (${state.tables.filter((t) => t.status === 'occupied').length})`,
                  icon: <UtensilsCrossed className="w-4 h-4" />,
                },
                {
                  id: 'cod' as const,
                  label: `Rider COD (${codPendingOrders.length})`,
                  icon: <Bike className="w-4 h-4" />,
                },
              ]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                data-testid={`demo-counter-tab-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-[40px] px-3.5 rounded-lg text-xs inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                  activeTab === tab.id
                    ? 'bg-[#0F172A] text-white dark:bg-teal-600 font-semibold'
                    : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            ))}
          </nav>
        </div>
      </header>

      <main className="flex-1 max-w-[1440px] w-full mx-auto p-4 sm:p-6 space-y-5">
        {activeTab === 'board' && (
          <>
            <StaffKpiStrip
              items={[
                {
                  label: 'New Queue',
                  value: state.orders.filter((o) => o.status === 'new').length,
                  tone: 'warning',
                },
                {
                  label: 'Preparing',
                  value: state.orders.filter((o) => o.status === 'preparing').length,
                  tone: 'accent',
                },
                {
                  label: 'Ready for Dispatch',
                  value: state.orders.filter((o) => o.status === 'ready').length,
                  tone: 'success',
                },
                {
                  label: 'COD Pending Handover',
                  value: formatPkr(
                    codPendingOrders.reduce((s, o) => s + Math.max(0, o.totalPkr - o.paidPkr), 0),
                  ),
                  tone: 'info',
                },
              ]}
            />

            <div className="overflow-x-auto no-scrollbar">
              <div className={STAFF_UI_TOKENS.segmentedWrap} role="tablist" aria-label="Order stages">
                {STAGE_TABS.map((stage) => {
                  const count =
                    stage.id === 'dispatched'
                      ? state.orders.filter(
                          (o) => o.status === 'dispatched' || o.status === 'delivered',
                        ).length
                      : state.orders.filter((o) => o.status === stage.id).length;
                  const active = stageFilter === stage.id;
                  return (
                    <button
                      key={stage.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      data-testid={`demo-counter-stage-${stage.id}`}
                      onClick={() => setStageFilter(stage.id)}
                      className={`min-h-[38px] px-3.5 rounded-md text-xs whitespace-nowrap cursor-pointer transition-colors tabular-nums ${
                        active
                          ? STAFF_UI_TOKENS.segmentedItemActive
                          : STAFF_UI_TOKENS.segmentedItemIdle
                      }`}
                    >
                      {stage.label} ({count})
                    </button>
                  );
                })}
              </div>
            </div>

            {stageOrders.length === 0 ? (
              <StaffSurfaceCard>
                <StaffEmptyState
                  icon={<ClipboardList className="w-5 h-5" />}
                  title={`No orders in ${stageFilter.toUpperCase()}`}
                  description="Create a walk-in order in New POS Order, or submit one from Demo Waiter to watch it arrive here live."
                  action={
                    <StaffActionButton
                      variant="primary"
                      size="sm"
                      onClick={() => setActiveTab('pos')}
                    >
                      Create Walk-In Order
                    </StaffActionButton>
                  }
                />
              </StaffSurfaceCard>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {stageOrders.map((order) => {
                  const balanceDue = Math.max(0, order.totalPkr - order.paidPkr);
                  return (
                    <StaffSurfaceCard
                      key={order.id}
                      data-testid={`demo-order-card-${order.orderNumber}`}
                      className="flex flex-col justify-between gap-4"
                    >
                      <div className="space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                                {order.orderNumber}
                              </span>
                              <StaffStatusIndicator
                                label={order.status.toUpperCase()}
                                tone={mapOrderStatusToTone(order.status)}
                              />
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                              {order.tableLabel || order.orderType.replace('_', ' ')} ·{' '}
                              {order.channel.replace('_', ' ')}
                            </div>
                          </div>
                          <div className="text-right tabular-nums">
                            <div className="text-sm font-bold text-slate-900 dark:text-white">
                              {formatPkr(order.totalPkr)}
                            </div>
                            <div
                              className={`text-[11px] font-semibold ${
                                balanceDue > 0
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                              }`}
                            >
                              {balanceDue > 0 ? `Due ${formatPkr(balanceDue)}` : 'Paid'}
                            </div>
                          </div>
                        </div>

                        <div className="text-xs text-slate-700 dark:text-slate-200 font-medium">
                          {order.customerName} · {order.customerPhone}
                        </div>

                        <ul className="text-xs text-slate-600 dark:text-slate-300 space-y-1 border-t border-slate-100 dark:border-slate-800 pt-2">
                          {order.items.map((item) => (
                            <li
                              key={`${order.id}-${item.itemId}`}
                              className="flex items-center justify-between gap-2 tabular-nums"
                            >
                              <span className="truncate">
                                {item.quantity}x {item.name}
                              </span>
                              <span className="text-slate-500 shrink-0">
                                {formatPkr(item.unitPricePkr * item.quantity)}
                              </span>
                            </li>
                          ))}
                        </ul>

                        {order.riderName && (
                          <div className="text-xs font-medium text-teal-700 dark:text-teal-400">
                            Assigned Rider: {order.riderName}
                          </div>
                        )}
                      </div>

                      <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap gap-2">
                        {order.status === 'new' && (
                          <StaffActionButton
                            variant="primary"
                            size="sm"
                            onClick={() => handleTransition(order, 'preparing')}
                          >
                            Accept &amp; Kitchen Preview
                          </StaffActionButton>
                        )}
                        {order.status === 'preparing' && (
                          <StaffActionButton
                            variant="accent"
                            size="sm"
                            onClick={() => handleTransition(order, 'ready')}
                          >
                            Mark Ready
                          </StaffActionButton>
                        )}
                        {order.status === 'ready' && order.orderType === 'delivery' && (
                          <StaffActionButton
                            variant="primary"
                            size="sm"
                            onClick={() => {
                              setAssignRiderId(order.riderId || state.riders[0]?.id || '');
                              setAssignOrder(order);
                            }}
                          >
                            <Bike className="w-3.5 h-3.5" />
                            <span>{order.riderId ? 'Reassign Rider' : 'Assign Rider'}</span>
                          </StaffActionButton>
                        )}
                        {balanceDue > 0 && order.status !== 'cancelled' && (
                          <StaffActionButton
                            variant="secondary"
                            size="sm"
                            onClick={() => openPaymentModal(order)}
                          >
                            <CreditCard className="w-3.5 h-3.5" />
                            <span>Collect Payment</span>
                          </StaffActionButton>
                        )}
                        {['ready', 'delivered'].includes(order.status) &&
                          order.orderType !== 'delivery' && (
                            <StaffActionButton
                              variant="success"
                              size="sm"
                              onClick={() => handleTransition(order, 'completed')}
                            >
                              Complete
                            </StaffActionButton>
                          )}
                        <StaffActionButton
                          variant="ghost"
                          size="sm"
                          onClick={() => setPrintPreview({order, mode: 'customer'})}
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>Bill Preview</span>
                        </StaffActionButton>
                        <StaffActionButton
                          variant="ghost"
                          size="sm"
                          onClick={() => setDetailOrder(order)}
                        >
                          Details
                        </StaffActionButton>
                      </div>
                    </StaffSurfaceCard>
                  );
                })}
              </div>
            )}
          </>
        )}

        {activeTab === 'pos' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Menu Selection */}
            <div className="lg:col-span-7 space-y-4">
              <StaffSectionHeader
                eyebrow="Walk-In & Counter POS"
                title="Create Sample Order"
                subtitle="Select items to build a live demo order that syncs to Admin and Kitchen queues."
              />

              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
                {menuCategories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setPosCategory(cat)}
                    className={`min-h-[38px] px-3.5 rounded-lg text-xs whitespace-nowrap cursor-pointer transition-colors ${
                      posCategory === cat
                        ? 'bg-[#0F172A] text-white dark:bg-teal-600 font-semibold'
                        : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-medium'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {filteredMenu.map((item) => {
                  const inCart = posCart.find((c) => c.itemId === item.id);
                  return (
                    <StaffSurfaceCard key={item.id} className="flex flex-col justify-between gap-3">
                      <div>
                        <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          {item.category}
                        </div>
                        <div className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                          {item.name}
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">
                          {item.description}
                        </p>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                        <span className="text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                          {formatPkr(item.pricePkr)}
                        </span>
                        {inCart ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              aria-label={`Decrease ${item.name}`}
                              onClick={() => adjustCartQty(item.id, -1)}
                              className="w-8 h-8 rounded-lg border border-slate-300 dark:border-slate-700 inline-flex items-center justify-center cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="w-6 text-center text-xs font-bold tabular-nums">
                              {inCart.quantity}
                            </span>
                            <button
                              type="button"
                              aria-label={`Increase ${item.name}`}
                              onClick={() => adjustCartQty(item.id, 1)}
                              className="w-8 h-8 rounded-lg bg-[#0F172A] dark:bg-teal-600 text-white inline-flex items-center justify-center cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <StaffActionButton
                            variant="secondary"
                            size="sm"
                            onClick={() => addMenuItemToCart(item)}
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Add</span>
                          </StaffActionButton>
                        )}
                      </div>
                    </StaffSurfaceCard>
                  );
                })}
              </div>
            </div>

            {/* POS Cart Summary */}
            <StaffSurfaceCard className="lg:col-span-5 space-y-4 lg:sticky lg:top-20">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Order Summary</h3>
                <div className={STAFF_UI_TOKENS.segmentedWrap}>
                  {(['takeaway', 'dine_in', 'delivery'] as const).map((type) => (
                    <button
                      key={type}
                      type="button"
                      onClick={() => setPosOrderType(type)}
                      className={`px-2.5 py-1.5 rounded-md text-xs cursor-pointer transition-colors ${
                        posOrderType === type
                          ? STAFF_UI_TOKENS.segmentedItemActive
                          : STAFF_UI_TOKENS.segmentedItemIdle
                      }`}
                    >
                      {type === 'dine_in' ? 'Dine-In' : type === 'takeaway' ? 'Takeaway' : 'Delivery'}
                    </button>
                  ))}
                </div>
              </div>

              {posOrderType === 'dine_in' && (
                <div className="grid grid-cols-2 gap-3">
                  <StaffSelect
                    label="Select Table"
                    value={posTableId}
                    onChange={(e) => setPosTableId(e.target.value)}
                  >
                    {state.tables.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label} ({t.status})
                      </option>
                    ))}
                  </StaffSelect>
                  <StaffInput
                    label="Guests"
                    type="number"
                    min={1}
                    max={20}
                    value={posGuestCount}
                    onChange={(e) => setPosGuestCount(Math.max(1, Number(e.target.value) || 1))}
                  />
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <StaffInput
                  label="Customer Name (Demo)"
                  placeholder="e.g. Salman Khan (Demo)"
                  value={posCustomerName}
                  onChange={(e) => setPosCustomerName(e.target.value)}
                />
                <StaffInput
                  label="Phone (Demo)"
                  placeholder="0300-0000199"
                  value={posCustomerPhone}
                  onChange={(e) => setPosCustomerPhone(e.target.value)}
                />
              </div>

              {posOrderType === 'delivery' && (
                <StaffInput
                  label="Delivery Address (Demo)"
                  placeholder="House 12, Sample Block (Demo)"
                  value={posAddress}
                  onChange={(e) => setPosAddress(e.target.value)}
                />
              )}

              <div className="border-t border-slate-200 dark:border-slate-800 pt-3 space-y-2 max-h-56 overflow-y-auto">
                {posCart.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-4 text-center">
                    No items added yet. Tap Add on any menu item.
                  </p>
                ) : (
                  posCart.map((line) => (
                    <div
                      key={line.itemId}
                      className="flex items-center justify-between gap-2 text-xs tabular-nums"
                    >
                      <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                        {line.quantity}x {line.name}
                      </span>
                      <span className="font-semibold text-slate-900 dark:text-white shrink-0">
                        {formatPkr(line.unitPricePkr * line.quantity)}
                      </span>
                    </div>
                  ))
                )}
              </div>

              <div className="border-t border-slate-200 dark:border-slate-800 pt-3 space-y-1.5 text-xs tabular-nums">
                <div className="flex justify-between text-slate-600 dark:text-slate-400">
                  <span>Subtotal</span>
                  <span>{formatPkr(posTotals.subtotalPkr)}</span>
                </div>
                {posTotals.deliveryFeePkr > 0 && (
                  <div className="flex justify-between text-slate-600 dark:text-slate-400">
                    <span>Delivery Fee</span>
                    <span>{formatPkr(posTotals.deliveryFeePkr)}</span>
                  </div>
                )}
                <div className="flex justify-between text-base font-bold text-slate-900 dark:text-white pt-1">
                  <span>Total</span>
                  <span>{formatPkr(posTotals.totalPkr)}</span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <StaffSelect
                  label="Payment Method"
                  value={posPayMethod}
                  onChange={(e) => setPosPayMethod(e.target.value as DemoPaymentMethod)}
                >
                  <option value="Cash">Cash</option>
                  <option value="EasyPaisa">EasyPaisa</option>
                  <option value="JazzCash">JazzCash</option>
                </StaffSelect>
                <div className="space-y-1.5">
                  <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Settlement
                  </span>
                  <button
                    type="button"
                    onClick={() => setPosPayNow((p) => !p)}
                    className={`min-h-[38px] w-full rounded-lg border text-xs font-semibold cursor-pointer transition-colors ${
                      posPayNow
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-300'
                        : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {posPayNow ? 'Paid at Counter' : 'Pay Later / COD'}
                  </button>
                </div>
              </div>

              <StaffActionButton
                variant="primary"
                size="lg"
                fullWidth
                disabled={posCart.length === 0}
                onClick={handleSubmitPosOrder}
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Submit Demo Order ({formatPkr(posTotals.totalPkr)})</span>
              </StaffActionButton>
            </StaffSurfaceCard>
          </div>
        )}

        {activeTab === 'tables' && (
          <div className="space-y-4">
            <StaffSectionHeader
              eyebrow="3D Dining Room"
              title="3D Table Floor & Billing Settlement"
              subtitle="Drag tables to organize the hall, customize round/square shapes and exact chairs, or settle open dine-in bills."
              action={
                <StaffActionButton
                  variant="primary"
                  size="sm"
                  onClick={() => setTableCustomizer({mode: 'create'})}
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add 3D Table</span>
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
                pushDemoToast('success', '3D hall positions reset.');
              }}
              showFinancialTotal={true}
              showReservationDetails={true}
            />

            {selectedDemoTable && (() => {
              const order = selectedDemoTable.activeOrderId
                ? state.orders.find((o) => o.id === selectedDemoTable.activeOrderId)
                : undefined;
              const due = order ? Math.max(0, order.totalPkr - order.paidPkr) : 0;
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
                    {order && (
                      <div className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                        <span className="font-mono font-semibold">{order.orderNumber}</span> · Total{' '}
                        {formatPkr(order.totalPkr)} · Due {formatPkr(due)}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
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
                      Customize 3D Table
                    </StaffActionButton>
                    {selectedDemoTable.status === 'occupied' ? (
                      <>
                        {order && (
                          <StaffActionButton
                            variant="secondary"
                            size="sm"
                            onClick={() => setPrintPreview({order, mode: 'customer'})}
                          >
                            <Printer className="w-3.5 h-3.5" />
                            <span>Bill</span>
                          </StaffActionButton>
                        )}
                        <StaffActionButton
                          variant="success"
                          size="sm"
                          onClick={() => {
                            updateState((prev) =>
                              demoSettleAndReleaseTable(prev, selectedDemoTable.id, 'Cash', 'counter'),
                            );
                            pushDemoToast('success', `${selectedDemoTable.label} settled and released.`);
                          }}
                        >
                          Settle &amp; Free
                        </StaffActionButton>
                      </>
                    ) : (
                      <StaffActionButton
                        variant="primary"
                        size="sm"
                        onClick={() => {
                          setPosOrderType('dine_in');
                          setPosTableId(selectedDemoTable.id);
                          setActiveTab('pos');
                        }}
                      >
                        Start Table Order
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
                  pushDemoToast('success', `Added 3D Table ${record.number} (${record.seats} chairs).`);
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
                  pushDemoToast('success', 'Updated 3D table shape & seating.');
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

        {activeTab === 'cod' && (
          <>
            <StaffSectionHeader
              eyebrow="Cash Reconciliation"
              title="Rider Cash Handover & COD Alerts"
              subtitle="Confirm cash collected by Demo Riders and automatically flag shortages."
            />
            {codPendingOrders.length === 0 ? (
              <StaffSurfaceCard>
                <StaffEmptyState
                  icon={<Bike className="w-5 h-5" />}
                  title="All COD balances settled"
                  description="No outstanding cash-on-delivery balances remain."
                />
              </StaffSurfaceCard>
            ) : (
              <div className="space-y-3">
                {codPendingOrders.map((order) => {
                  const expected = Math.max(0, order.totalPkr - order.paidPkr);
                  return (
                    <StaffSurfaceCard
                      key={order.id}
                      className="flex flex-wrap items-center justify-between gap-4"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                            {order.orderNumber}
                          </span>
                          <StaffStatusIndicator
                            label={order.codStatus.replace(/_/g, ' ').toUpperCase()}
                            tone={mapOrderStatusToTone(order.codStatus)}
                          />
                        </div>
                        <div className="text-xs text-slate-600 dark:text-slate-300">
                          {order.customerName} · Rider: {order.riderName || 'Unassigned'}
                        </div>
                        {order.codDiscrepancyPkr && order.codDiscrepancyPkr > 0 ? (
                          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700 dark:text-red-400">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            <span>COD Discrepancy: Short by {formatPkr(order.codDiscrepancyPkr)}</span>
                          </div>
                        ) : null}
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <div className="text-right tabular-nums">
                          <div className="text-xs text-slate-500">Expected Cash</div>
                          <div className="text-base font-bold text-slate-900 dark:text-white">
                            {formatPkr(expected)}
                          </div>
                        </div>
                        <StaffActionButton
                          variant="primary"
                          size="sm"
                          onClick={() => {
                            setHandoverOrder(order);
                            setHandoverReceivedInput(String(order.codCollectedPkr ?? expected));
                          }}
                        >
                          Receive Cash
                        </StaffActionButton>
                      </div>
                    </StaffSurfaceCard>
                  );
                })}
              </div>
            )}
          </>
        )}
      </main>

      {/* Order Detail Modal */}
      <StaffModal
        open={Boolean(detailOrder)}
        onClose={() => setDetailOrder(null)}
        title={detailOrder ? `Order ${detailOrder.orderNumber}` : 'Order Details'}
        subtitle={detailOrder ? `${detailOrder.customerName} · ${detailOrder.customerPhone}` : undefined}
        footer={
          <StaffActionButton variant="secondary" size="sm" onClick={() => setDetailOrder(null)}>
            Close
          </StaffActionButton>
        }
      >
        {detailOrder && (
          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Status</span>
              <StaffStatusIndicator
                label={detailOrder.status.toUpperCase()}
                tone={mapOrderStatusToTone(detailOrder.status)}
              />
            </div>
            {detailOrder.deliveryAddress && (
              <div className="flex justify-between gap-4">
                <span className="text-slate-500">Address</span>
                <span className="text-right font-medium text-slate-800 dark:text-slate-200">
                  {detailOrder.deliveryAddress}
                </span>
              </div>
            )}
            <div className="border-t border-slate-200 dark:border-slate-800 pt-2.5 space-y-1.5">
              {detailOrder.items.map((item) => (
                <div key={item.itemId} className="flex justify-between tabular-nums">
                  <span>
                    {item.quantity}x {item.name}
                  </span>
                  <span className="font-semibold">{formatPkr(item.unitPricePkr * item.quantity)}</span>
                </div>
              ))}
            </div>
            <div className="border-t border-slate-200 dark:border-slate-800 pt-2.5 flex justify-between font-bold text-sm tabular-nums">
              <span>Total</span>
              <span>{formatPkr(detailOrder.totalPkr)}</span>
            </div>
          </div>
        )}
      </StaffModal>

      {/* Payment Collection Modal */}
      <StaffModal
        open={Boolean(payModalOrder)}
        onClose={() => setPayModalOrder(null)}
        title="Collect Demo Payment"
        subtitle={
          payModalOrder
            ? `${payModalOrder.orderNumber} · Remaining ${formatPkr(Math.max(0, payModalOrder.totalPkr - payModalOrder.paidPkr))}`
            : undefined
        }
        maxWidthClass="max-w-sm"
        footer={
          <>
            <StaffActionButton variant="secondary" size="sm" onClick={() => setPayModalOrder(null)}>
              Cancel
            </StaffActionButton>
            <StaffActionButton variant="success" size="sm" onClick={handleConfirmPayment}>
              Confirm Payment
            </StaffActionButton>
          </>
        }
      >
        <StaffSelect
          label="Payment Method"
          value={payMethodInput}
          onChange={(e) => setPayMethodInput(e.target.value as DemoPaymentMethod)}
        >
          <option value="Cash">Cash</option>
          <option value="EasyPaisa">EasyPaisa</option>
          <option value="JazzCash">JazzCash</option>
        </StaffSelect>
        <StaffInput
          label="Amount Received (PKR)"
          type="number"
          min={1}
          value={payAmountInput}
          onChange={(e) => setPayAmountInput(e.target.value)}
          helperText="Supports partial or full payment settlement."
        />
      </StaffModal>

      {/* Assign Rider Modal */}
      <StaffModal
        open={Boolean(assignOrder)}
        onClose={() => setAssignOrder(null)}
        title="Assign Demo Rider"
        subtitle={assignOrder ? `${assignOrder.orderNumber} · ${assignOrder.customerName}` : undefined}
        maxWidthClass="max-w-sm"
        footer={
          <>
            <StaffActionButton variant="secondary" size="sm" onClick={() => setAssignOrder(null)}>
              Cancel
            </StaffActionButton>
            <StaffActionButton variant="primary" size="sm" onClick={handleConfirmRiderAssign}>
              Assign Rider
            </StaffActionButton>
          </>
        }
      >
        <StaffSelect
          label="Available Demo Riders"
          value={assignRiderId}
          onChange={(e) => setAssignRiderId(e.target.value)}
        >
          {state.riders.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name} ({r.isOnline ? 'Online' : 'Offline'})
            </option>
          ))}
        </StaffSelect>
      </StaffModal>

      {/* COD Handover Modal */}
      <StaffModal
        open={Boolean(handoverOrder)}
        onClose={() => setHandoverOrder(null)}
        title="Confirm Rider COD Handover"
        subtitle={
          handoverOrder
            ? `${handoverOrder.orderNumber} · Expected ${formatPkr(Math.max(0, handoverOrder.totalPkr - handoverOrder.paidPkr))}`
            : undefined
        }
        maxWidthClass="max-w-sm"
        footer={
          <>
            <StaffActionButton variant="secondary" size="sm" onClick={() => setHandoverOrder(null)}>
              Cancel
            </StaffActionButton>
            <StaffActionButton variant="primary" size="sm" onClick={handleConfirmCodHandover}>
              Settle COD
            </StaffActionButton>
          </>
        }
      >
        <StaffInput
          label="Cash Counted at Counter (PKR)"
          type="number"
          min={0}
          value={handoverReceivedInput}
          onChange={(e) => setHandoverReceivedInput(e.target.value)}
          helperText="Entering less than expected cash triggers a demo COD discrepancy alert."
        />
      </StaffModal>

      {/* Receipt / Kitchen Preview Modal (NO real printer commands) */}
      <StaffModal
        open={Boolean(printPreview)}
        onClose={() => setPrintPreview(null)}
        title={
          printPreview?.mode === 'kitchen'
            ? 'Kitchen Ticket Preview (Demo)'
            : 'Customer Receipt Preview (Demo)'
        }
        subtitle="Simulated thermal preview — no hardware printer called."
        maxWidthClass="max-w-md"
        footer={
          <>
            {printPreview && (
              <StaffActionButton
                variant="secondary"
                size="sm"
                onClick={() =>
                  setPrintPreview({
                    order: printPreview.order,
                    mode: printPreview.mode === 'kitchen' ? 'customer' : 'kitchen',
                  })
                }
              >
                Switch to {printPreview.mode === 'kitchen' ? 'Customer Bill' : 'Kitchen Ticket'}
              </StaffActionButton>
            )}
            <StaffActionButton variant="primary" size="sm" onClick={() => setPrintPreview(null)}>
              Done
            </StaffActionButton>
          </>
        }
      >
        {printPreview && (
          <pre className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-xs leading-relaxed whitespace-pre-wrap text-slate-800 dark:text-slate-200 overflow-x-auto">
            {buildDemoReceiptPreviewText(printPreview.order, printPreview.mode)}
          </pre>
        )}
      </StaffModal>

      <StaffToastStack toasts={toasts} onDismiss={dismissDemoToast} />
    </div>
  );
};
