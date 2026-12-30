import { auth } from '../firebase';
import { apiUrl } from './apiClient';
import { ensureSupabaseClient } from './supabaseClient';
import {
  buildSupabaseOrderItemsPayload,
  buildSupabaseOrderUpsertPayload,
  isHtmlOrProxyInterstitialResponse,
  isValidUuidString,
  mapSupabaseRowToUiOrder,
  sanitizeRiderAssignmentRow,
  toCanonicalOrderStatus,
} from './supabaseOrderMapper';
import type { OrderRecord, PrintJob } from '../types';

export interface SqlClientErrorInfo {
  status?: number;
  message?: string;
  isProxyHtml?: boolean;
  isTransient?: boolean;
  needsFirestoreFallback?: boolean;
}

const SQL_FETCH_TIMEOUT_MS = 6500;
const SQL_AUTH_READY_TIMEOUT_MS = 2500;
const DIRECT_SB_TIMEOUT_MS = 4500;

async function raceWithTimeout<T>(promise: PromiseLike<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      Promise.resolve(promise),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function getBearerHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  let user = auth.currentUser;
  if (!user) {
    await raceWithTimeout(auth.authStateReady(), SQL_AUTH_READY_TIMEOUT_MS, 'Auth ready').catch(() => {});
    user = auth.currentUser;
  }
  if (user) {
    try {
      const token = await raceWithTimeout(user.getIdToken(), SQL_AUTH_READY_TIMEOUT_MS, 'ID token');
      if (token) headers.Authorization = `Bearer ${token}`;
    } catch {
      // Caller will receive 401 if token retrieval fails
    }
  }
  return headers;
}

let lastSqlClientError: SqlClientErrorInfo | null = null;

export function getLastSqlClientError(): SqlClientErrorInfo | null {
  return lastSqlClientError;
}

export function isSqlClientTransientError(err: SqlClientErrorInfo | null): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  if (!err) return false;
  if (err.isTransient || err.isProxyHtml || err.needsFirestoreFallback) return true;
  if (err.status === undefined) return true;
  return err.status === 408 || err.status === 429 || err.status >= 502;
}

function shouldAttemptDirectSupabaseFallback(err: SqlClientErrorInfo | null): boolean {
  if (!err) return false;
  if (err.isProxyHtml || err.status === undefined) return true;
  return err.status === 404 || err.status === 408 || err.status >= 500;
}

async function fetchJson<T>(
  path: string,
  init?: RequestInit,
  timeoutMs = SQL_FETCH_TIMEOUT_MS,
): Promise<T | null> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const resolvedUrl = apiUrl(path);
    const isSameOrigin = resolvedUrl.startsWith('/');
    const resp = await fetch(resolvedUrl, {
      ...(isSameOrigin ? { credentials: 'same-origin' as const } : {}),
      ...init,
      signal: init?.signal ?? controller?.signal,
    });
    const contentType = (resp.headers.get('content-type') || '').toLowerCase();
    if (isHtmlOrProxyInterstitialResponse(contentType, resp.url)) {
      lastSqlClientError = {
        status: resp.status,
        message: 'Preview proxy or static host blocked API JSON response (HTML interstitial)',
        isProxyHtml: true,
        isTransient: true,
        needsFirestoreFallback: true,
      };
      return null;
    }
    const parsed = (await resp.json()) as T & { error?: string };
    if (!resp.ok) {
      const transient = resp.status === 408 || resp.status === 429 || resp.status >= 502;
      lastSqlClientError = {
        status: resp.status,
        message: parsed?.error || `HTTP ${resp.status}`,
        isTransient: transient,
      };
      return null;
    }
    lastSqlClientError = null;
    return parsed;
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    lastSqlClientError = {
      status: isAbort ? 408 : undefined,
      message: isAbort
        ? `SQL request timed out after ${timeoutMs}ms`
        : err instanceof Error
          ? err.message
          : 'Network error',
      isTransient: true,
      needsFirestoreFallback: true,
    };
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function findDirectSupabaseOrderRow(cleanId: string): Promise<Record<string, unknown> | null> {
  const sb = await raceWithTimeout(ensureSupabaseClient(), DIRECT_SB_TIMEOUT_MS, 'Supabase init').catch(
    () => null,
  );
  if (!sb || !cleanId) return null;
  const safeOrId = /^[a-zA-Z0-9_.:-]{1,120}$/.test(cleanId) ? cleanId : '';
  if (safeOrId) {
    try {
      const clauses = isValidUuidString(safeOrId)
        ? `id.eq.${safeOrId},external_id.eq.${safeOrId},idempotency_key.eq.${safeOrId}`
        : `external_id.eq.${safeOrId},idempotency_key.eq.${safeOrId}`;
      const { data, error } = await raceWithTimeout(
        sb.from('orders').select('*, order_items(*)').or(clauses).limit(1).maybeSingle(),
        DIRECT_SB_TIMEOUT_MS,
        'Supabase order lookup',
      );
      if (!error && data) return data as unknown as Record<string, unknown>;
      if (!error) return null;
    } catch {
      return null;
    }
  }
  try {
    const { data: byExt, error: extErr } = await raceWithTimeout(
      sb.from('orders').select('*, order_items(*)').eq('external_id', cleanId).maybeSingle(),
      DIRECT_SB_TIMEOUT_MS,
      'Supabase external_id lookup',
    );
    if (!extErr && byExt) return byExt as unknown as Record<string, unknown>;
  } catch {
    return null;
  }
  return null;
}

export async function sqlFetchOrders(options?: {
  orderType?: string;
  limit?: number;
}): Promise<OrderRecord[] | null> {
  const user = auth.currentUser;
  if (!user) return null;
  const params = new URLSearchParams();
  if (options?.orderType) params.set('orderType', options.orderType);
  if (options?.limit) params.set('limit', String(options.limit));
  const qs = params.toString() ? `?${params.toString()}` : '';
  const headers = await getBearerHeaders();
  if (!headers.Authorization) return null;
  const data = await fetchJson<{ ok?: boolean; orders?: OrderRecord[] }>(`/api/sql/orders${qs}`, {
    method: 'GET',
    headers,
  });
  if (data?.ok && Array.isArray(data.orders)) {
    return data.orders;
  }

  // Fallback to Direct Supabase PostgREST (Firebase Third-Party Auth JWT + RLS)
  if (shouldAttemptDirectSupabaseFallback(lastSqlClientError)) {
    const sb = await ensureSupabaseClient();
    if (sb) {
      try {
        const limit = Math.max(1, Math.min(250, Number(options?.limit) || 150));
        let query = sb
          .from('orders')
          .select('*, order_items(*)')
          .eq('is_archived', false)
          .order('created_at', { ascending: false })
          .limit(limit);
        if (options?.orderType && ['dine_in', 'takeaway', 'delivery'].includes(options.orderType)) {
          query = query.eq('order_type', options.orderType);
        }
        const { data: sbRows, error: sbErr } = await query;
        if (!sbErr && Array.isArray(sbRows)) {
          lastSqlClientError = null;
          return sbRows.map(
            (r) => mapSupabaseRowToUiOrder(r as unknown as Record<string, unknown>) as unknown as OrderRecord,
          );
        }
        if (sbErr) {
          lastSqlClientError = {
            status: lastSqlClientError?.status,
            message: sbErr.message || 'Direct Supabase sync requires cloud backup fallback',
            isProxyHtml: lastSqlClientError?.isProxyHtml,
            isTransient: true,
            needsFirestoreFallback: true,
          };
        }
      } catch (err) {
        lastSqlClientError = {
          status: lastSqlClientError?.status,
          message: err instanceof Error ? err.message : 'Direct Supabase fallback unavailable',
          isProxyHtml: lastSqlClientError?.isProxyHtml,
          isTransient: true,
          needsFirestoreFallback: true,
        };
      }
    }
  }
  return null;
}

export async function sqlGetOrder(orderId: string): Promise<OrderRecord | null> {
  if (!orderId) return null;
  const headers = await getBearerHeaders();
  if (!headers.Authorization) return null;
  const data = await fetchJson<{ ok?: boolean; order?: OrderRecord }>(
    `/api/sql/orders/${encodeURIComponent(orderId)}`,
    { method: 'GET', headers },
  );
  if (data?.ok && data.order) return data.order;

  if (shouldAttemptDirectSupabaseFallback(lastSqlClientError)) {
    const row = await findDirectSupabaseOrderRow(orderId);
    if (row) {
      lastSqlClientError = null;
      return mapSupabaseRowToUiOrder(row) as unknown as OrderRecord;
    }
  }
  return null;
}

export async function sqlMergeCustomerTableItems(payload: {
  orderId: string;
  tableId?: string;
  guestCount?: number;
  notes?: string;
  items: Array<Record<string, unknown>>;
}): Promise<{
  ok: boolean;
  fallbackAllowed?: boolean;
  orderId?: string;
  orderNumber?: string;
  totalPkr?: number;
  items?: OrderRecord['items'];
  error?: string;
}> {
  const headers = await getBearerHeaders();
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 9000) : null;
  try {
    const resolvedUrl = apiUrl('/api/orders/merge-table-items');
    const isSameOrigin = resolvedUrl.startsWith('/');
    const resp = await fetch(resolvedUrl, {
      method: 'POST',
      ...(isSameOrigin ? { credentials: 'same-origin' as const } : {}),
      headers,
      body: JSON.stringify(payload),
      signal: controller?.signal,
    });
    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    if (isHtmlOrProxyInterstitialResponse(ct, resp.url)) {
      return { ok: false, fallbackAllowed: true, error: 'Merge endpoint unavailable.' };
    }
    const json = (await resp.json()) as {
      ok?: boolean;
      fallbackAllowed?: boolean;
      orderId?: string;
      orderNumber?: string;
      totalPkr?: number;
      items?: OrderRecord['items'];
      error?: string;
    };
    return {
      ok: Boolean(resp.ok && json.ok),
      fallbackAllowed: Boolean(json.fallbackAllowed),
      orderId: json.orderId,
      orderNumber: json.orderNumber,
      totalPkr: json.totalPkr,
      items: json.items,
      error: json.error,
    };
  } catch (err) {
    return {
      ok: false,
      fallbackAllowed: true,
      error: err instanceof Error ? err.message : 'Network error updating table order.',
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function sqlUpsertOrder(
  orderId: string,
  order: Record<string, unknown>,
): Promise<boolean> {
  const headers = await getBearerHeaders();
  if (!headers.Authorization) return false;
  const data = await fetchJson<{ ok?: boolean }>(`/api/sql/orders/${encodeURIComponent(orderId)}`, {
    method: 'PUT',
    headers,
    body: JSON.stringify(order),
  });
  if (data?.ok) return true;

  if (shouldAttemptDirectSupabaseFallback(lastSqlClientError)) {
    const sb = await ensureSupabaseClient();
    if (sb) {
      try {
        const existing = await findDirectSupabaseOrderRow(orderId);
        const { rowPayload, legacyPayload } = buildSupabaseOrderUpsertPayload(orderId, order, existing);
        const executeWrite = (payload: Record<string, unknown>) =>
          existing?.id
            ? sb.from('orders').update(payload).eq('id', existing.id).select('id').single()
            : sb.from('orders').upsert(payload, { onConflict: 'idempotency_key' }).select('id').single();
        let saved = await executeWrite(rowPayload);
        if (saved.error && /23514|42703|PGRST204|order_source|operational_mode|automation_state/i.test(`${saved.error.code || ''} ${saved.error.message || ''}`)) {
          saved = await executeWrite(legacyPayload);
        }
        if (!saved.error && saved.data?.id) {
          const sbOrderId = String(saved.data.id);
          const itemRows = buildSupabaseOrderItemsPayload(sbOrderId, order.items);
          if (itemRows.length > 0 && (!existing || order.syncOrderItems === true)) {
            await sb.from('order_items').insert(itemRows).then(() => {});
          }
          lastSqlClientError = null;
          return true;
        }
        if (saved.error) {
          lastSqlClientError = {
            status: lastSqlClientError?.status,
            message: saved.error.message || 'Supabase direct write requires cloud fallback',
            isProxyHtml: lastSqlClientError?.isProxyHtml,
            isTransient: true,
            needsFirestoreFallback: true,
          };
        }
      } catch {
        // Keep lastSqlClientError marked transient for Firestore fallback + offline queue
      }
    }
  }
  return false;
}

export async function sqlPatchOrder(
  orderId: string,
  patch: Record<string, unknown>,
): Promise<boolean> {
  const headers = await getBearerHeaders();
  if (!headers.Authorization) return false;
  const data = await fetchJson<{ ok?: boolean }>(`/api/sql/orders/${encodeURIComponent(orderId)}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify(patch),
  });
  if (data?.ok) return true;

  if (shouldAttemptDirectSupabaseFallback(lastSqlClientError)) {
    const sb = await ensureSupabaseClient();
    if (sb) {
      try {
        const existing = await findDirectSupabaseOrderRow(orderId);
        if (existing?.id) {
          const { rowPayload, legacyPayload } = buildSupabaseOrderUpsertPayload(orderId, patch, existing);
          if (patch.status) {
            rowPayload.status = toCanonicalOrderStatus(patch.status);
            legacyPayload.status = rowPayload.status;
          }
          let upd = await sb.from('orders').update(rowPayload).eq('id', existing.id);
          if (upd.error && /23514|42703|PGRST204|order_source|operational_mode|automation_state/i.test(`${upd.error.code || ''} ${upd.error.message || ''}`)) {
            upd = await sb.from('orders').update(legacyPayload).eq('id', existing.id);
          }
          if (!upd.error) {
            lastSqlClientError = null;
            return true;
          }
        }
      } catch {
        // fall through to Firestore mirror + offline queue
      }
    }
  }
  return false;
}

export async function sqlDeleteOrder(orderId: string): Promise<boolean> {
  const headers = await getBearerHeaders();
  if (!headers.Authorization) return false;
  const data = await fetchJson<{ ok?: boolean }>(`/api/sql/orders/${encodeURIComponent(orderId)}`, {
    method: 'DELETE',
    headers,
  });
  if (data?.ok) return true;

  if (shouldAttemptDirectSupabaseFallback(lastSqlClientError)) {
    const sb = await ensureSupabaseClient();
    if (sb) {
      try {
        const existing = await findDirectSupabaseOrderRow(orderId);
        if (!existing?.id) {
          lastSqlClientError = null;
          return true;
        }
        const { error } = await sb.from('orders').delete().eq('id', existing.id);
        if (!error) {
          lastSqlClientError = null;
          return true;
        }
      } catch {
        // fall through
      }
    }
  }
  return false;
}

export async function sqlAddOrderEvent(
  orderId: string,
  eventId: string,
  eventData: Record<string, unknown>,
): Promise<boolean> {
  const headers = await getBearerHeaders();
  if (!headers.Authorization) return false;
  const data = await fetchJson<{ ok?: boolean }>(
    `/api/sql/orders/${encodeURIComponent(orderId)}/events`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...eventData, id: eventId }),
    },
  );
  if (data?.ok) return true;

  if (shouldAttemptDirectSupabaseFallback(lastSqlClientError)) {
    const sb = await ensureSupabaseClient();
    if (sb) {
      try {
        const orderRow = orderId ? await findDirectSupabaseOrderRow(orderId) : null;
        if (orderRow?.id) {
          const { error } = await sb.from('order_status_history').insert({
            order_id: orderRow.id,
            previous_status: orderRow.status ? String(orderRow.status) : null,
            new_status: String(eventData.eventType || eventData.status || orderRow.status || 'UPDATED'),
            actor_firebase_uid: eventData.actorUid ? String(eventData.actorUid).slice(0, 120) : null,
            actor_role: eventData.actorRole ? String(eventData.actorRole).slice(0, 40) : 'staff',
            actor_name: eventData.actorName ? String(eventData.actorName).slice(0, 120) : null,
            reason: eventData.note ? String(eventData.note).slice(0, 240) : null,
            metadata: eventData,
          });
          if (!error) {
            lastSqlClientError = null;
            return true;
          }
        }
      } catch {
        // fall through
      }
    }
  }
  return false;
}

export async function sqlFetchPublicOrderTracking(
  orderId: string,
): Promise<Record<string, unknown> | null> {
  if (!orderId) return null;
  const data = await fetchJson<{ ok?: boolean; tracking?: Record<string, unknown> }>(
    `/api/sql/orders/${encodeURIComponent(orderId)}/tracking`,
    { method: 'GET' },
  );
  if (data?.ok && data.tracking) return data.tracking;

  if (shouldAttemptDirectSupabaseFallback(lastSqlClientError)) {
    const row = await findDirectSupabaseOrderRow(orderId);
    if (row) {
      lastSqlClientError = null;
      return mapSupabaseRowToUiOrder(row);
    }
  }
  return null;
}

export async function sqlFetchRiderAssignments(
  riderId?: string,
): Promise<Record<string, unknown>[] | null> {
  const headers = await getBearerHeaders();
  if (!headers.Authorization) return null;
  const qs = riderId ? `?riderId=${encodeURIComponent(riderId)}` : '';
  const data = await fetchJson<{ ok?: boolean; assignments?: Record<string, unknown>[] }>(
    `/api/sql/rider-assignments${qs}`,
    { method: 'GET', headers },
  );
  if (data?.ok && Array.isArray(data.assignments)) return data.assignments;

  if (shouldAttemptDirectSupabaseFallback(lastSqlClientError)) {
    const sb = await ensureSupabaseClient();
    if (sb) {
      try {
        let query = sb
          .from('rider_assignments')
          .select('*')
          .order('assigned_at', { ascending: false })
          .limit(100);
        if (riderId && riderId.trim()) {
          query = query.eq('rider_firebase_uid', riderId.trim());
        }
        const { data: sbRows, error } = await query;
        if (!error && Array.isArray(sbRows)) {
          lastSqlClientError = null;
          return sbRows.map((r) => sanitizeRiderAssignmentRow(r as Record<string, unknown>));
        }
      } catch {
        // fall through to Firestore fallback
      }
    }
  }
  return null;
}

function normalizeRiderAssignmentStatusForDb(raw: unknown): string {
  const val = String(raw || 'assigned').trim().toLowerCase();
  if (['assigned', 'accepted', 'picked_up', 'delivered', 'failed', 'declined', 'cancelled'].includes(val)) {
    return val;
  }
  if (val === 'delivery_failed') return 'failed';
  if (val === 'arrived_restaurant') return 'accepted';
  if (val === 'arrived_customer' || val === 'on_way' || val === 'out_for_delivery') return 'picked_up';
  return 'assigned';
}

function inferOrderIdFromAssignment(assignmentId: string, payload: Record<string, unknown>): string {
  const direct = String(payload.orderId || payload.order_id || '').trim();
  if (direct) return direct;
  const cleanAssign = String(assignmentId || '').trim();
  if (cleanAssign.startsWith('assign_')) return cleanAssign.slice(7);
  return '';
}

async function directUpsertOrPatchRiderAssignment(
  assignmentId: string,
  payload: Record<string, unknown>,
  orderPatch?: Record<string, unknown>,
): Promise<boolean> {
  const sb = await ensureSupabaseClient();
  if (!sb) return false;
  try {
    const rawOrderId = inferOrderIdFromAssignment(assignmentId, payload);
    const orderRow = rawOrderId ? await findDirectSupabaseOrderRow(rawOrderId) : null;
    const riderUid = String(payload.riderId || payload.riderFirebaseUid || payload.rider_firebase_uid || '').trim();
    let assignOk = false;

    if (orderRow?.id && riderUid) {
      const writeRow: Record<string, unknown> = {
        order_id: orderRow.id,
        order_number: String(payload.orderNumber || orderRow.order_number || '').slice(0, 60),
        rider_firebase_uid: riderUid,
        rider_name: payload.riderName ? String(payload.riderName).slice(0, 120) : '',
        rider_phone: payload.riderPhone ? String(payload.riderPhone).slice(0, 40) : '',
        customer_name: payload.customerName
          ? String(payload.customerName).slice(0, 120)
          : String(orderRow.customer_name || ''),
        customer_phone: payload.customerPhone
          ? String(payload.customerPhone).slice(0, 40)
          : String(orderRow.customer_phone || ''),
        delivery_address: payload.deliveryAddress
          ? String(payload.deliveryAddress).slice(0, 300)
          : String(orderRow.delivery_address || ''),
        status: normalizeRiderAssignmentStatusForDb(payload.status),
        updated_at: new Date().toISOString(),
      };
      const instructions = payload.deliveryInstructions
        ? String(payload.deliveryInstructions).slice(0, 240)
        : orderRow.delivery_instructions
          ? String(orderRow.delivery_instructions).slice(0, 240)
          : '';
      if (instructions) writeRow.delivery_instructions = instructions;
      if (payload.failureReason) writeRow.failure_reason = String(payload.failureReason).slice(0, 240);
      if (payload.declineReason) writeRow.decline_reason = String(payload.declineReason).slice(0, 240);
      if (payload.acceptedAt) writeRow.accepted_at = String(payload.acceptedAt);
      if (payload.pickedUpAt) writeRow.picked_up_at = String(payload.pickedUpAt);
      if (payload.deliveredAt) writeRow.delivered_at = String(payload.deliveredAt);

      const findExisting = async (byOrderOnly = false): Promise<string | null> => {
        let q = sb.from('rider_assignments').select('id').eq('order_id', String(orderRow.id));
        if (!byOrderOnly) q = q.eq('rider_firebase_uid', riderUid);
        const { data: rows } = await q.limit(1);
        const first = Array.isArray(rows) ? (rows[0] as { id?: string } | undefined) : undefined;
        return first?.id ? String(first.id) : null;
      };

      const attemptWrite = async (mode: 'insert' | 'update', matchId?: string) => {
        const working = { ...writeRow };
        for (let i = 0; i < 8; i += 1) {
          const res =
            mode === 'update' && matchId
              ? await sb.from('rider_assignments').update(working).eq('id', matchId)
              : await sb.from('rider_assignments').insert(working);
          if (!res.error) return null;
          const errText = `${res.error.code || ''} ${res.error.message || ''} ${res.error.details || ''}`;
          const colMatch =
            errText.match(/Could not find the '([a-zA-Z0-9_]+)' column/i) ||
            errText.match(/column "([a-zA-Z0-9_]+)" of relation/i) ||
            errText.match(/column [a-zA-Z0-9_]+\.([a-zA-Z0-9_]+) does not exist/i);
          if (colMatch?.[1] && colMatch[1] in working && colMatch[1] !== 'order_id' && colMatch[1] !== 'rider_firebase_uid' && colMatch[1] !== 'status') {
            delete working[colMatch[1]];
            continue;
          }
          if (String(res.error.code || '') === '23502' && /null value in column "total_pkr"/i.test(errText) && working.total_pkr === undefined) {
            working.total_pkr = 0;
            continue;
          }
          if (String(res.error.code || '') === '23502' && /null value in column "rider_id"/i.test(errText) && working.rider_id === undefined) {
            let resolvedRiderId: string | null = null;
            if (isValidUuidString(riderUid)) {
              resolvedRiderId = riderUid;
            } else {
              const { data: rByUid } = await sb.from('riders').select('id').eq('firebase_uid', riderUid).limit(1).maybeSingle();
              if (rByUid?.id) resolvedRiderId = String(rByUid.id);
              const riderEmail = payload.riderEmail ? String(payload.riderEmail).trim().toLowerCase() : '';
              if (!resolvedRiderId && riderEmail) {
                const { data: rByEmail } = await sb.from('riders').select('id').eq('email', riderEmail).limit(1).maybeSingle();
                if (rByEmail?.id) resolvedRiderId = String(rByEmail.id);
              }
              const riderPhone = payload.riderPhone ? String(payload.riderPhone).trim() : '';
              if (!resolvedRiderId && riderPhone) {
                const { data: rByPhone } = await sb.from('riders').select('id').eq('phone', riderPhone).limit(1).maybeSingle();
                if (rByPhone?.id) resolvedRiderId = String(rByPhone.id);
              }
              if (!resolvedRiderId) {
                const { data: pByUid } = await sb.from('profiles').select('id').eq('firebase_uid', riderUid).limit(1).maybeSingle();
                if (pByUid?.id) resolvedRiderId = String(pByUid.id);
              }
            }
            if (resolvedRiderId) {
              working.rider_id = resolvedRiderId;
              continue;
            }
          }
          return res.error;
        }
        return null;
      };

      let existingId = await findExisting(false);
      if (!existingId && isValidUuidString(assignmentId)) existingId = assignmentId;
      if (existingId) {
        const err = await attemptWrite('update', existingId);
        if (!err) assignOk = true;
      } else {
        const err = await attemptWrite('insert');
        if (!err) {
          assignOk = true;
        } else if (String(err.code || '') === '23505') {
          const conflictId = (await findExisting(false)) || (await findExisting(true));
          if (conflictId) {
            const updErr = await attemptWrite('update', conflictId);
            if (!updErr) assignOk = true;
          }
        }
      }
    } else if (isValidUuidString(assignmentId) || orderRow?.id) {
      const patchFields: Record<string, unknown> = {
        ...(payload.status !== undefined ? { status: normalizeRiderAssignmentStatusForDb(payload.status) } : {}),
        ...(payload.failureReason !== undefined
          ? { failure_reason: payload.failureReason ? String(payload.failureReason).slice(0, 240) : null }
          : {}),
        ...(payload.declineReason !== undefined
          ? { decline_reason: payload.declineReason ? String(payload.declineReason).slice(0, 240) : null }
          : {}),
        ...(payload.acceptedAt ? { accepted_at: String(payload.acceptedAt) } : {}),
        ...(payload.pickedUpAt ? { picked_up_at: String(payload.pickedUpAt) } : {}),
        ...(payload.deliveredAt ? { delivered_at: String(payload.deliveredAt) } : {}),
      };
      if (Object.keys(patchFields).length > 0) {
        const q = isValidUuidString(assignmentId)
          ? sb.from('rider_assignments').update(patchFields).eq('id', assignmentId)
          : sb.from('rider_assignments').update(patchFields).eq('order_id', String(orderRow!.id));
        const { error } = await q;
        if (!error) assignOk = true;
      } else {
        assignOk = true;
      }
    }

    let orderOk = !orderPatch;
    if (orderPatch && rawOrderId) {
      if (orderRow?.id) {
        const { rowPayload, legacyPayload } = buildSupabaseOrderUpsertPayload(rawOrderId, orderPatch, orderRow);
        if (orderPatch.status) {
          rowPayload.status = toCanonicalOrderStatus(orderPatch.status);
          legacyPayload.status = rowPayload.status;
        }
        let upd = await sb.from('orders').update(rowPayload).eq('id', orderRow.id);
        if (upd.error && /23514|42703|PGRST204|order_source|operational_mode|automation_state/i.test(`${upd.error.code || ''} ${upd.error.message || ''}`)) {
          upd = await sb.from('orders').update(legacyPayload).eq('id', orderRow.id);
        }
        orderOk = !upd.error;
      }
    }

    if (assignOk && orderOk) {
      lastSqlClientError = null;
      return true;
    }
    if (orderPatch && orderOk && !orderRow?.id) {
      return false;
    }
    return assignOk && orderOk;
  } catch {
    return false;
  }
}

export async function sqlUpsertRiderAssignment(
  assignmentId: string,
  payload: Record<string, unknown>,
): Promise<boolean> {
  const headers = await getBearerHeaders();
  if (!headers.Authorization) return false;
  const data = await fetchJson<{ ok?: boolean }>(
    `/api/sql/rider-assignments/${encodeURIComponent(assignmentId)}`,
    {
      method: 'PUT',
      headers,
      body: JSON.stringify(payload),
    },
  );
  if (data?.ok) return true;

  if (shouldAttemptDirectSupabaseFallback(lastSqlClientError)) {
    const directOk = await directUpsertOrPatchRiderAssignment(assignmentId, payload);
    if (directOk) return true;
  }
  return false;
}

export async function sqlPatchRiderAssignment(
  assignmentId: string,
  payload: Record<string, unknown>,
  orderPatch?: Record<string, unknown>,
): Promise<boolean> {
  const headers = await getBearerHeaders();
  if (!headers.Authorization) return false;
  const data = await fetchJson<{ ok?: boolean }>(
    `/api/sql/rider-assignments/${encodeURIComponent(assignmentId)}`,
    {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ ...payload, ...(orderPatch ? { orderPatch } : {}) }),
    },
  );
  if (data?.ok) return true;

  if (shouldAttemptDirectSupabaseFallback(lastSqlClientError)) {
    const directOk = await directUpsertOrPatchRiderAssignment(assignmentId, payload, orderPatch);
    if (directOk) return true;
  }
  return false;
}

export async function sqlFetchPrintJobs(limit = 60): Promise<PrintJob[] | null> {
  const headers = await getBearerHeaders();
  if (!headers.Authorization) return null;
  const data = await fetchJson<{ ok?: boolean; printJobs?: PrintJob[] }>(
    `/api/sql/print-jobs?limit=${limit}`,
    { method: 'GET', headers },
  );
  if (data?.ok && Array.isArray(data.printJobs)) return data.printJobs;

  if (shouldAttemptDirectSupabaseFallback(lastSqlClientError)) {
    const sb = await ensureSupabaseClient();
    if (sb) {
      try {
        const { data: rows, error } = await sb
          .from('print_jobs')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(Math.max(1, Math.min(200, Number(limit) || 60)));
        if (!error && Array.isArray(rows)) {
          lastSqlClientError = null;
          return rows.map((row) => ({
            ...(row.payload && typeof row.payload === 'object'
              ? (row.payload as Record<string, unknown>)
              : {}),
            id: String(row.idempotency_key || row.id || ''),
            orderId: String(row.order_id || (row.payload as Record<string, unknown>)?.orderId || ''),
            orderNumber: String(row.order_number || ''),
            jobType: String(row.job_type || 'kitchen_ticket'),
            status: String(row.status || 'printed'),
            createdAt: String(row.created_at || ''),
          })) as unknown as PrintJob[];
        }
      } catch {
        // fall through
      }
    }
  }
  return null;
}

export async function sqlUpsertPrintJob(
  jobId: string,
  payload: Record<string, unknown>,
): Promise<boolean> {
  const headers = await getBearerHeaders();
  if (!headers.Authorization) return false;
  const data = await fetchJson<{ ok?: boolean }>(
    `/api/sql/print-jobs/${encodeURIComponent(jobId)}`,
    {
      method: 'PUT',
      headers,
      body: JSON.stringify(payload),
    },
  );
  if (data?.ok) return true;

  if (shouldAttemptDirectSupabaseFallback(lastSqlClientError)) {
    const sb = await ensureSupabaseClient();
    if (sb) {
      try {
        const rawType = String(payload.jobType || payload.type || 'kitchen_ticket').trim().toLowerCase();
        const jobType = [
          'kitchen_ticket',
          'kitchen_addon',
          'customer_bill',
          'customer_receipt',
          'duplicate_receipt',
          'table_bill',
          'takeaway_receipt',
          'delivery_receipt',
          'counter_pos_receipt',
          'waiter_table_order',
          'rider_delivery_slip',
          'kitchen_addon_ticket',
        ].includes(rawType)
          ? rawType
          : rawType.includes('bill') || rawType.includes('customer')
            ? 'customer_bill'
            : 'kitchen_ticket';
        const rawOrderId = String(payload.orderId || '').trim();
        const orderRow = rawOrderId ? await findDirectSupabaseOrderRow(rawOrderId) : null;
        const { error } = await sb
          .from('print_jobs')
          .upsert(
            {
              idempotency_key: String(jobId || `pj_${Date.now()}`).slice(0, 120),
              order_id: orderRow?.id ?? null,
              order_number: payload.orderNumber ? String(payload.orderNumber).slice(0, 40) : (orderRow?.order_number ?? null),
              job_type: jobType,
              printer_channel: 'rawbt',
              printer_target: String(payload.printerTarget || (jobType.includes('kitchen') ? 'kitchen' : 'counter')).slice(0, 40),
              paper_width: String(payload.paperWidth || '80mm').slice(0, 16),
              payload_text: String(payload.receiptText || payload.payloadText || ''),
              status: ['queued', 'printing', 'printed', 'failed'].includes(String(payload.status || ''))
                ? String(payload.status)
                : String(payload.status || '') === 'sent_to_rawbt'
                  ? 'printing'
                  : 'queued',
              requested_by_uid: payload.actorUid ? String(payload.actorUid).slice(0, 120) : null,
              requested_by_name: payload.actorName ? String(payload.actorName).slice(0, 120) : null,
              payload,
              printed_at: String(payload.status || '') === 'printed' ? new Date().toISOString() : null,
            },
            { onConflict: 'idempotency_key' },
          );
        if (!error) {
          lastSqlClientError = null;
          return true;
        }
      } catch {
        // fall through
      }
    }
  }
  return false;
}

export interface ClientBillClaimResult {
  claimed: boolean;
  duplicateBlocked: boolean;
  offlineFallback?: boolean;
  idempotencyKey: string;
  orderRevision: number;
  message?: string;
}

export async function sqlClaimBillPrintJob(params: {
  orderId: string;
  orderNumber?: string;
  orderRevision: number;
  isTableBill?: boolean;
  printerChannel?: string;
  allowReprint?: boolean;
}): Promise<ClientBillClaimResult> {
  const rev = Math.max(1, Math.floor(Number(params.orderRevision) || 1));
  const fallbackKey = `${String(params.orderId || '').trim()}:bill:r${rev}`;
  const headers = await getBearerHeaders();
  if (!headers.Authorization) {
    return {
      claimed: true,
      duplicateBlocked: false,
      offlineFallback: true,
      idempotencyKey: fallbackKey,
      orderRevision: rev,
    };
  }
  const resp = await fetchJson<{
    ok?: boolean;
    claimed?: boolean;
    duplicateBlocked?: boolean;
    idempotencyKey?: string;
    orderRevision?: number;
    message?: string;
  }>('/api/sql/print-jobs/claim-bill', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      orderId: params.orderId,
      orderNumber: params.orderNumber,
      orderRevision: rev,
      isTableBill: Boolean(params.isTableBill),
      printerChannel: params.printerChannel || 'rawbt',
      allowReprint: Boolean(params.allowReprint),
    }),
  });
  if (resp && typeof resp.claimed === 'boolean') {
    return {
      claimed: resp.claimed,
      duplicateBlocked: Boolean(resp.duplicateBlocked),
      idempotencyKey: resp.idempotencyKey || fallbackKey,
      orderRevision: resp.orderRevision || rev,
      message: resp.message,
    };
  }
  // If backend is unreachable / offline (503 / network / static host), allow local print guard to proceed
  return {
    claimed: true,
    duplicateBlocked: false,
    offlineFallback: true,
    idempotencyKey: fallbackKey,
    orderRevision: rev,
  };
}

export async function sqlFinalizeBillPrintJob(params: {
  idempotencyKey: string;
  orderId: string;
  orderRevision: number;
  outcome: 'printed' | 'failed';
  printerChannel?: string;
  errorMessage?: string;
  clientJobId?: string;
}): Promise<boolean> {
  const headers = await getBearerHeaders();
  if (!headers.Authorization) return false;
  const resp = await fetchJson<{ ok?: boolean }>('/api/sql/print-jobs/finalize-bill', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  return Boolean(resp?.ok);
}

