import React, {useEffect, useMemo, useState} from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  Minus,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import {formatPkr} from '../lib/format';
import {computeOrderPaymentSummary} from '../lib/paymentLedger';
import {hasRevisedOrderSincePrint, isOrderSlipPrinted} from '../lib/printOnceGuard';
import {resolveOrderDocId} from '../lib/orderDocumentRef';
import {getTableActiveOrder} from '../lib/counterOperations';
import type {
  DiningTable,
  Floor,
  MenuItem,
  OrderLineItem,
  OrderRecord,
  OrderType,
} from '../types';

export type CounterPosSheetView =
  | null
  | 'tables'
  | 'table_bill'
  | 'seat'
  | 'order'
  | 'settle'
  | 'phone'
  | 'direct'
  | 'about';

export type CounterTablePickMode = 'pick' | 'move' | 'merge';
export type DirectPayMethod = 'Cash' | 'Card' | 'Online';
export type SettlePayMethod = 'Cash' | 'EasyPaisa' | 'JazzCash';

export interface DirectSlipPreview {
  title: string;
  orderNumber: string;
  orderTypeLabel: string;
  tableLabel?: string;
  paymentMethod: string;
  lines: Array<{qty: number; name: string; totalPkr: number}>;
  note?: string;
  discountPkr: number;
  totalPkr: number;
}

export interface CounterPosSheetsProps {
  view: CounterPosSheetView;
  onChangeView: (next: CounterPosSheetView) => void;
  onClose: () => void;

  // Table selection, move & merge
  tablePickMode: CounterTablePickMode;
  onChangeTablePickMode: (mode: CounterTablePickMode) => void;
  tables: DiningTable[];
  floors: Floor[];
  orders: OrderRecord[];
  selectedTable: DiningTable | null;
  activeTableOrder: OrderRecord | null;
  onPickFloorTable: (table: DiningTable, existingOrder: OrderRecord | null) => void;
  onOpenAdvancedTablesModal: () => void;
  onAddItemsToTableFromSheet: (table: DiningTable, order: OrderRecord | null) => void;
  onFreeOrphanTable: (table: DiningTable) => Promise<void>;

  // Seat guests
  guestCount: number;
  onChangeGuestCount: (count: number) => void;
  serverDraft: string;
  onChangeServerDraft: (name: string) => void;
  onConfirmOpenSeatTab: () => void;

  // Order & cart
  orderType: OrderType;
  onChangeOrderType: (type: OrderType) => void;
  cart: OrderLineItem[];
  cartItemCount: number;
  cartSubtotal: number;
  deliveryFeePkr: number;
  cartTotal: number;
  onUpdateCartLineQty: (lineId: string, delta: number) => void;
  onClearCart: () => void;
  onAddCustomLineItem: (name: string, amountPkr: number) => void;
  menuItems: MenuItem[];
  onQuickAddMenuItem: (item: MenuItem) => void;

  // Customer & notes
  customerName: string;
  onChangeCustomerName: (v: string) => void;
  customerPhone: string;
  onChangeCustomerPhone: (v: string) => void;
  deliveryAddress: string;
  onChangeDeliveryAddress: (v: string) => void;
  orderNote: string;
  onChangeOrderNote: (v: string) => void;
  posPayStatus: 'unpaid' | 'paid';
  onChangePosPayStatus: (v: 'unpaid' | 'paid') => void;

  // Actions
  submittingOrder: boolean;
  onFireOrSubmitOrder: (opts: {
    slipType: 'kitchen' | 'bill';
    discountPkr?: number;
    paymentMethodOverride?: DirectPayMethod;
    printBothKitchenAndBill?: boolean;
  }) => Promise<DirectSlipPreview | null>;
  onPrintExistingOrderSlip: (
    order: OrderRecord,
    slipType: 'kitchen' | 'bill',
    duplicate?: boolean,
  ) => Promise<void>;
  onMarkTableServed: (table: DiningTable, order: OrderRecord) => Promise<void>;
  onSettleOccupiedTable: (
    table: DiningTable,
    order: OrderRecord,
    method: SettlePayMethod,
    discountPkr: number,
  ) => Promise<void>;
  onRequestCancelOrBumpTable: (table: DiningTable, order: OrderRecord) => void;

  // About / Sync
  buildVersion: string;
  printModeLabel: string;
  isOnline: boolean;
  pendingSyncCount: number;
  onCheckUpdatesAndSync: () => Promise<void>;
  pushToast: (type: 'success' | 'error' | 'warning' | 'info', msg: string) => void;
}

function computeChairDots(isRound: boolean, seats: number): Array<{left: string; top: string}> {
  if (isRound) {
    const base = [
      {left: 'calc(50% - 5.5px)', top: '-9px'},
      {left: 'calc(50% - 5.5px)', top: 'calc(100% - 2px)'},
      {left: '-9px', top: 'calc(50% - 5.5px)'},
      {left: 'calc(100% - 2px)', top: 'calc(50% - 5.5px)'},
    ];
    if (seats >= 6) {
      base.push(
        {left: '10px', top: '4px'},
        {left: 'calc(100% - 21px)', top: '4px'},
      );
    }
    return base;
  }
  if (seats >= 6) {
    return [
      {left: '18px', top: '-9px'},
      {left: 'calc(50% - 5.5px)', top: '-9px'},
      {left: 'calc(100% - 29px)', top: '-9px'},
      {left: '18px', top: 'calc(100% - 2px)'},
      {left: 'calc(50% - 5.5px)', top: 'calc(100% - 2px)'},
      {left: 'calc(100% - 29px)', top: 'calc(100% - 2px)'},
    ];
  }
  return [
    {left: '26px', top: '-9px'},
    {left: 'calc(100% - 37px)', top: '-9px'},
    {left: '26px', top: 'calc(100% - 2px)'},
    {left: 'calc(100% - 37px)', top: 'calc(100% - 2px)'},
  ];
}

function orderTypeLabel(t: OrderType): 'Dine-In' | 'Takeaway' | 'Delivery' {
  if (t === 'dine_in') return 'Dine-In';
  if (t === 'takeaway') return 'Takeaway';
  return 'Delivery';
}

export const CounterPosSheets: React.FC<CounterPosSheetsProps> = ({
  view,
  onChangeView,
  onClose,
  tablePickMode,
  onChangeTablePickMode,
  tables,
  floors,
  orders,
  selectedTable,
  activeTableOrder,
  onPickFloorTable,
  onOpenAdvancedTablesModal,
  onAddItemsToTableFromSheet,
  onFreeOrphanTable,
  guestCount,
  onChangeGuestCount,
  serverDraft,
  onChangeServerDraft,
  onConfirmOpenSeatTab,
  orderType,
  onChangeOrderType,
  cart,
  cartItemCount,
  cartSubtotal,
  deliveryFeePkr,
  cartTotal,
  onUpdateCartLineQty,
  onClearCart,
  onAddCustomLineItem,
  menuItems,
  onQuickAddMenuItem,
  customerName,
  onChangeCustomerName,
  customerPhone,
  onChangeCustomerPhone,
  deliveryAddress,
  onChangeDeliveryAddress,
  orderNote,
  onChangeOrderNote,
  posPayStatus,
  onChangePosPayStatus,
  submittingOrder,
  onFireOrSubmitOrder,
  onPrintExistingOrderSlip,
  onMarkTableServed,
  onSettleOccupiedTable,
  onRequestCancelOrBumpTable,
  buildVersion,
  printModeLabel,
  isOnline,
  pendingSyncCount,
  onCheckUpdatesAndSync,
  pushToast,
}) => {
  const [selectedFloorId, setSelectedFloorId] = useState<string>('all');
  const [cancelArmed, setCancelArmed] = useState<boolean>(false);
  const [freeingOrphanBusy, setFreeingOrphanBusy] = useState<boolean>(false);

  // Settle sub-sheet state
  const [settleMethod, setSettleMethod] = useState<SettlePayMethod>('Cash');
  const [settleDiscountInput, setSettleDiscountInput] = useState<string>('');
  const [settlingBusy, setSettlingBusy] = useState<boolean>(false);

  // Direct Order state
  const [customOpen, setCustomOpen] = useState<boolean>(false);
  const [customName, setCustomName] = useState<string>('');
  const [customAmount, setCustomAmount] = useState<string>('');
  const [directPayMethod, setDirectPayMethod] = useState<DirectPayMethod>('Cash');
  const [directDiscountInput, setDirectDiscountInput] = useState<string>('');
  const [directQuickSearch, setDirectQuickSearch] = useState<string>('');
  const [directSlipPreview, setDirectSlipPreview] = useState<DirectSlipPreview | null>(null);

  // Reset transient arming on view change & allow Escape to close
  useEffect(() => {
    setCancelArmed(false);
    if (view === 'settle' && activeTableOrder) {
      setSettleDiscountInput(
        activeTableOrder.discountPkr ? String(activeTableOrder.discountPkr) : '',
      );
    }
  }, [view, activeTableOrder]);

  useEffect(() => {
    if (!view) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [view, onClose]);

  const floorOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of floors) {
      if (f.id && f.name) map.set(f.id, f.name);
    }
    for (const t of tables) {
      const fid = t.floorId || 'hall';
      if (!map.has(fid)) {
        map.set(fid, fid === 'hall' ? 'Hall' : fid.replace(/[_-]+/g, ' '));
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({id, name}));
  }, [floors, tables]);

  useEffect(() => {
    if (selectedFloorId !== 'all' && !floorOptions.some((f) => f.id === selectedFloorId)) {
      setSelectedFloorId('all');
    }
  }, [floorOptions, selectedFloorId]);

  const floorTables = useMemo(() => {
    if (selectedFloorId === 'all') return tables;
    return tables.filter((t) => (t.floorId || 'hall') === selectedFloorId);
  }, [tables, selectedFloorId]);

  const floorNameById = useMemo(() => {
    const m = new Map<string, string>();
    floorOptions.forEach((f) => m.set(f.id, f.name));
    return m;
  }, [floorOptions]);

  const directQuickMatches = useMemo(() => {
    const q = directQuickSearch.trim().toLowerCase();
    if (!q) return [];
    return menuItems
      .filter((m) => m.available !== false && m.name.toLowerCase().includes(q))
      .slice(0, 6);
  }, [directQuickSearch, menuItems]);

  if (!view) return null;

  const isWhiteSheet = view === 'tables' || view === 'seat';
  const isFullDirect = view === 'direct';

  const firedSubtotal = activeTableOrder && orderType === 'dine_in' ? activeTableOrder.totalPkr : 0;
  const combinedTotal = cartTotal + firedSubtotal;

  const directDiscountPkr = Math.max(0, Math.round(Number(directDiscountInput) || 0));
  const directNetTotal = Math.max(0, cartTotal - directDiscountPkr);

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-950/75 backdrop-blur-xs flex items-end sm:items-center justify-center"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Counter POS ${view}`}
        onClick={(e) => e.stopPropagation()}
        style={{
          paddingBottom: isFullDirect
            ? 'calc(18px + env(safe-area-inset-bottom, 0px))'
            : 'calc(16px + env(safe-area-inset-bottom, 0px))',
          paddingTop: isFullDirect ? 'calc(14px + env(safe-area-inset-top, 0px))' : undefined,
        }}
        className={`w-full ${
          isFullDirect
            ? 'max-w-[560px] h-full sm:h-[94vh] rounded-none sm:rounded-[24px]'
            : 'max-w-[520px] max-h-[92vh] rounded-t-[24px] sm:rounded-[24px]'
        } overflow-y-auto px-4 pt-4 transition-all ${
          isWhiteSheet ? 'cpos-sheet-white' : 'cpos-sheet-navy'
        }`}
      >
        {/* ================================================================
            VIEW 1: WHITE FLOOR TABLE SELECTOR (pick / move / merge)
            ================================================================ */}
        {view === 'tables' && (
          <div>
            <div className="flex items-center gap-2.5 mb-3">
              {tablePickMode !== 'pick' && (
                <button
                  type="button"
                  aria-label="Back to Table Bill"
                  onClick={() => {
                    onChangeTablePickMode('pick');
                    onChangeView(activeTableOrder ? 'table_bill' : 'order');
                  }}
                  className="w-9 h-9 rounded-[11px] border border-[#dde1e8] bg-white text-[#1d2538] grid place-items-center font-bold cursor-pointer shrink-0"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
              )}
              <div className="flex-1 min-w-0">
                <h3 className="text-[17px] font-extrabold text-[#1d2538]">
                  {tablePickMode === 'pick'
                    ? 'Tables (Dine-In & Local POS)'
                    : tablePickMode === 'move'
                      ? `Move Table ${selectedTable?.number || ''} to...`
                      : `Merge Table ${selectedTable?.number || ''} into...`}
                </h3>
                <p className="text-xs text-[#5a657d] mt-0.5">
                  Green = free · Red = occupied (tap table for Bill, Print, Add Item &amp; Free)
                </p>
              </div>
              <button
                type="button"
                aria-label="Close table selector"
                onClick={onClose}
                className="w-9 h-9 rounded-[11px] border border-[#dde1e8] bg-white text-[#1d2538] grid place-items-center cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 flex-wrap mb-2">
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-1">
                <button
                  type="button"
                  onClick={() => setSelectedFloorId('all')}
                  className={`px-4 py-2 rounded-full border text-xs font-extrabold whitespace-nowrap cursor-pointer transition ${
                    selectedFloorId === 'all'
                      ? 'bg-[#20a53a] border-[#20a53a] text-white shadow-xs'
                      : 'bg-white border-[#dde1e8] text-[#1d2538]'
                  }`}
                >
                  All ({tables.length})
                </button>
                {floorOptions.map((fl) => {
                  const active = selectedFloorId === fl.id;
                  return (
                    <button
                      key={fl.id}
                      type="button"
                      onClick={() => setSelectedFloorId(fl.id)}
                      className={`px-4 py-2 rounded-full border text-xs font-extrabold whitespace-nowrap cursor-pointer transition ${
                        active
                          ? 'bg-[#20a53a] border-[#20a53a] text-white shadow-xs'
                          : 'bg-white border-[#dde1e8] text-[#1d2538]'
                      }`}
                    >
                      {fl.name}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAdvancedTablesModal();
                }}
                className="px-3 py-1.5 rounded-full border border-[#dde1e8] bg-white hover:bg-slate-100 text-[#1d2538] text-[11px] font-extrabold cursor-pointer whitespace-nowrap"
              >
                Split / 3D Manager →
              </button>
            </div>

            {floorTables.length === 0 ? (
              <div className="py-14 text-center text-sm font-semibold text-[#5a657d]">
                No tables configured on this floor yet.
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-9 py-8 px-3 min-h-[300px] place-items-center">
                {floorTables.map((tbl) => {
                  const existingOrd = getTableActiveOrder(tbl, orders);
                  const isBusy = tbl.status === 'occupied' || Boolean(existingOrd);
                  const isRound = tbl.shape === 'round';
                  const seats = tbl.seats || 4;
                  const dots = computeChairDots(isRound, seats);
                  const isSelected = selectedTable?.id === tbl.id;

                  return (
                    <button
                      key={tbl.id}
                      type="button"
                      onClick={() => onPickFloorTable(tbl, existingOrd)}
                      className={`cpos-floor-table ${isRound ? 'is-round' : ''} ${
                        isBusy ? 'is-busy' : ''
                      } ${isSelected ? 'is-selected' : ''}`}
                    >
                      {dots.map((d, idx) => (
                        <i
                          key={idx}
                          className="cpos-chair-dot"
                          style={{left: d.left, top: d.top}}
                        />
                      ))}
                      <span className="text-[19px] font-black leading-none">{tbl.number}</span>
                      <span className="text-[11px] font-bold mt-1 opacity-85 px-1 text-center leading-tight">
                        {isBusy
                          ? existingOrd
                            ? 'View Bill'
                            : 'Tap to Free'
                          : `${seats} seats`}
                      </span>
                      {isBusy && existingOrd && (
                        <span className="text-[10px] font-extrabold mt-0.5 tabular-nums">
                          {formatPkr(existingOrd.totalPkr)}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ================================================================
            VIEW 1B: DEDICATED TABLE BILL, VIEW ORDER, ADD ITEM, PRINT & FREE SHEET
            (Opens immediately whenever an occupied table is clicked in Tables)
            ================================================================ */}
        {view === 'table_bill' && selectedTable && (
          <div>
            <div className="flex items-center gap-2.5 mb-3">
              <button
                type="button"
                aria-label="Back to tables"
                onClick={() => {
                  onChangeTablePickMode('pick');
                  onChangeView('tables');
                }}
                className="cpos-ib !bg-[#153e9e] !border-[#3d63b8] !text-white"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-lg font-extrabold text-white">
                    Table {selectedTable.number}
                  </h3>
                  <span className="px-2 py-0.5 rounded-full bg-rose-500/25 border border-rose-400/50 text-rose-200 text-[10px] font-extrabold uppercase">
                    {activeTableOrder ? 'Occupied · Active Bill' : 'Occupied · No Open Bill'}
                  </span>
                </div>
                <p className="text-xs text-blue-200/80 mt-0.5 truncate">
                  {floorNameById.get(selectedTable.floorId || 'hall') ||
                    selectedTable.floorName ||
                    'Hall'}{' '}
                  ·{' '}
                  {selectedTable.guestCount ||
                    activeTableOrder?.guestCount ||
                    selectedTable.seats ||
                    4}{' '}
                  guests
                  {activeTableOrder ? ` · Order #${activeTableOrder.orderNumber}` : ''}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close table bill"
                onClick={onClose}
                className="cpos-ib !bg-[#153e9e] !border-[#3d63b8] !text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {activeTableOrder ? (
              (() => {
                const ordDocId = resolveOrderDocId(activeTableOrder);
                const billSummary = computeOrderPaymentSummary(activeTableOrder);
                const totalUnits = (activeTableOrder.items || []).reduce(
                  (sum, it) => sum + Math.max(1, Number(it.quantity || 1)),
                  0,
                );
                const kotDone = isOrderSlipPrinted({
                  orderId: ordDocId,
                  slipType: 'kitchen',
                  orderRevision: activeTableOrder.orderRevision,
                  kitchenPrintCount: activeTableOrder.kitchenPrintCount,
                  kitchenPrintedRevision: activeTableOrder.kitchenPrintedRevision,
                  lastAddOnId: activeTableOrder.lastAddOnId,
                  notes: activeTableOrder.notes,
                });
                const billDone = isOrderSlipPrinted({
                  orderId: ordDocId,
                  slipType: 'bill',
                  orderRevision: activeTableOrder.orderRevision,
                  customerPrintCount: activeTableOrder.customerPrintCount,
                  customerPrintedRevision: activeTableOrder.customerPrintedRevision,
                });
                const needsRevisedBill =
                  !billDone &&
                  hasRevisedOrderSincePrint({
                    orderRevision: activeTableOrder.orderRevision,
                    customerPrintedRevision: activeTableOrder.customerPrintedRevision,
                    customerPrintCount: activeTableOrder.customerPrintCount,
                  });

                return (
                  <div className="space-y-3">
                    {/* 1. Compact Bill Overview Card */}
                    <div className="p-3.5 rounded-2xl bg-[#08205c] border border-[#3d63b8] flex items-center justify-between gap-3">
                      <div>
                        <div className="text-[11px] font-bold text-blue-200">
                          Order #{activeTableOrder.orderNumber} · {totalUnits}{' '}
                          {totalUnits === 1 ? 'Item' : 'Items'}
                        </div>
                        <div className="text-2xl font-black text-[#45e8ac] tabular-nums mt-0.5">
                          {formatPkr(activeTableOrder.totalPkr)}
                        </div>
                        {(activeTableOrder.discountPkr || 0) > 0 && (
                          <div className="text-[10px] font-bold text-cyan-300">
                            Discount applied: {formatPkr(activeTableOrder.discountPkr || 0)}
                          </div>
                        )}
                      </div>

                      <div className="text-right space-y-1">
                        <div
                          className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-extrabold tabular-nums ${
                            billSummary.remainingBalancePkr === 0
                              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                              : 'bg-amber-400/20 text-amber-200 border border-amber-400/40'
                          }`}
                        >
                          {billSummary.remainingBalancePkr === 0
                            ? 'Paid in full'
                            : `Due ${formatPkr(billSummary.remainingBalancePkr)}`}
                        </div>
                        <div
                          className={`text-[11px] font-bold ${
                            billDone
                              ? 'text-[#45e8ac]'
                              : needsRevisedBill
                                ? 'text-amber-300'
                                : 'text-blue-200/80'
                          }`}
                        >
                          {billDone
                            ? 'Bill Printed ✓'
                            : needsRevisedBill
                              ? 'Revised Bill Ready'
                              : 'Bill Not Printed'}
                        </div>
                        <div>
                          {activeTableOrder.isServed ? (
                            <span className="inline-block px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-extrabold">
                              Served ✓
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                void onMarkTableServed(selectedTable, activeTableOrder)
                              }
                              className="px-2.5 py-0.5 rounded-full bg-[#45e8ac]/20 hover:bg-[#45e8ac]/30 border border-[#45e8ac]/50 text-[#45e8ac] text-[10px] font-extrabold cursor-pointer"
                            >
                              Mark Served
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* 2. View Order — Full Itemized Table Bill */}
                    <div className="rounded-2xl bg-[#08205c]/85 border border-[#3457a3] p-3">
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <span className="text-[11px] font-extrabold tracking-wider uppercase text-blue-200">
                          Table Order Items ({totalUnits})
                        </span>
                        {activeTableOrder.customerName &&
                          !activeTableOrder.customerName.startsWith('Table ') && (
                            <span className="text-[11px] font-bold text-[#22e0ff] truncate">
                              {activeTableOrder.customerName}
                              {activeTableOrder.customerPhone
                                ? ` · ${activeTableOrder.customerPhone}`
                                : ''}
                            </span>
                          )}
                      </div>

                      <div className="divide-y divide-white/10 max-h-52 overflow-y-auto pr-0.5">
                        {(activeTableOrder.items || []).map((it) => (
                          <div
                            key={it.lineId}
                            className="flex items-center justify-between gap-2 py-2 text-xs font-bold text-white"
                          >
                            <span className="min-w-0 truncate">
                              <strong className="text-[#45e8ac] tabular-nums">
                                {it.quantity}×
                              </strong>{' '}
                              {it.name}
                              {it.isAddOn && (
                                <span className="ml-1.5 px-1.5 py-0.2 rounded bg-amber-400/20 text-amber-200 text-[9px] font-extrabold">
                                  +ADD
                                </span>
                              )}
                            </span>
                            <span className="text-blue-100 shrink-0 tabular-nums">
                              {formatPkr(it.lineTotalPkr)}
                            </span>
                          </div>
                        ))}
                      </div>

                      {activeTableOrder.notes && (
                        <div className="mt-2 pt-2 border-t border-white/10 text-[11px] font-semibold text-amber-200">
                          Note: {activeTableOrder.notes}
                        </div>
                      )}
                    </div>

                    {/* Optional: If cashier already selected new items in POS Cart, let them fire straight to this table */}
                    {cart.length > 0 && (
                      <div className="p-3 rounded-2xl bg-[#45e8ac]/15 border border-[#45e8ac]/55 space-y-2">
                        <div className="flex items-center justify-between text-xs font-extrabold text-white">
                          <span>
                            New Cart Items Ready ({cartItemCount}{' '}
                            {cartItemCount === 1 ? 'item' : 'items'})
                          </span>
                          <span className="text-[#45e8ac] tabular-nums">
                            +{formatPkr(cartSubtotal)}
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={submittingOrder}
                          onClick={() => void onFireOrSubmitOrder({slipType: 'kitchen'})}
                          className="w-full h-[46px] rounded-xl bg-[#45e8ac] hover:bg-[#35daa0] text-[#0b1d45] font-black text-xs cursor-pointer disabled:opacity-60"
                        >
                          {submittingOrder
                            ? 'Adding to Table...'
                            : `Confirm Add ${cartItemCount} Item(s) to Table ${selectedTable.number} & Print KOT`}
                        </button>
                      </div>
                    )}

                    {/* 3. Primary Table Management Actions: ADD ITEM | FREE / CLEAR TABLE | PRINT BILL */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-0.5">
                      <button
                        type="button"
                        onClick={() =>
                          onAddItemsToTableFromSheet(selectedTable, activeTableOrder)
                        }
                        className="min-h-[50px] px-3.5 py-2.5 rounded-[14px] bg-amber-400 hover:bg-amber-300 text-[#0b1d45] font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98] transition"
                      >
                        <Plus className="w-4 h-4 stroke-[2.6]" />
                        <span>ADD ITEM</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (cart.length > 0) {
                            pushToast(
                              'warning',
                              'Pehle cart wale naye items Table mein add ya clear karein.',
                            );
                            return;
                          }
                          onChangeView('settle');
                        }}
                        className="min-h-[50px] px-3.5 py-2.5 rounded-[14px] bg-[#45e8ac] hover:bg-[#35daa0] text-[#0b1d45] font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98] transition shadow-md"
                      >
                        <CheckCircle2 className="w-4 h-4 stroke-[2.4]" />
                        <span>FREE / CLEAR TABLE</span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          void onPrintExistingOrderSlip(
                            activeTableOrder,
                            'bill',
                            billDone,
                          )
                        }
                        className="min-h-[50px] px-3.5 py-2.5 rounded-[14px] bg-[#22e0ff] hover:bg-[#13cdf0] text-[#0b1d45] font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98] transition"
                      >
                        <Printer className="w-4 h-4 stroke-[2.3]" />
                        <span>
                          {billDone
                            ? 'REPRINT BILL'
                            : needsRevisedBill
                              ? 'PRINT REVISED BILL'
                              : 'PRINT BILL'}
                        </span>
                      </button>
                    </div>

                    {/* 4. Secondary Table Tools: Kitchen KOT | Move Table | Merge Table */}
                    <div className="grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          void onPrintExistingOrderSlip(
                            activeTableOrder,
                            'kitchen',
                            kotDone,
                          )
                        }
                        className="h-[42px] rounded-xl border border-[#3d63b8] bg-[#10285c] hover:bg-[#153373] text-white font-extrabold text-[11px] cursor-pointer"
                      >
                        {kotDone ? '🖨 Reprint KOT' : '🖨 Print KOT'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onChangeTablePickMode('move');
                          onChangeView('tables');
                        }}
                        className="h-[42px] rounded-xl border border-[#3d63b8] bg-[#10285c] hover:bg-[#153373] text-white font-extrabold text-[11px] cursor-pointer"
                      >
                        ↔ Move Table
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onChangeTablePickMode('merge');
                          onChangeView('tables');
                        }}
                        className="h-[42px] rounded-xl border border-[#3d63b8] bg-[#10285c] hover:bg-[#153373] text-white font-extrabold text-[11px] cursor-pointer"
                      >
                        ⇉ Merge
                      </button>
                    </div>
                  </div>
                );
              })()
            ) : (
              /* Orphan Occupied Table (Marked occupied in DB with no active open order — 1-tap Free Table!) */
              <div className="space-y-3">
                <div className="p-4 rounded-2xl bg-[#08205c] border border-amber-400/45 space-y-1.5">
                  <div className="flex items-center gap-2 text-sm font-extrabold text-amber-200">
                    <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
                    <span>No Active Unpaid Bill on Table {selectedTable.number}</span>
                  </div>
                  <p className="text-xs text-blue-100/85 leading-relaxed">
                    Yeh table Occupied show ho raha hai magar is par koi active unpaid order nahi
                    hai. Aap ek click mein table ko <strong>Free (Green)</strong> kar sakte hain ya
                    naya order shuru kar sakte hain.
                  </p>
                </div>

                <button
                  type="button"
                  disabled={freeingOrphanBusy}
                  onClick={async () => {
                    setFreeingOrphanBusy(true);
                    try {
                      await onFreeOrphanTable(selectedTable);
                      onChangeView('tables');
                    } finally {
                      setFreeingOrphanBusy(false);
                    }
                  }}
                  className="w-full h-[54px] rounded-[16px] bg-[#45e8ac] hover:bg-[#35daa0] text-[#0b1d45] font-black text-[15px] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 shadow-lg"
                >
                  <CheckCircle2 className="w-5 h-5" />
                  <span>
                    {freeingOrphanBusy
                      ? 'Freeing Table...'
                      : `Free Table ${selectedTable.number} (Make Green)`}
                  </span>
                </button>

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => onChangeView('seat')}
                    className="h-[48px] rounded-[14px] bg-amber-400 hover:bg-amber-300 text-[#0b1d45] font-extrabold text-xs cursor-pointer"
                  >
                    + Start New Order
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeView('tables')}
                    className="h-[48px] rounded-[14px] border border-[#3d63b8] bg-[#10285c] text-white font-extrabold text-xs cursor-pointer"
                  >
                    Back to Tables
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ================================================================
            VIEW 2: WHITE SEAT GUESTS SHEET (Interactive chair grid + stepper)
            ================================================================ */}
        {view === 'seat' && selectedTable && (
          <div>
            <div className="flex items-center gap-2.5 mb-3">
              <button
                type="button"
                aria-label="Back to tables"
                onClick={() => onChangeView('tables')}
                className="w-9 h-9 rounded-[11px] border border-[#dde1e8] bg-white text-[#1d2538] grid place-items-center cursor-pointer shrink-0"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <div className="flex-1 min-w-0">
                <h3 className="text-[17px] font-extrabold text-[#1d2538]">
                  Seat guests · Table {selectedTable.number}
                </h3>
                <p className="text-xs text-[#5a657d] mt-0.5">
                  Seats up to {Math.max(4, selectedTable.seats || 4)} · set how many are seated
                </p>
              </div>
              <button
                type="button"
                aria-label="Close seat guests"
                onClick={onClose}
                className="w-9 h-9 rounded-[11px] border border-[#dde1e8] bg-white text-[#1d2538] grid place-items-center cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Chair-Around-Disc Diagram */}
            <div
              className="grid justify-center place-items-center gap-3 my-3"
              style={{gridTemplate: '46px 146px 46px / 46px 146px 46px'}}
            >
              {(
                [
                  {col: 2, row: 1, seatIdx: 1},
                  {col: 3, row: 2, seatIdx: 2},
                  {col: 1, row: 2, seatIdx: 3},
                  {col: 2, row: 3, seatIdx: 4},
                  {col: 1, row: 1, seatIdx: 5},
                  {col: 3, row: 1, seatIdx: 6},
                  {col: 1, row: 3, seatIdx: 7},
                  {col: 3, row: 3, seatIdx: 8},
                ] as const
              )
                .slice(0, Math.max(4, Math.min(8, Math.max(selectedTable.seats || 4, guestCount))))
                .map((pos) => {
                  const filled = pos.seatIdx <= guestCount;
                  return (
                    <button
                      key={pos.seatIdx}
                      type="button"
                      aria-label={`Set ${pos.seatIdx} guests`}
                      onClick={() => onChangeGuestCount(pos.seatIdx)}
                      style={{gridArea: `${pos.row} / ${pos.col}`}}
                      className={`w-10 h-10 rounded-[10px] border transition cursor-pointer ${
                        filled
                          ? 'bg-[#20b83f] border-[#199933] text-white shadow-xs'
                          : 'bg-[#e3e6ea] border-[#d3d8e0] text-transparent'
                      } text-xs font-extrabold grid place-items-center`}
                    >
                      {filled ? pos.seatIdx : ''}
                    </button>
                  );
                })}

              <div
                style={{gridArea: '2 / 2'}}
                className="w-[146px] h-[146px] rounded-full border-2 border-[#dde1e8] bg-white shadow-inner flex flex-col items-center justify-center text-center"
              >
                <span className="text-[30px] font-black text-[#1d2538] leading-none">
                  {selectedTable.number}
                </span>
                <span className="text-[11px] font-extrabold tracking-widest text-[#6b768e] mt-1">
                  TABLE
                </span>
              </div>
            </div>

            {/* Large Guest Stepper */}
            <div className="flex items-center justify-center gap-4 my-3 text-center">
              <button
                type="button"
                aria-label="Decrease guests"
                onClick={() => onChangeGuestCount(Math.max(1, guestCount - 1))}
                className="w-[58px] h-[58px] rounded-[16px] border border-[#dde1e8] bg-white text-[#1d2538] text-2xl font-bold grid place-items-center cursor-pointer active:scale-95"
              >
                <Minus className="w-5 h-5" />
              </button>
              <div className="w-[104px]">
                <strong className="text-[36px] font-black text-[#1d2538] leading-none tabular-nums block">
                  {guestCount}
                </strong>
                <small className="text-[11px] font-extrabold tracking-wider text-[#6b768e]">
                  GUESTS
                </small>
              </div>
              <button
                type="button"
                aria-label="Increase guests"
                onClick={() => onChangeGuestCount(Math.min(30, guestCount + 1))}
                className="w-[58px] h-[58px] rounded-[16px] border border-[#dde1e8] bg-white text-[#1d2538] text-2xl font-bold grid place-items-center cursor-pointer active:scale-95"
              >
                <Plus className="w-5 h-5" />
              </button>
            </div>

            {/* Quick Presets */}
            <div className="flex items-center justify-center gap-2.5 my-3">
              {[1, 2, 4, 6].map((n) => {
                const active = guestCount === n;
                return (
                  <button
                    key={n}
                    type="button"
                    onClick={() => onChangeGuestCount(n)}
                    className={`w-[54px] h-[50px] rounded-[14px] border text-base font-extrabold cursor-pointer transition ${
                      active
                        ? 'bg-[#20a53a] border-[#20a53a] text-white shadow-xs'
                        : 'bg-white border-[#dde1e8] text-[#1d2538]'
                    }`}
                  >
                    {n}
                  </button>
                );
              })}
            </div>

            <input
              type="text"
              value={serverDraft}
              onChange={(e) => onChangeServerDraft(e.target.value)}
              placeholder="Server name (optional) — e.g. Bilal"
              className="w-full px-4 py-3.5 rounded-[14px] border border-[#dde1e8] bg-white text-[#1d2538] placeholder:text-[#7c869c] text-sm font-semibold outline-none focus:border-[#20a53a]"
            />

            <div className="flex items-center justify-center gap-2 flex-wrap my-3.5">
              <span className="px-4 py-2 rounded-full bg-[#20a53a] text-white text-xs font-extrabold">
                Dine-in
              </span>
              <span className="px-4 py-2 rounded-full border border-[#dde1e8] bg-white text-[#1d2538] text-xs font-extrabold">
                Table {selectedTable.number}
              </span>
              <span className="px-4 py-2 rounded-full border border-[#dde1e8] bg-white text-[#1d2538] text-xs font-extrabold">
                {guestCount} {guestCount === 1 ? 'guest' : 'guests'}
              </span>
            </div>

            {cart.length > 0 ? (
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={submittingOrder}
                  onClick={() => void onFireOrSubmitOrder({slipType: 'kitchen'})}
                  className="w-full h-[54px] rounded-[16px] bg-[#20a53a] hover:bg-[#1a8d30] text-white font-extrabold text-[15px] cursor-pointer shadow-md active:scale-[0.99] transition disabled:opacity-60"
                >
                  {submittingOrder
                    ? 'Saving Table Order...'
                    : `Place Order on Table ${selectedTable.number} (${formatPkr(cartSubtotal)}) & Print KOT →`}
                </button>
                <button
                  type="button"
                  onClick={onConfirmOpenSeatTab}
                  className="w-full h-[44px] rounded-[14px] border border-[#dde1e8] bg-white text-[#1d2538] font-extrabold text-xs cursor-pointer"
                >
                  Add More Dishes First →
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={onConfirmOpenSeatTab}
                className="w-full h-[54px] rounded-[16px] bg-[#20a53a] hover:bg-[#1a8d30] text-white font-extrabold text-[15px] cursor-pointer shadow-md active:scale-[0.99] transition"
              >
                Start Order on Table {selectedTable.number} (Open Menu) →
              </button>
            )}
          </div>
        )}

        {/* ================================================================
            VIEW 3: ROYAL SAPPHIRE ORDER REVIEW & TABLE TAB SHEET
            ================================================================ */}
        {view === 'order' && (
          <div>
            <div className="flex items-center gap-2 mb-3">
              <div className="flex-1 min-w-0">
                <h3 className="text-lg font-extrabold text-white">Order</h3>
                <p className="text-xs text-blue-200/80">
                  {cartItemCount} new {cartItemCount === 1 ? 'item' : 'items'}
                  {orderType === 'dine_in' && selectedTable
                    ? ` · Table ${selectedTable.number} (${guestCount}g)`
                    : ` · ${orderTypeLabel(orderType)}`}
                </p>
              </div>
              <button
                type="button"
                aria-label="Attach customer"
                title="Attach customer phone & name"
                onClick={() => onChangeView('phone')}
                className="cpos-ib !bg-[#153e9e] !border-[#3d63b8] !text-white"
              >
                <UserPlus className="w-4 h-4" />
              </button>
              {cart.length > 0 && (
                <button
                  type="button"
                  aria-label="Clear cart"
                  title="Clear new cart items"
                  onClick={onClearCart}
                  className="cpos-ib !bg-rose-500/20 !border-rose-400/45 !text-rose-200"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                aria-label="Close order sheet"
                onClick={onClose}
                className="cpos-ib !bg-[#153e9e] !border-[#3d63b8] !text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Order Type + Quick Table Pill */}
            <div className="flex items-center gap-2 flex-wrap mb-3">
              <div className="cpos-seg flex-1">
                {(['dine_in', 'takeaway', 'delivery'] as OrderType[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => onChangeOrderType(m)}
                    className={`flex-1 ${orderType === m ? 'is-on' : ''}`}
                  >
                    {orderTypeLabel(m)}
                  </button>
                ))}
              </div>
              {orderType === 'dine_in' && (
                <button
                  type="button"
                  onClick={() => {
                    onChangeTablePickMode('pick');
                    onChangeView('tables');
                  }}
                  className="h-[44px] px-3.5 rounded-[12px] border border-[#3d63b8] bg-[#08205c] text-white text-xs font-extrabold cursor-pointer whitespace-nowrap"
                >
                  Table{' '}
                  <span className="text-[#45e8ac]">
                    {selectedTable ? selectedTable.number : 'pick'}
                  </span>{' '}
                  ▾
                </button>
              )}
            </div>

            {/* Attached Customer Pill */}
            {(customerName || customerPhone || deliveryAddress) && (
              <button
                type="button"
                onClick={() => onChangeView('phone')}
                className="w-full text-left px-3 py-2 mb-2.5 rounded-xl bg-[#08205c] border border-[#3457a3] text-xs text-blue-100 flex items-center justify-between gap-2 cursor-pointer"
              >
                <span className="truncate font-semibold">
                  Customer: {customerName || 'Guest'}
                  {customerPhone ? ` · ${customerPhone}` : ''}
                  {orderType === 'delivery' && deliveryAddress ? ` · ${deliveryAddress}` : ''}
                </span>
                <span className="text-[#45e8ac] font-extrabold shrink-0">Edit</span>
              </button>
            )}

            {/* Inline Customer Inputs if Takeaway/Delivery needs details */}
            {orderType !== 'dine_in' && (
              <div className="space-y-2 mb-3 p-3 rounded-2xl bg-[#08205c]/80 border border-[#2f529e]">
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={customerName}
                    onChange={(e) => onChangeCustomerName(e.target.value)}
                    placeholder="Customer Name *"
                    className="cpos-deep-field px-3 py-2.5 text-xs font-semibold w-full"
                  />
                  <input
                    type="tel"
                    value={customerPhone}
                    onChange={(e) => onChangeCustomerPhone(e.target.value)}
                    placeholder="Phone (03XXXXXXXXX) *"
                    className="cpos-deep-field px-3 py-2.5 text-xs font-semibold w-full"
                  />
                </div>
                {orderType === 'delivery' && (
                  <input
                    type="text"
                    value={deliveryAddress}
                    onChange={(e) => onChangeDeliveryAddress(e.target.value)}
                    placeholder="Delivery Address *"
                    className="cpos-deep-field px-3 py-2.5 text-xs font-semibold w-full"
                  />
                )}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => onChangePosPayStatus('unpaid')}
                    className={`py-2 rounded-xl border text-xs font-extrabold cursor-pointer ${
                      posPayStatus === 'unpaid'
                        ? 'bg-[#45e8ac] border-[#45e8ac] text-[#0b1d45]'
                        : 'bg-[#10285c] border-[#2b4786] text-white'
                    }`}
                  >
                    Cash / COD (Unpaid)
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangePosPayStatus('paid')}
                    className={`py-2 rounded-xl border text-xs font-extrabold cursor-pointer ${
                      posPayStatus === 'paid'
                        ? 'bg-[#22e0ff] border-[#22e0ff] text-[#0b1d45]'
                        : 'bg-[#10285c] border-[#2b4786] text-white'
                    }`}
                  >
                    Paid Online ✓
                  </button>
                </div>
              </div>
            )}

            {/* ON THIS TABLE: Already Fired Items */}
            {orderType === 'dine_in' && selectedTable && activeTableOrder && (
              <div className="mb-3 rounded-2xl bg-[#08205c]/85 border border-[#3457a3] p-3">
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className="text-[11px] font-extrabold tracking-wider uppercase text-[#45e8ac]">
                    ON THIS TABLE · #{activeTableOrder.orderNumber}
                  </span>
                  {activeTableOrder.isServed ? (
                    <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-extrabold">
                      Served ✓
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void onMarkTableServed(selectedTable, activeTableOrder)}
                      className="px-2.5 py-1 rounded-full bg-[#45e8ac]/20 hover:bg-[#45e8ac]/30 border border-[#45e8ac]/50 text-[#45e8ac] text-[10px] font-extrabold cursor-pointer"
                    >
                      Mark Served
                    </button>
                  )}
                </div>
                <div className="divide-y divide-white/10">
                  {(activeTableOrder.items || []).map((it) => (
                    <div
                      key={it.lineId}
                      className="flex items-center justify-between py-2 text-xs font-bold text-blue-50"
                    >
                      <span>
                        {it.quantity}× {it.name}
                      </span>
                      <span className="tabular-nums">{formatPkr(it.lineTotalPkr)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* NEW CART ITEMS */}
            {cart.length > 0 ? (
              <div className="divide-y divide-white/15 mb-3">
                {cart.map((line) => (
                  <div
                    key={line.lineId}
                    className="flex items-center justify-between gap-3 py-2.5 font-bold"
                  >
                    <div className="min-w-0">
                      <div className="text-sm text-white truncate">{line.name}</div>
                      <div className="text-[11px] text-blue-200/75 tabular-nums">
                        {formatPkr(line.unitPricePkr)} each
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-sm font-extrabold text-[#45e8ac] tabular-nums mb-1">
                        {formatPkr(line.lineTotalPkr)}
                      </div>
                      <div className="inline-flex items-center gap-1.5 border border-[#3d63b8] bg-[#08205c] rounded-xl px-1">
                        <button
                          type="button"
                          aria-label={`Decrease ${line.name}`}
                          onClick={() => onUpdateCartLineQty(line.lineId, -1)}
                          className="w-8 h-8 grid place-items-center text-lg font-bold text-white cursor-pointer"
                        >
                          −
                        </button>
                        <span className="min-w-[20px] text-center text-xs font-extrabold tabular-nums">
                          {line.quantity}
                        </span>
                        <button
                          type="button"
                          aria-label={`Increase ${line.name}`}
                          onClick={() => onUpdateCartLineQty(line.lineId, 1)}
                          className="w-8 h-8 grid place-items-center text-lg font-bold text-[#45e8ac] cursor-pointer"
                        >
                          +
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              !activeTableOrder && (
                <div className="py-8 my-2 rounded-2xl border border-dashed border-[#3d63b8] text-center text-xs font-bold text-blue-200/80">
                  No new items in cart yet — tap menu dishes to add.
                </div>
              )
            )}

            {/* Kitchen Note */}
            <input
              type="text"
              value={orderNote}
              onChange={(e) => onChangeOrderNote(e.target.value)}
              placeholder="Kitchen note (optional) — e.g. Less spicy, extra naan..."
              className="cpos-deep-field w-full px-3.5 py-3 text-xs font-semibold mb-3"
            />

            {/* Subtotal & Total */}
            <div className="border-t border-white/20 pt-2.5 space-y-1.5 mb-3">
              <div className="flex items-center justify-between text-xs font-bold text-blue-100">
                <span>Subtotal</span>
                <span className="tabular-nums">{formatPkr(cartSubtotal + firedSubtotal)}</span>
              </div>
              {deliveryFeePkr > 0 && (
                <div className="flex items-center justify-between text-xs font-bold text-blue-100">
                  <span>Delivery Fee</span>
                  <span className="tabular-nums">{formatPkr(deliveryFeePkr)}</span>
                </div>
              )}
              <div className="flex items-center justify-between pt-1">
                <span className="text-sm font-extrabold text-white">Total</span>
                <span className="text-[22px] font-black text-[#45e8ac] tabular-nums">
                  {formatPkr(combinedTotal)}
                </span>
              </div>
            </div>

            {/* Action Buttons: Occupied Table Tab vs New Order */}
            {orderType === 'dine_in' && selectedTable && activeTableOrder ? (
              <div className="space-y-2.5">
                {cart.length > 0 && (
                  <button
                    type="button"
                    disabled={submittingOrder}
                    onClick={() => void onFireOrSubmitOrder({slipType: 'kitchen'})}
                    className="w-full h-[54px] rounded-[16px] bg-[#45e8ac] hover:bg-[#35daa0] text-[#0b1d45] font-black text-[15px] cursor-pointer disabled:opacity-60 shadow-lg"
                  >
                    {submittingOrder
                      ? 'Firing to Kitchen...'
                      : `Fire ${formatPkr(cartSubtotal)} & Kitchen Print`}
                  </button>
                )}

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      onChangeTablePickMode('move');
                      onChangeView('tables');
                    }}
                    className="h-[48px] rounded-[14px] border border-[#3d63b8] bg-[#10285c] hover:bg-[#153373] text-white font-extrabold text-xs cursor-pointer"
                  >
                    ↔ Move table
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onChangeTablePickMode('merge');
                      onChangeView('tables');
                    }}
                    className="h-[48px] rounded-[14px] border border-[#3d63b8] bg-[#10285c] hover:bg-[#153373] text-white font-extrabold text-xs cursor-pointer"
                  >
                    ⇉ Merge
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  {(() => {
                    const kotDone = isOrderSlipPrinted({
                      orderId: resolveOrderDocId(activeTableOrder),
                      slipType: 'kitchen',
                      orderRevision: activeTableOrder.orderRevision,
                      kitchenPrintCount: activeTableOrder.kitchenPrintCount,
                      kitchenPrintedRevision: activeTableOrder.kitchenPrintedRevision,
                      lastAddOnId: activeTableOrder.lastAddOnId,
                      notes: activeTableOrder.notes,
                    });
                    const billDone = isOrderSlipPrinted({
                      orderId: resolveOrderDocId(activeTableOrder),
                      slipType: 'bill',
                      orderRevision: activeTableOrder.orderRevision,
                      customerPrintCount: activeTableOrder.customerPrintCount,
                      customerPrintedRevision: activeTableOrder.customerPrintedRevision,
                    });
                    return (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            void onPrintExistingOrderSlip(activeTableOrder, 'kitchen')
                          }
                          className="h-[46px] rounded-[14px] border border-[#3d63b8] bg-[#08205c] hover:bg-[#10285c] text-white font-extrabold text-xs cursor-pointer"
                        >
                          {kotDone ? 'KOT Printed ✓' : '🖨 Kitchen Print'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void onPrintExistingOrderSlip(activeTableOrder, 'bill')}
                          className="h-[46px] rounded-[14px] border border-[#3d63b8] bg-[#08205c] hover:bg-[#10285c] text-white font-extrabold text-xs cursor-pointer"
                        >
                          {billDone ? 'Bill Printed ✓' : '🧾 Print Bill'}
                        </button>
                      </>
                    );
                  })()}
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (cart.length > 0) {
                        pushToast('warning', 'Pehle naye items Fire karein ya Clear karein.');
                        return;
                      }
                      onChangeView('settle');
                    }}
                    className="h-[52px] rounded-[16px] bg-[#45e8ac] hover:bg-[#35daa0] text-[#0b1d45] font-black text-sm cursor-pointer"
                  >
                    Settle
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!cancelArmed) {
                        setCancelArmed(true);
                        return;
                      }
                      setCancelArmed(false);
                      onClose();
                      onRequestCancelOrBumpTable(selectedTable, activeTableOrder);
                    }}
                    className="h-[52px] rounded-[16px] border-2 border-[#ff6b5e] bg-transparent hover:bg-[#ff6b5e]/15 text-[#ff8a7a] font-extrabold text-sm cursor-pointer"
                  >
                    {cancelArmed ? 'Tap again' : 'Cancel tab'}
                  </button>
                </div>
              </div>
            ) : orderType === 'dine_in' && !selectedTable ? (
              <button
                type="button"
                onClick={() => {
                  onChangeTablePickMode('pick');
                  onChangeView('tables');
                }}
                className="w-full h-[54px] rounded-[16px] bg-[#45e8ac] hover:bg-[#35daa0] text-[#0b1d45] font-black text-[15px] cursor-pointer shadow-lg"
              >
                Open tab {formatPkr(cartTotal)} (Select Table) →
              </button>
            ) : (
              <div className="space-y-2.5">
                <button
                  type="button"
                  disabled={submittingOrder || cart.length === 0}
                  onClick={() => void onFireOrSubmitOrder({slipType: 'kitchen'})}
                  className="w-full h-[54px] rounded-[16px] bg-[#45e8ac] hover:bg-[#35daa0] text-[#0b1d45] font-black text-[15px] cursor-pointer disabled:opacity-50 shadow-lg"
                >
                  {submittingOrder
                    ? 'Saving...'
                    : orderType === 'dine_in'
                      ? `Open tab ${formatPkr(cartTotal)}`
                      : `Kitchen Print · ${formatPkr(cartTotal)}`}
                </button>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={submittingOrder || cart.length === 0}
                    onClick={() => void onFireOrSubmitOrder({slipType: 'bill'})}
                    className="h-[48px] rounded-[14px] bg-[#22e0ff] hover:bg-[#13cdf0] text-[#0b1d45] font-extrabold text-xs cursor-pointer disabled:opacity-50"
                  >
                    🧾 Print Bill
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeView('direct')}
                    className="h-[48px] rounded-[14px] border border-[#3d63b8] bg-[#10285c] hover:bg-[#153373] text-white font-extrabold text-xs cursor-pointer"
                  >
                    🛍 Direct Order
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ================================================================
            VIEW 4: CLEAR & FREE OCCUPIED TABLE SHEET (Settle Bill or Cancel & Free)
            ================================================================ */}
        {view === 'settle' && selectedTable && activeTableOrder && (
          <div>
            <div className="flex items-center gap-2.5 mb-3">
              <button
                type="button"
                aria-label="Back to table bill"
                onClick={() => onChangeView('table_bill')}
                className="cpos-ib !bg-[#153e9e] !border-[#3d63b8] !text-white"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <div className="flex-1 min-w-0">
                <h3 className="text-lg font-extrabold text-white">
                  Free / Clear Table {selectedTable.number}
                </h3>
                <p className="text-xs text-blue-200/80">
                  Order #{activeTableOrder.orderNumber} · Historical bill synced to Admin
                </p>
              </div>
              <button
                type="button"
                aria-label="Close settle"
                onClick={onClose}
                className="cpos-ib !bg-[#153e9e] !border-[#3d63b8] !text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {(() => {
              const disc = Math.max(0, Math.round(Number(settleDiscountInput) || 0));
              const netTotal = Math.max(
                0,
                (activeTableOrder.subtotalPkr || activeTableOrder.totalPkr) -
                  disc +
                  (activeTableOrder.taxPkr || 0) +
                  (activeTableOrder.extraChargesPkr || 0),
              );
              const previewSummary = computeOrderPaymentSummary({
                ...activeTableOrder,
                totalPkr: netTotal,
              });
              const isBalanceCleared = previewSummary.remainingBalancePkr === 0;

              return (
                <div className="space-y-3">
                  <div className="p-3.5 rounded-2xl bg-[#08205c] border border-[#3d63b8] space-y-1.5">
                    <div className="flex items-center justify-between text-xs text-blue-200">
                      <span>Order Status</span>
                      <span className="font-extrabold uppercase text-white">
                        {String(activeTableOrder.status || 'preparing')}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs text-blue-200">
                      <span>Total Bill</span>
                      <span className="font-extrabold text-white tabular-nums">
                        {formatPkr(netTotal)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-sm pt-1 border-t border-white/10">
                      <span className="font-extrabold text-white">Remaining Balance</span>
                      <strong
                        className={`text-xl font-black tabular-nums ${
                          isBalanceCleared ? 'text-[#45e8ac]' : 'text-amber-300'
                        }`}
                      >
                        {formatPkr(previewSummary.remainingBalancePkr)}
                      </strong>
                    </div>
                  </div>

                  {!isBalanceCleared && (
                    <>
                      <div>
                        <label className="block text-xs font-bold text-blue-200 mb-1.5">
                          Collect Payment Method
                        </label>
                        <div className="grid grid-cols-3 gap-2">
                          {(['Cash', 'EasyPaisa', 'JazzCash'] as SettlePayMethod[]).map((m) => (
                            <button
                              key={m}
                              type="button"
                              onClick={() => setSettleMethod(m)}
                              className={`h-[44px] rounded-xl border text-xs font-extrabold cursor-pointer ${
                                settleMethod === m
                                  ? 'bg-[#45e8ac] border-[#45e8ac] text-[#0b1d45]'
                                  : 'bg-[#08205c] border-[#3d63b8] text-white'
                              }`}
                            >
                              {m}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-blue-200 mb-1.5">
                          Discount (PKR, Optional)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={settleDiscountInput}
                          onChange={(e) => setSettleDiscountInput(e.target.value)}
                          placeholder="0"
                          className="cpos-deep-field w-full px-3.5 py-3 text-sm font-bold"
                        />
                      </div>
                    </>
                  )}

                  <div className="space-y-2 pt-1">
                    <button
                      type="button"
                      disabled={settlingBusy}
                      onClick={async () => {
                        setSettlingBusy(true);
                        try {
                          await onSettleOccupiedTable(
                            selectedTable,
                            activeTableOrder,
                            settleMethod,
                            disc,
                          );
                          onClose();
                        } finally {
                          setSettlingBusy(false);
                        }
                      }}
                      className="w-full h-[52px] rounded-[16px] bg-[#45e8ac] hover:bg-[#35daa0] text-[#0b1d45] font-black text-sm cursor-pointer disabled:opacity-60 shadow-lg"
                    >
                      {settlingBusy
                        ? 'Freeing Table...'
                        : isBalanceCleared
                          ? `✓ Confirm Free Table ${selectedTable.number}`
                          : `✓ Settle (${settleMethod} ${formatPkr(previewSummary.remainingBalancePkr)}) & Free Table`}
                    </button>

                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => void onPrintExistingOrderSlip(activeTableOrder, 'bill')}
                        className="h-[46px] rounded-[14px] border border-[#3d63b8] bg-[#10285c] hover:bg-[#153373] text-white font-extrabold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Printer className="w-4 h-4" />
                        <span>Print Bill</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onRequestCancelOrBumpTable(selectedTable, activeTableOrder);
                        }}
                        className="h-[46px] rounded-[14px] border border-[#ff6b5e] bg-[#ff6b5e]/12 hover:bg-[#ff6b5e]/20 text-[#ff8a7a] font-extrabold text-xs cursor-pointer"
                      >
                        Cancel Order &amp; Free
                      </button>
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
        )}

        {/* ================================================================
            VIEW 5: ATTACH CUSTOMER PHONE & DETAILS SHEET
            ================================================================ */}
        {view === 'phone' && (
          <div>
            <div className="flex items-center gap-2.5 mb-3">
              <button
                type="button"
                aria-label="Back to order"
                onClick={() => onChangeView('order')}
                className="cpos-ib !bg-[#153e9e] !border-[#3d63b8] !text-white"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <div className="flex-1 min-w-0">
                <h3 className="text-lg font-extrabold text-white">Attach customer</h3>
                <p className="text-xs text-blue-200/80">
                  Order ke saath phone number aur customer naam
                </p>
              </div>
              <button
                type="button"
                aria-label="Close customer sheet"
                onClick={onClose}
                className="cpos-ib !bg-[#153e9e] !border-[#3d63b8] !text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <input
                type="tel"
                inputMode="tel"
                value={customerPhone}
                onChange={(e) => onChangeCustomerPhone(e.target.value)}
                placeholder="Customer phone (e.g. 03001234567)"
                className="cpos-deep-field w-full p-4 text-sm font-semibold"
              />
              <input
                type="text"
                value={customerName}
                onChange={(e) => onChangeCustomerName(e.target.value)}
                placeholder="Customer name (e.g. Ahmed Khan)"
                className="cpos-deep-field w-full p-4 text-sm font-semibold"
              />
              {orderType === 'delivery' && (
                <input
                  type="text"
                  value={deliveryAddress}
                  onChange={(e) => onChangeDeliveryAddress(e.target.value)}
                  placeholder="Delivery address"
                  className="cpos-deep-field w-full p-4 text-sm font-semibold"
                />
              )}

              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => onChangeView('order')}
                  className="h-[52px] rounded-[16px] border border-[#3d63b8] bg-[#10285c] text-white font-extrabold text-sm cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const cleanPhone = customerPhone.trim().replace(/[\s-]+/g, '');
                    if (cleanPhone && !/^(?:\+?92|0)?3\d{9}$/.test(cleanPhone) && cleanPhone.length < 7) {
                      pushToast('warning', 'Valid phone number likhein (e.g. 03001234567).');
                      return;
                    }
                    if (cleanPhone !== customerPhone) {
                      onChangeCustomerPhone(cleanPhone);
                    }
                    pushToast('success', 'Customer attached to order.');
                    onChangeView('order');
                  }}
                  className="h-[52px] rounded-[16px] bg-[#45e8ac] hover:bg-[#35daa0] text-[#0b1d45] font-black text-sm cursor-pointer"
                >
                  Attach
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ================================================================
            VIEW 6: FULL-SCREEN ROYAL NAVY DIRECT ORDER WORKSPACE
            ================================================================ */}
        {view === 'direct' && (
          <div>
            <div className="flex items-center justify-between gap-2 mb-3">
              <div>
                <h3 className="text-lg font-extrabold text-white">🛍 Direct Order</h3>
                <p className="text-xs text-blue-200/75">
                  Fast POS entry · syncs live to Kitchen &amp; Admin
                </p>
              </div>
              <button
                type="button"
                aria-label="Close Direct Order"
                onClick={onClose}
                className="cpos-ib !bg-[#153e9e] !border-[#3d63b8] !text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* + Custom (+/-) & Quick Dish Adder */}
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => setCustomOpen((v) => !v)}
                className={`px-4 py-2 rounded-full border text-xs font-extrabold cursor-pointer transition ${
                  customOpen
                    ? 'bg-[#22e0ff] border-[#22e0ff] text-[#0b1d45]'
                    : 'bg-[#10285c] border-[#3d63b8] text-white'
                }`}
              >
                + Custom (+/-)
              </button>

              <div className="flex-1 min-w-[180px] relative">
                <div className="flex items-center gap-2 px-3 py-2 rounded-full bg-[#08205c] border border-[#2b4786]">
                  <Search className="w-3.5 h-3.5 text-blue-200/75 shrink-0" />
                  <input
                    type="search"
                    value={directQuickSearch}
                    onChange={(e) => setDirectQuickSearch(e.target.value)}
                    placeholder="Quick add menu item..."
                    className="w-full bg-transparent text-xs text-white placeholder:text-blue-200/60 outline-none"
                  />
                </div>
                {directQuickMatches.length > 0 && (
                  <div className="absolute left-0 right-0 top-[40px] z-20 rounded-2xl bg-[#08205c] border border-[#3d63b8] shadow-2xl p-1.5 space-y-1">
                    {directQuickMatches.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          onQuickAddMenuItem(m);
                          setDirectQuickSearch('');
                        }}
                        className="w-full flex items-center justify-between px-3 py-2 rounded-xl hover:bg-[#12306c] text-xs font-bold text-white cursor-pointer"
                      >
                        <span className="truncate">{m.name}</span>
                        <span className="text-[#45e8ac] tabular-nums shrink-0">
                          + {formatPkr(m.pricePkr)}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {customOpen && (
              <div className="flex items-center gap-2 mt-2.5">
                <input
                  type="text"
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  placeholder="Item name"
                  className="cpos-deep-field flex-1 min-w-0 px-3 py-2.5 text-xs font-semibold"
                />
                <input
                  type="number"
                  value={customAmount}
                  onChange={(e) => setCustomAmount(e.target.value)}
                  placeholder="Rs (+/-)"
                  className="cpos-deep-field w-28 px-3 py-2.5 text-xs font-semibold"
                />
                <button
                  type="button"
                  onClick={() => {
                    const clean = customName.trim().replace(/[<>"|]/g, '');
                    const amt = Math.round(Number(customAmount) || 0);
                    if (!clean || amt === 0) {
                      pushToast('warning', 'Naam aur amount likhein.');
                      return;
                    }
                    if (amt < 0) {
                      setDirectDiscountInput(String(directDiscountPkr + Math.abs(amt)));
                      onChangeOrderNote(
                        [orderNote.trim(), `${clean} (-Rs ${Math.abs(amt)})`]
                          .filter(Boolean)
                          .join(' | '),
                      );
                      pushToast('info', `Discount adjusted by Rs ${Math.abs(amt)}.`);
                    } else {
                      onAddCustomLineItem(clean, amt);
                    }
                    setCustomName('');
                    setCustomAmount('');
                    setCustomOpen(false);
                  }}
                  className="px-4 py-2.5 rounded-full bg-[#22e0ff] text-[#0b1d45] text-xs font-black cursor-pointer shrink-0"
                >
                  Add
                </button>
              </div>
            )}

            {/* Direct Order Cyan Segmented Type Switcher */}
            <div className="flex items-center p-1 mt-3 rounded-xl border border-[#2b4786] bg-[#08205c]/70">
              {(['dine_in', 'takeaway', 'delivery'] as OrderType[]).map((m) => {
                const active = orderType === m;
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => onChangeOrderType(m)}
                    className={`flex-1 h-10 rounded-lg text-xs font-extrabold cursor-pointer transition ${
                      active ? 'bg-[#22e0ff] text-[#0b1d45]' : 'text-white'
                    }`}
                  >
                    {orderTypeLabel(m)}
                  </button>
                );
              })}
            </div>

            {/* Dine-In Table & Guests Box */}
            {orderType === 'dine_in' && (
              <div className="mt-2.5 p-3 rounded-2xl border border-[#2b4786] bg-[#0a2566]/60">
                <div className="flex items-start gap-2.5">
                  <div className="flex-1 min-w-0">
                    <small className="block text-[11px] font-bold text-blue-200 mb-1">
                      Table Number
                    </small>
                    <select
                      aria-label="Select table number"
                      value={selectedTable?.id || ''}
                      onChange={(e) => {
                        const found = tables.find((t) => t.id === e.target.value) || null;
                        if (found) {
                          const existing = getTableActiveOrder(found, orders);
                          onPickFloorTable(found, existing);
                          onChangeView('direct');
                        }
                      }}
                      className="cpos-deep-field w-full px-3 py-2.5 text-xs font-bold"
                    >
                      <option value="">Select Table...</option>
                      {tables.map((t) => {
                        const busy =
                          t.status === 'occupied' || Boolean(getTableActiveOrder(t, orders));
                        const flName = floorNameById.get(t.floorId || 'hall') || 'Hall';
                        return (
                          <option key={t.id} value={t.id}>
                            Table {t.number} ({flName}) — {busy ? 'R (Busy)' : 'G (Free)'}
                          </option>
                        );
                      })}
                    </select>
                  </div>

                  <div className="text-center shrink-0">
                    <small className="block text-[11px] font-bold text-blue-200 mb-1">
                      Guests (Kitne Bande)
                    </small>
                    <div className="inline-flex items-center gap-1 border border-[#3d63b8] bg-[#08205c] rounded-xl px-1 h-[38px]">
                      <button
                        type="button"
                        onClick={() => onChangeGuestCount(Math.max(1, guestCount - 1))}
                        className="w-8 h-8 text-lg font-bold text-white cursor-pointer"
                      >
                        −
                      </button>
                      <strong className="w-7 text-center text-xs font-black tabular-nums">
                        {guestCount}
                      </strong>
                      <button
                        type="button"
                        onClick={() => onChangeGuestCount(Math.min(30, guestCount + 1))}
                        className="w-8 h-8 text-lg font-bold text-[#45e8ac] cursor-pointer"
                      >
                        +
                      </button>
                    </div>
                  </div>
                </div>

                {selectedTable && (
                  <div className="flex items-center justify-between gap-2 mt-2.5 pt-2 border-t border-white/10 text-xs">
                    <span
                      className={`font-bold ${
                        activeTableOrder ? 'text-[#ff9bc0]' : 'text-[#45e8ac]'
                      }`}
                    >
                      Table {selectedTable.number}:{' '}
                      {activeTableOrder
                        ? `Currently Occupied (#${activeTableOrder.orderNumber})`
                        : 'Free (Green)'}
                    </span>
                    {activeTableOrder && (
                      <button
                        type="button"
                        onClick={() => onChangeView('settle')}
                        className="text-[#45e8ac] font-extrabold underline cursor-pointer"
                      >
                        Settle / Free
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Customer Name & Phone */}
            <div className="grid grid-cols-2 gap-2.5 mt-2.5">
              <input
                type="text"
                value={customerName}
                onChange={(e) => onChangeCustomerName(e.target.value)}
                placeholder="Customer Name"
                className="cpos-deep-field w-full p-3 text-xs font-semibold"
              />
              <input
                type="tel"
                inputMode="tel"
                value={customerPhone}
                onChange={(e) => onChangeCustomerPhone(e.target.value)}
                placeholder="Phone (03XXXXXXXXX)"
                className="cpos-deep-field w-full p-3 text-xs font-semibold"
              />
            </div>

            {orderType === 'delivery' && (
              <input
                type="text"
                value={deliveryAddress}
                onChange={(e) => onChangeDeliveryAddress(e.target.value)}
                placeholder="Delivery Address *"
                className="cpos-deep-field w-full p-3 text-xs font-semibold mt-2.5"
              />
            )}

            {/* Cart Items Box */}
            {cart.length > 0 ? (
              <div className="mt-2.5 p-3 rounded-2xl border border-[#2b4786] bg-[#0a2566]/50 divide-y divide-white/15">
                {cart.map((line) => (
                  <div
                    key={line.lineId}
                    className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0 font-bold"
                  >
                    <div className="min-w-0">
                      <div className="text-xs text-white truncate">{line.name}</div>
                      <small className="text-[11px] text-[#45e8ac] tabular-nums">
                        {formatPkr(line.lineTotalPkr)}
                      </small>
                    </div>
                    <div className="inline-flex items-center gap-1 border border-[#3d63b8] bg-[#08205c] rounded-xl px-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => onUpdateCartLineQty(line.lineId, -1)}
                        className="w-8 h-8 text-base font-bold text-white cursor-pointer"
                      >
                        −
                      </button>
                      <span className="min-w-[20px] text-center text-xs font-extrabold tabular-nums">
                        {line.quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => onUpdateCartLineQty(line.lineId, 1)}
                        className="w-8 h-8 text-base font-bold text-[#22e0ff] cursor-pointer"
                      >
                        +
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="mt-2.5 py-7 px-3.5 rounded-2xl border border-dashed border-[#3d63b8] text-center text-xs font-bold text-blue-200/85">
                Menu se items tap karein, phir yahan order dekhein.
              </div>
            )}

            {/* Payment & Discount */}
            <div className="grid grid-cols-2 gap-2.5 mt-2.5">
              <select
                aria-label="Payment method"
                value={directPayMethod}
                onChange={(e) => setDirectPayMethod(e.target.value as DirectPayMethod)}
                className="cpos-deep-field w-full p-3 text-xs font-bold"
              >
                <option value="Cash">Cash</option>
                <option value="Card">Card</option>
                <option value="Online">Online</option>
              </select>
              <input
                type="number"
                min={0}
                value={directDiscountInput}
                onChange={(e) => setDirectDiscountInput(e.target.value)}
                placeholder="Discount PKR"
                className="cpos-deep-field w-full p-3 text-xs font-semibold"
              />
            </div>

            <input
              type="text"
              value={orderNote}
              onChange={(e) => onChangeOrderNote(e.target.value)}
              placeholder="Order instructions..."
              className="cpos-deep-field w-full p-3 text-xs font-semibold mt-2.5"
            />

            {/* Totals Box */}
            <div className="mt-2.5 p-3 rounded-2xl border border-[#2b4786] bg-[#0a2566]/55 space-y-1.5">
              <div className="flex items-center justify-between text-xs font-bold text-blue-100">
                <span>Subtotal</span>
                <span className="tabular-nums">{formatPkr(cartSubtotal)}</span>
              </div>
              {directDiscountPkr > 0 && (
                <div className="flex items-center justify-between text-xs font-bold text-[#45e8ac]">
                  <span>Discount</span>
                  <span className="tabular-nums">- {formatPkr(directDiscountPkr)}</span>
                </div>
              )}
              {deliveryFeePkr > 0 && (
                <div className="flex items-center justify-between text-xs font-bold text-blue-100">
                  <span>Delivery Fee</span>
                  <span className="tabular-nums">{formatPkr(deliveryFeePkr)}</span>
                </div>
              )}
              <div className="flex items-center justify-between pt-1.5 border-t border-white/15 text-base font-extrabold">
                <span>Total</span>
                <span className="text-[#22e0ff] text-lg font-black tabular-nums">
                  {formatPkr(directNetTotal)}
                </span>
              </div>
            </div>

            {/* Primary Dual Full-Width Buttons */}
            <button
              type="button"
              disabled={submittingOrder}
              onClick={async () => {
                const preview = await onFireOrSubmitOrder({
                  slipType: 'bill',
                  discountPkr: directDiscountPkr,
                  paymentMethodOverride: directPayMethod,
                  printBothKitchenAndBill: true,
                });
                if (preview) {
                  setDirectSlipPreview(preview);
                  setDirectDiscountInput('');
                }
              }}
              className="w-full h-[54px] rounded-[16px] mt-3 bg-[#22e0ff] hover:bg-[#13cdf0] text-[#0b1d45] font-black text-[15px] cursor-pointer disabled:opacity-60 shadow-lg"
            >
              🖨 Print Kitchen + Customer
            </button>

            <button
              type="button"
              disabled={submittingOrder}
              onClick={async () => {
                const preview = await onFireOrSubmitOrder({
                  slipType: 'kitchen',
                  discountPkr: directDiscountPkr,
                  paymentMethodOverride: directPayMethod,
                });
                if (preview) {
                  setDirectSlipPreview(preview);
                  setDirectDiscountInput('');
                }
              }}
              className="w-full h-[54px] rounded-[16px] mt-2.5 bg-[#45e8ac] hover:bg-[#35daa0] text-[#0b1d45] font-black text-[15px] cursor-pointer disabled:opacity-60 shadow-lg"
            >
              👨‍🍳 Preparing (20m) &amp; Print
            </button>

            {/* Rendered Thermal Slip Preview */}
            {directSlipPreview && (
              <div className="mt-3 p-3.5 rounded-2xl bg-white text-slate-900 text-xs font-mono shadow-lg space-y-1">
                <div className="flex items-center justify-between font-sans font-extrabold text-sm border-b border-slate-200 pb-1">
                  <span>{directSlipPreview.title}</span>
                  <span>#{directSlipPreview.orderNumber}</span>
                </div>
                <div className="text-[11px] font-semibold text-slate-600">
                  {directSlipPreview.orderTypeLabel}
                  {directSlipPreview.tableLabel ? ` · ${directSlipPreview.tableLabel}` : ''} ·{' '}
                  {directSlipPreview.paymentMethod}
                </div>
                <div className="py-1 space-y-0.5 border-y border-dashed border-slate-300">
                  {directSlipPreview.lines.map((l, i) => (
                    <div key={i} className="flex justify-between">
                      <span>
                        {l.qty}× {l.name}
                      </span>
                      <span>{formatPkr(l.totalPkr)}</span>
                    </div>
                  ))}
                </div>
                {directSlipPreview.note && (
                  <div className="text-[11px] italic text-slate-700">
                    Note: {directSlipPreview.note}
                  </div>
                )}
                <div className="flex justify-between font-sans font-black text-sm pt-0.5">
                  <span>Total</span>
                  <span>{formatPkr(directSlipPreview.totalPkr)}</span>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ================================================================
            VIEW 7: ABOUT DERA SHANWARI POS & UPDATES SHEET
            ================================================================ */}
        {view === 'about' && (
          <div>
            <div className="flex items-center justify-between gap-2 mb-3">
              <div>
                <h3 className="text-lg font-extrabold text-white">Dera Shanwari POS</h3>
                <p className="text-xs text-blue-200/80">Point-of-sale &amp; live sync terminal</p>
              </div>
              <button
                type="button"
                aria-label="Close about POS"
                onClick={onClose}
                className="cpos-ib !bg-[#153e9e] !border-[#3d63b8] !text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="divide-y divide-white/15 text-sm font-bold mb-3">
              <div className="flex items-center justify-between py-3">
                <span className="text-blue-100">Installed build</span>
                <span className="font-mono text-xs text-[#45e8ac]">{buildVersion}</span>
              </div>
              <div className="flex items-center justify-between py-3">
                <span className="text-blue-100">Printer channel</span>
                <span className="uppercase text-xs">{printModeLabel}</span>
              </div>
              <div className="flex items-center justify-between py-3">
                <span className="text-blue-100">Backend sync</span>
                <span className={isOnline ? 'text-[#45e8ac]' : 'text-amber-300'}>
                  {isOnline
                    ? pendingSyncCount > 0
                      ? `Online · ${pendingSyncCount} syncing`
                      : 'Online · All synced'
                    : `Offline · ${pendingSyncCount} queued`}
                </span>
              </div>
            </div>

            <div className="w-full h-[52px] rounded-[16px] bg-[#0a9d63] text-white font-extrabold text-sm flex items-center justify-center gap-2">
              <CheckCircle2 className="w-4 h-4" />
              <span>✓ You’re on the latest version</span>
            </div>

            <button
              type="button"
              onClick={() => void onCheckUpdatesAndSync()}
              className="w-full h-[52px] rounded-[16px] mt-2.5 border border-[#3d63b8] bg-[#10285c] hover:bg-[#153373] text-white font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              <span>⟳ Check for updates &amp; Sync Now</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
