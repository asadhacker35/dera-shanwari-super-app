import { Router, type Response } from 'express';
import { requireAuth, type AuthRequest } from '../src/middleware/auth.ts';
import {
  getSupabaseAdmin,
  isSupabaseAdminConfigured,
  isValidCanonicalTransition,
  mapSupabaseOrderToUiRecord,
  resolveSupabaseStaffAccess,
  sanitizeRiderAssignmentRecord,
  toCanonicalOrderStatus,
} from './supabaseAdmin.ts';

export const supabaseOrdersRouter = Router();

supabaseOrdersRouter.get('/health', (_req, res: Response) => {
  res.json({
    ok: true,
    supabaseProject: 'Derashanwariseeray',
    branch: 'main',
    configured: isSupabaseAdminConfigured(),
    firebaseProjectId: process.env.FIREBASE_PROJECT_ID || 'gen-lang-client-0720723059',
    fcmServiceAccountConfigured: Boolean((process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim()),
  });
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
    const orderId = String(req.params.id || '').trim();
    const targetStatus = toCanonicalOrderStatus(req.body?.status);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 240) : null;

    const { data: existing, error: fetchErr } = await sb
      .from('orders')
      .select('id, status')
      .or(`id.eq.${orderId},external_id.eq.${orderId}`)
      .maybeSingle();
    if (fetchErr || !existing) {
      res.status(404).json({ ok: false, error: 'Order not found.' });
      return;
    }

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
    const tableId = String(req.params.tableId || '').trim();
    const orderId = String(req.body?.orderId || '').trim();
    const amountPkr = Math.max(0, Number(req.body?.amountPkr) || 0);
    const paymentMethod = String(req.body?.paymentMethod || 'Cash').trim().slice(0, 40);
    const idempotencyKey = String(req.body?.idempotencyKey || `settle_${orderId}_${tableId}`).trim();
    const actorRole = access.isSuperAdmin ? 'super_admin' : access.roles[0] || 'counter';

    const { data, error } = await sb.rpc('settle_table_bill_atomic', {
      p_order_id: orderId,
      p_table_id: tableId || null,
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
    const { error } = await sb
      .from('restaurant_tables')
      .update({ status: 'available', active_order_id: null, guest_count: 0, occupied_since: null })
      .eq('id', tableId);
    if (error) throw error;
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
      .eq('status', 'captured')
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

// Staff permissions management (Super Admin ONLY)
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
    res.json({ ok: true, permissions: data });
  } catch (err) {
    console.error('Supabase staff permissions update failed:', err);
    res.status(500).json({ ok: false, error: 'Unable to update staff permissions.' });
  }
});
