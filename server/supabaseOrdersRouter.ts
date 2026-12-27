import { Router, type Response } from 'express';
import { requireAuth, type AuthRequest } from '../src/middleware/auth.ts';
import {
  ensureSupabaseProfile,
  getSupabaseAdmin,
  isSupabaseAdminConfigured,
  isValidCanonicalTransition,
  isValidUuid,
  mapSupabaseOrderToUiRecord,
  resolveSupabaseStaffAccess,
  sanitizeRiderAssignmentRecord,
  toCanonicalOrderStatus,
  verifySupabaseLiveSchema,
} from './supabaseAdmin.ts';

export const supabaseOrdersRouter = Router();

const ALLOWED_ORDER_TYPES = new Set(['dine_in', 'takeaway', 'delivery']);
const ALLOWED_ORDER_SOURCES = new Set([
  'customer_web',
  'counter_pos',
  'waiter_app',
  'whatsapp',
  'admin',
  'qr_dine_in',
  'CUSTOMER_WEBSITE',
  'CUSTOMER_AI_CHATBOT',
  'ONLINE_TAKEAWAY',
  'WALK_IN',
  'DINE_IN',
  'WAITER_ORDER',
  'WHATSAPP_ORDER',
]);
const ALLOWED_STAFF_ROLES = new Set([
  'super_admin',
  'admin',
  'manager',
  'counter',
  'cashier',
  'waiter',
  'kitchen',
  'rider',
  'accountant',
]);
const ALLOWED_PORTALS = new Set(['customer', 'counter', 'waiter', 'rider', 'admin']);
const ALLOWED_PRINT_JOB_TYPES = new Set([
  'kitchen_ticket',
  'kitchen_addon',
  'customer_bill',
  'table_bill',
  'takeaway_receipt',
  'delivery_receipt',
]);
const ALLOWED_PRINTER_CHANNELS = new Set([
  'rawbt',
  'bluetooth',
  'wifi_tcp',
  'browser_print',
  'usb_serial',
]);

async function lookupOrderByIdOrExternalId(
  sb: NonNullable<ReturnType<typeof getSupabaseAdmin>>,
  rawOrderId: string,
  columns = 'id, status, order_type, subtotal_pkr, discount_pkr, tax_pkr, delivery_fee_pkr, extra_charges_pkr, total_pkr, order_revision',
): Promise<Record<string, unknown> | null> {
  const cleanId = rawOrderId.trim();
  if (!cleanId || cleanId.length > 120) return null;

  if (isValidUuid(cleanId)) {
    const { data, error } = await sb.from('orders').select(columns).eq('id', cleanId).maybeSingle();
    if (!error && data) return data as unknown as Record<string, unknown>;
  }

  const { data, error } = await sb.from('orders').select(columns).eq('external_id', cleanId).maybeSingle();
  if (error || !data) return null;
  return data as unknown as Record<string, unknown>;
}

supabaseOrdersRouter.get('/health', async (req, res: Response) => {
  const verify = String(req.query.verify || '') === '1';
  let schemaCheck: Awaited<ReturnType<typeof verifySupabaseLiveSchema>> | null = null;
  let schemaError: string | null = null;
  if (verify) {
    try {
      schemaCheck = await verifySupabaseLiveSchema();
    } catch (err) {
      schemaError = err instanceof Error ? err.message : 'Schema verification failed';
    }
  }
  res.json({
    ok: true,
    supabaseProject: 'Derashanwariseeray',
    branch: 'main',
    configured: isSupabaseAdminConfigured(),
    firebaseProjectId: process.env.FIREBASE_PROJECT_ID || 'gen-lang-client-0720723059',
    fcmServiceAccountConfigured: Boolean((process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim()),
    ...(schemaCheck ? { schema: schemaCheck } : {}),
    ...(schemaError ? { schemaError } : {}),
  });
});

// Sync authenticated Firebase user's own profile (NEVER trusts client-supplied firebase_uid)
supabaseOrdersRouter.post('/profiles/sync', requireAuth, async (req: AuthRequest, res: Response) => {
  const sb = getSupabaseAdmin();
  if (!sb) {
    res.status(503).json({ ok: false, configured: false, error: 'Supabase credentials are not configured yet.' });
    return;
  }
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    await ensureSupabaseProfile(sb, {
      firebaseUid: req.user!.uid,
      email: req.user?.email || null,
      displayName:
        typeof body.displayName === 'string' && body.displayName.trim()
          ? body.displayName.trim()
          : req.user?.name || null,
      phone: typeof body.phone === 'string' ? body.phone.trim() : null,
      avatarUrl:
        typeof body.avatarUrl === 'string' && body.avatarUrl.trim()
          ? body.avatarUrl.trim()
          : req.user?.picture || null,
    });
    res.json({ ok: true, firebaseUid: req.user!.uid });
  } catch (err) {
    console.error('Supabase profile sync failed:', err);
    res.status(500).json({ ok: false, error: 'Unable to sync user profile.' });
  }
});

// Scoped order listing (strict role isolation)
supabaseOrdersRouter.get('/orders', requireAuth, async (req: AuthRequest, res: Response) => {
  const sb = getSupabaseAdmin();
  if (!sb) {
    res.status(503).json({ ok: false, configured: false, error: 'Supabase credentials are not configured yet.' });
    return;
  }
  try {
    const access = await resolveSupabaseStaffAccess(req.user!.uid, req.user!.email);
    const isAdminOrCounter =
      access.isSuperAdmin ||
      access.roles.some((r) => ['admin', 'manager', 'counter', 'cashier', 'kitchen'].includes(r));
    const isWaiterOnly = !isAdminOrCounter && access.roles.includes('waiter');
    const isRiderOnly = !isAdminOrCounter && !isWaiterOnly && access.roles.includes('rider');

    if (isRiderOnly) {
      res.status(403).json({ ok: false, error: 'Riders must use the sanitized delivery assignments endpoint.' });
      return;
    }

    const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 100));
    let query = sb.from('orders').select('*').order('created_at', { ascending: false }).limit(limit);

    if (isWaiterOnly) {
      query = query.eq('order_type', 'dine_in');
    } else if (!isAdminOrCounter) {
      // Customer: ONLY their own orders
      query = query.eq('customer_firebase_uid', access.uid);
    }

    const { data, error } = await query;
    if (error) throw error;
    res.json({
      ok: true,
      orders: (data || []).map((row) => mapSupabaseOrderToUiRecord(row as Record<string, unknown>)),
    });
  } catch (err) {
    console.error('Supabase orders fetch failed:', err);
    res.status(500).json({ ok: false, error: 'Unable to load orders from Supabase.' });
  }
});

// Idempotent order creation (Customer own order or authorized Staff POS/Waiter order)
supabaseOrdersRouter.post('/orders', requireAuth, async (req: AuthRequest, res: Response) => {
  const sb = getSupabaseAdmin();
  if (!sb) {
    res.status(503).json({ ok: false, configured: false, error: 'Supabase credentials are not configured yet.' });
    return;
  }
  try {
    const access = await resolveSupabaseStaffAccess(req.user!.uid, req.user!.email);
    const isStaff =
      access.isSuperAdmin ||
      access.roles.some((r) => ['admin', 'manager', 'counter', 'cashier', 'waiter'].includes(r));
    const body = (req.body || {}) as Record<string, unknown>;

    const idempotencyKey = String(
      req.headers['x-idempotency-key'] || body.idempotencyKey || body.clientOrderId || '',
    )
      .trim()
      .slice(0, 120);
    if (!idempotencyKey) {
      res.status(400).json({ ok: false, error: 'An idempotencyKey or clientOrderId is required.' });
      return;
    }

    // Duplicate submission protection
    const { data: existing } = await sb
      .from('orders')
      .select('*')
      .eq('idempotency_key', idempotencyKey)
      .maybeSingle();
    if (existing) {
      res.json({
        ok: true,
        duplicate: true,
        order: mapSupabaseOrderToUiRecord(existing as Record<string, unknown>),
      });
      return;
    }

    const orderType = String(body.orderType || 'delivery').trim().toLowerCase();
    if (!ALLOWED_ORDER_TYPES.has(orderType)) {
      res.status(400).json({ ok: false, error: 'Invalid orderType. Must be dine_in, takeaway, or delivery.' });
      return;
    }

    const rawSource = String(body.orderSource || (isStaff ? 'counter_pos' : 'customer_web')).trim();
    const rawSourceLower = rawSource.toLowerCase();
    const orderSource = ALLOWED_ORDER_SOURCES.has(rawSource)
      ? rawSource
      : ALLOWED_ORDER_SOURCES.has(rawSourceLower)
        ? isStaff
          ? rawSourceLower
          : rawSourceLower === 'qr_dine_in'
            ? 'qr_dine_in'
            : 'customer_web'
        : 'customer_web';

    const rawItems = Array.isArray(body.items) ? (body.items as Array<Record<string, unknown>>) : [];
    if (rawItems.length === 0) {
      res.status(400).json({ ok: false, error: 'Order must include at least one item.' });
      return;
    }

    if (!isStaff) {
      res.status(403).json({
        ok: false,
        error: 'Customers must place orders through /api/orders/create for server-side price verification.',
      });
      return;
    }

    const sanitizedItems = rawItems.slice(0, 100).map((item, idx) => {
      const qty = Math.max(1, Math.min(99, Math.floor(Number(item.quantity) || 1)));
      const unitPrice = Math.max(0, Math.round(Number(item.unitPricePkr ?? item.pricePkr ?? 0) || 0));
      const rawItemId = item.menuItemId
        ? String(item.menuItemId).trim().slice(0, 120)
        : item.itemId
          ? String(item.itemId).trim().slice(0, 120)
          : '';
      const lineId = String(item.lineId || `${idempotencyKey}_line_${idx + 1}`).slice(0, 120);
      return {
        line_id: lineId,
        item_external_id: rawItemId || lineId,
        menu_item_id: isValidUuid(rawItemId) ? rawItemId : null,
        name: String(item.name || 'Menu Item').trim().slice(0, 160),
        variant_label: item.variantLabel ? String(item.variantLabel).trim().slice(0, 80) : null,
        modifiers: Array.isArray(item.modifiers) ? item.modifiers : [],
        unit_price_pkr: unitPrice,
        quantity: qty,
        line_total_pkr: Math.round(unitPrice * qty),
        added_by_uid: access.uid,
        notes: item.notes ? String(item.notes).trim().slice(0, 240) : null,
      };
    });

    const subtotalPkr = Number(
      sanitizedItems.reduce((sum, item) => sum + item.line_total_pkr, 0).toFixed(2),
    );
    const discountPkr = isStaff ? Math.max(0, Number(body.discountPkr) || 0) : 0;
    const taxPkr = Math.max(0, Number(body.taxPkr) || 0);
    const deliveryFeePkr = orderType === 'delivery' ? Math.max(0, Number(body.deliveryFeePkr) || 0) : 0;
    const extraChargesPkr = isStaff ? Math.max(0, Number(body.extraChargesPkr) || 0) : 0;
    const totalPkr = Number(
      Math.max(0, subtotalPkr - discountPkr + taxPkr + deliveryFeePkr + extraChargesPkr).toFixed(2),
    );

    const dateKey = new Date().toISOString().slice(0, 10);
    const { data: seqData } = await sb.rpc('next_daily_order_sequence', { p_date_key: dateKey });
    const dailySequence = Math.max(1, Number(seqData) || 1);
    const orderNumber =
      typeof body.orderNumber === 'string' && body.orderNumber.trim()
        ? body.orderNumber.trim().slice(0, 40)
        : `DS-${dateKey.replace(/-/g, '').slice(2)}-${String(dailySequence).padStart(3, '0')}`;

    const resolvedTableId = isValidUuid(body.tableId) ? String(body.tableId).trim() : null;
    const { data: created, error: insertErr } = await sb
      .from('orders')
      .insert({
        external_id:
          typeof body.externalId === 'string' && body.externalId.trim()
            ? body.externalId.trim().slice(0, 120)
            : idempotencyKey,
        idempotency_key: idempotencyKey,
        order_number: orderNumber,
        daily_sequence: dailySequence,
        daily_date_key: dateKey,
        customer_firebase_uid: isStaff
          ? typeof body.customerFirebaseUid === 'string' && body.customerFirebaseUid.trim()
            ? body.customerFirebaseUid.trim()
            : null
          : access.uid,
        customer_name: body.customerName ? String(body.customerName).trim().slice(0, 120) : null,
        customer_phone: body.customerPhone ? String(body.customerPhone).trim().slice(0, 40) : null,
        delivery_address: body.deliveryAddress ? String(body.deliveryAddress).trim().slice(0, 300) : null,
        delivery_address_label: body.deliveryAddressLabel ? String(body.deliveryAddressLabel).trim().slice(0, 80) : null,
        delivery_instructions: body.deliveryInstructions ? String(body.deliveryInstructions).trim().slice(0, 240) : null,
        delivery_lat: typeof body.deliveryLat === 'number' && Number.isFinite(body.deliveryLat) ? body.deliveryLat : null,
        delivery_lng: typeof body.deliveryLng === 'number' && Number.isFinite(body.deliveryLng) ? body.deliveryLng : null,
        location_map_url: body.locationMapUrl ? String(body.locationMapUrl).trim().slice(0, 500) : null,
        order_source: orderSource,
        order_type: orderType,
        status: 'pending',
        table_id: resolvedTableId,
        table_code: body.tableCode ? String(body.tableCode).trim().slice(0, 40) : null,
        table_label: body.tableLabel ? String(body.tableLabel).trim().slice(0, 80) : null,
        guest_count: typeof body.guestCount === 'number' ? Math.max(0, Math.floor(body.guestCount)) : null,
        subtotal_pkr: Math.round(subtotalPkr),
        discount_pkr: Math.round(discountPkr),
        tax_pkr: Math.round(taxPkr),
        delivery_fee_pkr: Math.round(deliveryFeePkr),
        extra_charges_pkr: Math.round(extraChargesPkr),
        total_pkr: Math.round(totalPkr),
        payment_method: String(body.paymentMethod || 'Cash').trim().slice(0, 40),
        notes: body.notes ? String(body.notes).trim().slice(0, 400) : null,
        updated_by_uid: access.uid,
      })
      .select('*')
      .single();

    if (insertErr || !created) throw insertErr || new Error('Order insert failed');

    const { error: itemsErr } = await sb
      .from('order_items')
      .insert(sanitizedItems.map((item) => ({ ...item, order_id: created.id })));
    if (itemsErr) throw itemsErr;

    await sb.from('order_status_history').insert({
      order_id: created.id,
      previous_status: null,
      new_status: 'pending',
      actor_firebase_uid: access.uid,
      actor_role: access.isSuperAdmin ? 'super_admin' : access.roles[0] || 'customer',
      actor_name: req.user?.name || access.email || 'User',
      reason: 'Order created',
    });

    if (orderType === 'dine_in' && resolvedTableId) {
      await sb
        .from('restaurant_tables')
        .update({
          status: 'occupied',
          active_order_id: created.id,
          guest_count: typeof body.guestCount === 'number' ? Math.max(1, Math.floor(body.guestCount)) : 2,
          occupied_since: new Date().toISOString(),
        })
        .eq('id', resolvedTableId);
    }

    res.status(201).json({
      ok: true,
      duplicate: false,
      order: mapSupabaseOrderToUiRecord(created as Record<string, unknown>),
    });
  } catch (err) {
    console.error('Supabase order creation failed:', err);
    res.status(500).json({ ok: false, error: 'Unable to create order in Supabase.' });
  }
});

// Waiter / Counter add items to an existing order (increments revision + recomputes totals)
supabaseOrdersRouter.post('/orders/:id/items', requireAuth, async (req: AuthRequest, res: Response) => {
  const sb = getSupabaseAdmin();
  if (!sb) {
    res.status(503).json({ ok: false, configured: false, error: 'Supabase credentials are not configured yet.' });
    return;
  }
  try {
    const access = await resolveSupabaseStaffAccess(req.user!.uid, req.user!.email);
    const canModifyItems =
      access.isSuperAdmin ||
      access.roles.some((r) => ['admin', 'manager', 'counter', 'cashier', 'waiter'].includes(r));
    if (!canModifyItems) {
      res.status(403).json({ ok: false, error: 'You are not authorized to add items to orders.' });
      return;
    }

    const order = await lookupOrderByIdOrExternalId(sb, String(req.params.id || ''));
    if (!order) {
      res.status(404).json({ ok: false, error: 'Order not found.' });
      return;
    }
    const isWaiterOnly =
      !access.isSuperAdmin &&
      !access.roles.some((r) => ['admin', 'manager', 'counter', 'cashier'].includes(r)) &&
      access.roles.includes('waiter');
    if (isWaiterOnly && String(order.order_type) !== 'dine_in') {
      res.status(403).json({ ok: false, error: 'Waiters can only add items to dine-in orders.' });
      return;
    }

    const rawItems = Array.isArray(req.body?.items) ? (req.body.items as Array<Record<string, unknown>>) : [];
    if (rawItems.length === 0) {
      res.status(400).json({ ok: false, error: 'At least one item is required.' });
      return;
    }

    const batchId =
      typeof req.body?.addOnBatchId === 'string' && req.body.addOnBatchId.trim()
        ? req.body.addOnBatchId.trim().slice(0, 80)
        : `addon_${Date.now()}`;

    const rows = rawItems.slice(0, 50).map((item) => {
      const qty = Math.max(1, Math.min(99, Math.floor(Number(item.quantity) || 1)));
      const unitPrice = Math.max(0, Number(item.unitPricePkr ?? item.pricePkr ?? 0) || 0);
      return {
        order_id: order.id,
        menu_item_id: item.menuItemId ? String(item.menuItemId).slice(0, 120) : null,
        name: String(item.name || 'Add-on Item').trim().slice(0, 160),
        variant_label: item.variantLabel ? String(item.variantLabel).trim().slice(0, 80) : null,
        modifiers: Array.isArray(item.modifiers) ? item.modifiers : [],
        unit_price_pkr: unitPrice,
        quantity: qty,
        line_total_pkr: Number((unitPrice * qty).toFixed(2)),
        add_on_batch_id: batchId,
        added_by_uid: access.uid,
        notes: item.notes ? String(item.notes).trim().slice(0, 240) : null,
      };
    });

    const { error: insertErr } = await sb.from('order_items').insert(rows);
    if (insertErr) throw insertErr;

    const addedSubtotal = rows.reduce((sum, r) => sum + r.line_total_pkr, 0);
    const nextSubtotal = Number((Number(order.subtotal_pkr || 0) + addedSubtotal).toFixed(2));
    const nextTotal = Number(
      Math.max(
        0,
        nextSubtotal -
          Number(order.discount_pkr || 0) +
          Number(order.tax_pkr || 0) +
          Number(order.delivery_fee_pkr || 0) +
          Number(order.extra_charges_pkr || 0),
      ).toFixed(2),
    );
    const nextRevision = Number(order.order_revision || 1) + 1;

    const { data: updatedOrder, error: updErr } = await sb
      .from('orders')
      .update({
        subtotal_pkr: nextSubtotal,
        total_pkr: nextTotal,
        order_revision: nextRevision,
        updated_by_uid: access.uid,
      })
      .eq('id', order.id)
      .select('*')
      .single();
    if (updErr) throw updErr;

    res.json({
      ok: true,
      addOnBatchId: batchId,
      addedCount: rows.length,
      order: mapSupabaseOrderToUiRecord((updatedOrder || {}) as Record<string, unknown>),
    });
  } catch (err) {
    console.error('Supabase order add-items failed:', err);
    res.status(500).json({ ok: false, error: 'Unable to add items to order.' });
  }
});

// Validated order status transition with audit trail
supabaseOrdersRouter.post('/orders/:id/transition', requireAuth, async (req: AuthRequest, res: Response) => {
  const sb = getSupabaseAdmin();
  if (!sb) {
    res.status(503).json({ ok: false, configured: false, error: 'Supabase credentials are not configured yet.' });
    return;
  }
  try {
    const access = await resolveSupabaseStaffAccess(req.user!.uid, req.user!.email);
    const canTransition =
      access.isSuperAdmin ||
      access.roles.some((r) => ['admin', 'manager', 'counter', 'cashier', 'kitchen', 'waiter'].includes(r));
    if (!canTransition) {
      res.status(403).json({ ok: false, error: 'You are not authorized to update order statuses.' });
      return;
    }

    const existing = await lookupOrderByIdOrExternalId(sb, String(req.params.id || ''), 'id, status, order_type');
    if (!existing) {
      res.status(404).json({ ok: false, error: 'Order not found.' });
      return;
    }

    const isWaiterOnly =
      !access.isSuperAdmin &&
      !access.roles.some((r) => ['admin', 'manager', 'counter', 'cashier', 'kitchen'].includes(r)) &&
      access.roles.includes('waiter');
    if (isWaiterOnly && String(existing.order_type) !== 'dine_in') {
      res.status(403).json({ ok: false, error: 'Waiters can only update dine-in orders.' });
      return;
    }

    const targetStatus = toCanonicalOrderStatus(req.body?.status);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 240) : null;
    const currentStatus = toCanonicalOrderStatus(existing.status);
    if (!isValidCanonicalTransition(currentStatus, targetStatus)) {
      res.status(400).json({
        ok: false,
        error: `Invalid order status transition from ${currentStatus} to ${targetStatus}.`,
      });
      return;
    }

    const actorRole = access.isSuperAdmin ? 'super_admin' : access.roles[0] || 'staff';
    const { data: rpcResult, error: rpcErr } = await sb.rpc('transition_order_status', {
      p_order_id: existing.id,
      p_new_status: targetStatus,
      p_actor_uid: access.uid,
      p_actor_role: actorRole,
      p_actor_name: req.user?.name || access.email || 'Staff',
      p_reason: reason,
    });
    if (rpcErr) throw rpcErr;
    res.json({ ok: true, order: mapSupabaseOrderToUiRecord((rpcResult || {}) as Record<string, unknown>) });
  } catch (err) {
    console.error('Supabase transition failed:', err);
    res.status(500).json({ ok: false, error: 'Unable to update order status.' });
  }
});

// Counter / Admin atomic rider assignment (creates rider_assignments + delivery_records)
supabaseOrdersRouter.post('/orders/:id/assign-rider', requireAuth, async (req: AuthRequest, res: Response) => {
  const sb = getSupabaseAdmin();
  if (!sb) {
    res.status(503).json({ ok: false, configured: false, error: 'Supabase credentials are not configured yet.' });
    return;
  }
  try {
    const access = await resolveSupabaseStaffAccess(req.user!.uid, req.user!.email);
    const canAssign =
      access.isSuperAdmin ||
      access.roles.some((r) => ['admin', 'manager', 'counter', 'cashier'].includes(r));
    if (!canAssign) {
      res.status(403).json({ ok: false, error: 'Only Counter, Manager, or Admin can assign riders.' });
      return;
    }

    const existing = await lookupOrderByIdOrExternalId(sb, String(req.params.id || ''), 'id');
    if (!existing) {
      res.status(404).json({ ok: false, error: 'Order not found.' });
      return;
    }

    const riderUid = String(req.body?.riderUid || req.body?.riderFirebaseUid || '').trim();
    const riderName = String(req.body?.riderName || '').trim().slice(0, 120);
    const riderPhone = String(req.body?.riderPhone || '').trim().slice(0, 40);
    if (!riderUid) {
      res.status(400).json({ ok: false, error: 'riderUid is required.' });
      return;
    }

    const actorRole = access.isSuperAdmin ? 'super_admin' : access.roles[0] || 'counter';
    const { data, error } = await sb.rpc('assign_rider_atomic', {
      p_order_id: existing.id,
      p_rider_uid: riderUid,
      p_rider_name: riderName || null,
      p_rider_phone: riderPhone || null,
      p_actor_uid: access.uid,
      p_actor_role: actorRole,
    });
    if (error) throw error;
    res.json({
      ok: true,
      assignment: sanitizeRiderAssignmentRecord((data || {}) as Record<string, unknown>),
    });
  } catch (err) {
    console.error('Supabase rider assign failed:', err);
    res.status(500).json({ ok: false, error: 'Unable to assign rider.' });
  }
});

// Staff table listing
supabaseOrdersRouter.get('/tables', requireAuth, async (req: AuthRequest, res: Response) => {
  const sb = getSupabaseAdmin();
  if (!sb) {
    res.status(503).json({ ok: false, configured: false, error: 'Supabase credentials are not configured yet.' });
    return;
  }
  try {
    const access = await resolveSupabaseStaffAccess(req.user!.uid, req.user!.email);
    const canReadTables =
      access.isSuperAdmin ||
      access.roles.some((r) => ['admin', 'manager', 'counter', 'cashier', 'waiter', 'kitchen'].includes(r));
    if (!canReadTables) {
      res.status(403).json({ ok: false, error: 'Authorized restaurant staff role required.' });
      return;
    }
    const { data, error } = await sb.from('restaurant_tables').select('*').order('table_code', { ascending: true });
    if (error) throw error;
    res.json({ ok: true, tables: data || [] });
  } catch (err) {
    console.error('Supabase tables fetch failed:', err);
    res.status(500).json({ ok: false, error: 'Unable to load restaurant tables.' });
  }
});

// Table settlement (Counter / Admin / Manager ONLY — Waiter strictly rejected)
supabaseOrdersRouter.post('/tables/:tableId/settle', requireAuth, async (req: AuthRequest, res: Response) => {
  const sb = getSupabaseAdmin();
  if (!sb) {
    res.status(503).json({ ok: false, configured: false, error: 'Supabase credentials are not configured yet.' });
    return;
  }
  try {
    const access = await resolveSupabaseStaffAccess(req.user!.uid, req.user!.email);
    if (!access.permissions.canSettleBills && !access.permissions.canFreeTables) {
      res.status(403).json({ ok: false, error: 'Only Counter or Admin staff can settle and free tables.' });
      return;
    }
    const tableIdParam = String(req.params.tableId || '').trim();
    const resolvedTableId = isValidUuid(tableIdParam) ? tableIdParam : null;
    const rawOrderId = String(req.body?.orderId || '').trim();
    const order = await lookupOrderByIdOrExternalId(sb, rawOrderId, 'id');
    if (!order) {
      res.status(404).json({ ok: false, error: 'Order not found for settlement.' });
      return;
    }

    const amountPkr = Math.max(0, Number(req.body?.amountPkr) || 0);
    const paymentMethod = String(req.body?.paymentMethod || 'Cash').trim().slice(0, 40);
    const idempotencyKey = String(req.body?.idempotencyKey || `settle_${order.id}_${tableIdParam}`).trim();
    const actorRole = access.isSuperAdmin ? 'super_admin' : access.roles[0] || 'counter';

    const { data, error } = await sb.rpc('settle_table_bill_atomic', {
      p_order_id: order.id,
      p_table_id: resolvedTableId,
      p_amount_pkr: amountPkr,
      p_payment_method: paymentMethod,
      p_idempotency_key: idempotencyKey,
      p_actor_uid: access.uid,
      p_actor_role: actorRole,
    });
    if (error) throw error;
    res.json({ ok: true, result: data });
  } catch (err) {
    console.error('Supabase table settle failed:', err);
    res.status(500).json({ ok: false, error: 'Unable to settle table bill.' });
  }
});

// Free table (Counter / Admin / Manager ONLY — Waiter strictly rejected)
supabaseOrdersRouter.post('/tables/:tableId/free', requireAuth, async (req: AuthRequest, res: Response) => {
  const sb = getSupabaseAdmin();
  if (!sb) {
    res.status(503).json({ ok: false, configured: false, error: 'Supabase credentials are not configured yet.' });
    return;
  }
  try {
    const access = await resolveSupabaseStaffAccess(req.user!.uid, req.user!.email);
    if (!access.permissions.canFreeTables) {
      res.status(403).json({ ok: false, error: 'Waiters cannot free tables. Ask Counter or Admin.' });
      return;
    }
    const tableId = String(req.params.tableId || '').trim();
    const filterCol = isValidUuid(tableId) ? 'id' : 'table_code';
    const { error } = await sb
      .from('restaurant_tables')
      .update({ status: 'available', active_order_id: null, guest_count: 0, occupied_since: null })
      .eq(filterCol, tableId);
    if (error) throw error;

    await sb.from('activity_logs').insert({
      actor_firebase_uid: access.uid,
      actor_role: access.isSuperAdmin ? 'super_admin' : access.roles[0] || 'counter',
      action: 'TABLE_FREED',
      entity_type: 'restaurant_tables',
      entity_id: tableId,
      details: { filterCol },
    });

    res.json({ ok: true, tableId, status: 'available' });
  } catch (err) {
    console.error('Supabase table free failed:', err);
    res.status(500).json({ ok: false, error: 'Unable to free table.' });
  }
});

// Sanitized rider assignments (NO payment amounts, totals, or revenue ever exposed)
supabaseOrdersRouter.get('/rider-assignments', requireAuth, async (req: AuthRequest, res: Response) => {
  const sb = getSupabaseAdmin();
  if (!sb) {
    res.status(503).json({ ok: false, configured: false, error: 'Supabase credentials are not configured yet.' });
    return;
  }
  try {
    const access = await resolveSupabaseStaffAccess(req.user!.uid, req.user!.email);
    const isAdminOrCounter =
      access.isSuperAdmin ||
      access.roles.some((r) => ['admin', 'manager', 'counter', 'cashier'].includes(r));

    let query = sb
      .from('rider_delivery_assignments')
      .select('*')
      .order('assigned_at', { ascending: false })
      .limit(100);

    if (!isAdminOrCounter) {
      // Rider strictly sees ONLY their own assignments
      query = query.eq('rider_firebase_uid', access.uid);
    } else if (typeof req.query.riderUid === 'string' && req.query.riderUid.trim()) {
      query = query.eq('rider_firebase_uid', req.query.riderUid.trim());
    }

    const { data, error } = await query;
    if (error) throw error;
    res.json({
      ok: true,
      assignments: (data || []).map((row) => sanitizeRiderAssignmentRecord(row as Record<string, unknown>)),
    });
  } catch (err) {
    console.error('Supabase rider assignments fetch failed:', err);
    res.status(500).json({ ok: false, error: 'Unable to load rider assignments.' });
  }
});

// Rider updates own delivery milestone (strict ownership + zero financial exposure)
supabaseOrdersRouter.patch('/rider-assignments/:id/status', requireAuth, async (req: AuthRequest, res: Response) => {
  const sb = getSupabaseAdmin();
  if (!sb) {
    res.status(503).json({ ok: false, configured: false, error: 'Supabase credentials are not configured yet.' });
    return;
  }
  try {
    const assignmentId = String(req.params.id || '').trim();
    if (!isValidUuid(assignmentId)) {
      res.status(400).json({ ok: false, error: 'Valid assignment UUID is required.' });
      return;
    }
    const nextStatus = String(req.body?.status || '').trim().toLowerCase();
    if (!['accepted', 'picked_up', 'delivered', 'failed', 'declined'].includes(nextStatus)) {
      res.status(400).json({ ok: false, error: 'Unsupported rider delivery status.' });
      return;
    }

    const { data, error } = await sb.rpc('record_delivery_milestone', {
      p_assignment_id: assignmentId,
      p_rider_uid: req.user!.uid,
      p_new_status: nextStatus,
      p_latitude: typeof req.body?.latitude === 'number' ? req.body.latitude : null,
      p_longitude: typeof req.body?.longitude === 'number' ? req.body.longitude : null,
      p_note: typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 240) : null,
      p_proof_photo_url:
        typeof req.body?.proofPhotoUrl === 'string' ? req.body.proofPhotoUrl.trim().slice(0, 500) : null,
      p_reason: typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 240) : null,
    });
    if (error) {
      if (String(error.message || '').includes('FORBIDDEN_RIDER_OWNERSHIP')) {
        res.status(403).json({ ok: false, error: 'You can only update your own assigned deliveries.' });
        return;
      }
      throw error;
    }

    res.json({
      ok: true,
      assignment: sanitizeRiderAssignmentRecord((data || {}) as Record<string, unknown>),
    });
  } catch (err) {
    console.error('Supabase rider delivery milestone update failed:', err);
    res.status(500).json({ ok: false, error: 'Unable to update delivery status.' });
  }
});

// Duplicate-safe print jobs
supabaseOrdersRouter.get('/print-jobs', requireAuth, async (req: AuthRequest, res: Response) => {
  const sb = getSupabaseAdmin();
  if (!sb) {
    res.status(503).json({ ok: false, configured: false, error: 'Supabase credentials are not configured yet.' });
    return;
  }
  try {
    const access = await resolveSupabaseStaffAccess(req.user!.uid, req.user!.email);
    const canPrint =
      access.isSuperAdmin ||
      access.roles.some((r) => ['admin', 'manager', 'counter', 'cashier', 'waiter', 'kitchen'].includes(r));
    if (!canPrint) {
      res.status(403).json({ ok: false, error: 'Operational staff role required to view print jobs.' });
      return;
    }
    const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 60));
    const { data, error } = await sb
      .from('print_jobs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) throw error;
    res.json({ ok: true, printJobs: data || [] });
  } catch (err) {
    console.error('Supabase print jobs fetch failed:', err);
    res.status(500).json({ ok: false, error: 'Unable to load print jobs.' });
  }
});

supabaseOrdersRouter.post('/print-jobs', requireAuth, async (req: AuthRequest, res: Response) => {
  const sb = getSupabaseAdmin();
  if (!sb) {
    res.status(503).json({ ok: false, configured: false, error: 'Supabase credentials are not configured yet.' });
    return;
  }
  try {
    const access = await resolveSupabaseStaffAccess(req.user!.uid, req.user!.email);
    const canPrint =
      access.isSuperAdmin ||
      access.roles.some((r) => ['admin', 'manager', 'counter', 'cashier', 'waiter', 'kitchen'].includes(r));
    if (!canPrint) {
      res.status(403).json({ ok: false, error: 'Operational staff role required to queue print jobs.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const idempotencyKey = String(body.idempotencyKey || '').trim().slice(0, 120);
    const jobType = String(body.jobType || 'kitchen_ticket').trim();
    const printerChannel = String(body.printerChannel || 'rawbt').trim();
    if (!idempotencyKey || !ALLOWED_PRINT_JOB_TYPES.has(jobType) || !ALLOWED_PRINTER_CHANNELS.has(printerChannel)) {
      res.status(400).json({ ok: false, error: 'Valid idempotencyKey, jobType, and printerChannel are required.' });
      return;
    }

    const orderId = isValidUuid(body.orderId) ? String(body.orderId).trim() : null;
    const { data, error } = await sb.rpc('record_print_job_idempotent', {
      p_idempotency_key: idempotencyKey,
      p_order_id: orderId,
      p_order_number: body.orderNumber ? String(body.orderNumber).trim().slice(0, 40) : null,
      p_job_type: jobType,
      p_printer_channel: printerChannel,
      p_order_revision: Math.max(1, Number(body.orderRevision) || 1),
      p_add_on_batch_id: body.addOnBatchId ? String(body.addOnBatchId).trim().slice(0, 80) : null,
      p_actor_uid: access.uid,
      p_actor_name: req.user?.name || access.email || 'Staff',
      p_payload: body.payload && typeof body.payload === 'object' ? body.payload : {},
    });
    if (error) throw error;
    res.json({ ok: true, result: data });
  } catch (err) {
    console.error('Supabase print job log failed:', err);
    res.status(500).json({ ok: false, error: 'Unable to record print job.' });
  }
});

// Device token registration (always bound to verified req.user!.uid)
supabaseOrdersRouter.post('/device-tokens', requireAuth, async (req: AuthRequest, res: Response) => {
  const sb = getSupabaseAdmin();
  if (!sb) {
    res.status(503).json({ ok: false, configured: false, error: 'Supabase credentials are not configured yet.' });
    return;
  }
  try {
    const fcmToken = String(req.body?.fcmToken || '').trim();
    const portal = String(req.body?.portal || 'customer').trim().toLowerCase();
    const platform = String(req.body?.platform || 'web').trim().slice(0, 30);
    if (!fcmToken || fcmToken.length > 512 || !ALLOWED_PORTALS.has(portal)) {
      res.status(400).json({ ok: false, error: 'Valid fcmToken and portal are required.' });
      return;
    }
    const { error } = await sb.from('device_tokens').upsert(
      {
        firebase_uid: req.user!.uid,
        portal,
        fcm_token: fcmToken,
        platform,
        is_active: true,
        last_seen_at: new Date().toISOString(),
      },
      { onConflict: 'fcm_token' },
    );
    if (error) throw error;
    res.json({ ok: true });
  } catch (err) {
    console.error('Supabase device token registration failed:', err);
    res.status(500).json({ ok: false, error: 'Unable to register device token.' });
  }
});

// Activity logs (Admin / Manager read-only)
supabaseOrdersRouter.get('/activity-logs', requireAuth, async (req: AuthRequest, res: Response) => {
  const sb = getSupabaseAdmin();
  if (!sb) {
    res.status(503).json({ ok: false, configured: false, error: 'Supabase credentials are not configured yet.' });
    return;
  }
  try {
    const access = await resolveSupabaseStaffAccess(req.user!.uid, req.user!.email);
    if (!access.isSuperAdmin && !access.roles.some((r) => ['admin', 'manager'].includes(r))) {
      res.status(403).json({ ok: false, error: 'Activity logs are restricted to Admin and Manager roles.' });
      return;
    }
    const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 100));
    const { data, error } = await sb
      .from('activity_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) throw error;
    res.json({ ok: true, logs: data || [] });
  } catch (err) {
    console.error('Supabase activity logs fetch failed:', err);
    res.status(500).json({ ok: false, error: 'Unable to load activity logs.' });
  }
});

// Financial reports (Admin / Accountant / financial_reports permission ONLY — Counter, Waiter, Rider blocked)
supabaseOrdersRouter.get('/reports/summary', requireAuth, async (req: AuthRequest, res: Response) => {
  const sb = getSupabaseAdmin();
  if (!sb) {
    res.status(503).json({ ok: false, configured: false, error: 'Supabase credentials are not configured yet.' });
    return;
  }
  try {
    const access = await resolveSupabaseStaffAccess(req.user!.uid, req.user!.email);
    if (!access.permissions.canViewFinancialReports) {
      res.status(403).json({ ok: false, error: 'Financial reports are restricted to Admin and Accountant roles.' });
      return;
    }
    const { data, error } = await sb
      .from('payments')
      .select('amount_pkr, payment_method, status, created_at')
      .in('status', ['captured', 'received'])
      .order('created_at', { ascending: false })
      .limit(500);
    if (error) throw error;
    const rows = data || [];
    const totalRevenuePkr = rows.reduce((sum, r) => sum + Number(r.amount_pkr || 0), 0);
    res.json({
      ok: true,
      summary: {
        paymentCount: rows.length,
        totalRevenuePkr,
      },
    });
  } catch (err) {
    console.error('Supabase reports summary failed:', err);
    res.status(500).json({ ok: false, error: 'Unable to load financial summary.' });
  }
});

// Staff roles management (Super Admin ONLY — auto-ensures profile exists so FK never fails)
supabaseOrdersRouter.put('/staff-roles/:firebaseUid', requireAuth, async (req: AuthRequest, res: Response) => {
  const sb = getSupabaseAdmin();
  if (!sb) {
    res.status(503).json({ ok: false, configured: false, error: 'Supabase credentials are not configured yet.' });
    return;
  }
  try {
    const access = await resolveSupabaseStaffAccess(req.user!.uid, req.user!.email);
    if (!access.isSuperAdmin) {
      res.status(403).json({ ok: false, error: 'Only the Super Admin can manage staff roles.' });
      return;
    }
    const targetUid = String(req.params.firebaseUid || '').trim();
    const role = String(req.body?.role || '').trim().toLowerCase();
    const status = String(req.body?.status || 'approved').trim().toLowerCase();
    if (!targetUid || !ALLOWED_STAFF_ROLES.has(role) || !['pending', 'approved', 'suspended', 'revoked'].includes(status)) {
      res.status(400).json({ ok: false, error: 'Valid target firebaseUid, role, and status are required.' });
      return;
    }

    await ensureSupabaseProfile(sb, {
      firebaseUid: targetUid,
      email: typeof req.body?.email === 'string' ? req.body.email : null,
      displayName: typeof req.body?.displayName === 'string' ? req.body.displayName : null,
    });

    const { data, error } = await sb
      .from('staff_roles')
      .upsert(
        {
          firebase_uid: targetUid,
          role,
          status,
          assigned_by_uid: access.uid,
        },
        { onConflict: 'firebase_uid,role' },
      )
      .select()
      .single();
    if (error) throw error;

    await sb.from('activity_logs').insert({
      actor_firebase_uid: access.uid,
      actor_role: 'super_admin',
      action: 'STAFF_ROLE_UPDATED',
      entity_type: 'staff_roles',
      entity_id: targetUid,
      details: { role, status },
    });

    res.json({ ok: true, staffRole: data });
  } catch (err) {
    console.error('Supabase staff role update failed:', err);
    res.status(500).json({ ok: false, error: 'Unable to update staff role.' });
  }
});

// Staff permissions management (Super Admin ONLY — auto-ensures profile exists so FK never fails)
supabaseOrdersRouter.put('/staff-permissions/:firebaseUid', requireAuth, async (req: AuthRequest, res: Response) => {
  const sb = getSupabaseAdmin();
  if (!sb) {
    res.status(503).json({ ok: false, configured: false, error: 'Supabase credentials are not configured yet.' });
    return;
  }
  try {
    const access = await resolveSupabaseStaffAccess(req.user!.uid, req.user!.email);
    if (!access.isSuperAdmin) {
      res.status(403).json({ ok: false, error: 'Only the Super Admin can change staff permissions.' });
      return;
    }
    const targetUid = String(req.params.firebaseUid || '').trim();
    if (!targetUid) {
      res.status(400).json({ ok: false, error: 'Target Firebase UID is required.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;

    await ensureSupabaseProfile(sb, {
      firebaseUid: targetUid,
      email: typeof body.email === 'string' ? body.email : null,
      displayName: typeof body.displayName === 'string' ? body.displayName : null,
    });

    const { data, error } = await sb
      .from('staff_permissions')
      .upsert(
        {
          firebase_uid: targetUid,
          can_view_financial_reports: Boolean(body.canViewFinancialReports),
          can_manage_orders: Boolean(body.canManageOrders),
          can_update_order_status: Boolean(body.canUpdateOrderStatus),
          can_cancel_orders: Boolean(body.canCancelOrders),
          can_free_tables: Boolean(body.canFreeTables),
          can_settle_bills: Boolean(body.canSettleBills),
          can_assign_riders: Boolean(body.canAssignRiders),
          can_manage_menu: Boolean(body.canManageMenu),
          can_manage_staff: false,
          updated_by_uid: access.uid,
        },
        { onConflict: 'firebase_uid' },
      )
      .select()
      .single();
    if (error) throw error;

    await sb.from('activity_logs').insert({
      actor_firebase_uid: access.uid,
      actor_role: 'super_admin',
      action: 'STAFF_PERMISSIONS_UPDATED',
      entity_type: 'staff_permissions',
      entity_id: targetUid,
      details: {
        canViewFinancialReports: Boolean(body.canViewFinancialReports),
        canFreeTables: Boolean(body.canFreeTables),
        canSettleBills: Boolean(body.canSettleBills),
      },
    });

    res.json({ ok: true, permissions: data });
  } catch (err) {
    console.error('Supabase staff permissions update failed:', err);
    res.status(500).json({ ok: false, error: 'Unable to update staff permissions.' });
  }
});
