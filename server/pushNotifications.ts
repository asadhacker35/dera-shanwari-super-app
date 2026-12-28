export type PushPortal = 'admin' | 'counter' | 'waiter' | 'rider' | 'customer';

export interface RegisteredPushTokenRecord {
  userUid: string;
  userEmail: string;
  role: string;
  portal: PushPortal;
  riderId?: string | null;
  deviceId: string;
  fcmToken: string;
  platform: string;
  permissionState: string;
  enabled: boolean;
  active: boolean;
  revokedAt?: string | null;
  lastSeenAt: string;
  lastDeliveryStatus?: 'succeeded' | 'failed' | null;
  lastDeliveryAt?: string | null;
  lastDeliveryError?: string | null;
}

export interface PushDeliverySummary {
  ok: boolean;
  deduplicated?: boolean;
  delivered: boolean;
  deliveryMode: 'fcm_push' | 'unconfigured' | 'no_tokens' | 'failed';
  status: 'succeeded' | 'failed';
  sentCount: number;
  tokenCount: number;
  prunedCount: number;
  reason?: string;
}

export interface FcmSendTransportResult {
  ok: boolean;
  statusCode: number;
  errorText?: string;
  unregistered?: boolean;
}

export type FcmSendTransport = (
  token: string,
  payload: Record<string, unknown>,
) => Promise<FcmSendTransportResult>;

export function isRoleAllowedForPushPortal(
  role: string,
  isOwner: boolean,
  portal: PushPortal,
): boolean {
  const normalized = String(role || '').trim().toLowerCase();
  if (portal === 'admin') {
    return isOwner || normalized === 'owner' || normalized === 'admin';
  }
  if (portal === 'counter') {
    return isOwner || ['owner', 'manager', 'counter', 'cashier'].includes(normalized);
  }
  if (portal === 'waiter') {
    return isOwner || ['owner', 'manager', 'waiter'].includes(normalized);
  }
  if (portal === 'rider') {
    return isOwner || normalized === 'rider';
  }
  if (portal === 'customer') {
    return true;
  }
  return false;
}

export function normalizeOrderSourceLabel(channel?: string | null): string {
  const c = String(channel || '').trim().toLowerCase();
  if (c === 'customer_web' || c === 'website' || c === 'online') return 'Customer Website';
  if (c === 'whatsapp' || c === 'whatsapp_bot') return 'WhatsApp Order';
  if (c === 'waiter_app' || c === 'waiter') return 'Waiter App';
  if (c === 'counter_app' || c === 'pos_walkin' || c === 'pos') return 'Counter POS';
  if (c === 'phone_call') return 'Phone Order';
  return c ? c.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase()) : 'Restaurant Order';
}

/**
 * Removes customer phone numbers and exact GPS coordinates / map links from Rider notification text.
 * Preserves customer name, short delivery address/area, parcel summary, and payment line.
 */
export function sanitizeRiderPrivacyText(raw: string): string {
  return String(raw || '')
    .replace(/\+?\d[\d\s\-()]{8,16}\d/g, '')
    .replace(/https?:\/\/\S*(?:maps|goo\.gl|google\.com\/maps)\S*/gi, '')
    .replace(/-?\d{1,3}\.\d{4,}\s*,\s*-?\d{1,3}\.\d{4,}/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([.,!?;:])/g, '$1')
    .trim();
}

export function sanitizeRiderPushText(raw: string): string {
  return sanitizeRiderPrivacyText(raw);
}

export function buildRiderPushPayload(params: {
  eventId: string;
  orderId: string;
  orderNumber: string;
  title?: string;
  body?: string;
  customerName?: string;
  deliveryAddress?: string;
  parcelSummary?: string;
  paymentLine?: string;
  removed?: boolean;
}): {
  title: string;
  body: string;
  targetUrl: string;
  data: Record<string, string>;
  androidChannelId: string;
  tag: string;
  icon: string;
} {
  const rawNum = String(params.orderNumber || params.orderId).trim().slice(0, 40);
  const orderNum = rawNum.startsWith('#') ? rawNum : `#${rawNum}`;
  const safeOrderId = String(params.orderId || '').trim().slice(0, 128);
  const targetUrl = params.removed
    ? '/?mode=rider'
    : `/?mode=rider&orderId=${encodeURIComponent(safeOrderId)}`;

  if (params.removed) {
    return {
      title: `Delivery removed ${orderNum}`.slice(0, 140),
      body: `Order ${orderNum} was reassigned to another rider.`.slice(0, 260),
      targetUrl,
      data: {
        eventId: String(params.eventId || '').slice(0, 128),
        type: 'rider_reassigned_away',
        mode: 'rider',
        orderId: safeOrderId,
        orderNumber: orderNum.replace(/^#/, ''),
        targetUrl,
        url: targetUrl,
      },
      androidChannelId: 'dera_rider_orders_high',
      tag: `rider_order_${safeOrderId}`,
      icon: './branding/rider/rider-icon-192.png',
    };
  }

  const parts: string[] = [];
  if (params.customerName) parts.push(sanitizeRiderPrivacyText(params.customerName).slice(0, 40));
  if (params.deliveryAddress) parts.push(sanitizeRiderPrivacyText(params.deliveryAddress).slice(0, 60));
  if (params.parcelSummary) parts.push(sanitizeRiderPrivacyText(params.parcelSummary).slice(0, 90));
  if (params.paymentLine) parts.push(sanitizeRiderPrivacyText(params.paymentLine).slice(0, 48));

  const title = (
    params.title
      ? sanitizeRiderPrivacyText(params.title)
      : `New delivery ${orderNum}`
  ).slice(0, 140);

  const body = (
    params.body
      ? sanitizeRiderPrivacyText(params.body)
      : parts.length > 0
        ? parts.join(' · ')
        : `Delivery ${orderNum} assigned to you. Tap to open job details.`
  ).slice(0, 260);

  return {
    title,
    body,
    targetUrl,
    data: {
      eventId: String(params.eventId || '').slice(0, 128),
      type: 'rider_assignment',
      mode: 'rider',
      orderId: safeOrderId,
      orderNumber: orderNum.replace(/^#/, ''),
      targetUrl,
      url: targetUrl,
    },
    androidChannelId: 'dera_rider_orders_high',
    tag: `rider_order_${safeOrderId}`,
    icon: './branding/rider/rider-icon-192.png',
  };
}

export function buildCounterPushPayload(params: {
  eventId: string;
  orderId: string;
  orderNumber: string;
  orderSource?: string | null;
  orderType?: string | null;
  customerName?: string | null;
  itemCount?: number | null;
  totalPkr?: number | null;
  isReminder?: boolean;
}): {
  title: string;
  body: string;
  targetUrl: string;
  data: Record<string, string>;
  androidChannelId: string;
  tag: string;
  icon: string;
} {
  const rawNum = String(params.orderNumber || params.orderId).trim().slice(0, 40);
  const orderNum = rawNum.startsWith('#') ? rawNum : `#${rawNum}`;
  const safeOrderId = String(params.orderId || '').trim().slice(0, 128);
  const sourceLabel = normalizeOrderSourceLabel(params.orderSource);
  const typeLabel = String(params.orderType || 'order')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (m) => m.toUpperCase());
  const targetUrl = `/?mode=counter&orderId=${encodeURIComponent(safeOrderId)}`;

  const summaryBits: string[] = [typeLabel];
  if (typeof params.itemCount === 'number' && params.itemCount > 0) {
    summaryBits.push(`${params.itemCount} item${params.itemCount === 1 ? '' : 's'}`);
  }
  if (typeof params.totalPkr === 'number' && params.totalPkr >= 0) {
    summaryBits.push(`Rs ${Math.round(params.totalPkr).toLocaleString('en-PK')}`);
  }
  if (params.customerName) {
    summaryBits.push(String(params.customerName).trim().slice(0, 40));
  }

  const title = params.isReminder
    ? `Still waiting: ${orderNum}`.slice(0, 140)
    : `New order ${orderNum}`.slice(0, 140);

  return {
    title,
    body: summaryBits.join(' · ').slice(0, 260),
    targetUrl,
    data: {
      eventId: String(params.eventId || '').slice(0, 128),
      type: params.isReminder ? 'order_reminder' : 'new_order',
      mode: 'counter',
      orderId: safeOrderId,
      orderNumber: orderNum.replace(/^#/, ''),
      orderSource: sourceLabel,
      targetUrl,
      url: targetUrl,
    },
    androidChannelId: 'dera_counter_orders_high',
    tag: `counter_order_${safeOrderId}`,
    icon: './branding/counter/counter-icon-192.png',
  };
}

export function buildAdminPushPayload(params: {
  eventId: string;
  orderId?: string;
  orderNumber?: string;
  orderSource?: string | null;
  orderType?: string | null;
  customerName?: string | null;
  itemCount?: number | null;
  totalPkr?: number | null;
  eventType?: 'new_order' | 'order_reminder' | 'operational_alert';
  title?: string;
  body?: string;
}): {
  title: string;
  body: string;
  targetUrl: string;
  data: Record<string, string>;
  androidChannelId: string;
  tag: string;
  icon: string;
} {
  const safeOrderId = String(params.orderId || '').trim().slice(0, 128);
  const rawNum = String(params.orderNumber || safeOrderId || 'Alert').trim().slice(0, 40);
  const orderNum = rawNum === 'Alert' || rawNum.startsWith('#') ? rawNum : `#${rawNum}`;
  const sourceLabel = normalizeOrderSourceLabel(params.orderSource);
  const targetUrl = safeOrderId
    ? `/?mode=admin&orderId=${encodeURIComponent(safeOrderId)}`
    : '/?mode=admin';
  const typeLabel = String(params.orderType || 'order')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (m) => m.toUpperCase());
  const summaryBits: string[] = [typeLabel];
  if (typeof params.itemCount === 'number' && params.itemCount > 0) {
    summaryBits.push(`${params.itemCount} item${params.itemCount === 1 ? '' : 's'}`);
  }
  if (typeof params.totalPkr === 'number' && params.totalPkr >= 0) {
    summaryBits.push(`Rs ${Math.round(params.totalPkr).toLocaleString('en-PK')}`);
  }
  if (params.customerName) {
    summaryBits.push(String(params.customerName).trim().slice(0, 40));
  }

  const title = String(
    params.title ||
      (params.eventType === 'operational_alert'
        ? `Admin Alert ${orderNum}`
        : params.eventType === 'order_reminder'
          ? `Still waiting: ${orderNum}`
          : `New order ${orderNum}`),
  ).slice(0, 140);
  const body = String(
    params.body || summaryBits.join(' · '),
  ).slice(0, 260);

  return {
    title,
    body,
    targetUrl,
    data: {
      eventId: String(params.eventId || '').slice(0, 128),
      type: params.eventType || 'new_order',
      mode: 'admin',
      orderId: safeOrderId,
      orderNumber: orderNum.replace(/^#/, ''),
      orderSource: sourceLabel,
      targetUrl,
      url: targetUrl,
    },
    androidChannelId: 'dera_admin_ops_high',
    tag: safeOrderId ? `admin_order_${safeOrderId}` : `admin_event_${params.eventId.slice(0, 32)}`,
    icon: './branding/admin/admin-icon-192.png',
  };
}

export function buildCustomerPushPayload(params: {
  eventId: string;
  orderId: string;
  orderNumber: string;
  statusLabel: string;
  title?: string;
  body?: string;
  riderName?: string;
  riderPhone?: string;
  trackingUrl?: string;
}): {
  title: string;
  body: string;
  targetUrl: string;
  data: Record<string, string>;
  androidChannelId: string;
  tag: string;
  icon: string;
} {
  const safeOrderId = String(params.orderId || '').trim().slice(0, 128);
  const rawNum = String(params.orderNumber || safeOrderId).trim().slice(0, 40);
  const orderNum = rawNum.startsWith('#') ? rawNum : `#${rawNum}`;
  const targetUrl = String(
    params.trackingUrl || `/?mode=customer&orderId=${encodeURIComponent(safeOrderId)}`,
  ).slice(0, 260);
  const data: Record<string, string> = {
    eventId: String(params.eventId || '').slice(0, 128),
    type: params.riderName ? 'customer_rider_assigned' : 'customer_order_update',
    mode: 'customer',
    orderId: safeOrderId,
    orderNumber: orderNum.replace(/^#/, ''),
    statusLabel: String(params.statusLabel || '').slice(0, 60),
    targetUrl,
    url: targetUrl,
  };
  if (params.riderName) data.riderName = String(params.riderName).trim().slice(0, 80);
  if (params.riderPhone) data.riderPhone = String(params.riderPhone).trim().slice(0, 32);

  return {
    title: String(params.title || `Order ${orderNum}: ${params.statusLabel}`).slice(0, 140),
    body: String(
      params.body || `Your Dera Shanwari order ${orderNum} is now ${params.statusLabel}. Tap to track live.`,
    ).slice(0, 260),
    targetUrl,
    data,
    androidChannelId: 'dera_customer_orders_high',
    tag: params.riderName ? `customer_rider_${safeOrderId}` : `customer_order_${safeOrderId}`,
    icon: './branding/customer/customer-icon-192.png',
  };
}

export function buildOfferPushPayload(params: {
  eventId: string;
  offerId: string;
  title: string;
  discountedPricePkr?: number | null;
  regularPricePkr?: number | null;
}): {
  title: string;
  body: string;
  targetUrl: string;
  data: Record<string, string>;
  androidChannelId: string;
  tag: string;
  icon: string;
} {
  const safeOfferId = String(params.offerId || '').trim().slice(0, 128);
  const cleanTitle = String(params.title || 'Special Daily Offer').trim().slice(0, 80);
  const disc = Math.max(0, Math.round(Number(params.discountedPricePkr) || 0));
  const reg = Math.max(0, Math.round(Number(params.regularPricePkr) || 0));
  const pct = reg > disc && disc > 0 ? Math.round(((reg - disc) / reg) * 100) : 0;
  const priceLine =
    disc > 0
      ? `Rs ${disc.toLocaleString('en-PK')}${pct > 0 ? ` (${pct}% OFF)` : ''} — Tap to view & order now!`
      : `Fresh deal at Dera Shanwari — Tap to view & order now!`;
  const targetUrl = `/?mode=customer&view=offers`;

  return {
    title: `New Offer: ${cleanTitle}`.slice(0, 140),
    body: priceLine.slice(0, 260),
    targetUrl,
    data: {
      eventId: String(params.eventId || `offer_${safeOfferId}`).slice(0, 128),
      type: 'customer_new_offer',
      mode: 'customer',
      offerId: safeOfferId,
      targetUrl,
      url: targetUrl,
    },
    androidChannelId: 'dera_customer_orders_high',
    tag: `customer_offer_${safeOfferId}`,
    icon: './branding/customer/customer-icon-192.png',
  };
}

export function buildWaiterPushPayload(params: {
  eventId: string;
  orderId: string;
  orderNumber: string;
  tableId?: string | null;
  tableLabel?: string | null;
  statusLabel: string;
  title?: string;
  body?: string;
}): {
  title: string;
  body: string;
  targetUrl: string;
  data: Record<string, string>;
  androidChannelId: string;
  tag: string;
  icon: string;
} {
  const safeOrderId = String(params.orderId || '').trim().slice(0, 128);
  const rawNum = String(params.orderNumber || safeOrderId).trim().slice(0, 40);
  const orderNum = rawNum.startsWith('#') ? rawNum : `#${rawNum}`;
  const tableId = String(params.tableId || '').trim().slice(0, 64);
  const tableLabel = String(params.tableLabel || tableId || 'Table').trim().slice(0, 64);
  const targetUrl = `/?mode=waiter&orderId=${encodeURIComponent(safeOrderId)}`;

  return {
    title: String(params.title || `${tableLabel}: ${params.statusLabel} (${orderNum})`).slice(0, 140),
    body: String(params.body || `Order ${orderNum} for ${tableLabel} is now ${params.statusLabel}.`).slice(0, 260),
    targetUrl,
    data: {
      eventId: String(params.eventId || '').slice(0, 128),
      type: 'waiter_order_update',
      mode: 'waiter',
      orderId: safeOrderId,
      orderNumber: orderNum.replace(/^#/, ''),
      tableId,
      tableLabel,
      statusLabel: String(params.statusLabel || '').slice(0, 60),
      targetUrl,
      url: targetUrl,
    },
    androidChannelId: 'dera_waiter_orders_high',
    tag: `waiter_order_${safeOrderId}`,
    icon: './branding/waiter/waiter-icon-192.png',
  };
}

export function buildFcmHttpV1Body(
  token: string,
  msg: {
    title: string;
    body: string;
    targetUrl: string;
    data: Record<string, string>;
    androidChannelId: string;
    tag: string;
    icon: string;
  },
): Record<string, unknown> {
  const stringData: Record<string, string> = {};
  for (const [k, v] of Object.entries(msg.data || {})) {
    if (v !== undefined && v !== null) {
      stringData[k] = String(v);
    }
  }
  return {
    message: {
      token,
      notification: {
        title: msg.title,
        body: msg.body,
      },
      data: stringData,
      android: {
        priority: 'HIGH',
        notification: {
          channel_id: msg.androidChannelId,
          sound: 'default',
          visibility: 'PUBLIC',
          tag: msg.tag,
        },
      },
      webpush: {
        headers: {
          Urgency: 'high',
          TTL: '300',
        },
        notification: {
          title: msg.title,
          body: msg.body,
          icon: msg.icon,
          badge: msg.icon,
          tag: msg.tag,
          renotify: true,
          requireInteraction: true,
        },
        fcm_options: {
          link: msg.targetUrl,
        },
      },
    },
  };
}

// ---------------------------------------------------------------------------
// In-Memory Push Token Registry & Deduplication Store (Firebase-only mode)
// ---------------------------------------------------------------------------
export interface OrderPushLogRecord {
  orderId: string;
  orderNumber: string;
  initialEventId: string;
  reminderCount: number;
  acknowledged: boolean;
  createdAt: string;
  acknowledgedAt?: string | null;
}

export interface PushPersistenceAdapter {
  saveToken: (record: RegisteredPushTokenRecord) => Promise<void>;
  deactivateTokens: (tokens: string[], revokedAt: string) => Promise<void>;
  listActiveTokensForPortal: (portal: PushPortal) => Promise<RegisteredPushTokenRecord[]>;
  writePushLog?: (logId: string, entry: Record<string, unknown>) => Promise<void>;
}

let persistenceAdapter: PushPersistenceAdapter | null = null;

export function setPushPersistenceAdapter(adapter: PushPersistenceAdapter | null): void {
  persistenceAdapter = adapter;
}

const memoryTokenRegistry = new Map<string, RegisteredPushTokenRecord>();
const memoryProcessedEvents = new Map<string, number>();
const memoryOrderPushLogs = new Map<string, OrderPushLogRecord>();
const activeReminderTimers = new Map<string, ReturnType<typeof setTimeout>[]>();

export function __resetPushRegistryForTests(): void {
  memoryTokenRegistry.clear();
  memoryProcessedEvents.clear();
  for (const timers of activeReminderTimers.values()) {
    for (const t of timers) clearTimeout(t);
  }
  activeReminderTimers.clear();
  memoryOrderPushLogs.clear();
  persistenceAdapter = null;
}

export function getOrderPushLog(orderId: string): OrderPushLogRecord | null {
  return memoryOrderPushLogs.get(orderId) || null;
}

export function markOrderPushAcknowledged(orderId: string): void {
  const cleanId = String(orderId || '').trim();
  if (!cleanId) return;
  const timers = activeReminderTimers.get(cleanId);
  if (timers) {
    for (const t of timers) clearTimeout(t);
    activeReminderTimers.delete(cleanId);
  }
  const existing = memoryOrderPushLogs.get(cleanId);
  if (existing) {
    existing.acknowledged = true;
    existing.acknowledgedAt = new Date().toISOString();
  } else {
    memoryOrderPushLogs.set(cleanId, {
      orderId: cleanId,
      orderNumber: cleanId,
      initialEventId: `push_new_${cleanId}`,
      reminderCount: 0,
      acknowledged: true,
      createdAt: new Date().toISOString(),
      acknowledgedAt: new Date().toISOString(),
    });
  }
}

export function __listMemoryPushTokensForTests(): RegisteredPushTokenRecord[] {
  return Array.from(memoryTokenRegistry.values());
}

function pruneExpiredEvents(nowMs: number): void {
  for (const [k, exp] of memoryProcessedEvents.entries()) {
    if (exp <= nowMs) memoryProcessedEvents.delete(k);
  }
}

export async function isPushEventAlreadyProcessed(
  eventId: string,
): Promise<boolean> {
  const nowMs = Date.now();
  pruneExpiredEvents(nowMs);
  return memoryProcessedEvents.has(eventId);
}

export function markPushEventProcessedInMemory(eventId: string, ttlMs = 30 * 60_000): void {
  memoryProcessedEvents.set(eventId, Date.now() + ttlMs);
}

export async function registerPushDeviceToken(
  input: {
    userUid: string;
    userEmail: string;
    role: string;
    portal: PushPortal;
    riderId?: string | null;
    deviceId: string;
    fcmToken: string;
    platform?: string;
    permissionState?: string;
    enabled?: boolean;
  },
): Promise<{persistedToDb: boolean; record: RegisteredPushTokenRecord}> {
  const nowIso = new Date().toISOString();
  const normalizedEmail = input.userEmail.trim().toLowerCase();
  const cleanToken = input.fcmToken.trim();
  const cleanDeviceId = input.deviceId.trim().slice(0, 128);
  const existing = memoryTokenRegistry.get(cleanToken);

  // Deactivate stale tokens belonging to the same deviceId + portal (handles token refresh without duplicates)
  const deactivatedTokens: string[] = [];
  for (const [tok, rec] of memoryTokenRegistry.entries()) {
    if (rec.deviceId === cleanDeviceId && rec.portal === input.portal && tok !== cleanToken && rec.active) {
      rec.active = false;
      rec.revokedAt = nowIso;
      deactivatedTokens.push(tok);
    }
  }

  const record: RegisteredPushTokenRecord = {
    userUid: input.userUid,
    userEmail: normalizedEmail,
    role: input.role,
    portal: input.portal,
    riderId: input.riderId || null,
    deviceId: cleanDeviceId,
    fcmToken: cleanToken,
    platform: (input.platform || 'web_pwa').slice(0, 40),
    permissionState: (input.permissionState || 'granted').slice(0, 30),
    enabled: input.enabled !== false,
    active: true,
    revokedAt: null,
    lastSeenAt: nowIso,
    lastDeliveryStatus: existing?.lastDeliveryStatus ?? null,
    lastDeliveryAt: existing?.lastDeliveryAt ?? null,
    lastDeliveryError: existing?.lastDeliveryError ?? null,
  };
  memoryTokenRegistry.set(cleanToken, record);

  let persistedToDb = true;
  if (persistenceAdapter) {
    try {
      if (deactivatedTokens.length > 0) {
        await persistenceAdapter.deactivateTokens(deactivatedTokens, nowIso);
      }
      await persistenceAdapter.saveToken(record);
    } catch {
      persistedToDb = false;
    }
  }

  return {persistedToDb, record};
}

export async function unregisterPushDeviceToken(
  params: {
    userEmail?: string;
    userUid?: string;
    portal?: PushPortal;
    deviceId?: string;
    fcmToken?: string;
  },
): Promise<{deactivatedCount: number}> {
  const nowIso = new Date().toISOString();
  const normEmail = params.userEmail?.trim().toLowerCase();
  let deactivatedCount = 0;
  const deactivatedTokens: string[] = [];

  for (const rec of memoryTokenRegistry.values()) {
    const tokenMatch = params.fcmToken && rec.fcmToken === params.fcmToken.trim();
    const deviceMatch =
      params.deviceId &&
      rec.deviceId === params.deviceId.trim() &&
      (!params.portal || rec.portal === params.portal);
    const userMatch =
      !params.fcmToken &&
      !params.deviceId &&
      ((normEmail && rec.userEmail === normEmail) || (params.userUid && rec.userUid === params.userUid)) &&
      (!params.portal || rec.portal === params.portal);

    if (rec.active && (tokenMatch || deviceMatch || userMatch)) {
      rec.active = false;
      rec.enabled = false;
      rec.revokedAt = nowIso;
      deactivatedTokens.push(rec.fcmToken);
      deactivatedCount++;
    }
  }

  if (persistenceAdapter && deactivatedTokens.length > 0) {
    await persistenceAdapter.deactivateTokens(deactivatedTokens, nowIso).catch(() => {});
  }

  return {deactivatedCount};
}

export async function updatePushDevicePreferences(
  params: {
    userEmail: string;
    portal: PushPortal;
    deviceId: string;
    enabled: boolean;
    permissionState?: string;
  },
): Promise<boolean> {
  const nowIso = new Date().toISOString();
  const normEmail = params.userEmail.trim().toLowerCase();
  let updated = false;

  for (const rec of memoryTokenRegistry.values()) {
    if (
      rec.active &&
      rec.portal === params.portal &&
      rec.deviceId === params.deviceId &&
      rec.userEmail === normEmail
    ) {
      rec.enabled = params.enabled;
      if (params.permissionState) rec.permissionState = params.permissionState;
      rec.lastSeenAt = nowIso;
      updated = true;
    }
  }

  return updated;
}

export async function getPushDeviceStatus(
  params: {
    userEmail: string;
    portal: PushPortal;
    deviceId?: string;
    fcmPushConfigured: boolean;
  },
): Promise<{
  fcmPushConfigured: boolean;
  tokenRegistered: boolean;
  enabled: boolean;
  tokenPreview: string | null;
  activeDeviceCount: number;
  lastDeliveryStatus: 'succeeded' | 'failed' | 'none';
  lastDeliveryAt: string | null;
  lastDeliveryError: string | null;
}> {
  const normEmail = params.userEmail.trim().toLowerCase();
  const candidates: RegisteredPushTokenRecord[] = [];

  for (const rec of memoryTokenRegistry.values()) {
    if (rec.active && rec.portal === params.portal && rec.userEmail === normEmail) {
      if (!candidates.some((c) => c.fcmToken === rec.fcmToken)) {
        candidates.push(rec);
      }
    }
  }

  const matched =
    (params.deviceId ? candidates.find((c) => c.deviceId === params.deviceId) : null) ||
    candidates[0] ||
    null;

  const lastStatus: 'succeeded' | 'failed' | 'none' = matched?.lastDeliveryStatus || 'none';
  const lastAt: string | null = matched?.lastDeliveryAt || null;
  const lastErr: string | null = matched?.lastDeliveryError || null;

  const tok = matched?.fcmToken || '';
  const tokenPreview = tok.length > 16 ? `${tok.slice(0, 8)}...${tok.slice(-6)}` : tok || null;

  return {
    fcmPushConfigured: params.fcmPushConfigured,
    tokenRegistered: Boolean(matched && matched.active && matched.fcmToken.length > 10),
    enabled: matched ? matched.enabled : false,
    tokenPreview,
    activeDeviceCount: candidates.filter((c) => c.active && c.enabled).length,
    lastDeliveryStatus: lastStatus,
    lastDeliveryAt: lastAt,
    lastDeliveryError: lastErr,
  };
}

export async function collectActiveTokensForPortal(
  params: {
    portal: PushPortal;
    riderId?: string | null;
    riderEmail?: string | null;
    onlyUserEmail?: string | null;
    onlyUserUid?: string | null;
    extraTokens?: string[];
    verifyUserStillAuthorized?: (email: string, portal: PushPortal) => Promise<boolean>;
  },
): Promise<{tokens: string[]; skippedRevoked: number}> {
  const collected = new Map<string, {email: string; portal: PushPortal}>();
  const normRiderEmail = params.riderEmail?.trim().toLowerCase() || '';
  const normOnlyEmail = params.onlyUserEmail?.trim().toLowerCase() || '';
  const normOnlyUid = params.onlyUserUid?.trim() || '';

  // Hydrate persisted tokens for this portal when Firestore persistence adapter is active
  if (persistenceAdapter) {
    try {
      const persisted = await persistenceAdapter.listActiveTokensForPortal(params.portal);
      for (const rec of persisted) {
        if (rec.fcmToken && !memoryTokenRegistry.has(rec.fcmToken)) {
          memoryTokenRegistry.set(rec.fcmToken, rec);
        }
      }
    } catch {
      // Non-fatal: continue with in-memory registry
    }
  }

  for (const rec of memoryTokenRegistry.values()) {
    if (!rec.active || !rec.enabled || rec.portal !== params.portal) continue;
    if (normOnlyUid && normOnlyEmail) {
      if (rec.userUid !== normOnlyUid && rec.userEmail !== normOnlyEmail) continue;
    } else if (normOnlyUid) {
      if (rec.userUid !== normOnlyUid) continue;
    } else if (normOnlyEmail && rec.userEmail !== normOnlyEmail) {
      continue;
    }
    if (params.portal === 'rider' && (params.riderId || normRiderEmail)) {
      const matchesId = Boolean(params.riderId && rec.riderId === params.riderId);
      const matchesEmail = Boolean(normRiderEmail && rec.userEmail === normRiderEmail);
      if (!matchesId && !matchesEmail) continue;
    }
    if (!collected.has(rec.fcmToken)) {
      collected.set(rec.fcmToken, {email: rec.userEmail, portal: rec.portal});
    }
  }

  for (const extra of params.extraTokens || []) {
    const clean = extra.trim();
    if (clean.length > 10 && !collected.has(clean)) {
      collected.set(clean, {email: normRiderEmail || normOnlyEmail, portal: params.portal});
    }
  }

  const authorizedTokens: string[] = [];
  let skippedRevoked = 0;
  const authCache = new Map<string, boolean>();

  for (const [tok, meta] of collected.entries()) {
    if (params.verifyUserStillAuthorized && meta.email) {
      let allowed = authCache.get(meta.email);
      if (allowed === undefined) {
        allowed = await params.verifyUserStillAuthorized(meta.email, meta.portal);
        authCache.set(meta.email, allowed);
      }
      if (!allowed) {
        skippedRevoked++;
        await unregisterPushDeviceToken({fcmToken: tok});
        continue;
      }
    }
    authorizedTokens.push(tok);
  }

  return {tokens: authorizedTokens, skippedRevoked};
}

export async function dispatchPushNotification(params: {
  eventId: string;
  portal: PushPortal;
  riderId?: string | null;
  riderEmail?: string | null;
  onlyUserEmail?: string | null;
  onlyUserUid?: string | null;
  orderId?: string;
  orderNumber?: string;
  orderSource?: string | null;
  fcmPayload: {
    title: string;
    body: string;
    targetUrl: string;
    data: Record<string, string>;
    androidChannelId: string;
    tag: string;
    icon: string;
  };
  extraTokens?: string[];
  fcmPushConfigured: boolean;
  sendTransport?: FcmSendTransport | null;
  verifyUserStillAuthorized?: (email: string, portal: PushPortal) => Promise<boolean>;
}): Promise<PushDeliverySummary> {
  const cleanEventId = params.eventId.trim().slice(0, 140);
  if (await isPushEventAlreadyProcessed(cleanEventId)) {
    return {
      ok: true,
      deduplicated: true,
      delivered: true,
      deliveryMode: 'fcm_push',
      status: 'succeeded',
      sentCount: 0,
      tokenCount: 0,
      prunedCount: 0,
      reason: 'Duplicate push eventId suppressed.',
    };
  }

  const {tokens} = await collectActiveTokensForPortal({
    portal: params.portal,
    riderId: params.riderId,
    riderEmail: params.riderEmail,
    onlyUserEmail: params.onlyUserEmail,
    onlyUserUid: params.onlyUserUid,
    extraTokens: params.extraTokens,
    verifyUserStillAuthorized: params.verifyUserStillAuthorized,
  });

  const nowIso = new Date().toISOString();

  const recordLog = async (summary: PushDeliverySummary) => {
    if (persistenceAdapter?.writePushLog) {
      await persistenceAdapter
        .writePushLog(cleanEventId, {
          eventId: cleanEventId,
          portal: params.portal,
          orderId: params.orderId || null,
          orderNumber: params.orderNumber || null,
          orderSource: params.orderSource || null,
          delivered: summary.delivered,
          deliveryMode: summary.deliveryMode,
          status: summary.status,
          sentCount: summary.sentCount,
          tokenCount: summary.tokenCount,
          prunedCount: summary.prunedCount,
          reason: summary.reason || null,
          createdAt: nowIso,
        })
        .catch(() => {});
    }
  };

  if (!params.fcmPushConfigured || !params.sendTransport) {
    const summary: PushDeliverySummary = {
      ok: true,
      delivered: false,
      deliveryMode: 'unconfigured',
      status: 'failed',
      sentCount: 0,
      tokenCount: tokens.length,
      prunedCount: 0,
      reason:
        'FIREBASE_SERVICE_ACCOUNT_JSON is not configured on backend server; real background FCM push cannot be delivered until configured.',
    };
    for (const tok of tokens) {
      const mem = memoryTokenRegistry.get(tok);
      if (mem) {
        mem.lastDeliveryStatus = 'failed';
        mem.lastDeliveryAt = nowIso;
        mem.lastDeliveryError = summary.reason || null;
      }
    }
    await recordLog(summary);
    return summary;
  }

  if (tokens.length === 0) {
    const summary: PushDeliverySummary = {
      ok: true,
      delivered: false,
      deliveryMode: 'no_tokens',
      status: 'failed',
      sentCount: 0,
      tokenCount: 0,
      prunedCount: 0,
      reason: `No active, enabled FCM device tokens registered for ${params.portal}.`,
    };
    await recordLog(summary);
    return summary;
  }

  let sentCount = 0;
  let prunedCount = 0;
  const errors: string[] = [];

  for (const token of tokens) {
    const body = buildFcmHttpV1Body(token, params.fcmPayload);
    try {
      const sendRes = await params.sendTransport(token, body);
      const mem = memoryTokenRegistry.get(token);
      if (sendRes.ok) {
        sentCount++;
        if (mem) {
          mem.lastDeliveryStatus = 'succeeded';
          mem.lastDeliveryAt = nowIso;
          mem.lastDeliveryError = null;
        }
      } else {
        const errMsg = `HTTP ${sendRes.statusCode}: ${(sendRes.errorText || 'FCM rejected token').slice(0, 140)}`;
        errors.push(errMsg);
        if (mem) {
          mem.lastDeliveryStatus = 'failed';
          mem.lastDeliveryAt = nowIso;
          mem.lastDeliveryError = errMsg;
        }
        if (sendRes.unregistered) {
          prunedCount++;
          await unregisterPushDeviceToken({fcmToken: token});
        }
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'FCM transport error';
      errors.push(errMsg);
      const mem = memoryTokenRegistry.get(token);
      if (mem) {
        mem.lastDeliveryStatus = 'failed';
        mem.lastDeliveryAt = nowIso;
        mem.lastDeliveryError = errMsg;
      }
    }
  }

  if (sentCount > 0) {
    markPushEventProcessedInMemory(cleanEventId);
  }

  const summary: PushDeliverySummary = {
    ok: true,
    delivered: sentCount > 0,
    deliveryMode: sentCount > 0 ? 'fcm_push' : 'failed',
    status: sentCount > 0 ? 'succeeded' : 'failed',
    sentCount,
    tokenCount: tokens.length,
    prunedCount,
    reason: errors.length > 0 ? errors.join(' | ').slice(0, 350) : undefined,
  };
  await recordLog(summary);
  return summary;
}

/**
 * Authoritative server-side new-order push with deterministic `push_new_<orderId>` deduplication
 * plus idempotent reminder scheduling at 60s and 180s (stops immediately when acknowledged).
 */
export async function sendNewOrderPushWithReminders(params: {
  orderId: string;
  orderNumber: string;
  orderSource?: string | null;
  orderType?: string | null;
  customerName?: string | null;
  itemCount?: number | null;
  totalPkr?: number | null;
  fcmPushConfigured: boolean;
  sendTransport?: FcmSendTransport | null;
  verifyUserStillAuthorized?: (email: string, portal: PushPortal) => Promise<boolean>;
  reminderDelaysMs?: [number, number];
  isOrderStillNew?: () => Promise<boolean>;
}): Promise<{
  eventId: string;
  counter: PushDeliverySummary;
  admin: PushDeliverySummary;
}> {
  const safeOrderId = String(params.orderId || params.orderNumber).trim().slice(0, 128);
  const baseEventId = `push_new_${safeOrderId}`;
  if (!memoryOrderPushLogs.has(safeOrderId)) {
    memoryOrderPushLogs.set(safeOrderId, {
      orderId: safeOrderId,
      orderNumber: params.orderNumber,
      initialEventId: baseEventId,
      reminderCount: 0,
      acknowledged: false,
      createdAt: new Date().toISOString(),
    });
  }

  const counterEventId = `${baseEventId}_counter`;

  // Ordinary new customer orders notify Counter ONLY (Admin sees orders via shared backend sync;
  // Admin receives push notifications ONLY for unaccepted critical escalations).
  const counter = await dispatchPushNotification({
    eventId: counterEventId,
    portal: 'counter',
    orderId: safeOrderId,
    orderNumber: params.orderNumber,
    orderSource: params.orderSource,
    fcmPayload: buildCounterPushPayload({
      eventId: counterEventId,
      orderId: safeOrderId,
      orderNumber: params.orderNumber,
      orderSource: params.orderSource,
      orderType: params.orderType,
      customerName: params.customerName,
      itemCount: params.itemCount,
      totalPkr: params.totalPkr,
    }),
    fcmPushConfigured: params.fcmPushConfigured,
    sendTransport: params.sendTransport,
    verifyUserStillAuthorized: params.verifyUserStillAuthorized,
  });

  const admin: PushDeliverySummary = {
    ok: true,
    deduplicated: false,
    delivered: false,
    deliveryMode: 'no_tokens',
    status: 'succeeded',
    sentCount: 0,
    tokenCount: 0,
    prunedCount: 0,
    reason: 'Ordinary new orders notify Counter only; Admin is alerted on unaccepted escalation.',
  };

  // Schedule 60s (Counter reminder) and 180s (Counter reminder + Admin critical escalation)
  const log = memoryOrderPushLogs.get(safeOrderId);
  if (log && !log.acknowledged && !activeReminderTimers.has(safeOrderId)) {
    const delays = params.reminderDelaysMs || [60_000, 180_000];
    const timers: ReturnType<typeof setTimeout>[] = [];
    delays.forEach((delayMs, idx) => {
      const remNum = idx + 1;
      const isFinalEscalation = idx === delays.length - 1;
      const t = setTimeout(() => {
        void (async () => {
          const current = memoryOrderPushLogs.get(safeOrderId);
          if (!current || current.acknowledged) return;
          if (params.isOrderStillNew) {
            const stillNew = await params.isOrderStillNew().catch(() => false);
            if (!stillNew) {
              markOrderPushAcknowledged(safeOrderId);
              return;
            }
          }
          current.reminderCount = Math.max(current.reminderCount, remNum);
          const remEventBase = `push_rem${remNum}_${safeOrderId}`;
          const dispatches: Promise<unknown>[] = [
            dispatchPushNotification({
              eventId: `${remEventBase}_counter`,
              portal: 'counter',
              orderId: safeOrderId,
              orderNumber: params.orderNumber,
              orderSource: params.orderSource,
              fcmPayload: buildCounterPushPayload({
                eventId: `${remEventBase}_counter`,
                orderId: safeOrderId,
                orderNumber: params.orderNumber,
                orderSource: params.orderSource,
                orderType: params.orderType,
                customerName: params.customerName,
                itemCount: params.itemCount,
                totalPkr: params.totalPkr,
                isReminder: true,
              }),
              fcmPushConfigured: params.fcmPushConfigured,
              sendTransport: params.sendTransport,
              verifyUserStillAuthorized: params.verifyUserStillAuthorized,
            }),
          ];
          if (isFinalEscalation) {
            dispatches.push(
              dispatchPushNotification({
                eventId: `${remEventBase}_admin_escalation`,
                portal: 'admin',
                orderId: safeOrderId,
                orderNumber: params.orderNumber,
                orderSource: params.orderSource,
                fcmPayload: buildAdminPushPayload({
                  eventId: `${remEventBase}_admin_escalation`,
                  orderId: safeOrderId,
                  orderNumber: params.orderNumber,
                  orderSource: params.orderSource,
                  orderType: params.orderType,
                  customerName: params.customerName,
                  itemCount: params.itemCount,
                  totalPkr: params.totalPkr,
                  eventType: 'order_reminder',
                  title: `Escalation: Unaccepted Order #${String(params.orderNumber || safeOrderId).replace(/^#/, '')}`,
                  body: `Order is still unaccepted at Counter. Please review immediately.`,
                }),
                fcmPushConfigured: params.fcmPushConfigured,
                sendTransport: params.sendTransport,
                verifyUserStillAuthorized: params.verifyUserStillAuthorized,
              }),
            );
          }
          await Promise.all(dispatches);
        })();
      }, delayMs);
      if (typeof (t as {unref?: () => void}).unref === 'function') {
        (t as {unref: () => void}).unref();
      }
      timers.push(t);
    });
    activeReminderTimers.set(safeOrderId, timers);
  }

  return {eventId: baseEventId, counter, admin};
}

/**
 * Sends a rider assignment push to the assigned rider only, and if reassigning
 * from a previous rider, sends a "Delivery removed" notification to the old rider.
 */
export async function dispatchRiderAssignmentWithReassign(params: {
  eventId: string;
  orderId: string;
  orderNumber: string;
  riderId?: string | null;
  riderEmail?: string | null;
  previousRiderId?: string | null;
  previousRiderEmail?: string | null;
  customerName?: string;
  deliveryAddress?: string;
  parcelSummary?: string;
  paymentLine?: string;
  title?: string;
  body?: string;
  extraTokens?: string[];
  fcmPushConfigured: boolean;
  sendTransport?: FcmSendTransport | null;
  verifyUserStillAuthorized?: (email: string, portal: PushPortal) => Promise<boolean>;
}): Promise<{
  assigned: PushDeliverySummary;
  removedOld?: PushDeliverySummary;
}> {
  const assignedPayload = buildRiderPushPayload({
    eventId: params.eventId,
    orderId: params.orderId,
    orderNumber: params.orderNumber,
    title: params.title,
    body: params.body,
    customerName: params.customerName,
    deliveryAddress: params.deliveryAddress,
    parcelSummary: params.parcelSummary,
    paymentLine: params.paymentLine,
  });

  const assigned = await dispatchPushNotification({
    eventId: params.eventId,
    portal: 'rider',
    riderId: params.riderId || null,
    riderEmail: params.riderEmail || null,
    orderId: params.orderId,
    orderNumber: params.orderNumber,
    orderSource: 'rider_assignment',
    fcmPayload: assignedPayload,
    extraTokens: params.extraTokens,
    fcmPushConfigured: params.fcmPushConfigured,
    sendTransport: params.sendTransport,
    verifyUserStillAuthorized: params.verifyUserStillAuthorized,
  });

  const oldDiffers =
    (params.previousRiderId && params.previousRiderId !== params.riderId) ||
    (params.previousRiderEmail &&
      params.previousRiderEmail.trim().toLowerCase() !==
        String(params.riderEmail || '').trim().toLowerCase());

  let removedOld: PushDeliverySummary | undefined;
  if (oldDiffers) {
    const remEventId = `${params.eventId}_removed_old`;
    removedOld = await dispatchPushNotification({
      eventId: remEventId,
      portal: 'rider',
      riderId: params.previousRiderId || null,
      riderEmail: params.previousRiderEmail || null,
      orderId: params.orderId,
      orderNumber: params.orderNumber,
      orderSource: 'rider_reassignment',
      fcmPayload: buildRiderPushPayload({
        eventId: remEventId,
        orderId: params.orderId,
        orderNumber: params.orderNumber,
        removed: true,
      }),
      fcmPushConfigured: params.fcmPushConfigured,
      sendTransport: params.sendTransport,
      verifyUserStillAuthorized: params.verifyUserStillAuthorized,
    });
  }

  return {assigned, removedOld};
}

/**
 * Authoritative lifecycle push dispatcher for status transitions, rider assignments,
 * rider acceptance/progress, cancellations, and waiter table orders.
 * Uses deterministic eventIds for server- and client-side deduplication.
 */
export async function dispatchOrderLifecycleNotifications(params: {
  orderId: string;
  orderNumber?: string | null;
  orderType?: string | null;
  orderSource?: string | null;
  previousStatus?: string | null;
  nextStatus?: string | null;
  customerUid?: string | null;
  customerEmail?: string | null;
  customerName?: string | null;
  deliveryAddress?: string | null;
  tableId?: string | null;
  tableLabel?: string | null;
  itemCount?: number | null;
  totalPkr?: number | null;
  paymentLine?: string | null;
  riderId?: string | null;
  riderEmail?: string | null;
  riderName?: string | null;
  riderPhone?: string | null;
  previousRiderId?: string | null;
  previousRiderEmail?: string | null;
  riderAccepted?: boolean;
  isNewWaiterOrder?: boolean;
  fcmPushConfigured: boolean;
  sendTransport?: FcmSendTransport | null;
  verifyUserStillAuthorized?: (email: string, portal: PushPortal) => Promise<boolean>;
}): Promise<{
  counter?: PushDeliverySummary;
  customer?: PushDeliverySummary;
  rider?: PushDeliverySummary;
  removedOldRider?: PushDeliverySummary;
}> {
  const safeOrderId = String(params.orderId || '').trim().slice(0, 128);
  const rawNum = String(params.orderNumber || safeOrderId).trim().slice(0, 40);
  const orderNum = rawNum.startsWith('#') ? rawNum : `#${rawNum}`;
  const cleanNum = orderNum.replace(/^#/, '');
  const results: {
    counter?: PushDeliverySummary;
    customer?: PushDeliverySummary;
    rider?: PushDeliverySummary;
    removedOldRider?: PushDeliverySummary;
  } = {};

  if (!safeOrderId) return results;

  const prevStatus = String(params.previousStatus || '').trim().toLowerCase();
  const nextStatus = String(params.nextStatus || '').trim().toLowerCase();
  const custUid = typeof params.customerUid === 'string' && params.customerUid.trim() ? params.customerUid.trim() : null;
  const custEmail =
    typeof params.customerEmail === 'string' &&
    params.customerEmail.includes('@') &&
    !params.customerEmail.startsWith('customer:')
      ? params.customerEmail.trim().toLowerCase()
      : null;

  // J. Waiter table order -> notify Counter / Kitchen ONLY (no Rider, no Admin)
  if (params.isNewWaiterOrder) {
    const evtId = `push_waiter_kot_${safeOrderId}`;
    results.counter = await dispatchPushNotification({
      eventId: evtId,
      portal: 'counter',
      orderId: safeOrderId,
      orderNumber: cleanNum,
      orderSource: params.orderSource || 'waiter_app',
      fcmPayload: buildCounterPushPayload({
        eventId: evtId,
        orderId: safeOrderId,
        orderNumber: cleanNum,
        orderSource: params.orderSource || 'waiter_app',
        orderType: params.orderType || 'dine_in',
        customerName: params.tableLabel ? String(params.tableLabel) : params.customerName,
        itemCount: params.itemCount,
        totalPkr: params.totalPkr,
      }),
      fcmPushConfigured: params.fcmPushConfigured,
      sendTransport: params.sendTransport,
      verifyUserStillAuthorized: params.verifyUserStillAuthorized,
    });
    return results;
  }

  // E / I. Rider assignment or reassignment
  const nextRiderId = String(params.riderId || '').trim();
  const prevRiderId = String(params.previousRiderId || '').trim();
  const nextRiderEmail = String(params.riderEmail || '').trim().toLowerCase();
  const prevRiderEmail = String(params.previousRiderEmail || '').trim().toLowerCase();
  const riderAssignedOrChanged = Boolean(
    (nextRiderId && nextRiderId !== prevRiderId) ||
      (nextRiderEmail && nextRiderEmail !== prevRiderEmail),
  );

  if (riderAssignedOrChanged && nextStatus !== 'cancelled') {
    const assignEventId = `rider_assign_${safeOrderId}_${nextRiderId || nextRiderEmail}`;
    const assignRes = await dispatchRiderAssignmentWithReassign({
      eventId: assignEventId,
      orderId: safeOrderId,
      orderNumber: cleanNum,
      riderId: nextRiderId || null,
      riderEmail: nextRiderEmail || null,
      previousRiderId: prevRiderId || null,
      previousRiderEmail: prevRiderEmail || null,
      customerName: params.customerName || undefined,
      deliveryAddress: params.deliveryAddress || undefined,
      parcelSummary:
        typeof params.itemCount === 'number' && params.itemCount > 0
          ? `${params.itemCount} item${params.itemCount === 1 ? '' : 's'}`
          : undefined,
      paymentLine: params.paymentLine || undefined,
      fcmPushConfigured: params.fcmPushConfigured,
      sendTransport: params.sendTransport,
      verifyUserStillAuthorized: params.verifyUserStillAuthorized,
    });
    results.rider = assignRes.assigned;
    if (assignRes.removedOld) results.removedOldRider = assignRes.removedOld;

    if (custUid || custEmail) {
      const custEvtId = `cust_rider_${safeOrderId}_${nextRiderId || nextRiderEmail}`;
      results.customer = await dispatchPushNotification({
        eventId: custEvtId,
        portal: 'customer',
        onlyUserUid: custUid,
        onlyUserEmail: custEmail,
        orderId: safeOrderId,
        orderNumber: cleanNum,
        orderSource: 'customer_rider_assigned',
        fcmPayload: buildCustomerPushPayload({
          eventId: custEvtId,
          orderId: safeOrderId,
          orderNumber: cleanNum,
          statusLabel: 'Rider Assigned',
          title: `Rider Assigned — Order ${orderNum}`,
          body: `${params.riderName || 'A delivery rider'} has been assigned to your order ${orderNum}.`,
          riderName: params.riderName || undefined,
          riderPhone: params.riderPhone || undefined,
        }),
        fcmPushConfigured: params.fcmPushConfigured,
        sendTransport: params.sendTransport,
      });
    }
  }

  // F. Rider accepts delivery -> Customer update
  if (params.riderAccepted && (custUid || custEmail)) {
    const evtId = `cust_status_${safeOrderId}_rider_accepted`;
    results.customer = await dispatchPushNotification({
      eventId: evtId,
      portal: 'customer',
      onlyUserUid: custUid,
      onlyUserEmail: custEmail,
      orderId: safeOrderId,
      orderNumber: cleanNum,
      orderSource: 'customer_order_update',
      fcmPayload: buildCustomerPushPayload({
        eventId: evtId,
        orderId: safeOrderId,
        orderNumber: cleanNum,
        statusLabel: 'Rider Accepted',
        title: `Rider Accepted — Order ${orderNum}`,
        body: `${params.riderName || 'Your rider'} accepted delivery for order ${orderNum}.`,
        riderName: params.riderName || undefined,
        riderPhone: params.riderPhone || undefined,
      }),
      fcmPushConfigured: params.fcmPushConfigured,
      sendTransport: params.sendTransport,
    });
  }

  // B / C / D / G / H / I. Order status transitions
  const statusChanged = Boolean(nextStatus && nextStatus !== prevStatus);
  if (statusChanged) {
    const normalized = nextStatus;
    if (['accepted', 'confirmed', 'preparing', 'in_kitchen', 'kitchen', 'cancelled'].includes(normalized)) {
      markOrderPushAcknowledged(safeOrderId);
    }

    if (normalized === 'cancelled' && (prevRiderId || prevRiderEmail || nextRiderId || nextRiderEmail)) {
      const targetRiderId = prevRiderId || nextRiderId || null;
      const targetRiderEmail = prevRiderEmail || nextRiderEmail || null;
      const remEvtId = `rider_cancel_${safeOrderId}_${targetRiderId || targetRiderEmail}`;
      results.removedOldRider = await dispatchPushNotification({
        eventId: remEvtId,
        portal: 'rider',
        riderId: targetRiderId,
        riderEmail: targetRiderEmail,
        orderId: safeOrderId,
        orderNumber: cleanNum,
        orderSource: 'order_cancelled',
        fcmPayload: buildRiderPushPayload({
          eventId: remEvtId,
          orderId: safeOrderId,
          orderNumber: cleanNum,
          removed: true,
        }),
        fcmPushConfigured: params.fcmPushConfigured,
        sendTransport: params.sendTransport,
        verifyUserStillAuthorized: params.verifyUserStillAuthorized,
      });
    }

    const statusMeta: Record<string, {key: string; label: string; title: string; body: string}> = {
      accepted: {
        key: 'accepted',
        label: 'Accepted',
        title: `Order ${orderNum} Accepted!`,
        body: `Your order has been accepted by the counter and sent to our kitchen.`,
      },
      confirmed: {
        key: 'accepted',
        label: 'Accepted',
        title: `Order ${orderNum} Accepted!`,
        body: `Your order has been accepted by the counter and sent to our kitchen.`,
      },
      preparing: {
        key: 'preparing',
        label: 'Preparing',
        title: `Order ${orderNum} is in the Kitchen!`,
        body: `Our chefs are freshly preparing your order.`,
      },
      in_kitchen: {
        key: 'preparing',
        label: 'Preparing',
        title: `Order ${orderNum} is in the Kitchen!`,
        body: `Our chefs are freshly preparing your order.`,
      },
      kitchen: {
        key: 'preparing',
        label: 'Preparing',
        title: `Order ${orderNum} is in the Kitchen!`,
        body: `Our chefs are freshly preparing your order.`,
      },
      ready: {
        key: 'ready',
        label: 'Ready',
        title: `Order ${orderNum} is Ready!`,
        body:
          params.orderType === 'delivery'
            ? `Your food is packed and ready for rider dispatch.`
            : `Your order is ready for pickup / serving.`,
      },
      ready_for_pickup: {
        key: 'ready',
        label: 'Ready',
        title: `Order ${orderNum} is Ready!`,
        body: `Your order is ready for pickup / serving.`,
      },
      ready_for_dispatch: {
        key: 'ready',
        label: 'Ready',
        title: `Order ${orderNum} is Ready!`,
        body: `Your food is packed and ready for rider dispatch.`,
      },
      dispatched: {
        key: 'dispatched',
        label: 'On the Way',
        title: `Order ${orderNum} is On the Way!`,
        body: params.riderName
          ? `${params.riderName} is on the way with your order.`
          : `Your delivery rider is on the way.`,
      },
      on_the_way: {
        key: 'dispatched',
        label: 'On the Way',
        title: `Order ${orderNum} is On the Way!`,
        body: params.riderName
          ? `${params.riderName} is on the way with your order.`
          : `Your delivery rider is on the way.`,
      },
      out_for_delivery: {
        key: 'dispatched',
        label: 'On the Way',
        title: `Order ${orderNum} is On the Way!`,
        body: params.riderName
          ? `${params.riderName} is on the way with your order.`
          : `Your delivery rider is on the way.`,
      },
      picked_up: {
        key: 'dispatched',
        label: 'On the Way',
        title: `Order ${orderNum} is On the Way!`,
        body: params.riderName
          ? `${params.riderName} picked up your order and is on the way.`
          : `Your delivery rider is on the way.`,
      },
      delivered: {
        key: 'delivered',
        label: 'Delivered',
        title: `Order ${orderNum} Delivered!`,
        body: `Your Dera Shanwari order has arrived. Enjoy your meal!`,
      },
      cancelled: {
        key: 'cancelled',
        label: 'Cancelled',
        title: `Order ${orderNum} Cancelled`,
        body: `Your order ${orderNum} has been cancelled. Contact us if you need help.`,
      },
    };

    const meta = statusMeta[normalized];
    if (meta && (custUid || custEmail)) {
      const custEvtId = `cust_status_${safeOrderId}_${meta.key}`;
      results.customer = await dispatchPushNotification({
        eventId: custEvtId,
        portal: 'customer',
        onlyUserUid: custUid,
        onlyUserEmail: custEmail,
        orderId: safeOrderId,
        orderNumber: cleanNum,
        orderSource: 'customer_order_update',
        fcmPayload: buildCustomerPushPayload({
          eventId: custEvtId,
          orderId: safeOrderId,
          orderNumber: cleanNum,
          statusLabel: meta.label,
          title: meta.title,
          body: meta.body,
          riderName: params.riderName || undefined,
          riderPhone: params.riderPhone || undefined,
        }),
        fcmPushConfigured: params.fcmPushConfigured,
        sendTransport: params.sendTransport,
      });
    }
  }

  return results;
}
