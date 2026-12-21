/**
 * Dera Shanwari — Demo Rider Delivery Workspace (Connected Isolated Sandbox).
 *
 * Interactive features:
 *  - Active Demo Rider Selector & Online/Offline availability toggle
 *  - Assigned Demo Deliveries queue (receives live assignments from Demo Counter & Admin!)
 *  - Customer details, pickup/delivery address, delivery instructions
 *  - Simulated Customer Contact (Call / WhatsApp — safe local toast/log, zero real messages)
 *  - Delivery workflow: Accept / Start Delivery (On Way) -> Mark Delivered -> Record Demo COD Cash
 *  - Delivery History & Cash-in-Hand summary
 */

import React, {useMemo, useState} from 'react';
import {
  Bike,
  CheckCircle2,
  History,
  MapPin,
  MessageSquare,
  Phone,
  Power,
  Wallet,
} from 'lucide-react';
import {
  demoLogSimulatedContact,
  demoRiderCollectCod,
  demoToggleRiderOnline,
  demoUpdateOrderStatus,
  type DemoOrder,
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

type RiderDemoTab = 'active' | 'history';

function formatPkr(n: number): string {
  return `Rs ${Math.round(n).toLocaleString()}`;
}

export const DemoRiderWorkspace: React.FC<{
  onSwitchPortal?: (portal: InternalStaffPortal) => void;
  onExitDemo: () => void;
}> = ({onSwitchPortal, onExitDemo}) => {
  const {state, updateState, resetDemo, toasts, pushDemoToast, dismissDemoToast} = useDemoStore();
  const [activeTab, setActiveTab] = useState<RiderDemoTab>('active');
  const [codModalOrder, setCodModalOrder] = useState<DemoOrder | null>(null);
  const [codAmountInput, setCodAmountInput] = useState<string>('');

  const currentRider = useMemo(
    () => state.riders.find((r) => r.id === state.activeRiderId) || state.riders[0],
    [state.riders, state.activeRiderId],
  );

  const riderOrders = useMemo(
    () => state.orders.filter((o) => o.riderId === currentRider?.id),
    [state.orders, currentRider?.id],
  );

  const activeDeliveries = useMemo(
    () =>
      riderOrders.filter(
        (o) => !['completed', 'cancelled'].includes(o.status) && o.codStatus !== 'handed_to_counter',
      ),
    [riderOrders],
  );

  const completedDeliveries = useMemo(
    () =>
      riderOrders.filter(
        (o) => o.status === 'delivered' || o.status === 'completed',
      ),
    [riderOrders],
  );

  const cashInHandPkr = useMemo(
    () =>
      riderOrders
        .filter((o) => o.codStatus === 'collected_by_rider')
        .reduce((sum, o) => sum + (o.codCollectedPkr || 0), 0),
    [riderOrders],
  );

  const handleSimulatedContact = (order: DemoOrder, channel: 'call' | 'whatsapp') => {
    updateState((prev) => demoLogSimulatedContact(prev, order.orderNumber, channel));
    pushDemoToast(
      'info',
      `Simulated ${channel === 'call' ? 'phone call' : 'WhatsApp'} to ${order.customerName} (${order.customerPhone}) — no external message sent.`,
    );
  };

  const handleStartDelivery = (order: DemoOrder) => {
    updateState((prev) => demoUpdateOrderStatus(prev, order.id, 'dispatched', 'rider'));
    pushDemoToast('success', `${order.orderNumber} is now On the Way.`);
  };

  const handleMarkDelivered = (order: DemoOrder) => {
    if (order.paymentMethod === 'Cash' && order.paymentStatus !== 'paid') {
      setCodModalOrder(order);
      setCodAmountInput(String(Math.max(0, order.totalPkr - order.paidPkr)));
      return;
    }
    updateState((prev) => demoUpdateOrderStatus(prev, order.id, 'delivered', 'rider'));
    pushDemoToast('success', `${order.orderNumber} marked Delivered.`);
  };

  const handleConfirmCodCollection = () => {
    if (!codModalOrder) return;
    const collected = Number.parseInt(codAmountInput, 10) || 0;
    updateState((prev) => {
      const delivered = demoUpdateOrderStatus(prev, codModalOrder.id, 'delivered', 'rider');
      return demoRiderCollectCod(delivered, codModalOrder.id, collected);
    });
    pushDemoToast(
      'success',
      `${codModalOrder.orderNumber} delivered & ${formatPkr(collected)} COD recorded. Hand over cash in Demo Counter.`,
    );
    setCodModalOrder(null);
  };

  return (
    <div className={`staff-portal-root min-h-screen flex flex-col ${STAFF_UI_TOKENS.canvas}`}>
      <StaffDemoBanner
        activePortal="rider"
        onSwitchPortal={onSwitchPortal}
        onResetDemo={resetDemo}
        onExitDemo={onExitDemo}
      />

      {/* Rider Top Bar */}
      <header className={`sticky top-0 z-30 px-4 sm:px-6 py-3 ${STAFF_UI_TOKENS.header}`}>
        <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-[#0F172A] text-white flex items-center justify-center font-bold text-sm shrink-0">
              RD
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
                  {currentRider?.name || 'Demo Rider'}
                </h1>
                <StaffStatusIndicator
                  label={currentRider?.isOnline ? 'ONLINE' : 'OFFLINE'}
                  tone={currentRider?.isOnline ? 'success' : 'neutral'}
                />
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {currentRider?.vehicle} · Rider Delivery Portal (Demo)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <div className="w-44">
              <StaffSelect
                aria-label="Switch demo rider profile"
                value={currentRider?.id || ''}
                onChange={(e) =>
                  updateState((prev) => ({...prev, activeRiderId: e.target.value}))
                }
              >
                {state.riders.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </StaffSelect>
            </div>
            {currentRider && (
              <StaffActionButton
                variant={currentRider.isOnline ? 'secondary' : 'success'}
                size="sm"
                onClick={() => {
                  updateState((prev) => demoToggleRiderOnline(prev, currentRider.id));
                  pushDemoToast(
                    'info',
                    `Rider status set to ${currentRider.isOnline ? 'Offline' : 'Online'}.`,
                  );
                }}
              >
                <Power className="w-3.5 h-3.5" />
                <span>{currentRider.isOnline ? 'Go Offline' : 'Go Online'}</span>
              </StaffActionButton>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto p-4 sm:p-6 space-y-5">
        <StaffKpiStrip
          items={[
            {
              label: 'Assigned Active',
              value: activeDeliveries.length,
              tone: activeDeliveries.length > 0 ? 'info' : 'neutral',
            },
            {
              label: 'Delivered Today',
              value: currentRider?.deliveriesCompletedToday || 0,
              tone: 'success',
            },
            {
              label: 'COD Cash In Hand',
              value: formatPkr(cashInHandPkr),
              tone: cashInHandPkr > 0 ? 'warning' : 'success',
              hint: 'Due for Counter handover',
            },
            {
              label: 'Availability',
              value: currentRider?.isOnline ? 'Online' : 'Offline',
              tone: currentRider?.isOnline ? 'success' : 'neutral',
            },
          ]}
        />

        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className={STAFF_UI_TOKENS.segmentedWrap} role="tablist" aria-label="Rider sections">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'active'}
              onClick={() => setActiveTab('active')}
              className={`min-h-[38px] px-3.5 rounded-md text-xs inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                activeTab === 'active'
                  ? STAFF_UI_TOKENS.segmentedItemActive
                  : STAFF_UI_TOKENS.segmentedItemIdle
              }`}
            >
              <Bike className="w-3.5 h-3.5" />
              <span>Assigned Deliveries ({activeDeliveries.length})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'history'}
              onClick={() => setActiveTab('history')}
              className={`min-h-[38px] px-3.5 rounded-md text-xs inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                activeTab === 'history'
                  ? STAFF_UI_TOKENS.segmentedItemActive
                  : STAFF_UI_TOKENS.segmentedItemIdle
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span>Delivery History ({completedDeliveries.length})</span>
            </button>
          </div>
        </div>

        {activeTab === 'active' ? (
          activeDeliveries.length === 0 ? (
            <StaffSurfaceCard>
              <StaffEmptyState
                icon={<Bike className="w-5 h-5" />}
                title="No active demo deliveries assigned"
                description="Assign a ready delivery order to this rider from Demo Counter or Demo Admin to test the live delivery flow."
                action={
                  onSwitchPortal && (
                    <StaffActionButton
                      variant="primary"
                      size="sm"
                      onClick={() => onSwitchPortal('counter')}
                    >
                      Open Demo Counter to Assign
                    </StaffActionButton>
                  )
                }
              />
            </StaffSurfaceCard>
          ) : (
            <div className="space-y-4">
              {activeDeliveries.map((order) => {
                const codDue = Math.max(0, order.totalPkr - order.paidPkr);
                return (
                  <StaffSurfaceCard
                    key={order.id}
                    data-testid={`demo-rider-order-${order.orderNumber}`}
                    className="space-y-4"
                  >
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
                        </div>
                        <div className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                          {order.customerName}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {order.customerPhone}
                        </div>
                      </div>

                      <div className="text-right tabular-nums shrink-0">
                        <div className="text-xs text-slate-500">
                          {order.paymentStatus === 'paid' ? 'Prepaid' : 'Collect COD'}
                        </div>
                        <div className="text-base font-bold text-slate-900 dark:text-white">
                          {formatPkr(order.paymentStatus === 'paid' ? 0 : codDue)}
                        </div>
                      </div>
                    </div>

                    <div className="rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-3 space-y-1.5 text-xs">
                      <div className="flex items-start gap-2 text-slate-700 dark:text-slate-200">
                        <MapPin className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0 mt-0.5" />
                        <div>
                          <div className="font-semibold">
                            {order.deliveryAddress || 'Sample Delivery Address (Demo)'}
                          </div>
                          {order.deliveryInstructions && (
                            <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                              Note: {order.deliveryInstructions}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="pt-1.5 border-t border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300">
                        Items: {order.items.map((i) => `${i.quantity}x ${i.name}`).join(', ')}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <StaffActionButton
                        variant="secondary"
                        size="sm"
                        onClick={() => handleSimulatedContact(order, 'call')}
                      >
                        <Phone className="w-3.5 h-3.5" />
                        <span>Simulate Call</span>
                      </StaffActionButton>
                      <StaffActionButton
                        variant="secondary"
                        size="sm"
                        onClick={() => handleSimulatedContact(order, 'whatsapp')}
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        <span>Simulate WhatsApp</span>
                      </StaffActionButton>

                      <div className="flex-1" />

                      {(order.status === 'ready' || order.status === 'preparing') && (
                        <StaffActionButton
                          variant="primary"
                          size="sm"
                          data-testid={`demo-rider-start-${order.orderNumber}`}
                          onClick={() => handleStartDelivery(order)}
                        >
                          <Bike className="w-3.5 h-3.5" />
                          <span>Accept &amp; Start Delivery</span>
                        </StaffActionButton>
                      )}

                      {order.status === 'dispatched' && (
                        <StaffActionButton
                          variant="success"
                          size="sm"
                          data-testid={`demo-rider-deliver-${order.orderNumber}`}
                          onClick={() => handleMarkDelivered(order)}
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Mark Delivered</span>
                        </StaffActionButton>
                      )}

                      {order.status === 'delivered' && order.codStatus === 'collected_by_rider' && (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400">
                          <Wallet className="w-4 h-4" />
                          <span>
                            Collected {formatPkr(order.codCollectedPkr || 0)} — Hand over at Counter
                          </span>
                        </span>
                      )}
                    </div>
                  </StaffSurfaceCard>
                );
              })}
            </div>
          )
        ) : (
          <div className="space-y-3">
            <StaffSectionHeader
              eyebrow="Completed Trips"
              title="Demo Delivery History"
              subtitle="Orders delivered by the selected demo rider."
            />
            {completedDeliveries.length === 0 ? (
              <StaffSurfaceCard>
                <StaffEmptyState
                  icon={<History className="w-5 h-5" />}
                  title="No completed deliveries yet"
                  description="Mark an assigned demo delivery as Delivered to see it here."
                />
              </StaffSurfaceCard>
            ) : (
              completedDeliveries.map((order) => (
                <StaffSurfaceCard
                  key={order.id}
                  className="flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                        {order.orderNumber}
                      </span>
                      <StaffStatusIndicator
                        label={order.status.toUpperCase()}
                        tone={mapOrderStatusToTone(order.status)}
                      />
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {order.customerName} · {order.deliveryAddress}
                    </div>
                  </div>
                  <div className="text-right text-xs tabular-nums">
                    <div className="font-bold text-slate-900 dark:text-white">
                      {formatPkr(order.totalPkr)}
                    </div>
                    <div className="text-slate-500">{order.codStatus.replace(/_/g, ' ')}</div>
                  </div>
                </StaffSurfaceCard>
              ))
            )}
          </div>
        )}
      </main>

      {/* COD Collection Modal */}
      <StaffModal
        open={Boolean(codModalOrder)}
        onClose={() => setCodModalOrder(null)}
        title="Confirm Delivery & Cash Collection"
        subtitle={
          codModalOrder
            ? `${codModalOrder.orderNumber} · ${codModalOrder.customerName}`
            : undefined
        }
        maxWidthClass="max-w-sm"
        footer={
          <>
            <StaffActionButton variant="secondary" size="sm" onClick={() => setCodModalOrder(null)}>
              Cancel
            </StaffActionButton>
            <StaffActionButton
              variant="success"
              size="sm"
              data-testid="demo-rider-confirm-cod-btn"
              onClick={handleConfirmCodCollection}
            >
              Confirm Delivered &amp; Cash
            </StaffActionButton>
          </>
        }
      >
        <StaffInput
          label="Cash Collected from Customer (PKR)"
          type="number"
          min={0}
          value={codAmountInput}
          onChange={(e) => setCodAmountInput(e.target.value)}
          helperText="This balance will immediately appear in Demo Counter's Rider COD Handover queue."
        />
      </StaffModal>

      <StaffToastStack toasts={toasts} onDismiss={dismissDemoToast} />
    </div>
  );
};
