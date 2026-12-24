import { desc, eq, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  orderCounters,
  orderEvents,
  orders,
  printJobs,
  riderAssignments,
  users,
} from './schema.ts';

function toInt(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? Math.round(n) : fallback;
}

function toOptStr(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function mapOrderRowToRecord(row: typeof orders.$inferSelect): Record<string, unknown> {
  const basePayload =
    row.payload && typeof row.payload === 'object' ? { ...row.payload } : {};
  return {
    ...basePayload,
    id: row.id,
    firestoreDocId: row.id,
    orderNumber: row.orderNumber,
    ...(row.idempotencyKey ? { idempotencyKey: row.idempotencyKey } : {}),
    ...(typeof row.dailySequence === 'number' ? { dailySequence: row.dailySequence } : {}),
    ...(row.dailyDateKey ? { dailyDateKey: row.dailyDateKey } : {}),
    channel: row.channel,
    orderType: row.orderType,
    status: row.status,
    ...(row.operationalState ? { operationalState: row.operationalState } : {}),
    ...(row.tableId ? { tableId: row.tableId } : {}),
    ...(row.tableLabel ? { tableLabel: row.tableLabel } : {}),
    ...(typeof row.guestCount === 'number' ? { guestCount: row.guestCount } : {}),
    ...(row.customerUid ? { customerUid: row.customerUid } : {}),
    ...(row.customerName ? { customerName: row.customerName } : {}),
    ...(row.customerPhone ? { customerPhone: row.customerPhone } : {}),
    ...(row.deliveryAddress ? { deliveryAddress: row.deliveryAddress } : {}),
    ...(row.riderId ? { riderId: row.riderId } : {}),
    ...(row.riderName ? { riderName: row.riderName } : {}),
    ...(row.riderPhone ? { riderPhone: row.riderPhone } : {}),
    subtotalPkr: row.subtotalPkr,
    discountPkr: row.discountPkr,
    taxPkr: row.taxPkr,
    deliveryFeePkr: row.deliveryFeePkr,
    extraChargesPkr: row.extraChargesPkr,
    totalPkr: row.totalPkr,
    paidPkr: row.paidPkr,
    paymentMethod: row.paymentMethod,
    paymentStatus: row.paymentStatus,
    ...(row.paymentVerificationStatus
      ? { paymentVerificationStatus: row.paymentVerificationStatus }
      : {}),
    ...(row.codCollectionStatus ? { codCollectionStatus: row.codCollectionStatus } : {}),
    kitchenPrintCount: row.kitchenPrintCount,
    customerPrintCount: row.customerPrintCount,
    orderRevision: row.orderRevision,
    isServed: row.isServed,
    ...(row.notes !== null && row.notes !== undefined ? { notes: row.notes } : {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    pendingSync: false,
  };
}

function mapAssignmentRow(row: typeof riderAssignments.$inferSelect): Record<string, unknown> {
  const basePayload =
    row.payload && typeof row.payload === 'object' ? { ...row.payload } : {};
  return {
    ...basePayload,
    id: row.id,
    orderId: row.orderId,
    ...(row.orderNumber ? { orderNumber: row.orderNumber } : {}),
    riderId: row.riderId,
    ...(row.riderName ? { riderName: row.riderName } : {}),
    ...(row.riderPhone ? { riderPhone: row.riderPhone } : {}),
    status: row.status,
    ...(row.customerName ? { customerName: row.customerName } : {}),
    ...(row.customerPhone ? { customerPhone: row.customerPhone } : {}),
    ...(row.deliveryAddress ? { deliveryAddress: row.deliveryAddress } : {}),
    totalPkr: row.totalPkr,
    ...(row.paymentMethod ? { paymentMethod: row.paymentMethod } : {}),
    codExpectedPkr: row.codExpectedPkr,
    codCollectedPkr: row.codCollectedPkr,
    assignedAt: row.assignedAt,
    updatedAt: row.updatedAt,
  };
}

function mapPrintJobRow(row: typeof printJobs.$inferSelect): Record<string, unknown> {
  const basePayload =
    row.payload && typeof row.payload === 'object' ? { ...row.payload } : {};
  return {
    ...basePayload,
    id: row.id,
    ...(row.orderId ? { orderId: row.orderId } : {}),
    ...(row.orderNumber ? { orderNumber: row.orderNumber } : {}),
    jobType: row.jobType,
    status: row.status,
    ...(row.actorUid ? { actorUid: row.actorUid } : {}),
    ...(row.actorName ? { actorName: row.actorName } : {}),
    createdAt: row.createdAt,
  };
}

export async function upsertFirebaseUser(
  uid: string,
  email: string,
  displayName?: string | null,
  role?: string | null,
) {
  try {
    const [row] = await db
      .insert(users)
      .values({
        uid,
        email: email || `${uid}@firebase.local`,
        displayName: displayName || null,
        role: role || 'customer',
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: email || `${uid}@firebase.local`,
          ...(displayName ? { displayName } : {}),
          updatedAt: new Date(),
        },
      })
      .returning();
    return row;
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function nextSqlDailyOrderSequence(dateKey: string): Promise<number> {
  try {
    const [row] = await db
      .insert(orderCounters)
      .values({ dateKey, seq: 1, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: orderCounters.dateKey,
        set: {
          seq: sql`${orderCounters.seq} + 1`,
          updatedAt: new Date(),
        },
      })
      .returning({ seq: orderCounters.seq });
    return row?.seq ?? 1;
  } catch (error) {
    console.error('Database order sequence failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getSqlOrderById(orderId: string): Promise<Record<string, unknown> | null> {
  try {
    const [row] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    return row ? mapOrderRowToRecord(row) : null;
  } catch (error) {
    console.error('Database order lookup failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function listSqlOrders(options?: {
  orderType?: string;
  limit?: number;
}): Promise<Record<string, unknown>[]> {
  try {
    const cap = Math.max(1, Math.min(250, options?.limit ?? 150));
    const rows = options?.orderType
      ? await db
          .select()
          .from(orders)
          .where(eq(orders.orderType, options.orderType))
          .orderBy(desc(orders.createdAt))
          .limit(cap)
      : await db.select().from(orders).orderBy(desc(orders.createdAt)).limit(cap);
    return rows.map(mapOrderRowToRecord);
  } catch (error) {
    console.error('Database orders list failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function upsertSqlOrder(
  orderId: string,
  incoming: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  try {
    const nowIso = new Date().toISOString();
    const [existing] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    const mergedPayload: Record<string, unknown> = {
      ...(existing?.payload && typeof existing.payload === 'object' ? existing.payload : {}),
      ...incoming,
      id: orderId,
    };

    const orderNumber =
      toOptStr(incoming.orderNumber) ||
      existing?.orderNumber ||
      orderId.slice(-6).toUpperCase();
    const createdAt = toOptStr(incoming.createdAt) || existing?.createdAt || nowIso;
    const updatedAt = toOptStr(incoming.updatedAt) || nowIso;

    const values = {
      id: orderId,
      orderNumber,
      idempotencyKey: toOptStr(incoming.idempotencyKey) ?? existing?.idempotencyKey ?? null,
      dailySequence:
        typeof incoming.dailySequence === 'number'
          ? incoming.dailySequence
          : existing?.dailySequence ?? null,
      dailyDateKey: toOptStr(incoming.dailyDateKey) ?? existing?.dailyDateKey ?? null,
      channel: toOptStr(incoming.channel) || existing?.channel || 'customer_web',
      orderType: toOptStr(incoming.orderType) || existing?.orderType || 'delivery',
      status: toOptStr(incoming.status) || existing?.status || 'new',
      operationalState:
        toOptStr(incoming.operationalState) ?? existing?.operationalState ?? null,
      tableId:
        incoming.tableId !== undefined
          ? toOptStr(incoming.tableId)
          : existing?.tableId ?? null,
      tableLabel:
        incoming.tableLabel !== undefined
          ? toOptStr(incoming.tableLabel)
          : existing?.tableLabel ?? null,
      guestCount:
        typeof incoming.guestCount === 'number'
          ? toInt(incoming.guestCount, 2)
          : existing?.guestCount ?? null,
      customerUid:
        toOptStr(incoming.customerUid) ?? existing?.customerUid ?? null,
      customerName:
        incoming.customerName !== undefined
          ? toOptStr(incoming.customerName)
          : existing?.customerName ?? null,
      customerPhone:
        incoming.customerPhone !== undefined
          ? toOptStr(incoming.customerPhone)
          : existing?.customerPhone ?? null,
      deliveryAddress:
        incoming.deliveryAddress !== undefined
          ? toOptStr(incoming.deliveryAddress)
          : existing?.deliveryAddress ?? null,
      riderId:
        incoming.riderId !== undefined
          ? toOptStr(incoming.riderId)
          : existing?.riderId ?? null,
      riderName:
        incoming.riderName !== undefined
          ? toOptStr(incoming.riderName)
          : existing?.riderName ?? null,
      riderPhone:
        incoming.riderPhone !== undefined
          ? toOptStr(incoming.riderPhone)
          : existing?.riderPhone ?? null,
      subtotalPkr:
        incoming.subtotalPkr !== undefined
          ? toInt(incoming.subtotalPkr, 0)
          : existing?.subtotalPkr ?? 0,
      discountPkr:
        incoming.discountPkr !== undefined
          ? toInt(incoming.discountPkr, 0)
          : existing?.discountPkr ?? 0,
      taxPkr:
        incoming.taxPkr !== undefined
          ? toInt(incoming.taxPkr, 0)
          : existing?.taxPkr ?? 0,
      deliveryFeePkr:
        incoming.deliveryFeePkr !== undefined
          ? toInt(incoming.deliveryFeePkr, 0)
          : existing?.deliveryFeePkr ?? 0,
      extraChargesPkr:
        incoming.extraChargesPkr !== undefined
          ? toInt(incoming.extraChargesPkr, 0)
          : existing?.extraChargesPkr ?? 0,
      totalPkr:
        incoming.totalPkr !== undefined
          ? toInt(incoming.totalPkr, 0)
          : existing?.totalPkr ?? 0,
      paidPkr:
        incoming.paidPkr !== undefined
          ? toInt(incoming.paidPkr, 0)
          : existing?.paidPkr ?? 0,
      paymentMethod:
        toOptStr(incoming.paymentMethod) || existing?.paymentMethod || 'Cash',
      paymentStatus:
        toOptStr(incoming.paymentStatus) || existing?.paymentStatus || 'unpaid',
      paymentVerificationStatus:
        incoming.paymentVerificationStatus !== undefined
          ? toOptStr(incoming.paymentVerificationStatus)
          : existing?.paymentVerificationStatus ?? null,
      codCollectionStatus:
        incoming.codCollectionStatus !== undefined
          ? toOptStr(incoming.codCollectionStatus)
          : existing?.codCollectionStatus ?? null,
      kitchenPrintCount:
        incoming.kitchenPrintCount !== undefined
          ? toInt(incoming.kitchenPrintCount, 0)
          : existing?.kitchenPrintCount ?? 0,
      customerPrintCount:
        incoming.customerPrintCount !== undefined
          ? toInt(incoming.customerPrintCount, 0)
          : existing?.customerPrintCount ?? 0,
      orderRevision:
        incoming.orderRevision !== undefined
          ? Math.max(1, toInt(incoming.orderRevision, 1))
          : existing?.orderRevision ?? 1,
      isServed:
        typeof incoming.isServed === 'boolean'
          ? incoming.isServed
          : existing?.isServed ?? false,
      notes:
        incoming.notes !== undefined
          ? toOptStr(incoming.notes)
          : existing?.notes ?? null,
      payload: mergedPayload,
      createdAt,
      updatedAt,
    };

    const [saved] = await db
      .insert(orders)
      .values(values)
      .onConflictDoUpdate({
        target: orders.id,
        set: values,
      })
      .returning();

    return mapOrderRowToRecord(saved);
  } catch (error) {
    console.error('Database order upsert failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function addSqlOrderEvent(
  orderId: string,
  eventId: string,
  eventData: Record<string, unknown>,
) {
  try {
    const [existingOrder] = await db
      .select({ id: orders.id })
      .from(orders)
      .where(eq(orders.id, orderId))
      .limit(1);
    if (!existingOrder) return null;

    const nowIso = new Date().toISOString();
    const [saved] = await db
      .insert(orderEvents)
      .values({
        id: eventId,
        orderId,
        eventType: toOptStr(eventData.type || eventData.eventType) || 'status_update',
        actorUid: toOptStr(eventData.actorUid || eventData.uid),
        actorName: toOptStr(eventData.actorName || eventData.by),
        actorRole: toOptStr(eventData.actorRole || eventData.role),
        note: toOptStr(eventData.note || eventData.message || eventData.reason),
        payload: eventData,
        createdAt: toOptStr(eventData.createdAt || eventData.at) || nowIso,
      })
      .onConflictDoUpdate({
        target: orderEvents.id,
        set: {
          payload: eventData,
        },
      })
      .returning();
    return saved;
  } catch (error) {
    console.error('Database order event write failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getPublicOrderTrackingFromSql(
  orderId: string,
): Promise<Record<string, unknown> | null> {
  try {
    const [row] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    if (!row) return null;
    const payload = row.payload && typeof row.payload === 'object' ? row.payload : {};
    const isDineInServed =
      row.orderType === 'dine_in' &&
      row.isServed &&
      row.status !== 'completed' &&
      row.status !== 'cancelled';
    return {
      id: row.id,
      orderNumber: row.orderNumber,
      orderType: row.orderType,
      status: isDineInServed ? 'served' : row.status,
      operationalState: row.operationalState || undefined,
      isServed: row.isServed || undefined,
      servedAt: payload.servedAt,
      paymentMethod: row.paymentMethod,
      paymentStatus: row.paymentStatus,
      paymentVerificationStatus: row.paymentVerificationStatus || undefined,
      paidPkr: row.paidPkr,
      totalPkr: row.totalPkr,
      tableId: row.tableId || undefined,
      tableLabel: row.tableLabel || undefined,
      guestCount: row.guestCount ?? undefined,
      preparationStartedAt: payload.preparationStartedAt,
      preparationTargetMinutes: payload.preparationTargetMinutes,
      readyAt: payload.readyAt,
      completedAt: payload.completedAt,
      riderId: row.riderId || undefined,
      riderName: row.riderName || undefined,
      riderPhone: row.riderPhone || undefined,
      deliveryLat: typeof payload.deliveryLat === 'number' ? payload.deliveryLat : undefined,
      deliveryLng: typeof payload.deliveryLng === 'number' ? payload.deliveryLng : undefined,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  } catch (error) {
    console.error('Database public order tracking query failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function listSqlRiderAssignments(riderId?: string): Promise<Record<string, unknown>[]> {
  try {
    const rows = riderId
      ? await db
          .select()
          .from(riderAssignments)
          .where(eq(riderAssignments.riderId, riderId))
          .orderBy(desc(riderAssignments.updatedAt))
          .limit(100)
      : await db
          .select()
          .from(riderAssignments)
          .orderBy(desc(riderAssignments.updatedAt))
          .limit(100);
    return rows.map(mapAssignmentRow);
  } catch (error) {
    console.error('Database rider assignments list failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function upsertSqlRiderAssignment(
  assignmentId: string,
  incoming: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  try {
    const nowIso = new Date().toISOString();
    const [existing] = await db
      .select()
      .from(riderAssignments)
      .where(eq(riderAssignments.id, assignmentId))
      .limit(1);

    const orderId = toOptStr(incoming.orderId) || existing?.orderId;
    if (!orderId) {
      throw new Error('Missing orderId for rider assignment.');
    }
    const riderId = toOptStr(incoming.riderId) || existing?.riderId || '';
    const mergedPayload: Record<string, unknown> = {
      ...(existing?.payload && typeof existing.payload === 'object' ? existing.payload : {}),
      ...incoming,
      id: assignmentId,
      orderId,
    };

    const values = {
      id: assignmentId,
      orderId,
      orderNumber: toOptStr(incoming.orderNumber) ?? existing?.orderNumber ?? null,
      riderId,
      riderName: toOptStr(incoming.riderName) ?? existing?.riderName ?? null,
      riderPhone: toOptStr(incoming.riderPhone) ?? existing?.riderPhone ?? null,
      status: toOptStr(incoming.status) || existing?.status || 'assigned',
      customerName: toOptStr(incoming.customerName) ?? existing?.customerName ?? null,
      customerPhone: toOptStr(incoming.customerPhone) ?? existing?.customerPhone ?? null,
      deliveryAddress: toOptStr(incoming.deliveryAddress) ?? existing?.deliveryAddress ?? null,
      totalPkr:
        incoming.totalPkr !== undefined
          ? toInt(incoming.totalPkr, 0)
          : existing?.totalPkr ?? 0,
      paymentMethod: toOptStr(incoming.paymentMethod) ?? existing?.paymentMethod ?? null,
      codExpectedPkr:
        incoming.codExpectedPkr !== undefined
          ? toInt(incoming.codExpectedPkr, 0)
          : existing?.codExpectedPkr ?? 0,
      codCollectedPkr:
        incoming.codCollectedPkr !== undefined
          ? toInt(incoming.codCollectedPkr, 0)
          : existing?.codCollectedPkr ?? 0,
      payload: mergedPayload,
      assignedAt: toOptStr(incoming.assignedAt) || existing?.assignedAt || nowIso,
      updatedAt: toOptStr(incoming.updatedAt) || nowIso,
    };

    const [saved] = await db
      .insert(riderAssignments)
      .values(values)
      .onConflictDoUpdate({
        target: riderAssignments.id,
        set: values,
      })
      .returning();
    return mapAssignmentRow(saved);
  } catch (error) {
    console.error('Database rider assignment upsert failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function listSqlPrintJobs(limit = 60): Promise<Record<string, unknown>[]> {
  try {
    const cap = Math.max(1, Math.min(200, limit));
    const rows = await db
      .select()
      .from(printJobs)
      .orderBy(desc(printJobs.createdAt))
      .limit(cap);
    return rows.map(mapPrintJobRow);
  } catch (error) {
    console.error('Database print jobs list failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function upsertSqlPrintJob(
  jobId: string,
  incoming: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  try {
    const nowIso = new Date().toISOString();
    const values = {
      id: jobId,
      orderId: toOptStr(incoming.orderId),
      orderNumber: toOptStr(incoming.orderNumber),
      jobType: toOptStr(incoming.jobType || incoming.type || incoming.mode) || 'kitchen',
      status: toOptStr(incoming.status) || 'printed',
      actorUid: toOptStr(incoming.actorUid || incoming.printedByUid),
      actorName: toOptStr(incoming.actorName || incoming.printedBy),
      payload: { ...incoming, id: jobId },
      createdAt: toOptStr(incoming.createdAt) || nowIso,
    };

    const [saved] = await db
      .insert(printJobs)
      .values(values)
      .onConflictDoUpdate({
        target: printJobs.id,
        set: values,
      })
      .returning();
    return mapPrintJobRow(saved);
  } catch (error) {
    console.error('Database print job upsert failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function deleteSqlOrder(orderId: string): Promise<boolean> {
  try {
    await db.delete(orders).where(eq(orders.id, orderId));
    return true;
  } catch (error) {
    console.error('Database order delete failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}
