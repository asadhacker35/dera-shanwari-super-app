import type {SupabaseClient} from '@supabase/supabase-js';

export type PushPortal = 'admin' | 'counter' | 'waiter' | 'rider';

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
 * Strips any currency amounts, PKR totals, or COD/payment references from Rider notification copy
 * to enforce strict financial isolation for Rider devices.
 */
export function sanitizeRiderPushText(raw: string): string {
  return String(raw || '')
    .replace(/\(\s*(?:cod|cash|online\s*paid|paid|unpaid)[^)]*\)/gi, '')
    .replace(/\b(?:pkr|rs\.?)\s*[\d,]+(?:\.\d+)?/gi, '')
    .replace(/\b[\d,]+(?:\.\d+)?\s*(?:pkr|rs\.?)\b/gi, '')
    .replace(/\b(?:cod|cash on delivery|online paid|do not collect cash|collect cash|payment|total\s*bill)\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([.,!?;:])/g, '$1')
    .trim();
}

export function buildRiderPushPayload(params: {
  eventId: string;
  orderId: string;
  orderNumber: string;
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
  const orderNum = String(params.orderNumber || params.orderId).trim().slice(0, 40);
  const safeOrderId = String(params.orderId || '').trim().slice(0, 128);
  const targetUrl = `/?mode=rider&orderId=${encodeURIComponent(safeOrderId)}`;
  const rawTitle = params.title
    ? sanitizeRiderPushText(params.title)
    : `New Delivery Assigned · #${orderNum}`;
  const rawBody = params.body
    ? sanitizeRiderPushText(params.body)
    : `Delivery order #${orderNum} is assigned to you. Tap to open delivery details.`;
  const title = (rawTitle || `New Delivery Assigned · #${orderNum}`).slice(0, 140);
  const body = (
    rawBody || `Delivery order #${orderNum} is assigned to you. Tap to open delivery details.`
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
      orderNumber: orderNum,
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
}): {
  title: string;
  body: string;
  targetUrl: string;
  data: Record<string, string>;
  androidChannelId: string;
  tag: string;
  icon: string;
} {
  const orderNum = String(params.orderNumber || params.orderId).trim().slice(0, 40);
  const safeOrderId = String(params.orderId || '').trim().slice(0, 128);
  const sourceLabel = normalizeOrderSourceLabel(params.orderSource);
  const typeLabel = String(params.orderType || 'order').replace(/_/g, ' ');
  const customerBit = params.customerName ? ` · ${String(params.customerName).trim().slice(0, 50)}` : '';
  const targetUrl = `/?mode=counter&orderId=${encodeURIComponent(safeOrderId)}`;

  return {
    title: `New ${sourceLabel} · #${orderNum}`.slice(0, 140),
    body: `Order #${orderNum} (${typeLabel}${customerBit}) arrived from ${sourceLabel}. Tap to open in Counter.`.slice(
      0,
      260,
    ),
    targetUrl,
    data: {
      eventId: String(params.eventId || '').slice(0, 128),
      type: 'new_order',
      mode: 'counter',
      orderId: safeOrderId,
      orderNumber: orderNum,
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
  eventType?: 'new_order' | 'operational_alert';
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
  const orderNum = String(params.orderNumber || safeOrderId || 'Alert').trim().slice(0, 40);
  const sourceLabel = normalizeOrderSourceLabel(params.orderSource);
  const targetUrl = safeOrderId
    ? `/?mode=admin&orderId=${encodeURIComponent(safeOrderId)}`
    : '/?mode=admin';
  const title = String(
    params.title ||
      (params.eventType === 'operational_alert'
        ? `Admin Operational Alert · #${orderNum}`
        : `New ${sourceLabel} · #${orderNum}`),
  ).slice(0, 140);
  const body = String(
    params.body ||
      `Order #${orderNum} received via ${sourceLabel}. Tap to inspect in Dera Shanwari Admin.`,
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
      orderNumber: orderNum,
      orderSource: sourceLabel,
      targetUrl,
      url: targetUrl,
    },
    androidChannelId: 'dera_admin_ops_high',
    tag: safeOrderId ? `admin_order_${safeOrderId}` : `admin_event_${params.eventId.slice(0, 32)}`,
    icon: './branding/admin/admin-icon-192.png',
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
  return {
    message: {
      token,
      notification: {
        title: msg.title,
        body: msg.body,
      },
      data: msg.data,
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
// In-Memory Mirror + Persistent Supabase Token Registry & Deduplication Store
// ---------------------------------------------------------------------------
const memoryTokenRegistry = new Map<string, RegisteredPushTokenRecord>();
const memoryProcessedEvents = new Map<string, number>();

export function __resetPushRegistryForTests(): void {
  memoryTokenRegistry.clear();
  memoryProcessedEvents.clear();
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
  admin: SupabaseClient | null,
  eventId: string,
): Promise<boolean> {
  const nowMs = Date.now();
  pruneExpiredEvents(nowMs);
  if (memoryProcessedEvents.has(eventId)) return true;

  if (admin) {
    try {
      const {data, error} = await admin
        .from('push_delivery_logs')
        .select('event_id')
        .eq('event_id', eventId)
        .maybeSingle();
      if (!error && data) {
        memoryProcessedEvents.set(eventId, nowMs + 30 * 60_000);
        return true;
      }
    } catch {
      // Table may not be created yet before Migration 010 runs
    }
  }
  return false;
}

export function markPushEventProcessedInMemory(eventId: string, ttlMs = 30 * 60_000): void {
  memoryProcessedEvents.set(eventId, Date.now() + ttlMs);
}

export async function registerPushDeviceToken(
  admin: SupabaseClient | null,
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
  for (const [tok, rec] of memoryTokenRegistry.entries()) {
    if (rec.deviceId === cleanDeviceId && rec.portal === input.portal && tok !== cleanToken && rec.active) {
      rec.active = false;
      rec.revokedAt = nowIso;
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

  let persistedToDb = false;
  if (admin) {
    try {
      // Deactivate any superseded token for the same device + portal
      await admin
        .from('device_push_tokens')
        .update({active: false, revoked_at: nowIso, updated_at: nowIso})
        .eq('device_id', cleanDeviceId)
        .eq('portal', input.portal)
        .neq('fcm_token', cleanToken);

      const upsertRes = await admin
        .from('device_push_tokens')
        .upsert(
          {
            user_uid: record.userUid,
            user_email: record.userEmail,
            role: record.role,
            portal: record.portal,
            rider_id: record.riderId,
            device_id: record.deviceId,
            fcm_token: record.fcmToken,
            platform: record.platform,
            permission_state: record.permissionState,
            enabled: record.enabled,
            active: true,
            revoked_at: null,
            last_seen_at: nowIso,
            updated_at: nowIso,
          },
          {onConflict: 'fcm_token'},
        );
      if (!upsertRes.error) {
        persistedToDb = true;
      }

      // Keep riders.fcm_token synchronized for legacy/rider table compatibility
      if (input.portal === 'rider' && (input.riderId || normalizedEmail)) {
        const riderFilterCol = input.riderId ? 'external_id' : 'email';
        const riderFilterVal = input.riderId || normalizedEmail;
        await admin
          .from('riders')
          .update({fcm_token: cleanToken, updated_at: nowIso})
          .eq(riderFilterCol, riderFilterVal);
      }
    } catch {
      // Non-fatal if Migration 010 hasn't been executed yet; memory registry still serves active runtime
    }
  }

  return {persistedToDb, record};
}

export async function unregisterPushDeviceToken(
  admin: SupabaseClient | null,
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
      deactivatedCount++;
    }
  }

  if (admin) {
    try {
      let query = admin
        .from('device_push_tokens')
        .update({active: false, enabled: false, revoked_at: nowIso, updated_at: nowIso});
      if (params.fcmToken) {
        query = query.eq('fcm_token', params.fcmToken.trim());
      } else if (params.deviceId) {
        query = query.eq('device_id', params.deviceId.trim());
        if (params.portal) query = query.eq('portal', params.portal);
      } else if (normEmail) {
        query = query.ilike('user_email', normEmail);
        if (params.portal) query = query.eq('portal', params.portal);
      }
      await query;
    } catch {
      // Ignore if table not yet migrated
    }
  }

  return {deactivatedCount};
}

export async function updatePushDevicePreferences(
  admin: SupabaseClient | null,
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

  if (admin) {
    try {
      const patch: Record<string, unknown> = {
        enabled: params.enabled,
        last_seen_at: nowIso,
        updated_at: nowIso,
      };
      if (params.permissionState) patch.permission_state = params.permissionState;
      const res = await admin
        .from('device_push_tokens')
        .update(patch)
        .eq('device_id', params.deviceId)
        .eq('portal', params.portal)
        .ilike('user_email', normEmail)
        .eq('active', true);
      if (!res.error) updated = true;
    } catch {
      // Ignore if table not yet migrated
    }
  }

  return updated;
}

export async function getPushDeviceStatus(
  admin: SupabaseClient | null,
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

  if (admin) {
    try {
      const {data, error} = await admin
        .from('device_push_tokens')
        .select('*')
        .eq('portal', params.portal)
        .eq('active', true)
        .ilike('user_email', normEmail)
        .order('updated_at', {ascending: false})
        .limit(20);
      if (!error && Array.isArray(data)) {
        for (const r of data as Record<string, unknown>[]) {
          candidates.push({
            userUid: String(r.user_uid || ''),
            userEmail: String(r.user_email || '').toLowerCase(),
            role: String(r.role || ''),
            portal: params.portal,
            riderId: (r.rider_id as string) || null,
            deviceId: String(r.device_id || ''),
            fcmToken: String(r.fcm_token || ''),
            platform: String(r.platform || 'web_pwa'),
            permissionState: String(r.permission_state || 'granted'),
            enabled: r.enabled !== false,
            active: r.active !== false,
            revokedAt: (r.revoked_at as string) || null,
            lastSeenAt: String(r.last_seen_at || r.updated_at || ''),
            lastDeliveryStatus:
              r.last_delivery_status === 'succeeded' || r.last_delivery_status === 'failed'
                ? r.last_delivery_status
                : null,
            lastDeliveryAt: (r.last_delivery_at as string) || null,
            lastDeliveryError: (r.last_delivery_error as string) || null,
          });
        }
      }
    } catch {
      // Fallback to in-memory mirror
    }
  }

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

  let lastStatus: 'succeeded' | 'failed' | 'none' = matched?.lastDeliveryStatus || 'none';
  let lastAt: string | null = matched?.lastDeliveryAt || null;
  let lastErr: string | null = matched?.lastDeliveryError || null;

  if (lastStatus === 'none' && admin) {
    try {
      const {data, error} = await admin
        .from('push_delivery_logs')
        .select('status, created_at, error_message')
        .eq('target_portal', params.portal)
        .order('created_at', {ascending: false})
        .limit(1)
        .maybeSingle();
      if (!error && data) {
        const d = data as {status?: string; created_at?: string; error_message?: string};
        if (d.status === 'succeeded' || d.status === 'failed') {
          lastStatus = d.status;
          lastAt = d.created_at || null;
          lastErr = d.error_message || null;
        }
      }
    } catch {
      // Ignore if logs table not yet migrated
    }
  }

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
  admin: SupabaseClient | null,
  params: {
    portal: PushPortal;
    riderId?: string | null;
    riderEmail?: string | null;
    onlyUserEmail?: string | null;
    extraTokens?: string[];
    verifyUserStillAuthorized?: (email: string, portal: PushPortal) => Promise<boolean>;
  },
): Promise<{tokens: string[]; skippedRevoked: number}> {
  const collected = new Map<string, {email: string; portal: PushPortal}>();
  const normRiderEmail = params.riderEmail?.trim().toLowerCase() || '';
  const normOnlyEmail = params.onlyUserEmail?.trim().toLowerCase() || '';

  if (admin) {
    try {
      let query = admin
        .from('device_push_tokens')
        .select('fcm_token, user_email, rider_id, active, enabled')
        .eq('portal', params.portal)
        .eq('active', true)
        .eq('enabled', true)
        .limit(100);
      if (normOnlyEmail) {
        query = query.ilike('user_email', normOnlyEmail);
      }
      const {data, error} = await query;
      if (!error && Array.isArray(data)) {
        for (const r of data as Array<Record<string, unknown>>) {
          const tok = String(r.fcm_token || '').trim();
          const email = String(r.user_email || '').trim().toLowerCase();
          const rowRiderId = String(r.rider_id || '').trim();
          if (tok.length <= 10) continue;
          if (params.portal === 'rider' && (params.riderId || normRiderEmail)) {
            const matchesId = Boolean(params.riderId && rowRiderId && rowRiderId === params.riderId);
            const matchesEmail = Boolean(normRiderEmail && email === normRiderEmail);
            if (!matchesId && !matchesEmail) continue;
          }
          collected.set(tok, {email, portal: params.portal});
        }
      }
    } catch {
      // Fallback to riders table / memory mirror
    }

    // Legacy riders.fcm_token lookup for Rider portal
    if (params.portal === 'rider' && (params.riderId || normRiderEmail)) {
      try {
        let rQuery = admin.from('riders').select('fcm_token, email, status').limit(2);
        if (params.riderId) {
          const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(params.riderId);
          rQuery = isUuid ? rQuery.eq('id', params.riderId) : rQuery.eq('external_id', params.riderId);
        } else {
          rQuery = rQuery.ilike('email', normRiderEmail);
        }
        const {data} = await rQuery;
        for (const r of (Array.isArray(data) ? data : []) as Array<Record<string, unknown>>) {
          const st = String(r.status || '').toLowerCase();
          const tok = String(r.fcm_token || '').trim();
          const email = String(r.email || '').trim().toLowerCase();
          if (st === 'approved' && tok.length > 10 && !collected.has(tok)) {
            collected.set(tok, {email, portal: 'rider'});
          }
        }
      } catch {
        // Ignore if riders table unavailable
      }
    }
  }

  for (const rec of memoryTokenRegistry.values()) {
    if (!rec.active || !rec.enabled || rec.portal !== params.portal) continue;
    if (normOnlyEmail && rec.userEmail !== normOnlyEmail) continue;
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
        await unregisterPushDeviceToken(admin, {fcmToken: tok});
        continue;
      }
    }
    authorizedTokens.push(tok);
  }

  return {tokens: authorizedTokens, skippedRevoked};
}

export async function dispatchPushNotification(params: {
  admin: SupabaseClient | null;
  eventId: string;
  portal: PushPortal;
  riderId?: string | null;
  riderEmail?: string | null;
  onlyUserEmail?: string | null;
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
  if (await isPushEventAlreadyProcessed(params.admin, cleanEventId)) {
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

  const {tokens} = await collectActiveTokensForPortal(params.admin, {
    portal: params.portal,
    riderId: params.riderId,
    riderEmail: params.riderEmail,
    onlyUserEmail: params.onlyUserEmail,
    extraTokens: params.extraTokens,
    verifyUserStillAuthorized: params.verifyUserStillAuthorized,
  });

  const nowIso = new Date().toISOString();

  const recordLog = async (summary: PushDeliverySummary) => {
    if (params.admin) {
      try {
        await params.admin.from('push_delivery_logs').upsert(
          {
            event_id: cleanEventId,
            target_portal: params.portal,
            target_rider_id: params.riderId || null,
            order_id: params.orderId || null,
            order_number: params.orderNumber || null,
            order_source: params.orderSource || null,
            delivery_mode: summary.deliveryMode,
            status: summary.status,
            token_count: summary.tokenCount,
            sent_count: summary.sentCount,
            error_message: summary.reason || null,
            created_at: nowIso,
          },
          {onConflict: 'event_id'},
        );
      } catch {
        // Ignore if table not yet migrated
      }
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
        if (params.admin) {
          await params.admin
            .from('device_push_tokens')
            .update({
              last_delivery_status: 'succeeded',
              last_delivery_at: nowIso,
              last_delivery_error: null,
              updated_at: nowIso,
            })
            .eq('fcm_token', token)
            .then(() => {}, () => {});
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
          await unregisterPushDeviceToken(params.admin, {fcmToken: token});
        } else if (params.admin) {
          await params.admin
            .from('device_push_tokens')
            .update({
              last_delivery_status: 'failed',
              last_delivery_at: nowIso,
              last_delivery_error: errMsg,
              updated_at: nowIso,
            })
            .eq('fcm_token', token)
            .then(() => {}, () => {});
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
