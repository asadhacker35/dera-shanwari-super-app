import type {OrderStatus, RiderRecord} from '../types';

/**
 * Returns true only in dev builds or when explicitly opted in via VITE_ENABLE_DEMO=true.
 * Production builds hide Demo buttons and routes by default.
 */
export function isDemoEnabled(env?: {DEV?: boolean; VITE_ENABLE_DEMO?: string}): boolean {
  const resolved = env ?? {
    DEV: Boolean(import.meta.env?.DEV),
    VITE_ENABLE_DEMO: import.meta.env?.VITE_ENABLE_DEMO,
  };
  return Boolean(resolved.DEV) || String(resolved.VITE_ENABLE_DEMO || '').toLowerCase() === 'true';
}

/**
 * Pakistan phone validator (accepts 03XXXXXXXXX, +923XXXXXXXXX, 923XXXXXXXXX, or 054/042 landlines).
 */
export function normalizePhoneDigits(phone: string): string {
  const raw = String(phone || '').replace(/[^\d+]/g, '');
  if (raw.startsWith('+92')) return `0${raw.slice(3)}`;
  if (raw.startsWith('92') && raw.length === 12) return `0${raw.slice(2)}`;
  return raw.replace(/\D/g, '');
}

export function isValidPkPhone(phone: string): boolean {
  const normalized = normalizePhoneDigits(phone);
  return /^03\d{9}$/.test(normalized) || /^0[1-9]\d{8,9}$/.test(normalized);
}

export function isPhoneBlocked(phone: string, blockedPhones: string[] = []): boolean {
  const target = normalizePhoneDigits(phone);
  if (!target) return false;
  return blockedPhones.some((entry) => normalizePhoneDigits(entry) === target);
}

/**
 * Asia/Karachi daily date key (YYYY-MM-DD) used for sequential daily order numbers.
 */
export function getKarachiCounterDateKey(date: Date = new Date()): string {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return fmt.format(date);
}

/**
 * Format daily sequential order number (#0142) alongside a stable unique display code.
 */
export function formatSequentialOrderNumber(sequence: number): string {
  const safeSeq = Math.max(1, Math.floor(Number(sequence) || 1));
  return `#${String(safeSeq).padStart(4, '0')}`;
}

export interface RecomputeOrderItemInput {
  itemId?: string;
  offerId?: string;
  name?: string;
  variantId?: string;
  variantLabel?: string;
  modifiers?: Array<{name?: string; priceDeltaPkr?: number}>;
  quantity: number;
  unitPricePkr?: number;
}

export interface CatalogItemPriceRef {
  id: string;
  name: string;
  pricePkr: number;
  available?: boolean;
  variants?: Array<{id?: string; name?: string; pricePkr?: number; priceDeltaPkr?: number}>;
  modifiers?: Array<{name?: string; priceDeltaPkr?: number}>;
  modifierGroups?: Array<{options?: Array<{name?: string; priceDeltaPkr?: number}>}>;
}

export interface CatalogOfferPriceRef {
  id: string;
  title?: string;
  discountedPricePkr: number;
  available?: boolean;
  published?: boolean;
  expiresAt?: string;
  startsAt?: string;
  startAt?: string;
}

export interface RecomputeOrderTotalsResult {
  ok: boolean;
  error?: string;
  subtotalPkr: number;
  deliveryFeePkr: number;
  taxPkr: number;
  discountPkr: number;
  totalPkr: number;
  items: Array<{
    itemId: string;
    name: string;
    unitPricePkr: number;
    quantity: number;
    lineTotalPkr: number;
    variantLabel?: string;
    modifiers?: Array<{name: string; priceDeltaPkr: number}>;
  }>;
}

/**
 * Server-authoritative total recomputation from live menu items & daily offers.
 * Never trusts client-submitted unit prices or grand totals.
 */
export function recomputeOrderTotals(input: {
  orderType: 'delivery' | 'takeaway' | 'dine_in';
  items: RecomputeOrderItemInput[];
  menuItems: CatalogItemPriceRef[];
  dailyOffers?: CatalogOfferPriceRef[];
  defaultDeliveryFeePkr: number;
  taxPercent?: number;
  minDeliveryOrderPkr?: number;
  discountPkr?: number;
  nowMs?: number;
}): RecomputeOrderTotalsResult {
  const nowMs = input.nowMs ?? Date.now();
  if (!Array.isArray(input.items) || input.items.length === 0) {
    return {
      ok: false,
      error: 'Order must contain at least one item.',
      subtotalPkr: 0,
      deliveryFeePkr: 0,
      taxPkr: 0,
      discountPkr: 0,
      totalPkr: 0,
      items: [],
    };
  }
  if (input.items.length > 100) {
    return {
      ok: false,
      error: 'Too many line items in a single order.',
      subtotalPkr: 0,
      deliveryFeePkr: 0,
      taxPkr: 0,
      discountPkr: 0,
      totalPkr: 0,
      items: [],
    };
  }

  const menuById = new Map(input.menuItems.map((m) => [m.id, m]));
  const offersById = new Map((input.dailyOffers || []).map((o) => [o.id, o]));

  let subtotalPkr = 0;
  const resolvedItems: RecomputeOrderTotalsResult['items'] = [];

  for (const raw of input.items) {
    const qty = Math.floor(Number(raw.quantity));
    if (!Number.isFinite(qty) || qty < 1 || qty > 99) {
      return {
        ok: false,
        error: `Invalid quantity for "${raw.name || raw.itemId || 'item'}".`,
        subtotalPkr: 0,
        deliveryFeePkr: 0,
        taxPkr: 0,
        discountPkr: 0,
        totalPkr: 0,
        items: [],
      };
    }

    const derivedOfferId =
      raw.offerId ||
      (typeof raw.itemId === 'string' && raw.itemId.startsWith('offer::')
        ? raw.itemId.slice('offer::'.length)
        : undefined);

    if (derivedOfferId) {
      const offer = offersById.get(derivedOfferId);
      if (!offer || offer.available === false || offer.published === false) {
        return {
          ok: false,
          error: `Offer "${raw.name || derivedOfferId}" is no longer available.`,
          subtotalPkr: 0,
          deliveryFeePkr: 0,
          taxPkr: 0,
          discountPkr: 0,
          totalPkr: 0,
          items: [],
        };
      }
      const offerStart = offer.startsAt || offer.startAt;
      if (offerStart && Date.parse(offerStart) > nowMs) {
        return {
          ok: false,
          error: `Offer "${offer.title || raw.name}" has not started yet.`,
          subtotalPkr: 0,
          deliveryFeePkr: 0,
          taxPkr: 0,
          discountPkr: 0,
          totalPkr: 0,
          items: [],
        };
      }
      if (offer.expiresAt && Date.parse(offer.expiresAt) < nowMs) {
        return {
          ok: false,
          error: `Offer "${offer.title || raw.name}" has expired.`,
          subtotalPkr: 0,
          deliveryFeePkr: 0,
          taxPkr: 0,
          discountPkr: 0,
          totalPkr: 0,
          items: [],
        };
      }
      const unitPrice = Math.max(0, Math.round(Number(offer.discountedPricePkr) || 0));
      if (!(unitPrice > 0)) {
        return {ok: false, error: `Offer "${offer.title || raw.name}" price is not set. Order roka gaya.`, subtotalPkr: 0, deliveryFeePkr: 0, taxPkr: 0, discountPkr: 0, totalPkr: 0, items: []};
      }
      const lineTotal = unitPrice * qty;
      subtotalPkr += lineTotal;
      resolvedItems.push({
        itemId: offer.id,
        name: offer.title || raw.name || 'Daily Offer',
        unitPricePkr: unitPrice,
        quantity: qty,
        lineTotalPkr: lineTotal,
        variantLabel: raw.variantLabel,
      });
      continue;
    }

    const item = raw.itemId ? menuById.get(raw.itemId) : undefined;
    if (!item || item.available === false) {
      return {
        ok: false,
        error: `Menu item "${raw.name || raw.itemId || 'unknown'}" is unavailable.`,
        subtotalPkr: 0,
        deliveryFeePkr: 0,
        taxPkr: 0,
        discountPkr: 0,
        totalPkr: 0,
        items: [],
      };
    }

    let unitPrice = Math.max(0, Math.round(Number(item.pricePkr) || 0));
    let resolvedVariantLabel = raw.variantLabel;
    if (Array.isArray(item.variants) && item.variants.length > 0 && (raw.variantId || raw.variantLabel)) {
      const match = item.variants.find(
        (v) =>
          (raw.variantId && v.id === raw.variantId) ||
          (raw.variantLabel &&
            String(v.name || '').trim().toLowerCase() === raw.variantLabel.trim().toLowerCase()),
      );
      if (match) {
        if (typeof match.pricePkr === 'number' && Number.isFinite(match.pricePkr) && match.pricePkr >= 0) {
          unitPrice = Math.round(match.pricePkr);
        } else {
          unitPrice = Math.max(0, Math.round(unitPrice + (Number(match.priceDeltaPkr) || 0)));
        }
        resolvedVariantLabel = match.name || resolvedVariantLabel;
      } else {
        return {ok: false, error: `Menu item "${item.name}" variant catalog se match nahi hua. Order roka gaya.`, subtotalPkr: 0, deliveryFeePkr: 0, taxPkr: 0, discountPkr: 0, totalPkr: 0, items: []};
      }
    }
    if (!(unitPrice > 0)) {
      return {ok: false, error: `Menu item "${item.name}" price Rs 0 ya ghayab hai. Order roka gaya.`, subtotalPkr: 0, deliveryFeePkr: 0, taxPkr: 0, discountPkr: 0, totalPkr: 0, items: []};
    }

    // Verify optional modifiers against catalog definitions only (never trust client priceDeltaPkr)
    const verifiedModifiers: Array<{name: string; priceDeltaPkr: number}> = [];
    if (Array.isArray(raw.modifiers) && raw.modifiers.length > 0) {
      const catalogMods: Array<{name: string; priceDeltaPkr: number}> = [];
      if (Array.isArray(item.modifiers)) {
        for (const m of item.modifiers) {
          if (m?.name) catalogMods.push({name: m.name, priceDeltaPkr: Math.max(0, Math.round(Number(m.priceDeltaPkr) || 0))});
        }
      }
      if (Array.isArray(item.modifierGroups)) {
        for (const g of item.modifierGroups) {
          for (const opt of g?.options || []) {
            if (opt?.name) {
              catalogMods.push({name: opt.name, priceDeltaPkr: Math.max(0, Math.round(Number(opt.priceDeltaPkr) || 0))});
            }
          }
        }
      }
      for (const reqMod of raw.modifiers.slice(0, 12)) {
        const reqName = String(reqMod?.name || '').trim();
        if (!reqName) continue;
        const matchedMod = catalogMods.find((cm) => cm.name.trim().toLowerCase() === reqName.toLowerCase());
        if (matchedMod) {
          unitPrice += matchedMod.priceDeltaPkr;
          verifiedModifiers.push(matchedMod);
        }
      }
    }

    const lineTotal = unitPrice * qty;
    subtotalPkr += lineTotal;
    resolvedItems.push({
      itemId: item.id,
      name: item.name,
      unitPricePkr: unitPrice,
      quantity: qty,
      lineTotalPkr: lineTotal,
      ...(resolvedVariantLabel ? {variantLabel: resolvedVariantLabel} : {}),
      ...(verifiedModifiers.length > 0 ? {modifiers: verifiedModifiers} : {}),
    });
  }

  const minDelivery = Math.max(0, Math.round(Number(input.minDeliveryOrderPkr) || 0));
  if (input.orderType === 'delivery' && minDelivery > 0 && subtotalPkr < minDelivery) {
    return {
      ok: false,
      error: `Minimum delivery order is Rs ${minDelivery.toLocaleString('en-PK')}.`,
      subtotalPkr,
      deliveryFeePkr: 0,
      taxPkr: 0,
      discountPkr: 0,
      totalPkr: subtotalPkr,
      items: resolvedItems,
    };
  }

  const deliveryFeePkr =
    input.orderType === 'delivery' ? Math.max(0, Math.round(Number(input.defaultDeliveryFeePkr) || 0)) : 0;
  const taxPercent = Math.max(0, Math.min(30, Number(input.taxPercent) || 0));
  const taxPkr = taxPercent > 0 ? Math.round((subtotalPkr * taxPercent) / 100) : 0;
  const discountPkr = Math.max(0, Math.min(subtotalPkr, Math.round(Number(input.discountPkr) || 0)));
  const totalPkr = Math.max(0, subtotalPkr + deliveryFeePkr + taxPkr - discountPkr);

  return {
    ok: true,
    subtotalPkr,
    deliveryFeePkr,
    taxPkr,
    discountPkr,
    totalPkr,
    items: resolvedItems,
  };
}

/**
 * Single-patch transition for "Start preparing" (collapses accept + preparing into one write).
 * Preserves legacy `confirmed`/`accepted` compatibility on read.
 */
export function computeStartPreparingPatch(
  order: {acceptedAt?: string; preparingStartedAt?: string; status?: OrderStatus},
  actorEmail: string,
  nowIso: string = new Date().toISOString(),
): {
  status: 'preparing';
  operationalState: 'PREPARING';
  acceptedAt: string;
  preparingStartedAt: string;
  updatedAt: string;
  updatedBy: string;
} {
  return {
    status: 'preparing',
    operationalState: 'PREPARING',
    acceptedAt: order.acceptedAt || nowIso,
    preparingStartedAt: order.preparingStartedAt || nowIso,
    updatedAt: nowIso,
    updatedBy: actorEmail,
  };
}

/**
 * Picks the best available approved rider for 1-tap assignment.
 * Prefers online riders, then lowest active delivery count, then alphabetical name.
 */
export function resolveBestAvailableRider(
  riders: RiderRecord[],
  activeCountByRiderId: Record<string, number>,
): RiderRecord | null {
  const approved = riders.filter((r) => r.status === 'approved');
  if (approved.length === 0) return null;
  const sorted = [...approved].sort((a, b) => {
    const aOnline = a.isOnline ? 0 : 1;
    const bOnline = b.isOnline ? 0 : 1;
    if (aOnline !== bOnline) return aOnline - bOnline;
    const aCount = activeCountByRiderId[a.id] || 0;
    const bCount = activeCountByRiderId[b.id] || 0;
    if (aCount !== bCount) return aCount - bCount;
    return (a.name || '').localeCompare(b.name || '');
  });
  return sorted[0] || null;
}

/**
 * Rider 2-tap primary flow:
 * Tap 1: Picked up (dispatches order -> out_for_delivery)
 * Tap 2: Delivered (marks order delivered + captures COD if applicable)
 */
export type RiderPrimaryStep = 'picked_up' | 'delivered' | 'done';

export function deriveRiderNextStep(status?: string | null): RiderPrimaryStep {
  const s = String(status || '').toLowerCase();
  if (s === 'delivered' || s === 'completed' || s === 'cancelled') return 'done';
  if (s === 'out_for_delivery' || s === 'on_way' || s === 'picked_up' || s === 'arrived_customer') {
    return 'delivered';
  }
  return 'picked_up';
}

/**
 * COD handover check: exact match vs shortage discrepancy flagged to Admin.
 */
export interface CodHandoverOutcome {
  expectedPkr: number;
  receivedPkr: number;
  variancePkr: number;
  status: 'exact' | 'shortage' | 'overage';
  flagForAdmin: boolean;
  requiresNote: boolean;
}

export function computeCodHandoverOutcome(
  expectedPkr: number,
  receivedPkr: number,
): CodHandoverOutcome {
  const expected = Math.max(0, Math.round(Number(expectedPkr) || 0));
  const received = Math.max(0, Math.round(Number(receivedPkr) || 0));
  const variancePkr = received - expected;
  if (variancePkr === 0) {
    return {
      expectedPkr: expected,
      receivedPkr: received,
      variancePkr: 0,
      status: 'exact',
      flagForAdmin: false,
      requiresNote: false,
    };
  }
  return {
    expectedPkr: expected,
    receivedPkr: received,
    variancePkr,
    status: variancePkr < 0 ? 'shortage' : 'overage',
    flagForAdmin: variancePkr < 0,
    requiresNote: variancePkr < 0,
  };
}

/**
 * Friendly 5-step customer tracking timeline index (0..4) or -1 for cancelled.
 */
export const CUSTOMER_TRACKING_STEPS = [
  'Received',
  'Preparing',
  'Ready',
  'On the way',
  'Delivered',
] as const;

export function resolveCustomerTrackingStep(
  status?: string | null,
  operationalState?: string | null,
): number {
  const s = String(status || '').toLowerCase();
  const op = String(operationalState || '').toUpperCase();
  if (s === 'cancelled' || op === 'CANCELLED') return -1;
  if (s === 'delivered' || s === 'completed' || op === 'DELIVERED' || op === 'COMPLETED') return 4;
  if (s === 'out_for_delivery' || s === 'on_way' || s === 'picked_up' || op === 'OUT_FOR_DELIVERY') {
    return 3;
  }
  if (s === 'ready' || op === 'READY' || op === 'READY_FOR_DISPATCH' || op === 'ASSIGNED') return 2;
  if (s === 'preparing' || op === 'PREPARING') return 1;
  return 0;
}
