import type {OrderRecord} from '../types';
import {toSafeIsoString} from './format';

export function formatEnumLabel(value: unknown, fallback = 'unknown'): string {
  const str = typeof value === 'string' && value.trim() ? value.trim() : fallback;
  return str.replace(/_/g, ' ');
}

export function normalizeOrderDoc(id: string, rawInput: Record<string, unknown> | null | undefined): OrderRecord {
  const raw = rawInput && typeof rawInput === 'object' ? rawInput : {};
  const createdAt = toSafeIsoString(
    raw.createdAt ?? raw.timestamp ?? raw.created_at ?? raw.orderDate ?? raw.updatedAt,
  );
  const updatedAt = toSafeIsoString(raw.updatedAt ?? createdAt, createdAt);
  const rawItems = Array.isArray(raw.items) ? raw.items : [];
  const items = rawItems.map((entry, idx) => {
    const li = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
    const qty = Number(li.quantity ?? li.qty ?? 1) || 1;
    const unit = Number(li.unitPricePkr ?? li.price ?? li.unitPrice ?? 0) || 0;
    const lineTotal = Number(li.lineTotalPkr ?? li.total ?? unit * qty) || 0;
    return {
      lineId: String(li.lineId || `${id}_line_${idx}`),
      itemId: String(li.itemId || li.productId || li.id || ''),
      name: String(li.name || li.title || 'Item'),
      unitPricePkr: unit,
      quantity: qty,
      note: typeof li.note === 'string' ? li.note : undefined,
      modifiers: Array.isArray(li.modifiers) ? li.modifiers : undefined,
      lineTotalPkr: lineTotal,
      addedAt: toSafeIsoString(li.addedAt) || undefined,
      source: typeof li.source === 'string' ? (li.source as OrderRecord['items'][number]['source']) : undefined,
      isAddOn: typeof li.isAddOn === 'boolean' ? li.isAddOn : undefined,
      batchId: typeof li.batchId === 'string' ? li.batchId : undefined,
    };
  });

  const displayNumber = String(raw.orderNumber || raw.orderNo || id).trim() || id;
  const rawChannel = typeof raw.channel === 'string' && raw.channel.trim() ? raw.channel.trim() : 'pos_walkin';
  const rawOrderType = typeof raw.orderType === 'string' && raw.orderType.trim() ? raw.orderType.trim() : 'delivery';
  const rawStatus = typeof raw.status === 'string' && raw.status.trim() ? raw.status.trim() : 'pending';
  const rawPayStatus =
    typeof raw.paymentStatus === 'string' && raw.paymentStatus.trim() ? raw.paymentStatus.trim() : 'unpaid';

  return {
    ...(raw as unknown as OrderRecord),
    id,
    firestoreDocId: id,
    orderNumber: displayNumber,
    channel: rawChannel as OrderRecord['channel'],
    orderType: rawOrderType as OrderRecord['orderType'],
    status: rawStatus as OrderRecord['status'],
    items,
    subtotalPkr: Number(raw.subtotalPkr ?? raw.subtotal ?? 0) || 0,
    discountPkr: Number(raw.discountPkr ?? raw.discount ?? 0) || 0,
    taxPkr: Number(raw.taxPkr ?? raw.tax ?? 0) || 0,
    deliveryFeePkr: Number(raw.deliveryFeePkr ?? raw.deliveryFee ?? 0) || 0,
    extraChargesPkr: Number(raw.extraChargesPkr ?? 0) || 0,
    totalPkr: Number(raw.totalPkr ?? raw.total ?? raw.totalAmount ?? 0) || 0,
    paidPkr: Number(raw.paidPkr ?? 0) || 0,
    paymentMethod: String(raw.paymentMethod || 'Cash'),
    paymentStatus: rawPayStatus as OrderRecord['paymentStatus'],
    preparationStartedAt: toSafeIsoString(raw.preparationStartedAt) || undefined,
    readyAt: toSafeIsoString(raw.readyAt) || undefined,
    completedAt: toSafeIsoString(raw.completedAt) || undefined,
    pendingSync: false,
    createdAt,
    updatedAt,
  };
}
