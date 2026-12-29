import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Minus,
  Plus,
  Printer,
  Search,
  Sparkles,
  Trash2,
  Undo2,
  Users,
  Wrench,
  X,
  Check,
  ArrowRightLeft,
  Scissors,
} from 'lucide-react';
import {
  StaffEmptyState,
} from './staff-ui/StaffDesignSystem';
import {TableFloorPlan} from './tables/TableFloorPlan';
import {Table3DRenderer} from './tables/Table3DRenderer';
import {TableCustomizerModal} from './tables/TableCustomizerModal';
import {clampSeatCount, resolveFloorTablePosition} from './tables/TableSeatLayout';
import {
  getSelectableDishOptions,
  type AuthorizedStaffEmail,
  type DiningTable,
  type Floor,
  type MenuItem,
  type OrderRecord,
} from '../types';
import {formatPkr} from '../lib/format';
import {computeOrderPaymentSummary} from '../lib/paymentLedger';
import {hasRevisedOrderSincePrint, isOrderSlipPrinted} from '../lib/printOnceGuard';
import {
  buildOrphanRepairPlan,
  canPerformTableAction,
  computeSplitBillByItems,
  formatElapsedCompact,
  getTableDisplayLabel,
  resolveTableServingStatus,
  resolveTableState,
  summarizeTableServingCounts,
  type ResolvedTableState,
  type TableVisualStatus,
} from '../lib/tableOperations';
import {sqlAddOrderEvent, sqlPatchOrder, sqlUpsertOrder} from '../lib/sqlOrdersClient';
import {recordOpsError, formatActionableOpsError} from '../lib/opsDiagnostics';

type BusyPaymentMethod = 'Cash' | 'EasyPaisa' | 'JazzCash';

export interface CounterAddItemSelection {
  itemId: string;
  variantId?: string;
  variantLabel?: string;
  quantity: number;
}

export interface CounterPrintBillResult {
  status: 'printed' | 'sent' | 'failed';
  message?: string;
  printId?: string;
}
type StatusFilterKey = 'all' | TableVisualStatus | 'not_served' | 'ready_to_serve' | 'served';

interface CounterTablesPanelProps {
  open: boolean;
  onClose: () => void;
  tables: DiningTable[];
  floors: Floor[];
  orders: OrderRecord[];
  cartCount: number;
  selectedTableId: string;
  staffRecord: AuthorizedStaffEmail | null;
  isOwner: boolean;
  actorEmail: string;
  operatorName: string;
  menuItems: MenuItem[];
  onStartOrderForTable: (table: DiningTable) => void;
  onAddItemsToTableOrder: (
    table: DiningTable,
    order: OrderRecord,
    selections: CounterAddItemSelection[],
    idempotencyKey: string,
  ) => Promise<{totalPkr: number; addedCount: number}>;
  onSendCartToTable: (table: DiningTable) => Promise<void>;
  onPrintSlip: (order: OrderRecord, type: 'kitchen' | 'bill', duplicate?: boolean) => Promise<void>;
  onPrintBill: (
    table: DiningTable,
    order: OrderRecord,
    action?: 'print' | 'confirm_sent_printed' | 'sent_failed_retry',
  ) => Promise<CounterPrintBillResult>;
  onSettleTable: (table: DiningTable, order: OrderRecord, method: BusyPaymentMethod, discountPkr: number) => Promise<void>;
  onBumpTable: (table: DiningTable, order: OrderRecord) => void;
  onMarkServed?: (table: DiningTable, order: OrderRecord) => Promise<void>;
  onTransferTable: (from: DiningTable, to: DiningTable, order: OrderRecord) => Promise<void>;
  onLocalTableUpdate: (tableId: string, patch: Partial<DiningTable>) => Promise<void>;
  onCreateTable?: (record: DiningTable) => Promise<void>;
  onDeleteTable?: (tableId: string) => Promise<void>;
  canDeleteTables?: boolean;
  onPatchLocalTables?: (patches: Array<{tableId: string; patch: Partial<DiningTable>}>) => void;
  onRefreshOps: () => Promise<void>;
  pushToast: (type: 'success' | 'error' | 'warning' | 'info', msg: string) => void;
  isDark: boolean;
  initialFocusTableId?: string | null;
  printingOrderId?: string | null;
}

export const CounterTablesPanel: React.FC<CounterTablesPanelProps> = ({
  open,
  onClose,
  tables,
  floors,
  orders,
  cartCount,
  selectedTableId,
  staffRecord,
  isOwner,
  actorEmail,
  menuItems,
  onStartOrderForTable,
  onAddItemsToTableOrder,
  onSendCartToTable,
  onPrintSlip,
  onPrintBill,
  onSettleTable,
  onBumpTable,
  onMarkServed,
  onTransferTable,
  onLocalTableUpdate,
  onCreateTable,
  onDeleteTable,
  canDeleteTables = false,
  onPatchLocalTables,
  onRefreshOps,
  pushToast,
  isDark,
  initialFocusTableId,
  printingOrderId,
}) => {
  const [floorFilter, setFloorFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilterKey>('all');
  const [search, setSearch] = useState('');
  const [activeTableId, setActiveTableId] = useState<string | null>(initialFocusTableId || null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busyAction, setBusyAction] = useState(false);

  // Sheet sub-views
  const [subMode, setSubMode] = useState<'main' | 'add_item' | 'clear_confirm' | 'reserve' | 'transfer' | 'merge' | 'split' | 'move_item' | 'force_free' | 'meta'>('main');
  const [payMethod, setPayMethod] = useState<BusyPaymentMethod>('Cash');
  const [discountInput, setDiscountInput] = useState('');
  const [reserveName, setReserveName] = useState('');
  const [reservePhone, setReservePhone] = useState('');
  const [reserveTime, setReserveTime] = useState('');
  const [reserveParty, setReserveParty] = useState('4');
  const [targetTableId, setTargetTableId] = useState('');
  const [selectedSplitLineIds, setSelectedSplitLineIds] = useState<string[]>([]);
  const [moveLineId, setMoveLineId] = useState('');
  const [forceReason, setForceReason] = useState('');
  const [ackUnpaid, setAckUnpaid] = useState(false);
  const [metaLabel, setMetaLabel] = useState('');
  const [metaSeats, setMetaSeats] = useState('4');
  const [metaShape, setMetaShape] = useState<'round' | 'square'>('square');
  const [metaFloorId, setMetaFloorId] = useState('hall');
  const [metaRotation, setMetaRotation] = useState(0);
  const [createTableOpen, setCreateTableOpen] = useState(false);
  const [confirmDeleteMeta, setConfirmDeleteMeta] = useState(false);
  const [showOrphanPreview, setShowOrphanPreview] = useState(false);
  const [showMoreActions, setShowMoreActions] = useState(false);
  // ADD ITEM selection state: key = itemId or itemId__variantId
  const [addCategory, setAddCategory] = useState('All Menu');
  const [addSearch, setAddSearch] = useState('');
  const [addSelections, setAddSelections] = useState<Record<string, CounterAddItemSelection>>({});
  const [addBusy, setAddBusy] = useState(false);
  const [addError, setAddError] = useState('');
  const [addSuccess, setAddSuccess] = useState('');
  const addIdempotencyKeyRef = useRef('');
  const clearBusyRef = useRef(false);
  const printBusyRef = useRef(false);
  // PRINT BILL state per order+revision: printed/sent band, failed par hi retry
  const [printStates, setPrintStates] = useState<
    Record<string, {status: 'printing' | 'printed' | 'sent' | 'failed'; message?: string}>
  >({});

  // 8-second Undo toast state for freeing orphan table
  const [undoOrphan, setUndoOrphan] = useState<{
    table: DiningTable;
    prevSnapshot: Partial<DiningTable>;
    expiresAt: number;
  } | null>(null);

  useEffect(() => {
    if (open && initialFocusTableId) {
      setActiveTableId(initialFocusTableId);
      setSubMode('main');
    }
  }, [open, initialFocusTableId]);

  useEffect(() => {
    if (!open) return;
    const t = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, [open]);

  useEffect(() => {
    if (!undoOrphan) return;
    const remaining = Math.max(0, undoOrphan.expiresAt - Date.now());
    const t = window.setTimeout(() => setUndoOrphan(null), remaining);
    return () => window.clearTimeout(t);
  }, [undoOrphan]);

  const floorNameMap = useMemo(() => {
    const m = new Map<string, string>();
    floors.forEach((f) => m.set(f.id, f.name));
    return m;
  }, [floors]);

  const resolvedTables = useMemo<ResolvedTableState[]>(() => {
    return tables
      .map((tbl) => resolveTableState(tbl, orders, nowMs))
      .sort((a, b) => {
        const na = Number.parseInt(String(a.table.number), 10);
        const nb = Number.parseInt(String(b.table.number), 10);
        if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
        return String(a.table.number).localeCompare(String(b.table.number));
      });
  }, [tables, orders, nowMs]);

  const orphanPlan = useMemo(() => buildOrphanRepairPlan(tables, orders), [tables, orders]);

  const servingSummary = useMemo(
    () => summarizeTableServingCounts(resolvedTables),
    [resolvedTables],
  );

  const counts = useMemo(
    () => ({
      all: servingSummary.total,
      free: servingSummary.free,
      occupied: servingSummary.occupied,
      reserved: servingSummary.reserved,
      cleaning: servingSummary.cleaning,
      orphan: servingSummary.orphan,
      seatedGuests: servingSummary.seatedGuests,
      not_served: servingSummary.notServed,
      ready_to_serve: servingSummary.readyToServe,
      served: servingSummary.served,
    }),
    [servingSummary],
  );

  const filteredTables = useMemo(() => {
    const q = search.trim().toLowerCase();
    return resolvedTables.filter((r) => {
      if (floorFilter !== 'all' && r.table.floorId !== floorFilter) return false;
      if (statusFilter === 'not_served' || statusFilter === 'ready_to_serve' || statusFilter === 'served') {
        if (resolveTableServingStatus(r) !== statusFilter) return false;
      } else if (statusFilter !== 'all' && r.visualStatus !== statusFilter) {
        return false;
      }
      if (q) {
        const hay = `${r.table.number} ${r.table.label || ''} ${r.activeOrder?.orderNumber || ''} ${r.table.serverName || ''} ${r.table.reservedFor?.guestName || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [resolvedTables, floorFilter, statusFilter, search]);

  const activeState = useMemo(
    () => (activeTableId ? resolvedTables.find((r) => r.table.id === activeTableId) || null : null),
    [activeTableId, resolvedTables],
  );

  const can = (action: Parameters<typeof canPerformTableAction>[1]) =>
    canPerformTableAction(staffRecord, action, isOwner);

  const openTableSheet = (state: ResolvedTableState) => {
    setActiveTableId(state.table.id);
    setSubMode('main');
    setPayMethod('Cash');
    setDiscountInput(state.activeOrder?.discountPkr ? String(state.activeOrder.discountPkr) : '');
    setReserveName(state.table.reservedFor?.guestName || '');
    setReservePhone(state.table.reservedFor?.phone || '');
    setReserveTime(state.table.reservedFor?.time || '');
    setReserveParty(String(state.table.reservedFor?.partySize || state.table.seats || 4));
    setMetaLabel(getTableDisplayLabel(state.table));
    setMetaSeats(String(state.table.seats || 4));
    setMetaShape(state.table.shape || 'square');
    setMetaFloorId(state.table.floorId || 'hall');
    setMetaRotation(Number(state.table.rotationDeg) || 0);
    setSelectedSplitLineIds([]);
    setMoveLineId(state.activeOrder?.items?.[0]?.lineId || '');
    setForceReason('');
    setAckUnpaid(false);
    setConfirmDeleteMeta(false);
    setTargetTableId('');
    setShowMoreActions(false);
    setAddCategory('All Menu');
    setAddSearch('');
    setAddSelections({});
    setAddError('');
    setAddSuccess('');
    addIdempotencyKeyRef.current = '';
  };

  const isMissingOrderError = (err: unknown): boolean => {
    const code = String((err as {code?: unknown})?.code || '').toLowerCase();
    const msg = String(err instanceof Error ? err.message : err || '').toLowerCase();
    return (
      code.includes('not-found') ||
      msg.includes('not-found') ||
      msg.includes('no document to update') ||
      msg.includes('no longer exists')
    );
  };

  const runAction = async (opName: string, fn: () => Promise<void>, successMsg?: string) => {
    setBusyAction(true);
    try {
      await fn();
      if (successMsg) pushToast('success', successMsg);
    } catch (err) {
      if (isMissingOrderError(err)) {
        pushToast('info', 'Linked order was already closed — table cleared.');
        return;
      }
      recordOpsError(opName, err);
      pushToast('error', formatActionableOpsError(opName, err));
    } finally {
      setBusyAction(false);
    }
  };

  const handleRepairOrphans = async () => {
    await runAction('table_repair_orphans', async () => {
      const nowIso = new Date().toISOString();
      const freePatches = orphanPlan.tablesToFree.map((t) => ({
        tableId: t.id,
        patch: {
          status: 'free' as const,
          activeOrderId: '',
          guestCount: 0,
          occupiedSince: '',
          serverName: '',
          updatedBy: actorEmail,
          updatedAt: nowIso,
        },
      }));
      const relinkPatches = orphanPlan.tablesToRelink.map((r) => ({
        tableId: r.table.id,
        patch: {
          status: 'occupied' as const,
          activeOrderId: r.order.id,
          updatedBy: actorEmail,
          updatedAt: nowIso,
        },
      }));
      const guestPatches = orphanPlan.tablesToSyncGuests.map((g) => ({
        tableId: g.table.id,
        patch: {
          guestCount: g.expectedGuests,
          updatedBy: actorEmail,
          updatedAt: nowIso,
        },
      }));
      const allPatches = [...freePatches, ...relinkPatches, ...guestPatches];
      if (allPatches.length > 0) {
        onPatchLocalTables?.(allPatches);
      }
      for (const item of allPatches) {
        await onLocalTableUpdate(item.tableId, item.patch);
      }
      setShowOrphanPreview(false);
      await onRefreshOps();
      const repairedTotal =
        orphanPlan.tablesToFree.length +
        orphanPlan.tablesToRelink.length +
        orphanPlan.tablesToSyncGuests.length;
      pushToast(
        'success',
        repairedTotal > 0
          ? `Repaired table states: ${orphanPlan.tablesToFree.length} freed, ${orphanPlan.tablesToRelink.length} relinked, ${orphanPlan.tablesToSyncGuests.length} guest count synced.`
          : 'All table states are already synced.',
      );
    });
  };

  const handleFreeOrphan = async (tbl: DiningTable) => {
    const prevSnapshot: Partial<DiningTable> = {
      status: tbl.status,
      activeOrderId: tbl.activeOrderId,
      guestCount: tbl.guestCount,
      serverName: tbl.serverName,
      occupiedSince: tbl.occupiedSince,
    };
    await runAction(
      'table_free_orphan',
      async () => {
        await onLocalTableUpdate(tbl.id, {
          status: 'free',
          activeOrderId: '',
          guestCount: 0,
          occupiedSince: '',
          serverName: '',
          updatedBy: actorEmail,
        });
        setUndoOrphan({table: tbl, prevSnapshot, expiresAt: Date.now() + 8000});
        setActiveTableId(null);
      },
      `Freed orphan ${getTableDisplayLabel(tbl)}.`,
    );
  };

  const handleUndoFreeOrphan = async () => {
    if (!undoOrphan) return;
    const {table, prevSnapshot} = undoOrphan;
    setUndoOrphan(null);
    await runAction(
      'table_free_undo',
      async () => {
        await onLocalTableUpdate(table.id, prevSnapshot);
        await onRefreshOps();
      },
      `Restored ${getTableDisplayLabel(table)}.`,
    );
  };

  const handleForceFree = async (tbl: DiningTable, ord: OrderRecord | null) => {
    if (!forceReason.trim()) {
      pushToast('warning', 'Enter a reason before force-freeing this table.');
      return;
    }
    const isUnpaid = Boolean(ord && ord.paymentStatus !== 'paid');
    if (isUnpaid && !ackUnpaid) {
      pushToast('warning', 'Confirm the unpaid balance checkbox before force-freeing.');
      return;
    }
    await runAction(
      'table_force_free',
      async () => {
        const nowIso = new Date().toISOString();
        let orderAlreadyMissing = false;
        if (ord) {
          const ordDocId = ord.firestoreDocId || ord.id;
          try {
            const patched = await sqlPatchOrder(ordDocId, {
              bumpedIncomplete: true,
              bumpReason: forceReason.trim(),
              bumpedAt: nowIso,
              bumpedBy: actorEmail,
              operationalState: 'BUMPED_INCOMPLETE',
              updatedBy: actorEmail,
              updatedAt: nowIso,
            });
            if (!patched) {
              orderAlreadyMissing = true;
            } else {
              await sqlAddOrderEvent(ordDocId, `force_free_${Date.now()}`, {
                action: 'table_force_free',
                note: `Force-freed ${getTableDisplayLabel(tbl)}: ${forceReason.trim()} (unpaidAck=${Boolean(ackUnpaid)})`,
                actorEmail,
                createdAt: nowIso,
              }).catch(() => {});
            }
          } catch (orderErr) {
            if (!isMissingOrderError(orderErr)) throw orderErr;
            orderAlreadyMissing = true;
          }
        }
        if (orderAlreadyMissing) {
          pushToast('info', `${getTableDisplayLabel(tbl)} freed — linked order was already closed.`);
        }
        await onLocalTableUpdate(tbl.id, {
          status: 'free',
          activeOrderId: '',
          guestCount: 0,
          occupiedSince: '',
          serverName: '',
          updatedBy: actorEmail,
          updatedAt: nowIso,
        });
        onPatchLocalTables?.([
          {
            tableId: tbl.id,
            patch: {
              status: 'free',
              activeOrderId: undefined,
              guestCount: 0,
              occupiedSince: undefined,
              serverName: undefined,
              updatedAt: nowIso,
            },
          },
        ]);
        await onRefreshOps();
        setActiveTableId(null);
        setSubMode('main');
        if (!orderAlreadyMissing) {
          pushToast('success', `Force-freed ${getTableDisplayLabel(tbl)} and logged audit record.`);
        }
      },
    );
  };


  // ---- ADD ITEM: asal menu se category, variant, quantity, multiple selection ----
  const addMenuCategories = useMemo(() => {
    const seen = new Set<string>();
    const list = ['All Menu'];
    for (const item of menuItems) {
      if (item.available === false) continue;
      const cat = String(item.categoryName || 'Specials').trim();
      if (cat && !seen.has(cat)) {
        seen.add(cat);
        list.push(cat);
      }
    }
    return list;
  }, [menuItems]);

  const addMenuFiltered = useMemo(() => {
    const q = addSearch.trim().toLowerCase();
    return menuItems.filter((item) => {
      if (item.available === false) return false;
      const cat = String(item.categoryName || 'Specials').trim();
      if (addCategory !== 'All Menu' && cat !== addCategory) return false;
      if (!q) return true;
      return item.name.toLowerCase().includes(q) || cat.toLowerCase().includes(q);
    });
  }, [menuItems, addCategory, addSearch]);

  // Display price hamesha asal menu item/variant se; bheja sirf itemId/variantId/quantity jata hai.
  const addSelectionRows = useMemo(() => {
    return Object.entries(addSelections)
      .filter(([, sel]) => sel.quantity > 0)
      .map(([key, sel]) => {
        const item = menuItems.find((m) => m.id === sel.itemId) || null;
        const opt = item
          ? getSelectableDishOptions(item).find(
              (o) => (o.variant?.id || o.key) === sel.variantId || o.label === sel.variantLabel,
            )
          : undefined;
        const unitPricePkr = opt ? opt.pricePkr : item ? Math.max(0, Math.round(item.pricePkr || 0)) : 0;
        return {
          key,
          sel,
          name: item ? (sel.variantLabel ? `${item.name} (${sel.variantLabel})` : item.name) : sel.itemId,
          unitPricePkr,
          lineTotalPkr: unitPricePkr * sel.quantity,
        };
      });
  }, [addSelections, menuItems]);

  const addSelectedCount = addSelectionRows.reduce((sum, r) => sum + r.sel.quantity, 0);
  const addSelectedTotalPkr = addSelectionRows.reduce((sum, r) => sum + r.lineTotalPkr, 0);

  const setAddQty = (sel: Omit<CounterAddItemSelection, 'quantity'>, delta: number) => {
    const key = sel.variantId ? `${sel.itemId}__${sel.variantId}` : sel.itemId;
    setAddError('');
    setAddSelections((prev) => {
      const nextQty = Math.max(0, Math.min(99, (prev[key]?.quantity || 0) + delta));
      const next = {...prev};
      if (nextQty === 0) delete next[key];
      else next[key] = {...sel, quantity: nextQty};
      return next;
    });
  };

  const handleConfirmAddItems = async (tbl: DiningTable, ord: OrderRecord) => {
    if (addBusy || addSelectionRows.length === 0) return;
    if (addSelectionRows.some((r) => r.unitPricePkr <= 0)) {
      setAddError('An item has no clear menu price. Adding is stopped. Ask the Admin to fix the price.');
      return;
    }
    if (!addIdempotencyKeyRef.current) {
      addIdempotencyKeyRef.current = `counter_add_${ord.firestoreDocId || ord.id}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    }
    setAddBusy(true);
    setAddError('');
    try {
      const result = await onAddItemsToTableOrder(
        tbl,
        ord,
        addSelectionRows.map((r) => r.sel),
        addIdempotencyKeyRef.current,
      );
      setAddSelections({});
      addIdempotencyKeyRef.current = '';
      setAddSuccess(
        `${result.addedCount} item ${getTableDisplayLabel(tbl)} ke purane order #${ord.orderNumber} mein add ho gaye. Naya total ${formatPkr(result.totalPkr)}.`,
      );
      setSubMode('main');
    } catch (err) {
      // Wahi idempotencyKey retry par bhi chalegi, duplicate add nahi hoga.
      setAddError(err instanceof Error ? err.message : 'The item could not be added. Please try again.');
    } finally {
      setAddBusy(false);
    }
  };

  // ---- PRINT BILL: claim backend se CounterApp mein hota hai, yahan double click aur haalat ----
  const printStateKey = (ord: OrderRecord) =>
    `${ord.firestoreDocId || ord.id}:${Math.max(1, Math.floor(Number(ord.orderRevision || 1)))}`;

  const derivePrintStatus = (ord: OrderRecord): 'idle' | 'printing' | 'printed' | 'sent' | 'failed' => {
    const local = printStates[printStateKey(ord)];
    if (local) return local.status;
    const rev = Math.max(1, Math.floor(Number(ord.orderRevision || 1)));
    if ((ord.customerPrintCount || 0) > 0 && (ord.customerPrintedRevision || 0) >= rev) return 'printed';
    return 'idle';
  };

  const handlePrintBill = async (tbl: DiningTable, ord: OrderRecord) => {
    const status = derivePrintStatus(ord);
    if (printBusyRef.current || status === 'printing' || status === 'printed' || status === 'sent') return;
    printBusyRef.current = true;
    const key = printStateKey(ord);
    setPrintStates((prev) => ({...prev, [key]: {status: 'printing'}}));
    try {
      const result = await onPrintBill(tbl, ord);
      setPrintStates((prev) => ({
        ...prev,
        [key]: {status: result.status, message: result.message},
      }));
      if (result.status === 'failed') {
        pushToast('error', result.message || 'The bill could not be printed. Check the printer and retry.');
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'The bill could not be printed.';
      setPrintStates((prev) => ({...prev, [key]: {status: 'failed', message}}));
      pushToast('error', message);
    } finally {
      printBusyRef.current = false;
    }
  };

  const handleSentPrintResolution = async (
    tbl: DiningTable,
    ord: OrderRecord,
    action: 'confirm_sent_printed' | 'sent_failed_retry',
  ) => {
    if (printBusyRef.current) return;
    printBusyRef.current = true;
    const key = printStateKey(ord);
    setPrintStates((prev) => ({...prev, [key]: {status: 'printing'}}));
    try {
      const result = await onPrintBill(tbl, ord, action);
      setPrintStates((prev) => ({...prev, [key]: {status: result.status, message: result.message}}));
      if (result.status === 'failed' && result.message) pushToast('error', result.message);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'The print result could not be confirmed.';
      setPrintStates((prev) => ({...prev, [key]: {status: 'failed', message}}));
      pushToast('error', message);
    } finally {
      printBusyRef.current = false;
    }
  };

  // ---- CLEAR TABLE: confirmation ke baad, history delete nahi, sirf settle permission ----
  const handleConfirmClearTable = async (tbl: DiningTable, ord: OrderRecord) => {
    if (clearBusyRef.current || busyAction) return;
    clearBusyRef.current = true;
    const method = payMethod;
    const disc = discountInput.trim() ? Math.max(0, Math.round(Number(discountInput) || 0)) : 0;
    try {
      await runAction('table_clear', async () => {
        await onSettleTable(tbl, ord, method, disc);
        setActiveTableId(null);
        setSubMode('main');
        setShowMoreActions(false);
      });
    } finally {
      clearBusyRef.current = false;
    }
  };

  if (!open) return null;

  // Halka glass: blur sirf modal satah par, card/button translucent rang se, kamzor phone mehfooz.
  const surfaceCls = isDark
    ? 'bg-slate-900/85 backdrop-blur-md text-slate-100 border-white/15'
    : 'bg-white/85 backdrop-blur-md text-slate-900 border-white/60';
  const cardCls = isDark ? 'bg-white/[0.06] border-white/10' : 'bg-white/60 border-stone-200/80';
  const mutedCls = isDark ? 'text-slate-300' : 'text-slate-600';
  const btnNeutral = isDark
    ? 'bg-white/[0.08] hover:bg-white/[0.14] text-slate-100 border-white/15'
    : 'bg-white/60 hover:bg-white/85 text-slate-900 border-stone-300/80';

  const statusBadgeMeta = (st: TableVisualStatus) => {
    switch (st) {
      case 'free':
        return {label: 'FREE', cls: 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-400'};
      case 'occupied':
        return {label: 'OCCUPIED', cls: 'bg-red-500/15 border-red-500/40 text-red-700 dark:text-red-400'};
      case 'reserved':
        return {label: 'RESERVED', cls: 'bg-sky-500/15 border-sky-500/40 text-sky-700 dark:text-sky-400'};
      case 'cleaning':
        return {label: 'CLEANING', cls: 'bg-amber-500/15 border-amber-500/40 text-amber-800 dark:text-amber-400'};
      case 'orphan':
        return {label: 'ORPHAN', cls: 'bg-orange-500/20 border-orange-500/60 text-orange-800 dark:text-orange-300'};
    }
  };

  const freeTargets = resolvedTables.filter(
    (r) => r.table.id !== activeState?.table.id && (r.visualStatus === 'free' || r.visualStatus === 'reserved'),
  );
  const occupiedTargets = resolvedTables.filter(
    (r) => r.table.id !== activeState?.table.id && r.visualStatus === 'occupied' && r.activeOrder,
  );

  const splitPreview = activeState?.activeOrder
    ? computeSplitBillByItems(activeState.activeOrder.items || [], selectedSplitLineIds)
    : null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-[960px] max-h-[92vh] rounded-t-[24px] sm:rounded-[24px] border flex flex-col overflow-hidden shadow-2xl ${surfaceCls}`}
      >
        {/* Header */}
        <div className={`px-4 py-3 border-b flex items-center justify-between gap-2 ${isDark ? 'border-white/10 bg-white/[0.04]' : 'border-stone-200/70 bg-white/50'}`}>
          <div className="min-w-0">
            <h3 className="text-base font-extrabold flex items-center gap-2 truncate">
              <span>Tables Manager</span>
              {orphanPlan.issues.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowOrphanPreview((v) => !v)}
                  className="px-2 py-0.5 rounded-md bg-orange-500/20 border border-orange-500/50 text-orange-800 dark:text-orange-300 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                >
                  <AlertTriangle className="w-3 h-3" />
                  <span>{orphanPlan.issues.length} issue{orphanPlan.issues.length > 1 ? 's' : ''}</span>
                </button>
              )}
            </h3>
            <p className={`text-[11px] truncate ${mutedCls}`}>
              Tap any table to open its sheet • {counts.occupied} busy · {counts.free} free · {counts.reserved} reserved · {counts.cleaning} cleaning
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {can('edit_meta') && onCreateTable && (
              <button
                type="button"
                disabled={busyAction}
                onClick={() => setCreateTableOpen(true)}
                className="h-8 px-2.5 rounded-lg bg-[var(--ds-primary)] text-[var(--ds-primary-text)] text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Table</span>
              </button>
            )}
            {can('repair_orphans') && (
              <button
                type="button"
                disabled={busyAction}
                onClick={() => (orphanPlan.issues.length > 0 ? setShowOrphanPreview(true) : void handleRepairOrphans())}
                className="h-8 px-2.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-800 dark:text-amber-300 text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <Wrench className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Fix table states</span>
              </button>
            )}
            <button
              type="button"
              aria-label="Close Tables Manager"
              onClick={onClose}
              className={`w-8 h-8 rounded-lg border flex items-center justify-center cursor-pointer ${btnNeutral}`}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Orphan Repair Preview Bar */}
        {showOrphanPreview && (
          <div className="px-4 py-2.5 bg-orange-950/60 border-b border-orange-500/40 text-xs flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <strong className="text-orange-200 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-orange-400" />
                <span>{orphanPlan.issues.length} Table State Mismatch{orphanPlan.issues.length === 1 ? '' : 'es'} Detected</span>
              </strong>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => void handleRepairOrphans()}
                  className="h-7 px-3 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-extrabold text-[11px] cursor-pointer"
                >
                  Repair Now
                </button>
                <button
                  type="button"
                  onClick={() => setShowOrphanPreview(false)}
                  className="h-7 px-2 rounded-lg border border-orange-500/40 text-orange-200 text-[11px] cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </div>
            {orphanPlan.issues.length > 0 && (
              <ul className="space-y-0.5 text-[11px] text-orange-100/90 max-h-24 overflow-y-auto">
                {orphanPlan.issues.map((it, idx) => (
                  <li key={`${it.tableId}_${it.kind}_${idx}`}>• {it.detail}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Filters: Floor Tabs + Status Chips + Search */}
        <div className={`px-4 py-2.5 border-b space-y-2 ${isDark ? 'border-slate-800' : 'border-stone-200'}`}>
          <div className="flex flex-wrap items-center gap-1.5 justify-between">
            <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
              <button
                type="button"
                onClick={() => setFloorFilter('all')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer shrink-0 ${
                  floorFilter === 'all' ? 'bg-orange-500 text-white border-orange-500' : btnNeutral
                }`}
              >
                All Floors
              </button>
              {floors.map((fl) => (
                <button
                  key={fl.id}
                  type="button"
                  onClick={() => setFloorFilter(fl.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer shrink-0 ${
                    floorFilter === fl.id ? 'bg-orange-500 text-white border-orange-500' : btnNeutral
                  }`}
                >
                  {fl.name}
                </button>
              ))}
            </div>
            <div className="relative w-full sm:w-52">
              <Search className={`w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 ${mutedCls}`} />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search table, #order, guest..."
                className={`w-full h-8 pl-8 pr-2.5 rounded-lg border text-xs outline-none ${cardCls}`}
              />
            </div>
          </div>
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <span className="px-2 py-1 rounded-lg text-[11px] font-bold border border-stone-300/70 dark:border-slate-700 bg-stone-100/80 dark:bg-slate-800/80 text-slate-800 dark:text-slate-200 inline-flex items-center gap-1 shrink-0 tabular-nums">
              <Users className="w-3 h-3" />
              {counts.seatedGuests} Seated
            </span>
            {([
              ['all', `All (${counts.all})`],
              ['occupied', `Occupied (${counts.occupied})`],
              ['not_served', `Not Served (${counts.not_served})`],
              ['ready_to_serve', `Ready (${counts.ready_to_serve})`],
              ['served', `Served (${counts.served})`],
              ['free', `Free (${counts.free})`],
              ['reserved', `Reserved (${counts.reserved})`],
              ['cleaning', `Cleaning (${counts.cleaning})`],
              ...(counts.orphan > 0 ? [['orphan', `Orphan (${counts.orphan})`] as [StatusFilterKey, string]] : []),
            ] as [StatusFilterKey, string][]).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer shrink-0 ${
                  statusFilter === key
                    ? key === 'orphan'
                      ? 'bg-orange-500 text-slate-950 border-orange-500'
                      : key === 'served'
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : key === 'ready_to_serve'
                          ? 'bg-amber-500 text-slate-950 border-amber-500'
                          : key === 'not_served'
                            ? 'bg-rose-600 text-white border-rose-600'
                            : 'bg-slate-200 text-slate-950 border-slate-300'
                    : btnNeutral
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* 3D Interactive Floor Plan Body */}
        <div className="p-4 overflow-y-auto flex-1">
          <TableFloorPlan
            tables={filteredTables}
            floors={floors}
            selectedTableId={selectedTableId}
            activeFloorFilter={floorFilter}
            onFloorFilterChange={setFloorFilter}
            defaultViewMode="grid"
            persistKey="counter_tables"
            showFinancialTotal
            showReservationDetails
            pendingCartCount={cartCount}
            canEditLayout={can('edit_meta')}
            onSaveTablePosition={async (tableId, pos) => {
              await runAction('table_save_layout', async () => {
                onPatchLocalTables?.([{tableId, patch: pos}]);
                await onLocalTableUpdate(tableId, {
                  posX: pos.posX,
                  posY: pos.posY,
                  rotationDeg: pos.rotationDeg,
                  updatedBy: actorEmail,
                });
              });
            }}
            onResetFloorLayout={async (tableIds) => {
              await runAction(
                'table_reset_layout',
                async () => {
                  const patches: Array<{tableId: string; patch: Partial<DiningTable>}> = [];
                  for (let idx = 0; idx < tableIds.length; idx++) {
                    const tid = tableIds[idx];
                    const defPos = resolveFloorTablePosition({}, idx, tableIds.length);
                    const patch = {
                      posX: defPos.posX,
                      posY: defPos.posY,
                      rotationDeg: 0,
                      updatedBy: actorEmail,
                    };
                    patches.push({tableId: tid, patch});
                  }
                  onPatchLocalTables?.(patches);
                  for (const item of patches) {
                    await onLocalTableUpdate(item.tableId, item.patch);
                  }
                },
                'Floor layout reset to balanced default spacing.',
              );
            }}
            onSelectTable={openTableSheet}
            emptySlot={
              <StaffEmptyState
                icon={<Users className="w-5 h-5" />}
                title="No tables match your filters"
                description="Switch the floor or status filter above, or clear your search to see all dining tables."
              />
            }
          />
        </div>

        {/* 8-Second Undo Toast */}
        {undoOrphan && (
          <div className="px-4 py-2.5 bg-slate-900 border-t border-emerald-500/50 flex items-center justify-between gap-2 text-xs text-slate-100">
            <span className="flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              <span>Freed {getTableDisplayLabel(undoOrphan.table)}.</span>
            </span>
            <button
              type="button"
              onClick={() => void handleUndoFreeOrphan()}
              className="h-7 px-3 rounded-lg bg-emerald-500 text-slate-950 font-extrabold text-[11px] flex items-center gap-1 cursor-pointer"
            >
              <Undo2 className="w-3.5 h-3.5" />
              <span>Undo</span>
            </button>
          </div>
        )}
      </div>

      {/* Table Action Sheet (opens for EVERY table status including orphan & when cart has items!) */}
      {activeState && (
        <div
          className="fixed inset-0 z-[60] bg-black/60 flex items-end sm:items-center justify-center sm:p-4"
          onClick={(e) => {
            e.stopPropagation();
            setActiveTableId(null);
            setSubMode('main');
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-[540px] max-h-[88vh] rounded-t-[24px] sm:rounded-[24px] border flex flex-col overflow-hidden shadow-2xl ${surfaceCls}`}
          >
            {/* Sheet Header */}
            <div className={`px-4 py-3 border-b flex items-center justify-between gap-2 ${isDark ? 'border-white/10 bg-white/[0.04]' : 'border-stone-200/70 bg-white/50'}`}>
              <div>
                <div className="flex items-center gap-2">
                  <h4 className="text-base font-black">{getTableDisplayLabel(activeState.table)}</h4>
                  <span className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold border ${statusBadgeMeta(activeState.visualStatus).cls}`}>
                    {statusBadgeMeta(activeState.visualStatus).label}
                  </span>
                </div>
                <p className={`text-[11px] ${mutedCls}`}>
                  {floorNameMap.get(activeState.table.floorId) || activeState.table.floorName || 'Hall'} · {activeState.table.seats} seats
                  {activeState.activeOrder && ` · #${activeState.activeOrder.orderNumber} · ${formatElapsedCompact(activeState.elapsedMinutes)}`}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close table sheet"
                onClick={() => {
                  setActiveTableId(null);
                  setSubMode('main');
                }}
                className={`w-8 h-8 rounded-lg border flex items-center justify-center cursor-pointer ${btnNeutral}`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Sheet Body */}
            <div className="p-4 overflow-y-auto flex-1 space-y-3 text-xs">
              {subMode === 'main' && activeState.visualStatus === 'free' && (
                <div className="space-y-2.5">
                  {cartCount > 0 && (
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() =>
                        void runAction('send_cart_to_table', async () => {
                          await onSendCartToTable(activeState.table);
                          setActiveTableId(null);
                        })
                      }
                      className="w-full py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black cursor-pointer"
                    >
                      Send Current Cart ({cartCount} item{cartCount > 1 ? 's' : ''}) to {getTableDisplayLabel(activeState.table)}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      onStartOrderForTable(activeState.table);
                      setActiveTableId(null);
                      onClose();
                    }}
                    className="w-full py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black cursor-pointer"
                  >
                    Start Order (Open Menu)
                  </button>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setSubMode('reserve')}
                      className={`py-2.5 rounded-xl border font-bold flex items-center justify-center gap-1.5 cursor-pointer ${btnNeutral}`}
                    >
                      <CalendarClock className="w-3.5 h-3.5" />
                      <span>Reserve</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() =>
                        void runAction('table_mark_cleaning', async () => {
                          await onLocalTableUpdate(activeState.table.id, {status: 'cleaning'});
                          setActiveTableId(null);
                        }, 'Marked as Needs Cleaning.')
                      }
                      className={`py-2.5 rounded-xl border font-bold flex items-center justify-center gap-1.5 cursor-pointer ${btnNeutral}`}
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Needs Cleaning</span>
                    </button>
                  </div>
                  {can('edit_meta') && (
                    <button
                      type="button"
                      onClick={() => setSubMode('meta')}
                      className={`w-full py-2 rounded-xl border font-bold cursor-pointer ${btnNeutral}`}
                    >
                      Rename / Edit Seats
                    </button>
                  )}
                </div>
              )}

              {subMode === 'main' && activeState.visualStatus === 'reserved' && (
                <div className="space-y-2.5">
                  <div className={`p-3 rounded-xl border ${cardCls}`}>
                    <div className="font-extrabold text-sky-300">{activeState.table.reservedFor?.guestName || 'Reserved Guest'}</div>
                    <div className={mutedCls}>
                      {activeState.table.reservedFor?.partySize || activeState.table.seats} guests
                      {activeState.table.reservedFor?.time && ` · ${activeState.table.reservedFor.time}`}
                      {activeState.table.reservedFor?.phone && ` · ${activeState.table.reservedFor.phone}`}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onStartOrderForTable(activeState.table);
                      setActiveTableId(null);
                      onClose();
                    }}
                    className="w-full py-3 rounded-xl bg-emerald-500 text-slate-950 font-black cursor-pointer"
                  >
                    Seat Guests &amp; Start Order
                  </button>
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() =>
                      void runAction('table_cancel_reservation', async () => {
                        await onLocalTableUpdate(activeState.table.id, {status: 'free', reservedFor: undefined});
                        setActiveTableId(null);
                      }, 'Reservation cancelled.')
                    }
                    className={`w-full py-2.5 rounded-xl border font-bold cursor-pointer ${btnNeutral}`}
                  >
                    Cancel Reservation (Make Free)
                  </button>
                </div>
              )}

              {subMode === 'main' && activeState.visualStatus === 'cleaning' && (
                <div className="space-y-2.5">
                  <div className="p-3 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-200">
                    Table is marked as needing cleaning before the next guests are seated.
                  </div>
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() =>
                      void runAction('table_mark_clean', async () => {
                        await onLocalTableUpdate(activeState.table.id, {status: 'free'});
                        setActiveTableId(null);
                      }, `${getTableDisplayLabel(activeState.table)} is now FREE.`)
                    }
                    className="w-full py-3 rounded-xl bg-emerald-500 text-slate-950 font-black cursor-pointer"
                  >
                    Mark Clean &amp; Free
                  </button>
                </div>
              )}

              {subMode === 'main' && activeState.visualStatus === 'orphan' && (
                <div className="space-y-3">
                  <div className="p-3.5 rounded-xl border border-orange-500/50 bg-orange-500/15 text-orange-950 dark:text-orange-100 space-y-1">
                    <div className="font-extrabold flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4 text-orange-600 dark:text-orange-400" />
                      <span>Orphan Table State</span>
                    </div>
                    <p className="text-[11px] opacity-90">
                      This table is marked occupied, but no live dine-in order matches it. Free it safely with an 8-second Undo toast.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busyAction || !can('free_orphan')}
                    onClick={() => void handleFreeOrphan(activeState.table)}
                    className="w-full py-3 rounded-xl bg-orange-500 hover:bg-orange-400 text-slate-950 font-black cursor-pointer disabled:opacity-50"
                  >
                    Free Table
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onStartOrderForTable(activeState.table);
                      setActiveTableId(null);
                      onClose();
                    }}
                    className={`w-full py-2.5 rounded-xl border font-bold cursor-pointer ${btnNeutral}`}
                  >
                    Start New Order on This Table
                  </button>
                </div>
              )}

              {subMode === 'main' && activeState.visualStatus === 'occupied' && activeState.activeOrder && (
                <div className="space-y-3 text-[13px]">
                  {addSuccess && (
                    <div className="p-3 rounded-xl border border-emerald-500/50 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200 font-bold flex items-start gap-2">
                      <CheckCircle2 className="w-5 h-5 shrink-0" />
                      <span>{addSuccess}</span>
                    </div>
                  )}

                  {/* Bill summary: total, paid, baqi */}
                  <div className={`p-3.5 rounded-xl border border-orange-500/60 ${cardCls}`}>
                    <div className="flex items-end justify-between gap-2">
                      <div>
                        <div className={`text-[13px] font-bold ${mutedCls}`}>Current Bill</div>
                        <div className="text-2xl font-black text-orange-600 dark:text-orange-400">
                          {formatPkr(activeState.activeOrder.totalPkr)}
                        </div>
                      </div>
                      <div className="text-right text-[13px]">
                        <div className={mutedCls}>
                          Paid <strong className="text-emerald-600 dark:text-emerald-400">{formatPkr(activeState.activeOrder.paidPkr || 0)}</strong>
                        </div>
                        <div className={mutedCls}>
                          Baqi{' '}
                          <strong className="text-red-600 dark:text-red-400">
                            {formatPkr(
                              Math.max(
                                0,
                                activeState.activeOrder.remainingBalancePkr ??
                                  activeState.activeOrder.totalPkr - (activeState.activeOrder.paidPkr || 0),
                              ),
                            )}
                          </strong>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Line items, sirf parhne ke liye */}
                  <div className={`rounded-xl border p-3 space-y-1.5 max-h-44 overflow-y-auto text-[13px] ${cardCls}`}>
                    {(activeState.activeOrder.items || []).map((it) => (
                      <div key={it.lineId} className="flex items-center justify-between gap-2">
                        <span className="truncate">
                          <strong>{it.quantity}x</strong> {it.name}
                          {it.isAddOn && <span className="ml-1 text-[11px] text-amber-600 dark:text-amber-400 font-bold">ADD-ON</span>}
                        </span>
                        <span className="font-bold text-orange-600 dark:text-orange-400 shrink-0">{formatPkr(it.lineTotalPkr)}</span>
                      </div>
                    ))}
                    {(activeState.activeOrder.items || []).length === 0 && (
                      <div className={mutedCls}>Is order mein abhi koi item nahi hai.</div>
                    )}
                  </div>

                  <div data-testid="occupied-table-simple-sheet">{/* Teen primary action, is ke ilawa kuch nahi */}
                  {(() => {
                    const ord = activeState.activeOrder!;
                    const pStatus = derivePrintStatus(ord);
                    const pMessage = printStates[printStateKey(ord)]?.message;
                    const canClear = can('settle');
                    return (
                      <div className="space-y-2">
                        <button
                          type="button"
                          data-testid="table-action-add-item"
                          disabled={!can('add_items')}
                          onClick={() => {
                            setAddSuccess('');
                            setAddError('');
                            setSubMode('add_item');
                          }}
                          className="w-full min-h-[54px] rounded-xl bg-gradient-to-b from-orange-500/95 to-orange-600/95 border border-white/30 shadow-[0_10px_24px_-10px_rgba(234,88,12,0.65)] text-white font-black text-base flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          <Plus className="w-5 h-5" />
                          <span>ADD ITEM</span>
                        </button>
                        <button
                          type="button"
                          data-testid="table-action-print-bill"
                          disabled={pStatus === 'printing' || pStatus === 'printed' || pStatus === 'sent' || !can('print')}
                          onClick={() => void handlePrintBill(activeState.table, ord)}
                          className="w-full min-h-[54px] rounded-xl bg-slate-900/90 hover:bg-slate-800/90 dark:bg-white/90 dark:hover:bg-white border border-white/25 shadow-[0_10px_24px_-12px_rgba(15,23,42,0.7)] text-white dark:text-slate-900 font-black text-base flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99] disabled:opacity-60 disabled:cursor-not-allowed"
                        >
                          <Printer className="w-5 h-5" />
                          <span>
                            {pStatus === 'printed'
                              ? 'BILL PRINTED'
                              : pStatus === 'sent'
                                ? 'BILL SENT TO PRINTER'
                                : pStatus === 'printing'
                                  ? 'PRINTING...'
                                  : pStatus === 'failed'
                                    ? 'RETRY PRINT'
                                    : 'PRINT BILL'}
                          </span>
                        </button>
                        {pStatus === 'failed' && pMessage && (
                          <p className="text-[13px] font-bold text-red-600 dark:text-red-400">{pMessage}</p>
                        )}
                        {pStatus === 'sent' && (
                          <div className="space-y-2">
                            <p className={`text-[13px] ${mutedCls}`}>
                              Bill printer ko bhej diya gaya hai. Kagaz nikla ya nahi, yahan confirm karein.
                            </p>
                            <div className="grid grid-cols-2 gap-2">
                              <button
                                type="button"
                                onClick={() => void handleSentPrintResolution(activeState.table, ord, 'confirm_sent_printed')}
                                className="min-h-[48px] rounded-xl bg-emerald-600/90 backdrop-blur-sm border border-white/30 text-white font-black text-[13px] cursor-pointer"
                              >
                                PRINT HO GAYA
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleSentPrintResolution(activeState.table, ord, 'sent_failed_retry')}
                                className="min-h-[48px] rounded-xl bg-red-500/10 backdrop-blur-sm border border-red-500/50 text-red-600 dark:text-red-400 font-black text-[13px] cursor-pointer"
                              >
                                PRINT NAHI HUA, RETRY
                              </button>
                            </div>
                          </div>
                        )}
                        <button
                          type="button"
                          data-testid="table-action-clear-table"
                          disabled={!canClear}
                          onClick={() => setSubMode('clear_confirm')}
                          className="w-full min-h-[54px] rounded-xl bg-red-500/[0.08] border-2 border-red-500/70 text-red-600 dark:text-red-400 hover:bg-red-500/15 font-black text-base flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          <Trash2 className="w-5 h-5" />
                          <span>CLEAR TABLE</span>
                        </button>
                        {!canClear && (
                          <p className={`text-[13px] ${mutedCls}`}>
                            Only Counter staff have permission to clear tables. Table clear karne ki Counter permission is account ko nahi hai.
                          </p>
                        )}
                      </div>
                    );
                  })()}
                  </div>

                  {/* Baqi feature ghayab nahi, collapsed Admin actions ke peeche */}
                  <button
                    type="button"
                    onClick={() => setShowMoreActions((v) => !v)}
                    className={`w-full min-h-[44px] rounded-xl border text-[13px] font-bold flex items-center justify-center gap-1.5 cursor-pointer ${btnNeutral}`}
                  >
                    <span>{showMoreActions ? 'Hide Admin Actions' : 'Admin Actions'}</span>
                  </button>

                  {showMoreActions && (
                    <div className="space-y-2 pt-1 text-[13px]">
                      <div className={`p-3 rounded-xl border flex items-center justify-between ${cardCls}`}>
                        <span className="font-bold flex items-center gap-1.5">
                          <Users className="w-4 h-4" /> Guests
                        </span>
                        <span className="flex items-center gap-2">
                          <button
                            type="button"
                            aria-label="Kam guests"
                            disabled={busyAction}
                            onClick={() =>
                              void runAction('table_update_guests', async () => {
                                const next = Math.max(1, (activeState.table.guestCount || activeState.activeOrder?.guestCount || 2) - 1);
                                await onLocalTableUpdate(activeState.table.id, {guestCount: next});
                              })
                            }
                            className={`w-11 h-11 rounded-lg border flex items-center justify-center cursor-pointer ${btnNeutral}`}
                          >
                            <Minus className="w-4 h-4" />
                          </button>
                          <span className="font-black w-6 text-center">
                            {activeState.table.guestCount || activeState.activeOrder.guestCount || 2}
                          </span>
                          <button
                            type="button"
                            aria-label="Zyada guests"
                            disabled={busyAction}
                            onClick={() =>
                              void runAction('table_update_guests', async () => {
                                const next = Math.min(60, (activeState.table.guestCount || activeState.activeOrder?.guestCount || 2) + 1);
                                await onLocalTableUpdate(activeState.table.id, {guestCount: next});
                              })
                            }
                            className={`w-11 h-11 rounded-lg border flex items-center justify-center cursor-pointer ${btnNeutral}`}
                          >
                            <Plus className="w-4 h-4" />
                          </button>
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() => void onPrintSlip(activeState.activeOrder!, 'kitchen', false)}
                          className={`min-h-[44px] py-2 rounded-xl border font-bold flex items-center justify-center gap-1.5 cursor-pointer ${btnNeutral}`}
                        >
                          <Printer className="w-4 h-4" />
                          <span>Kitchen KOT</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() =>
                            void runAction('table_mark_served', async () => { await onMarkServed?.(activeState.table, activeState.activeOrder!); })
                          }
                          className={`min-h-[44px] py-2 rounded-xl border font-bold flex items-center justify-center gap-1.5 cursor-pointer ${btnNeutral}`}
                        >
                          <Check className="w-4 h-4 text-emerald-500" />
                          <span>{activeState.activeOrder.isServed ? 'Served' : 'Mark Served'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setSubMode('transfer')}
                          className={`min-h-[44px] py-2 rounded-xl border font-bold flex items-center justify-center gap-1.5 cursor-pointer ${btnNeutral}`}
                        >
                          <ArrowRightLeft className="w-4 h-4" />
                          <span>Transfer</span>
                        </button>
                        {can('split_bill') && (
                          <button
                            type="button"
                            onClick={() => setSubMode('split')}
                            className={`min-h-[44px] py-2 rounded-xl border font-bold flex items-center justify-center gap-1.5 cursor-pointer ${btnNeutral}`}
                          >
                            <Scissors className="w-4 h-4" />
                            <span>Split Bill</span>
                          </button>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onBumpTable(activeState.table, activeState.activeOrder!);
                          setActiveTableId(null);
                        }}
                        className="w-full min-h-[44px] py-2 rounded-xl border border-red-500/40 text-red-600 dark:text-red-400 hover:bg-red-500/10 font-bold cursor-pointer"
                      >
                        Bump Table
                      </button>
                      {can('force_free') && (
                        <button
                          type="button"
                          onClick={() => setSubMode('force_free')}
                          className="w-full min-h-[44px] py-2 rounded-xl border border-red-500/40 text-red-600 dark:text-red-400 hover:bg-red-500/10 font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                          <span>Force Free Table (Requires Reason)</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Sub-mode: ADD ITEM, asal menu se */}
              {subMode === 'add_item' && activeState.activeOrder && (
                <div className="space-y-3 text-[13px]">
                  <div className="flex items-center justify-between gap-2">
                    <strong className="text-base">Add Item, {getTableDisplayLabel(activeState.table)}</strong>
                    <span className={mutedCls}>Order #{activeState.activeOrder.orderNumber}</span>
                  </div>
                  <div className="relative">
                    <Search className={`w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 ${mutedCls}`} />
                    <input
                      type="text"
                      value={addSearch}
                      onChange={(e) => setAddSearch(e.target.value)}
                      placeholder="Dish dhoondhen..."
                      className={`w-full h-11 pl-9 pr-3 rounded-xl border text-base outline-none ${cardCls}`}
                    />
                  </div>
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                    {addMenuCategories.map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setAddCategory(cat)}
                        className={`min-h-[44px] px-3 rounded-xl text-[13px] font-bold border cursor-pointer shrink-0 ${
                          addCategory === cat ? 'bg-orange-600 text-white border-orange-600' : btnNeutral
                        }`}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>

                  <div className="space-y-2 max-h-[42vh] overflow-y-auto pr-0.5">
                    {addMenuFiltered.map((item) => {
                      const options = getSelectableDishOptions(item);
                      const rows =
                        options.length > 0
                          ? options.map((opt) => ({
                              variantId: opt.variant?.id || opt.key,
                              variantLabel: opt.label,
                              pricePkr: opt.pricePkr,
                            }))
                          : [{variantId: undefined as string | undefined, variantLabel: undefined as string | undefined, pricePkr: Math.max(0, Math.round(item.pricePkr || 0))}];
                      return (
                        <div key={item.id} className={`rounded-xl border p-3 space-y-2 ${cardCls}`}>
                          <div className="font-bold text-[14px]">{item.name}</div>
                          {rows.map((row) => {
                            const key = row.variantId ? `${item.id}__${row.variantId}` : item.id;
                            const qty = addSelections[key]?.quantity || 0;
                            return (
                              <div key={key} className="flex items-center justify-between gap-2">
                                <span className={mutedCls}>
                                  {row.variantLabel ? `${row.variantLabel} · ` : ''}
                                  <strong className="text-orange-600 dark:text-orange-400">{formatPkr(row.pricePkr)}</strong>
                                </span>
                                <span className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    aria-label={`Decrease ${item.name}`}
                                    disabled={qty === 0 || addBusy}
                                    onClick={() =>
                                      setAddQty({itemId: item.id, variantId: row.variantId, variantLabel: row.variantLabel}, -1)
                                    }
                                    className={`w-11 h-11 rounded-lg border flex items-center justify-center cursor-pointer disabled:opacity-40 ${btnNeutral}`}
                                  >
                                    <Minus className="w-4 h-4" />
                                  </button>
                                  <span className="font-black w-6 text-center">{qty}</span>
                                  <button
                                    type="button"
                                    aria-label={`Add ${item.name}`}
                                    disabled={addBusy}
                                    onClick={() =>
                                      setAddQty({itemId: item.id, variantId: row.variantId, variantLabel: row.variantLabel}, 1)
                                    }
                                    className="w-11 h-11 rounded-lg bg-orange-600 text-white flex items-center justify-center cursor-pointer disabled:opacity-40"
                                  >
                                    <Plus className="w-4 h-4" />
                                  </button>
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      );
                    })}
                    {addMenuFiltered.length === 0 && (
                      <p className={mutedCls}>Is category ya search mein koi dish nahi mili.</p>
                    )}
                  </div>

                  {addSelectionRows.length > 0 && (
                    <div className={`rounded-xl border border-orange-500/50 p-3 space-y-1 ${cardCls}`}>
                      {addSelectionRows.map((r) => (
                        <div key={r.key} className="flex justify-between gap-2">
                          <span className="truncate">
                            <strong>{r.sel.quantity}x</strong> {r.name}
                          </span>
                          <strong className="shrink-0">{formatPkr(r.lineTotalPkr)}</strong>
                        </div>
                      ))}
                      <div className="flex justify-between gap-2 pt-1 border-t border-orange-500/30 font-black">
                        <span>Add total</span>
                        <span>{formatPkr(addSelectedTotalPkr)}</span>
                      </div>
                      <div className="flex justify-between gap-2 font-bold">
                        <span>Naya bill total (andaza, asal server se)</span>
                        <span className="text-orange-600 dark:text-orange-400">
                          {formatPkr(activeState.activeOrder.totalPkr + addSelectedTotalPkr)}
                        </span>
                      </div>
                    </div>
                  )}
                  {addError && <p className="font-bold text-red-600 dark:text-red-400">{addError}</p>}
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={addBusy}
                      onClick={() => setSubMode('main')}
                      className={`flex-1 min-h-[52px] rounded-xl border font-bold cursor-pointer disabled:opacity-50 ${btnNeutral}`}
                    >
                      Wapas
                    </button>
                    <button
                      type="button"
                      disabled={addBusy || addSelectedCount === 0}
                      onClick={() => void handleConfirmAddItems(activeState.table, activeState.activeOrder!)}
                      className="flex-[2] min-h-[52px] rounded-xl bg-orange-600 hover:bg-orange-500 text-white font-black cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {addBusy
                        ? 'ADDING...'
                        : `CONFIRM ADD (${addSelectedCount} item, ${formatPkr(addSelectedTotalPkr)})`}
                    </button>
                  </div>
                </div>
              )}

              {/* Sub-mode: Clear Table Confirmation Dialog */}
              {subMode === 'clear_confirm' && activeState.activeOrder && (() => {
                const ord = activeState.activeOrder;
                const disc = discountInput.trim() ? Math.max(0, Math.round(Number(discountInput) || 0)) : 0;
                const effectiveTotal = Math.max(
                  0,
                  (ord.subtotalPkr || 0) - disc + (ord.taxPkr || 0) + (ord.deliveryFeePkr || 0) + (ord.extraChargesPkr || 0),
                );
                const baqi = Math.max(0, effectiveTotal - (ord.paidPkr || 0));
                return (
                  <div data-testid="clear-table-confirm-dialog" className="space-y-3 text-[13px]">
                    <strong className="text-base">Clear Table, {getTableDisplayLabel(activeState.table)}?</strong>
                    <div className={`rounded-xl border p-3.5 space-y-1.5 ${cardCls}`}>
                      <div className="flex justify-between"><span className={mutedCls}>Bill total</span><strong>{formatPkr(effectiveTotal)}</strong></div>
                      <div className="flex justify-between"><span className={mutedCls}>Paid</span><strong className="text-emerald-600 dark:text-emerald-400">{formatPkr(ord.paidPkr || 0)}</strong></div>
                      <div className="flex justify-between text-[15px]"><span className="font-bold">Baqi lena hai</span><strong className="text-red-600 dark:text-red-400">{formatPkr(baqi)}</strong></div>
                    </div>
                    {baqi > 0 && (
                      <div className="grid grid-cols-3 gap-2">
                        {(['Cash', 'EasyPaisa', 'JazzCash'] as BusyPaymentMethod[]).map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setPayMethod(m)}
                            className={`min-h-[48px] rounded-xl border font-bold cursor-pointer ${
                              payMethod === m ? 'bg-orange-600 border-orange-600 text-white' : btnNeutral
                            }`}
                          >
                            {m}
                          </button>
                        ))}
                      </div>
                    )}
                    {can('discount') && (
                      <input
                        type="number"
                        min={0}
                        value={discountInput}
                        onChange={(e) => setDiscountInput(e.target.value)}
                        placeholder="Discount PKR (optional)"
                        className={`w-full h-12 px-3 rounded-xl border text-base outline-none ${cardCls}`}
                      />
                    )}
                    <p className={mutedCls}>
                      {baqi > 0
                        ? `Collect ${formatPkr(baqi)} by ${payMethod} and the table will be freed. `
                        : 'No balance is due. The table will be freed. '}
                      Historical orders and Admin financial records are preserved. Order ki history aur paisa record delete nahi hoga.
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        data-testid="cancel-and-clear-table-btn"
                        disabled={busyAction}
                        onClick={() => setSubMode('main')}
                        className={`flex-1 min-h-[52px] rounded-xl border font-bold cursor-pointer disabled:opacity-50 ${btnNeutral}`}
                      >
                        Wapas
                      </button>
                      <button
                        type="button"
                        data-testid="confirm-clear-table-btn"
                        disabled={busyAction || !can('settle')}
                        onClick={() => void handleConfirmClearTable(activeState.table, ord)}
                        className="flex-[2] min-h-[52px] rounded-xl bg-red-600 hover:bg-red-500 text-white font-black cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {busyAction ? 'CLEARING...' : 'CONFIRM CLEAR TABLE'}
                      </button>
                    </div>
                  </div>
                );
              })()}
              {/* Sub-mode: Reserve */}
              {subMode === 'reserve' && (
                <div className="space-y-2.5">
                  <input value={reserveName} onChange={(e) => setReserveName(e.target.value)} placeholder="Guest Name *" className={`w-full h-9 px-3 rounded-xl border ${cardCls}`} />
                  <div className="grid grid-cols-2 gap-2">
                    <input value={reservePhone} onChange={(e) => setReservePhone(e.target.value)} placeholder="Phone" className={`h-9 px-3 rounded-xl border ${cardCls}`} />
                    <input value={reserveTime} onChange={(e) => setReserveTime(e.target.value)} placeholder="Time (e.g. 8:30 PM)" className={`h-9 px-3 rounded-xl border ${cardCls}`} />
                  </div>
                  <input type="number" min={1} max={40} value={reserveParty} onChange={(e) => setReserveParty(e.target.value)} placeholder="Party Size" className={`w-full h-9 px-3 rounded-xl border ${cardCls}`} />
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setSubMode('main')} className={`flex-1 py-2.5 rounded-xl border font-bold cursor-pointer ${btnNeutral}`}>Back</button>
                    <button
                      type="button"
                      disabled={busyAction || !reserveName.trim()}
                      onClick={() =>
                        void runAction('table_reserve', async () => {
                          const payload = {
                            guestName: reserveName.trim(),
                            phone: reservePhone.trim() || undefined,
                            time: reserveTime.trim() || undefined,
                            partySize: Math.max(1, Number(reserveParty) || 4),
                          };
                          await onLocalTableUpdate(activeState.table.id, {status: 'reserved', reservedFor: payload});
                          setActiveTableId(null);
                          setSubMode('main');
                        }, `Reserved ${getTableDisplayLabel(activeState.table)}.`)
                      }
                      className="flex-1 py-2.5 rounded-xl bg-sky-500 text-white font-black cursor-pointer disabled:opacity-50"
                    >
                      Save Reservation
                    </button>
                  </div>
                </div>
              )}

              {/* Sub-mode: Transfer */}
              {subMode === 'transfer' && activeState.activeOrder && (
                <div className="space-y-2.5">
                  <div className="font-bold">Select free destination table:</div>
                  <div className="grid grid-cols-3 gap-2">
                    {freeTargets.map((r) => (
                      <button
                        key={r.table.id}
                        type="button"
                        onClick={() => setTargetTableId(r.table.id)}
                        className={`py-2.5 rounded-xl border font-bold cursor-pointer ${targetTableId === r.table.id ? 'bg-orange-500 border-orange-500 text-white' : btnNeutral}`}
                      >
                        {getTableDisplayLabel(r.table)}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setSubMode('main')} className={`flex-1 py-2.5 rounded-xl border font-bold cursor-pointer ${btnNeutral}`}>Back</button>
                    <button
                      type="button"
                      disabled={busyAction || !targetTableId}
                      onClick={() =>
                        void runAction('table_transfer', async () => {
                          const dest = tables.find((t) => t.id === targetTableId);
                          if (!dest) return;
                          await onTransferTable(activeState.table, dest, activeState.activeOrder!);
                          setActiveTableId(null);
                          setSubMode('main');
                        })
                      }
                      className="flex-1 py-2.5 rounded-xl bg-orange-500 text-white font-black cursor-pointer disabled:opacity-50"
                    >
                      Transfer Table
                    </button>
                  </div>
                </div>
              )}

              {/* Sub-mode: Merge */}
              {subMode === 'merge' && activeState.activeOrder && (
                <div className="space-y-2.5">
                  <div className="font-bold">Merge {getTableDisplayLabel(activeState.table)} into which occupied table?</div>
                  <div className="grid grid-cols-2 gap-2">
                    {occupiedTargets.map((r) => (
                      <button
                        key={r.table.id}
                        type="button"
                        onClick={() => setTargetTableId(r.table.id)}
                        className={`p-2.5 rounded-xl border font-bold text-left cursor-pointer ${targetTableId === r.table.id ? 'bg-orange-500 border-orange-500 text-white' : btnNeutral}`}
                      >
                        <div>{getTableDisplayLabel(r.table)}</div>
                        <div className="text-[10px] opacity-80">#{r.activeOrder?.orderNumber} · {formatPkr(r.activeOrder?.totalPkr || 0)}</div>
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setSubMode('main')} className={`flex-1 py-2.5 rounded-xl border font-bold cursor-pointer ${btnNeutral}`}>Back</button>
                    <button
                      type="button"
                      disabled={busyAction || !targetTableId}
                      onClick={() =>
                        void runAction('table_merge', async () => {
                          const srcOrd = activeState.activeOrder!;
                          const destState = occupiedTargets.find((r) => r.table.id === targetTableId);
                          const destOrd = destState?.activeOrder;
                          if (!destState || !destOrd) {
                            throw new Error('Selected destination table has no active order.');
                          }
                          const nowIso = new Date().toISOString();
                          const mergedItems = [...(destOrd.items || []), ...(srcOrd.items || [])];
                          const mergedSub = mergedItems.reduce((s, it) => s + (it.lineTotalPkr || 0), 0);
                          const mergedTotal = Math.max(
                            0,
                            mergedSub - ((destOrd.discountPkr || 0) + (srcOrd.discountPkr || 0)) +
                              ((destOrd.taxPkr || 0) + (srcOrd.taxPkr || 0)) +
                              ((destOrd.extraChargesPkr || 0) + (srcOrd.extraChargesPkr || 0)),
                          );
                          await sqlPatchOrder(destOrd.firestoreDocId || destOrd.id, {
                            items: mergedItems,
                            syncOrderItems: true,
                            subtotalPkr: mergedSub,
                            totalPkr: mergedTotal,
                            guestCount: (destOrd.guestCount || 1) + (srcOrd.guestCount || 1),
                            updatedBy: actorEmail,
                            updatedAt: nowIso,
                          });
                          await sqlPatchOrder(srcOrd.firestoreDocId || srcOrd.id, {
                            status: 'cancelled',
                            operationalState: 'CANCELLED',
                            cancelReason: `Merged into #${destOrd.orderNumber}`,
                            updatedBy: actorEmail,
                            updatedAt: nowIso,
                          });
                          await onLocalTableUpdate(activeState.table.id, {
                            status: 'free',
                            activeOrderId: '',
                            guestCount: 0,
                            serverName: '',
                            occupiedSince: '',
                            updatedBy: actorEmail,
                            updatedAt: nowIso,
                          });
                          await onRefreshOps();
                          setActiveTableId(null);
                          setSubMode('main');
                          pushToast('success', `Merged into #${destOrd.orderNumber} (${formatPkr(mergedTotal)}).`);
                        })
                      }
                      className="flex-1 py-2.5 rounded-xl bg-orange-500 text-white font-black cursor-pointer disabled:opacity-50"
                    >
                      Merge Bills
                    </button>
                  </div>
                </div>
              )}

              {/* Sub-mode: Split Bill */}
              {subMode === 'split' && activeState.activeOrder && splitPreview && (
                <div className="space-y-2.5">
                  <div className="font-bold">Select items to split onto a new bill:</div>
                  <div className={`rounded-xl border p-2.5 space-y-1.5 max-h-44 overflow-y-auto ${cardCls}`}>
                    {(activeState.activeOrder.items || []).map((it) => {
                      const checked = selectedSplitLineIds.includes(it.lineId);
                      return (
                        <label key={it.lineId} className="flex items-center justify-between gap-2 cursor-pointer">
                          <span className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setSelectedSplitLineIds((prev) =>
                                  checked ? prev.filter((id) => id !== it.lineId) : [...prev, it.lineId],
                                )
                              }
                            />
                            <span className="truncate">{it.quantity}x {it.name}</span>
                          </span>
                          <span className="font-bold text-orange-400">{formatPkr(it.lineTotalPkr)}</span>
                        </label>
                      );
                    })}
                  </div>
                  <div className={`p-2.5 rounded-xl border text-[11px] flex justify-between ${cardCls}`}>
                    <span>Remaining: <strong>{formatPkr(splitPreview.remainingSubtotalPkr)}</strong></span>
                    <span>New Bill: <strong className="text-orange-400">{formatPkr(splitPreview.splitSubtotalPkr)}</strong></span>
                  </div>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setSubMode('main')} className={`flex-1 py-2.5 rounded-xl border font-bold cursor-pointer ${btnNeutral}`}>Back</button>
                    <button
                      type="button"
                      disabled={busyAction || selectedSplitLineIds.length === 0 || splitPreview.remainingItems.length === 0}
                      onClick={() =>
                        void runAction('table_split_bill', async () => {
                          const orig = activeState.activeOrder!;
                          const nowIso = new Date().toISOString();
                          const splitId = `split_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
                          const splitNum = `${orig.orderNumber}-B`;
                          await sqlPatchOrder(orig.firestoreDocId || orig.id, {
                            items: splitPreview.remainingItems,
                            syncOrderItems: true,
                            subtotalPkr: splitPreview.remainingSubtotalPkr,
                            totalPkr: splitPreview.remainingSubtotalPkr,
                            updatedBy: actorEmail,
                            updatedAt: nowIso,
                          });
                          await sqlUpsertOrder(splitId, {
                            id: splitId,
                            firestoreDocId: splitId,
                            orderNumber: splitNum,
                            channel: orig.channel || 'counter_app',
                            orderType: orig.orderType || 'dine_in',
                            status: orig.status,
                            operationalState: orig.operationalState || 'PREPARING',
                            tableId: orig.tableId,
                            tableLabel: orig.tableLabel,
                            items: splitPreview.splitItems,
                            subtotalPkr: splitPreview.splitSubtotalPkr,
                            discountPkr: 0,
                            taxPkr: 0,
                            deliveryFeePkr: 0,
                            extraChargesPkr: 0,
                            totalPkr: splitPreview.splitSubtotalPkr,
                            paidPkr: 0,
                            paymentMethod: orig.paymentMethod || 'Cash',
                            paymentStatus: 'unpaid',
                            notes: `Split from #${orig.orderNumber}`,
                            createdBy: actorEmail,
                            updatedBy: actorEmail,
                            createdAt: nowIso,
                            updatedAt: nowIso,
                          });
                          await onRefreshOps();
                          setActiveTableId(null);
                          setSubMode('main');
                          pushToast('success', `Split bill created: #${splitNum} (${formatPkr(splitPreview.splitSubtotalPkr)}).`);
                        })
                      }
                      className="flex-1 py-2.5 rounded-xl bg-orange-500 text-white font-black cursor-pointer disabled:opacity-50"
                    >
                      Split Selected Items
                    </button>
                  </div>
                </div>
              )}

              {/* Sub-mode: Move Single Item */}
              {subMode === 'move_item' && activeState.activeOrder && (
                <div className="space-y-2.5">
                  <div className="font-bold">Move item to another occupied table:</div>
                  <select value={moveLineId} onChange={(e) => setMoveLineId(e.target.value)} className={`w-full h-9 px-3 rounded-xl border ${cardCls}`}>
                    {(activeState.activeOrder.items || []).map((it) => (
                      <option key={it.lineId} value={it.lineId}>{it.quantity}x {it.name} ({formatPkr(it.lineTotalPkr)})</option>
                    ))}
                  </select>
                  <div className="grid grid-cols-2 gap-2">
                    {occupiedTargets.map((r) => (
                      <button
                        key={r.table.id}
                        type="button"
                        onClick={() => setTargetTableId(r.table.id)}
                        className={`p-2 rounded-xl border font-bold cursor-pointer ${targetTableId === r.table.id ? 'bg-orange-500 border-orange-500 text-white' : btnNeutral}`}
                      >
                        {getTableDisplayLabel(r.table)}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setSubMode('main')} className={`flex-1 py-2.5 rounded-xl border font-bold cursor-pointer ${btnNeutral}`}>Back</button>
                    <button
                      type="button"
                      disabled={busyAction || !targetTableId || !moveLineId}
                      onClick={() =>
                        void runAction('table_move_item', async () => {
                          const srcOrd = activeState.activeOrder!;
                          const destState = occupiedTargets.find((r) => r.table.id === targetTableId);
                          const destOrd = destState?.activeOrder;
                          const movedItem = (srcOrd.items || []).find((it) => it.lineId === moveLineId);
                          if (!destOrd || !movedItem) throw new Error('Item or destination order not found.');
                          const nowIso = new Date().toISOString();
                          const nextSrcItems = (srcOrd.items || []).filter((it) => it.lineId !== moveLineId);
                          const nextDestItems = [...(destOrd.items || []), movedItem];
                          const srcSub = nextSrcItems.reduce((s, it) => s + (it.lineTotalPkr || 0), 0);
                          const destSub = nextDestItems.reduce((s, it) => s + (it.lineTotalPkr || 0), 0);
                          await sqlPatchOrder(srcOrd.firestoreDocId || srcOrd.id, {
                            items: nextSrcItems,
                            syncOrderItems: true,
                            subtotalPkr: srcSub,
                            totalPkr: Math.max(0, srcSub - (srcOrd.discountPkr || 0) + (srcOrd.taxPkr || 0)),
                            updatedBy: actorEmail,
                            updatedAt: nowIso,
                          });
                          await sqlPatchOrder(destOrd.firestoreDocId || destOrd.id, {
                            items: nextDestItems,
                            syncOrderItems: true,
                            subtotalPkr: destSub,
                            totalPkr: Math.max(0, destSub - (destOrd.discountPkr || 0) + (destOrd.taxPkr || 0)),
                            updatedBy: actorEmail,
                            updatedAt: nowIso,
                          });
                          await onRefreshOps();
                          setSubMode('main');
                        }, 'Moved item to target table.')
                      }
                      className="flex-1 py-2.5 rounded-xl bg-orange-500 text-white font-black cursor-pointer disabled:opacity-50"
                    >
                      Move Item
                    </button>
                  </div>
                </div>
              )}

              {/* Sub-mode: Force Free */}
              {subMode === 'force_free' && (
                <div className="space-y-2.5">
                  <div className="p-3 rounded-xl border border-red-500/50 bg-red-500/15 text-red-900 dark:text-red-100">
                    Force-freeing marks any active order as BUMPED/CANCELLED and records an immutable audit log.
                  </div>
                  <input value={forceReason} onChange={(e) => setForceReason(e.target.value)} placeholder="Mandatory reason (e.g. guests walked out, wrong table)" className={`w-full h-9 px-3 rounded-xl border ${cardCls}`} />
                  {activeState.activeOrder && activeState.activeOrder.paymentStatus !== 'paid' && (
                    <label className="flex items-center gap-2 text-amber-800 dark:text-amber-300 font-bold cursor-pointer">
                      <input type="checkbox" checked={ackUnpaid} onChange={(e) => setAckUnpaid(e.target.checked)} />
                      <span>I acknowledge unpaid balance of {formatPkr(activeState.activeOrder.totalPkr)}</span>
                    </label>
                  )}
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setSubMode('main')} className={`flex-1 py-2.5 rounded-xl border font-bold cursor-pointer ${btnNeutral}`}>Back</button>
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => void handleForceFree(activeState.table, activeState.activeOrder)}
                      className="flex-1 py-2.5 rounded-xl bg-red-600 text-white font-black cursor-pointer disabled:opacity-50"
                    >
                      Confirm Force Free
                    </button>
                  </div>
                </div>
              )}

              {/* Sub-mode: Rename / Seats / 3D Shape with Live 3D Preview */}
              {subMode === 'meta' && (
                <div className="space-y-3">
                  <div className="t3d-hall-surface rounded-xl p-3 flex flex-col items-center gap-1.5">
                    <div className="w-full flex items-center justify-between text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                      <span>Live 3D Preview</span>
                      <span className="font-mono tabular-nums">
                        {metaShape === 'round' ? 'Round' : 'Square'} · {clampSeatCount(metaSeats)} chairs
                      </span>
                    </div>
                    <Table3DRenderer
                      tableId={`edit-preview-${activeState.table.id}`}
                      shape={metaShape}
                      seats={clampSeatCount(metaSeats)}
                      status={activeState.visualStatus}
                      tableNumberLabel={metaLabel.trim() || `T${activeState.table.number}`}
                      centerSubtext={`${clampSeatCount(metaSeats)} seats`}
                      stageSize={156}
                      rotationDeg={metaRotation}
                      isPreview
                    />
                  </div>
                  <input
                    value={metaLabel}
                    onChange={(e) => setMetaLabel(e.target.value)}
                    placeholder="Table Label (e.g. VIP-1)"
                    className={`w-full h-9 px-3 rounded-xl border ${cardCls}`}
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={metaFloorId}
                      onChange={(e) => setMetaFloorId(e.target.value)}
                      className={`h-9 px-3 rounded-xl border ${cardCls}`}
                    >
                      {(floors.length
                        ? floors
                        : [
                            {id: 'hall', name: 'Hall'},
                            {id: 'second_floor', name: '2nd Floor'},
                          ]
                      ).map((fl) => (
                        <option key={fl.id} value={fl.id}>
                          {fl.name}
                        </option>
                      ))}
                    </select>
                    <select
                      value={metaShape}
                      onChange={(e) => setMetaShape(e.target.value as 'round' | 'square')}
                      className={`h-9 px-3 rounded-xl border ${cardCls}`}
                    >
                      <option value="round">Round Table</option>
                      <option value="square">Square Table</option>
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        aria-label="Decrease seats"
                        onClick={() => setMetaSeats(String(clampSeatCount(Number(metaSeats) - 1)))}
                        className={`w-9 h-9 rounded-xl border flex items-center justify-center cursor-pointer ${btnNeutral}`}
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <input
                        type="number"
                        min={1}
                        max={40}
                        value={metaSeats}
                        onChange={(e) => setMetaSeats(e.target.value)}
                        placeholder="Seats (1-40)"
                        className={`flex-1 h-9 px-3 rounded-xl border text-center font-mono font-bold tabular-nums ${cardCls}`}
                      />
                      <button
                        type="button"
                        aria-label="Increase seats"
                        onClick={() => setMetaSeats(String(clampSeatCount(Number(metaSeats) + 1)))}
                        className={`w-9 h-9 rounded-xl border flex items-center justify-center cursor-pointer ${btnNeutral}`}
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {[2, 3, 4, 5, 6, 8, 10, 12].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => setMetaSeats(String(n))}
                          className={`h-7 min-w-[32px] px-2 rounded-lg border text-[11px] font-bold tabular-nums cursor-pointer ${
                            clampSeatCount(metaSeats) === n
                              ? 'bg-amber-500 text-slate-950 border-amber-500'
                              : btnNeutral
                          }`}
                        >
                          {n}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {[0, 45, 90, 135].map((deg) => (
                      <button
                        key={deg}
                        type="button"
                        onClick={() => setMetaRotation(deg)}
                        className={`h-8 rounded-lg border text-[11px] font-bold tabular-nums cursor-pointer ${
                          metaRotation === deg ? 'bg-orange-500 text-white border-orange-500' : btnNeutral
                        }`}
                      >
                        {deg}°
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => { setConfirmDeleteMeta(false); setSubMode('main'); }} className={`flex-1 py-2.5 rounded-xl border font-bold cursor-pointer ${btnNeutral}`}>Back</button>
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() =>
                        void runAction('table_update_meta', async () => {
                          const fl = floors.find((f) => f.id === metaFloorId);
                          const patch: Partial<DiningTable> = {
                            label: metaLabel.trim() || `Table ${activeState.table.number}`,
                            seats: clampSeatCount(metaSeats),
                            shape: metaShape,
                            floorId: metaFloorId,
                            floorName: fl?.name || (metaFloorId === 'second_floor' ? '2nd Floor' : 'Hall'),
                            rotationDeg: metaRotation,
                            updatedBy: actorEmail,
                          };
                          await onLocalTableUpdate(activeState.table.id, patch);
                          setSubMode('main');
                        }, 'Table metadata updated.')
                      }
                      className="flex-1 py-2.5 rounded-xl bg-emerald-500 text-slate-950 font-black cursor-pointer"
                    >
                      Save Changes
                    </button>
                  </div>

                  {/* Safe Delete Table Control (Admin/Owner only — matches firestore.rules allow delete: if isAdmin()) */}
                  <div className={`pt-2.5 border-t ${isDark ? 'border-slate-800' : 'border-stone-200'}`}>
                    {canDeleteTables && onDeleteTable ? (
                      activeState.visualStatus === 'occupied' || activeState.activeOrder ? (
                        <p className="text-[11px] font-medium text-amber-600 dark:text-amber-300">
                          Settle or transfer active order before deleting this table.
                        </p>
                      ) : confirmDeleteMeta ? (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={busyAction}
                            data-testid="counter-confirm-delete-table-btn"
                            onClick={() =>
                              void runAction(
                                'table_delete',
                                async () => {
                                  const tblLabel = getTableDisplayLabel(activeState.table);
                                  await onDeleteTable(activeState.table.id);
                                  setConfirmDeleteMeta(false);
                                  setActiveTableId(null);
                                  setSubMode('main');
                                  pushToast('success', `Deleted ${tblLabel}.`);
                                },
                              )
                            }
                            className="flex-1 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Confirm Delete Table</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() => setConfirmDeleteMeta(false)}
                            className={`px-3 py-2 rounded-xl border font-bold cursor-pointer ${btnNeutral}`}
                          >
                            Keep
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={busyAction}
                          data-testid="counter-delete-table-btn"
                          onClick={() => setConfirmDeleteMeta(true)}
                          className="w-full py-2 rounded-xl border border-rose-500/45 bg-rose-50 dark:bg-rose-950/30 hover:bg-rose-100 dark:hover:bg-rose-900/45 text-rose-700 dark:text-rose-300 font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete Table</span>
                        </button>
                      )
                    ) : (
                      <p className={`text-[11px] ${mutedCls}`}>
                        Table deletion requires Admin/Owner role.
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Create New 3D Table Modal */}
      {onCreateTable && (
        <TableCustomizerModal
          open={createTableOpen}
          mode="create"
          floors={floors}
          existingTables={tables}
          actorEmail={actorEmail}
          onClose={() => setCreateTableOpen(false)}
          onSaveCreate={async (record) => {
            await runAction(
              'table_create',
              async () => {
                await onCreateTable(record);
              },
              `Created ${getTableDisplayLabel(record)} (${record.seats} seats, ${record.shape}).`,
            );
          }}
        />
      )}
    </div>
  );
};
