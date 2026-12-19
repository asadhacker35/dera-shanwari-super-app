import type {DiningTable, OrderRecord} from '../types';

export interface TableTransferValidationResult {
  allowed: boolean;
  reason?: string;
}

export interface TableTransferPayloads {
  orderPatch: {
    tableId: string;
    tableLabel: string;
    guestCount: number;
    orderRevision: number;
    lastTableTransferFrom: string;
    lastTableTransferTo: string;
    lastTableTransferAt: string;
    lastTableTransferBy: string;
    notes?: string;
    updatedBy: string;
    updatedAt: string;
  };
  targetTableDoc: DiningTable & {updatedAt: string};
  sourceTablePatch: {
    status: 'free';
    activeOrderId: '';
    guestCount: 0;
    serverName: '';
    updatedAt: string;
  };
  trackingPatch: {
    tableId: string;
    tableLabel: string;
    guestCount: number;
    updatedAt: string;
  };
  eventId: string;
  eventDoc: {
    action: 'waiter_table_transferred';
    note: string;
    actorEmail: string;
    createdAt: string;
  };
}

function isOrderActiveOnTable(order: OrderRecord, table: DiningTable): boolean {
  if (order.orderType !== 'dine_in') return false;
  if (order.status === 'completed' || order.status === 'cancelled') return false;
  if (order.paymentStatus === 'paid') return false;
  const label = `Table ${table.number}`;
  return (
    order.tableId === table.id ||
    order.tableLabel === label ||
    (Boolean(table.activeOrderId) &&
      (order.id === table.activeOrderId || order.firestoreDocId === table.activeOrderId))
  );
}

/**
 * Returns free dining tables eligible to receive an active order transfer.
 * Excludes the source table and any table currently occupied or linked to an active bill.
 */
export function getAvailableTransferTargets(
  tables: DiningTable[],
  orders: OrderRecord[],
  sourceTable: DiningTable | null | undefined,
): DiningTable[] {
  if (!sourceTable) return [];
  return tables
    .filter((candidate) => {
      if (candidate.id === sourceTable.id) return false;
      if (String(candidate.number) === String(sourceTable.number)) return false;
      if (candidate.status === 'occupied') return false;
      const hasLiveOrder = orders.some((o) => isOrderActiveOnTable(o, candidate));
      return !hasLiveOrder;
    })
    .sort((a, b) => {
      const floorCmp = String(a.floorName || '').localeCompare(String(b.floorName || ''));
      if (floorCmp !== 0) return floorCmp;
      const numA = Number(a.number);
      const numB = Number(b.number);
      if (Number.isFinite(numA) && Number.isFinite(numB)) return numA - numB;
      return String(a.number).localeCompare(String(b.number));
    });
}

/**
 * Validates that transferring an active dine-in order between two dining tables is safe.
 */
export function validateTableTransfer(params: {
  order: OrderRecord | null | undefined;
  sourceTable: DiningTable | null | undefined;
  targetTable: DiningTable | null | undefined;
  orders: OrderRecord[];
}): TableTransferValidationResult {
  const {order, sourceTable, targetTable, orders} = params;

  if (!order) {
    return {allowed: false, reason: 'Select an occupied table with an active order first.'};
  }
  if (order.orderType !== 'dine_in') {
    return {allowed: false, reason: 'Only dine-in table orders can be transferred between tables.'};
  }
  if (order.status === 'completed' || order.status === 'cancelled') {
    return {allowed: false, reason: `Cannot transfer an order that is already ${order.status}.`};
  }
  if (order.paymentStatus === 'paid') {
    return {allowed: false, reason: 'Paid orders cannot be transferred between tables.'};
  }
  if (!sourceTable || !targetTable) {
    return {allowed: false, reason: 'Choose a valid destination table.'};
  }
  if (sourceTable.id === targetTable.id || String(sourceTable.number) === String(targetTable.number)) {
    return {allowed: false, reason: 'Destination table must be different from the current table.'};
  }
  if (targetTable.status === 'occupied') {
    return {allowed: false, reason: `Table ${targetTable.number} is already occupied.`};
  }
  const targetLiveOrder = orders.find((o) => isOrderActiveOnTable(o, targetTable));
  if (targetLiveOrder && targetLiveOrder.id !== order.id) {
    return {
      allowed: false,
      reason: `Table ${targetTable.number} already has active order #${targetLiveOrder.orderNumber}.`,
    };
  }
  return {allowed: true};
}

/**
 * Builds synchronized payloads for an atomic Firestore table transfer transaction.
 */
export function buildTableTransferPayloads(params: {
  order: OrderRecord;
  orderDocId: string;
  sourceTable: DiningTable;
  targetTable: DiningTable;
  actorEmail: string;
  actorName: string;
  note?: string;
  nowIso: string;
  guestCount?: number;
}): TableTransferPayloads {
  const {order, orderDocId, sourceTable, targetTable, actorEmail, actorName, note, nowIso} = params;
  const fromLabel = `Table ${sourceTable.number}`;
  const toLabel = `Table ${targetTable.number}`;
  const cleanNote = (note || '').trim().slice(0, 140);
  const safeActorName = actorName.trim().slice(0, 60) || 'Waiter';
  const safeActorEmail = actorEmail.trim().toLowerCase().slice(0, 160);
  const safeGuests = Math.min(40, Math.max(1, Math.round(params.guestCount ?? order.guestCount ?? 2)));
  const safeTargetSeats = Math.min(40, Math.max(1, Math.round(targetTable.seats || safeGuests || 4)));
  const nextRevision = (Number(order.orderRevision) || 1) + 1;
  const transferMarker = `[Moved ${fromLabel} -> ${toLabel}${cleanNote ? `: ${cleanNote}` : ''}]`;
  const existingNotes = (order.notes || '').trim();
  const nextNotes = existingNotes
    ? `${existingNotes} | ${transferMarker}`.slice(0, 300)
    : transferMarker.slice(0, 300);

  return {
    orderPatch: {
      tableId: targetTable.id,
      tableLabel: toLabel,
      guestCount: safeGuests,
      orderRevision: nextRevision,
      lastTableTransferFrom: fromLabel.slice(0, 40),
      lastTableTransferTo: toLabel.slice(0, 40),
      lastTableTransferAt: nowIso,
      lastTableTransferBy: (safeActorEmail || safeActorName).slice(0, 120),
      notes: nextNotes,
      updatedBy: safeActorEmail || safeActorName,
      updatedAt: nowIso,
    },
    targetTableDoc: {
      id: targetTable.id,
      floorId: targetTable.floorId || 'hall',
      floorName: targetTable.floorName || 'Hall',
      number: String(targetTable.number),
      shape: targetTable.shape || 'square',
      seats: safeTargetSeats,
      status: 'occupied',
      activeOrderId: orderDocId,
      guestCount: safeGuests,
      serverName: order.serverName || safeActorName,
      updatedAt: nowIso,
    },
    sourceTablePatch: {
      status: 'free',
      activeOrderId: '',
      guestCount: 0,
      serverName: '',
      updatedAt: nowIso,
    },
    trackingPatch: {
      tableId: targetTable.id,
      tableLabel: toLabel,
      guestCount: safeGuests,
      updatedAt: nowIso,
    },
    eventId: `evt_xfer_${Date.now()}_r${nextRevision}`,
    eventDoc: {
      action: 'waiter_table_transferred',
      note: `Transferred #${order.orderNumber} from ${fromLabel} to ${toLabel} by ${safeActorName}${cleanNote ? ` (${cleanNote})` : ''}`.slice(0, 300),
      actorEmail: safeActorEmail,
      createdAt: nowIso,
    },
  };
}
