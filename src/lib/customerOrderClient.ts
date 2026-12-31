import {apiUrl} from './apiClient';
import type {OrderLineItem, OrderType} from '../types';

export interface ServerOrderCreateItemPayload {
  itemId?: string;
  offerId?: string;
  name?: string;
  variantId?: string;
  variantLabel?: string;
  modifiers?: Array<{name: string; priceDeltaPkr: number}>;
  quantity: number;
  fallbackUnitPricePkr?: number;
}

export interface ServerOrderCreatePayload {
  clientOrderId: string;
  orderType: OrderType;
  orderSource?: string;
  customerName: string;
  customerPhone: string;
  deliveryAddress?: string;
  deliveryAddressLabel?: string;
  deliveryInstructions?: string;
  deliveryLat?: number;
  deliveryLng?: number;
  locationMapUrl?: string;
  tableId?: string;
  tableLabel?: string;
  guestCount?: number;
  qrVerifiedTable?: boolean;
  paymentMethod: string;
  transactionId?: string;
  paymentProofDataUrl?: string;
  notes?: string;
  items: ServerOrderCreateItemPayload[];
}

export interface ServerOrderCreateSuccess {
  ok: true;
  duplicate?: boolean;
  orderId: string;
  orderNumber: string;
  dailySequence?: number;
  subtotalPkr: number;
  deliveryFeePkr: number;
  taxPkr: number;
  discountPkr: number;
  totalPkr: number;
  status: 'new' | 'pending';
  items?: OrderLineItem[];
}

export interface ServerOrderCreateFailure {
  ok: false;
  offline?: boolean;
  retryableServerError?: boolean;
  fallbackAllowed?: boolean;
  paused?: boolean;
  statusCode?: number;
  error: string;
}

export function isAutoRetryableOrderSyncError(error?: string | null): boolean {
  if (!error) return false;
  return /menu abhi load nahi hua|http 50[234]|temporarily|unavailable|waking up|network error|failed to fetch|timeout/i.test(
    error,
  );
}

export type ServerOrderCreateResult = ServerOrderCreateSuccess | ServerOrderCreateFailure;

/**
 * Converts CustomerApp cart lines & form inputs into a clean POST /api/orders/create payload.
 * Client prices are intentionally omitted; the server always recomputes prices from live Firestore catalog.
 */
export function buildServerOrderCreatePayload(params: {
  clientOrderId: string;
  orderType: OrderType;
  orderSource?: string;
  customerName: string;
  customerPhone: string;
  deliveryAddress?: string;
  deliveryAddressLabel?: string;
  deliveryInstructions?: string;
  deliveryLat?: number;
  deliveryLng?: number;
  locationMapUrl?: string;
  tableId?: string;
  tableLabel?: string;
  guestCount?: number;
  qrVerifiedTable?: boolean;
  paymentMethod: string;
  transactionId?: string;
  paymentProofDataUrl?: string;
  notes?: string;
  cartLines: OrderLineItem[];
}): ServerOrderCreatePayload {
  const items: ServerOrderCreateItemPayload[] = params.cartLines.map((line) => {
    const extLine = line as OrderLineItem & {variantId?: string; variantLabel?: string; variantName?: string};
    const isOffer =
      typeof line.lineId === 'string' && line.lineId.startsWith('offer::');
    const offerId = isOffer ? line.lineId!.slice('offer::'.length) : undefined;
    const variantLabel = extLine.variantLabel || extLine.variantName;
    return {
      ...(offerId ? {offerId} : {itemId: line.itemId}),
      name: line.name,
      ...(extLine.variantId ? {variantId: extLine.variantId} : {}),
      ...(variantLabel ? {variantLabel} : {}),
      ...(Array.isArray(line.modifiers) && line.modifiers.length > 0
        ? {modifiers: line.modifiers.map((m) => ({name: m.name, priceDeltaPkr: m.priceDeltaPkr}))}
        : {}),
      quantity: Math.max(1, Math.floor(Number(line.quantity) || 1)),
      ...(typeof line.unitPricePkr === 'number' && Number.isFinite(line.unitPricePkr) && line.unitPricePkr >= 0
        ? {fallbackUnitPricePkr: line.unitPricePkr}
        : {}),
    };
  });

  return {
    clientOrderId: params.clientOrderId,
    orderType: params.orderType,
    ...(params.orderSource ? {orderSource: params.orderSource} : {}),
    customerName: params.customerName,
    customerPhone: params.customerPhone,
    ...(params.deliveryAddress ? {deliveryAddress: params.deliveryAddress} : {}),
    ...(params.deliveryAddressLabel ? {deliveryAddressLabel: params.deliveryAddressLabel} : {}),
    ...(params.deliveryInstructions ? {deliveryInstructions: params.deliveryInstructions} : {}),
    ...(typeof params.deliveryLat === 'number' && Number.isFinite(params.deliveryLat)
      ? {deliveryLat: params.deliveryLat}
      : {}),
    ...(typeof params.deliveryLng === 'number' && Number.isFinite(params.deliveryLng)
      ? {deliveryLng: params.deliveryLng}
      : {}),
    ...(params.locationMapUrl ? {locationMapUrl: params.locationMapUrl} : {}),
    ...(params.tableId ? {tableId: params.tableId} : {}),
    ...(params.tableLabel ? {tableLabel: params.tableLabel} : {}),
    ...(typeof params.guestCount === 'number' ? {guestCount: params.guestCount} : {}),
    ...(params.qrVerifiedTable ? {qrVerifiedTable: true} : {}),
    paymentMethod: params.paymentMethod,
    ...(params.transactionId ? {transactionId: params.transactionId} : {}),
    ...(params.paymentProofDataUrl ? {paymentProofDataUrl: params.paymentProofDataUrl} : {}),
    ...(params.notes ? {notes: params.notes} : {}),
    items,
  };
}

/**
 * Submits a customer order to POST /api/orders/create with idempotency key, timeout protection,
 * and structured classification of validation errors vs offline connectivity vs environment fallback.
 */
export async function submitCustomerOrderToServer(
  payload: ServerOrderCreatePayload,
  options?: {
    idToken?: string | null;
    appCheckToken?: string | null;
    endpointUrl?: string;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
  },
): Promise<ServerOrderCreateResult> {
  const fetchFn = options?.fetchImpl ?? fetch;
  const endpoint = options?.endpointUrl || apiUrl('/api/orders/create');
  const timeoutMs = options?.timeoutMs ?? 10_000;
  const isSameOrigin = endpoint.startsWith('/');

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Idempotency-Key': payload.clientOrderId,
  };
  if (options?.idToken) {
    headers.Authorization = `Bearer ${options.idToken}`;
  }
  if (options?.appCheckToken) {
    headers['X-Firebase-AppCheck'] = options.appCheckToken;
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const resp = await fetchFn(endpoint, {
      method: 'POST',
      ...(isSameOrigin ? {credentials: 'same-origin' as const} : {}),
      headers,
      body: JSON.stringify(payload),
      signal: controller?.signal,
    });
    if (timer) clearTimeout(timer);

    const contentType = (resp.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('application/json')) {
      // Static host (e.g., GitHub Pages without VITE_API_BASE_URL configured yet) returned HTML 404/200
      return {
        ok: false,
        statusCode: resp.status,
        fallbackAllowed: true,
        error: 'Order API endpoint is unavailable on this static host.',
      };
    }

    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      duplicate?: boolean;
      orderId?: string;
      orderNumber?: string;
      dailySequence?: number;
      subtotalPkr?: number;
      deliveryFeePkr?: number;
      taxPkr?: number;
      discountPkr?: number;
      totalPkr?: number;
      status?: 'new' | 'pending';
      items?: OrderLineItem[];
      fallbackAllowed?: boolean;
      paused?: boolean;
      error?: string;
    };

    if (resp.ok && data.ok && data.orderId) {
      return {
        ok: true,
        duplicate: Boolean(data.duplicate),
        orderId: data.orderId,
        orderNumber: data.orderNumber || data.orderId,
        dailySequence: data.dailySequence,
        subtotalPkr: Number(data.subtotalPkr || 0),
        deliveryFeePkr: Number(data.deliveryFeePkr || 0),
        taxPkr: Number(data.taxPkr || 0),
        discountPkr: Number(data.discountPkr || 0),
        totalPkr: Number(data.totalPkr || 0),
        status: data.status || 'new',
        items: Array.isArray(data.items) ? data.items : undefined,
      };
    }

    const errMessage = data.error || `Could not submit order (HTTP ${resp.status}).`;
    const retryableServerError =
      !data.paused &&
      (resp.status === 502 ||
        resp.status === 503 ||
        resp.status === 504 ||
        isAutoRetryableOrderSyncError(errMessage));

    return {
      ok: false,
      statusCode: resp.status,
      retryableServerError,
      fallbackAllowed: Boolean(data.fallbackAllowed),
      paused: Boolean(data.paused),
      error: errMessage,
    };
  } catch (err) {
    if (timer) clearTimeout(timer);
    return {
      ok: false,
      offline: true,
      error: err instanceof Error ? err.message : 'Network error submitting order.',
    };
  }
}

export interface ServerOrderCancelResult {
  ok: boolean;
  statusCode?: number;
  fallbackAllowed?: boolean;
  error?: string;
}

/**
 * Cancels an eligible customer order via server-authoritative POST /api/orders/cancel,
 * enforcing Firebase Auth UID ownership and the server-clock 5-minute cancellation window.
 */
export async function cancelCustomerOrderOnServer(params: {
  orderId: string;
  reason?: string;
  idToken?: string | null;
  endpointUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<ServerOrderCancelResult> {
  const fetchFn = params.fetchImpl ?? fetch;
  const endpoint = params.endpointUrl || apiUrl('/api/orders/cancel');
  const timeoutMs = params.timeoutMs ?? 12_000;

  const headers: Record<string, string> = {'Content-Type': 'application/json'};
  if (params.idToken) {
    headers.Authorization = `Bearer ${params.idToken}`;
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const resp = await fetchFn(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        orderId: params.orderId,
        reason: params.reason || 'Cancelled by customer within 5-minute window',
      }),
      signal: controller?.signal,
    });
    if (timer) clearTimeout(timer);

    const contentType = (resp.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('application/json')) {
      return {
        ok: false,
        statusCode: resp.status,
        fallbackAllowed: true,
        error: 'Order cancel endpoint is unavailable on this static host.',
      };
    }

    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      fallbackAllowed?: boolean;
      error?: string;
    };

    if (resp.ok && data.ok) {
      return {ok: true, statusCode: resp.status};
    }

    return {
      ok: false,
      statusCode: resp.status,
      fallbackAllowed: Boolean(data.fallbackAllowed),
      error: data.error || `Unable to cancel order (HTTP ${resp.status}).`,
    };
  } catch (err) {
    if (timer) clearTimeout(timer);
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error cancelling order.',
    };
  }
}
