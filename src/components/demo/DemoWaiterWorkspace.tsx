/**
 * Dera Shanwari — Demo Waiter Terminal Workspace (Connected Isolated Sandbox).
 *
 * Interactive features:
 *  - Floor Table Grid (Main Hall & Family Lounge) with seat & occupancy indicators
 *  - Menu Categories, Search, Add/Remove items, Quantity changes, Order notes
 *  - Order submission with instant Confirmation Modal
 *  - Table Order History tab (orders created here appear immediately in Demo Counter & Demo Admin)
 *  - Simulated Offline Mode toggle + Offline Queue + Sync Now workflow
 *  - Preserves Waiter permission rule: Waiters cannot force-release occupied tables
 */

import React, {useMemo, useState} from 'react';
import {
  CheckCircle2,
  ClipboardList,
  Lock,
  Minus,
  Plus,
  RefreshCw,
  Search,
  Send,
  UtensilsCrossed,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  computeDemoOrderTotals,
  demoCreateOrder,
  demoSyncOfflineWaiterQueue,
  type DemoMenuItem,
  type DemoOrder,
  type DemoOrderItem,
} from '../../lib/demoStore';
import {useDemoStore} from '../../hooks/useDemoStore';
import {
  mapOrderStatusToTone,
  STAFF_UI_TOKENS,
  StaffActionButton,
  StaffEmptyState,
  StaffInput,
  StaffModal,
  StaffSectionHeader,
  StaffStatusIndicator,
  StaffSurfaceCard,
  StaffTextarea,
  StaffToastStack,
} from '../staff-ui/StaffDesignSystem';
import {StaffDemoBanner} from '../staff-ui/StaffDemoBanner';
import type {InternalStaffPortal} from '../staff-ui/StaffLoginShell';

type WaiterDemoTab = 'order' | 'history';

function formatPkr(n: number): string {
  return `Rs ${Math.round(n).toLocaleString()}`;
}

export const DemoWaiterWorkspace: React.FC<{
  onSwitchPortal?: (portal: InternalStaffPortal) => void;
  onExitDemo: () => void;
}> = ({onSwitchPortal, onExitDemo}) => {
  const {state, updateState, resetDemo, toasts, pushDemoToast, dismissDemoToast} = useDemoStore();
  const [activeTab, setActiveTab] = useState<WaiterDemoTab>('order');
  const [selectedTableId, setSelectedTableId] = useState<string>(state.tables[0]?.id || '');
  const [guestCount, setGuestCount] = useState<number>(2);
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [cart, setCart] = useState<DemoOrderItem[]>([]);
  const [orderNotes, setOrderNotes] = useState<string>('');
  const [confirmedOrder, setConfirmedOrder] = useState<DemoOrder | null>(null);

  const selectedTable = useMemo(
    () => state.tables.find((t) => t.id === selectedTableId) || state.tables[0],
    [state.tables, selectedTableId],
  );

  const categories = useMemo(
    () => ['All', ...Array.from(new Set(state.menu.map((m) => m.category)))],
    [state.menu],
  );

  const filteredMenu = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return state.menu.filter((item) => {
      if (selectedCategory !== 'All' && item.category !== selectedCategory) return false;
      if (q && !item.name.toLowerCase().includes(q) && !item.category.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [state.menu, selectedCategory, searchQuery]);

  const tableHistoryOrders = useMemo(
    () => state.orders.filter((o) => o.orderType === 'dine_in'),
    [state.orders],
  );

  const totals = useMemo(() => computeDemoOrderTotals(cart, 'dine_in', 0), [cart]);

  const addItem = (item: DemoMenuItem) => {
    setCart((prev) => {
      const existing = prev.find((c) => c.itemId === item.id);
      if (existing) {
        return prev.map((c) => (c.itemId === item.id ? {...c, quantity: c.quantity + 1} : c));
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

  const adjustQty = (itemId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) => (c.itemId === itemId ? {...c, quantity: c.quantity + delta} : c))
        .filter((c) => c.quantity > 0),
    );
  };

  const handleToggleOfflineSimulation = () => {
    updateState((prev) => ({
      ...prev,
      waiterSimulatedOffline: !prev.waiterSimulatedOffline,
    }));
    pushDemoToast(
      'info',
      !state.waiterSimulatedOffline
        ? 'Offline Mode simulated: new orders will queue locally until synced.'
        : 'Back Online: tap Sync Queue if any offline orders are pending.',
    );
  };

  const handleSyncOfflineQueue = () => {
    const res = demoSyncOfflineWaiterQueue(state);
    updateState(() => res.state);
    if (res.syncedCount > 0) {
      pushDemoToast(
        'success',
        `Synced ${res.syncedCount} queued order(s) to Demo Counter & Admin.`,
      );
    } else {
      pushDemoToast('info', 'No pending offline orders to sync.');
    }
  };

  const handleSubmitOrder = () => {
    if (!selectedTable) return;
    if (cart.length === 0) {
      pushDemoToast('warning', 'Add at least one menu item before submitting.');
      return;
    }

    const res = demoCreateOrder(state, {
      portal: 'waiter',
      channel: 'waiter_app',
      orderType: 'dine_in',
      tableId: selectedTable.id,
      guestCount,
      waiterName: 'Sajid Floor Waiter (Demo)',
      items: cart,
      notes: orderNotes,
    });

    updateState(() => res.state);
    setCart([]);
    setOrderNotes('');

    if (res.queuedOffline) {
      pushDemoToast(
        'warning',
        `Saved offline for ${selectedTable.label}. Tap Sync Now when network returns.`,
      );
      return;
    }

    if (res.createdOrder) {
      setConfirmedOrder(res.createdOrder);
      pushDemoToast(
        'success',
        `${res.createdOrder.orderNumber} sent to Counter POS & Admin live queue.`,
      );
    }
  };

  return (
    <div className={`staff-portal-root min-h-screen flex flex-col ${STAFF_UI_TOKENS.canvas}`}>
      <StaffDemoBanner
        activePortal="waiter"
        onSwitchPortal={onSwitchPortal}
        onResetDemo={resetDemo}
        onExitDemo={onExitDemo}
      />

      {/* Waiter Top Header */}
      <header className={`sticky top-0 z-30 px-4 sm:px-6 py-3 ${STAFF_UI_TOKENS.header}`}>
        <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-[#0F172A] text-white flex items-center justify-center font-bold text-sm shrink-0">
              WT
            </div>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
                Dera Shanwari Waiter Terminal
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Sajid Floor Waiter (Demo) · {selectedTable?.label || 'Select Table'} ({guestCount}{' '}
                guests)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              data-testid="demo-waiter-offline-toggle"
              onClick={handleToggleOfflineSimulation}
              className={`min-h-[38px] px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                state.waiterSimulatedOffline
                  ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50'
              }`}
            >
              {state.waiterSimulatedOffline ? (
                <WifiOff className="w-3.5 h-3.5 text-amber-600" />
              ) : (
                <Wifi className="w-3.5 h-3.5 text-emerald-600" />
              )}
              <span>{state.waiterSimulatedOffline ? 'Offline Sim' : 'Online'}</span>
            </button>

            {state.offlineWaiterQueue.length > 0 && (
              <StaffActionButton
                variant="accent"
                size="sm"
                data-testid="demo-waiter-sync-btn"
                onClick={handleSyncOfflineQueue}
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Sync Queue ({state.offlineWaiterQueue.length})</span>
              </StaffActionButton>
            )}

            <div className={STAFF_UI_TOKENS.segmentedWrap} role="tablist" aria-label="Waiter views">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'order'}
                onClick={() => setActiveTab('order')}
                className={`min-h-[34px] px-3 rounded-md text-xs inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                  activeTab === 'order'
                    ? STAFF_UI_TOKENS.segmentedItemActive
                    : STAFF_UI_TOKENS.segmentedItemIdle
                }`}
              >
                <UtensilsCrossed className="w-3.5 h-3.5" />
                <span>Take Order</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'history'}
                onClick={() => setActiveTab('history')}
                className={`min-h-[34px] px-3 rounded-md text-xs inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                  activeTab === 'history'
                    ? STAFF_UI_TOKENS.segmentedItemActive
                    : STAFF_UI_TOKENS.segmentedItemIdle
                }`}
              >
                <ClipboardList className="w-3.5 h-3.5" />
                <span>Table Orders ({tableHistoryOrders.length})</span>
              </button>
            </div>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1440px] w-full mx-auto p-4 sm:p-6 space-y-5">
        {state.waiterSimulatedOffline && (
          <div className="rounded-xl border border-amber-300 dark:border-amber-700/60 bg-amber-50 dark:bg-amber-950/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200">
            <div className="flex items-center gap-2">
              <WifiOff className="w-4 h-4 shrink-0 text-amber-600" />
              <span>
                <strong>Offline Simulation Active:</strong> Submitted orders are stored in the local
                outbox ({state.offlineWaiterQueue.length} queued) and sync automatically once you
                reconnect.
              </span>
            </div>
            <StaffActionButton variant="secondary" size="sm" onClick={handleSyncOfflineQueue}>
              Reconnect &amp; Sync Now
            </StaffActionButton>
          </div>
        )}

        {activeTab === 'order' ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left: Table Selector + Menu */}
            <div className="lg:col-span-8 space-y-5">
              {/* Tables Grid */}
              <StaffSurfaceCard className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      1. Select Dining Table
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Main Hall &amp; Family Lounge · Table release remains locked to Counter/Admin
                    </p>
                  </div>
                  <div className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                    <span>Guests:</span>
                    {[1, 2, 4, 6].map((g) => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => setGuestCount(g)}
                        className={`w-8 h-8 rounded-lg text-xs font-semibold cursor-pointer transition-colors tabular-nums ${
                          guestCount === g
                            ? 'bg-[#0F172A] text-white dark:bg-teal-600'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {g}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                  {state.tables.map((table) => {
                    const selected = table.id === selectedTable?.id;
                    return (
                      <button
                        key={table.id}
                        type="button"
                        data-testid={`demo-waiter-table-${table.number}`}
                        onClick={() => setSelectedTableId(table.id)}
                        className={`min-h-[68px] p-2.5 rounded-xl border text-left cursor-pointer transition-colors flex flex-col justify-between ${
                          selected
                            ? 'bg-[#0F172A] text-white border-[#0F172A] dark:bg-teal-600 dark:border-teal-500'
                            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs font-bold">{table.label}</span>
                          <span
                            className={`text-[10px] font-semibold uppercase ${
                              selected
                                ? 'text-teal-200'
                                : table.status === 'occupied'
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : table.status === 'reserved'
                                    ? 'text-blue-700 dark:text-blue-400'
                                    : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            {table.status}
                          </span>
                        </div>
                        <div
                          className={`text-[11px] ${
                            selected ? 'text-slate-300' : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {table.floor} · {table.seats}p
                        </div>
                      </button>
                    );
                  })}
                </div>
              </StaffSurfaceCard>

              {/* Menu Browsing */}
              <div className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
                    {categories.map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setSelectedCategory(cat)}
                        className={`min-h-[38px] px-3.5 rounded-lg text-xs whitespace-nowrap cursor-pointer transition-colors ${
                          selectedCategory === cat
                            ? 'bg-[#0F172A] text-white dark:bg-teal-600 font-semibold'
                            : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-medium'
                        }`}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                  <div className="relative sm:w-64 shrink-0">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <StaffInput
                      placeholder="Search menu..."
                      aria-label="Search demo menu"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="pl-9"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {filteredMenu.map((item) => {
                    const line = cart.find((c) => c.itemId === item.id);
                    return (
                      <StaffSurfaceCard key={item.id} className="flex flex-col justify-between gap-3">
                        <div>
                          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            {item.category}
                          </div>
                          <h3 className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                            {item.name}
                          </h3>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">
                            {item.description}
                          </p>
                        </div>

                        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                          <span className="text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                            {formatPkr(item.pricePkr)}
                          </span>
                          {line ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                aria-label={`Decrease ${item.name}`}
                                onClick={() => adjustQty(item.id, -1)}
                                className="w-9 h-9 rounded-lg border border-slate-300 dark:border-slate-700 inline-flex items-center justify-center cursor-pointer"
                              >
                                <Minus className="w-3.5 h-3.5" />
                              </button>
                              <span className="w-6 text-center text-xs font-bold tabular-nums">
                                {line.quantity}
                              </span>
                              <button
                                type="button"
                                aria-label={`Increase ${item.name}`}
                                onClick={() => adjustQty(item.id, 1)}
                                className="w-9 h-9 rounded-lg bg-[#0F172A] dark:bg-teal-600 text-white inline-flex items-center justify-center cursor-pointer"
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <StaffActionButton
                              variant="secondary"
                              size="sm"
                              data-testid={`demo-waiter-add-${item.id}`}
                              onClick={() => addItem(item)}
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
            </div>

            {/* Right: Order Ticket Builder */}
            <StaffSurfaceCard className="lg:col-span-4 space-y-4 lg:sticky lg:top-20">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Current Table Ticket
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {selectedTable?.label} · {guestCount} guests
                  </p>
                </div>
                {cart.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setCart([])}
                    className="text-xs font-semibold text-red-600 hover:underline cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>

              <div className="border-t border-slate-200 dark:border-slate-800 pt-3 space-y-2 max-h-64 overflow-y-auto">
                {cart.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-6">
                    Select items from the menu to build a kitchen order.
                  </p>
                ) : (
                  cart.map((line) => (
                    <div
                      key={line.itemId}
                      className="flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                        {line.quantity}x {line.name}
                      </span>
                      <span className="font-semibold tabular-nums text-slate-900 dark:text-white shrink-0">
                        {formatPkr(line.unitPricePkr * line.quantity)}
                      </span>
                    </div>
                  ))
                )}
              </div>

              <StaffTextarea
                label="Kitchen / Table Notes"
                rows={2}
                placeholder="e.g. Less spicy, serve drinks first..."
                value={orderNotes}
                onChange={(e) => setOrderNotes(e.target.value)}
              />

              <div className="border-t border-slate-200 dark:border-slate-800 pt-3 flex items-center justify-between text-base font-bold tabular-nums text-slate-900 dark:text-white">
                <span>Ticket Total</span>
                <span>{formatPkr(totals.totalPkr)}</span>
              </div>

              <StaffActionButton
                variant="primary"
                size="lg"
                fullWidth
                disabled={cart.length === 0}
                data-testid="demo-waiter-submit-btn"
                onClick={handleSubmitOrder}
              >
                <Send className="w-4 h-4" />
                <span>
                  {state.waiterSimulatedOffline ? 'Queue Offline Order' : 'Submit Order to Counter'}
                </span>
              </StaffActionButton>

              <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                <Lock className="w-3.5 h-3.5 shrink-0" />
                <span>Waiter permissions: order entry only (Counter releases tables).</span>
              </div>
            </StaffSurfaceCard>
          </div>
        ) : (
          <div className="space-y-4">
            <StaffSectionHeader
              eyebrow="Dining Room History"
              title="Demo Table Orders"
              subtitle="Live status synced directly from Demo Counter and Demo Admin."
            />
            {tableHistoryOrders.length === 0 ? (
              <StaffSurfaceCard>
                <StaffEmptyState
                  icon={<ClipboardList className="w-5 h-5" />}
                  title="No dine-in demo orders yet"
                  description="Switch to Take Order and submit a table ticket."
                />
              </StaffSurfaceCard>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {tableHistoryOrders.map((order) => (
                  <StaffSurfaceCard key={order.id} className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                        {order.orderNumber} · {order.tableLabel || 'Dine-In'}
                      </span>
                      <StaffStatusIndicator
                        label={order.status.toUpperCase()}
                        tone={mapOrderStatusToTone(order.status)}
                      />
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-300">
                      {order.items.map((i) => `${i.quantity}x ${i.name}`).join(', ')}
                    </div>
                    {order.notes && (
                      <div className="text-xs italic text-slate-500 dark:text-slate-400">
                        Note: {order.notes}
                      </div>
                    )}
                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs tabular-nums">
                      <span className="text-slate-500">{order.guestCount || 2} guests</span>
                      <span className="font-bold text-slate-900 dark:text-white">
                        {formatPkr(order.totalPkr)}
                      </span>
                    </div>
                  </StaffSurfaceCard>
                ))}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Order Confirmation Modal */}
      <StaffModal
        open={Boolean(confirmedOrder)}
        onClose={() => setConfirmedOrder(null)}
        title="Demo Order Submitted"
        subtitle="Now live in Demo Counter & Demo Admin."
        maxWidthClass="max-w-sm"
        footer={
          <>
            {onSwitchPortal && (
              <StaffActionButton
                variant="accent"
                size="sm"
                onClick={() => {
                  setConfirmedOrder(null);
                  onSwitchPortal('counter');
                }}
              >
                Open in Demo Counter
              </StaffActionButton>
            )}
            <StaffActionButton variant="primary" size="sm" onClick={() => setConfirmedOrder(null)}>
              Done
            </StaffActionButton>
          </>
        }
      >
        {confirmedOrder && (
          <div className="space-y-2 text-xs">
            <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400 font-semibold">
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {confirmedOrder.orderNumber} sent for {confirmedOrder.tableLabel}
              </span>
            </div>
            <p className="text-slate-600 dark:text-slate-300">
              Total: <strong className="tabular-nums">{formatPkr(confirmedOrder.totalPkr)}</strong> ·{' '}
              {confirmedOrder.items.length} item(s). Switch to Demo Counter to accept, prepare, and
              bill this order.
            </p>
          </div>
        )}
      </StaffModal>

      <StaffToastStack toasts={toasts} onDismiss={dismissDemoToast} />
    </div>
  );
};
