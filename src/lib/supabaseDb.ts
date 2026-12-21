import type {
  AttendanceRecord,
  AuthorizedStaffEmail,
  CashSession,
  CustomerRecord,
  DailyOffer,
  DiningTable,
  ExpenseRecord,
  Floor,
  HeldSale,
  InventoryItem,
  KhataTransaction,
  MenuCategory,
  MenuItem,
  NotificationLog,
  OrderEvent,
  OrderLineItem,
  OrderRecord,
  OrderReview,
  OrderStatus,
  PrintJob,
  PublicOrderTracking,
  RestaurantSettings,
  RiderAssignment,
  RiderRecord,
  StaffMember,
  StockMovement,
  SupplierRecord,
  WaiterRecord,
} from '../types';
import {getSupabaseBrowserClient} from './supabaseClient';
import {
  isUuid,
  mapCategoryToSupabaseRow,
  mapCustomerToSupabaseRow,
  mapDailyOfferToSupabaseRow,
  mapExpenseToSupabaseRow,
  mapFloorToSupabaseRow,
  mapInventoryItemToSupabaseRow,
  mapMenuItemToSupabaseRow,
  mapOrderItemToSupabaseRow,
  mapOrderToSupabaseRow,
  mapPrintJobToSupabaseRow,
  mapRiderToSupabaseRow,
  mapSettingsToSupabaseRow,
  mapStaffAccessToSupabaseRow,
  mapSupabaseRowToAttendance,
  mapSupabaseRowToCashSession,
  mapSupabaseRowToCategory,
  mapSupabaseRowToCustomer,
  mapSupabaseRowToDailyOffer,
  mapSupabaseRowToExpense,
  mapSupabaseRowToFloor,
  mapSupabaseRowToHeldSale,
  mapSupabaseRowToInventoryItem,
  mapSupabaseRowToKhataTx,
  mapSupabaseRowToMenuItem,
  mapSupabaseRowToNotification,
  mapSupabaseRowToOrder,
  mapSupabaseRowToPrintJob,
  mapSupabaseRowToPublicTracking,
  mapSupabaseRowToReview,
  mapSupabaseRowToRider,
  mapSupabaseRowToRiderAssignment,
  mapSupabaseRowToSettings,
  mapSupabaseRowToStaffAccess,
  mapSupabaseRowToStaffMember,
  mapSupabaseRowToStockMovement,
  mapSupabaseRowToSupplier,
  mapSupabaseRowToTable,
  mapSupabaseRowToWaiter,
  mapTableToSupabaseRow,
  mapWaiterToSupabaseRow,
} from './firebaseToSupabaseMapper';
import {formatSupabaseFriendlyError} from './supabaseAuth';

function requireClient() {
  const client = getSupabaseBrowserClient();
  if (!client) {
    throw new Error('Supabase client is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.');
  }
  return client;
}

/**
 * Safely quotes a literal value for PostgREST `.or(...)` filter expressions
 * so commas, parentheses, dots, or quotes cannot break query parsing.
 */
export function quotePostgrestFilterValue(value: string): string {
  const cleaned = String(value || '')
    .trim()
    .replace(/[\r\n\0]/g, '');
  const escaped = cleaned.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `"${escaped}"`;
}

function isRlsPermissionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = 'code' in err ? String((err as {code?: unknown}).code || '') : '';
  const message = 'message' in err ? String((err as {message?: unknown}).message || '') : '';
  return code === '42501' || /row-level security|permission denied|insufficient_privilege/i.test(message);
}

function isMissingRelationOrFnError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = 'code' in err ? String((err as {code?: unknown}).code || '') : '';
  const message = 'message' in err ? String((err as {message?: unknown}).message || '') : '';
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    code === 'PGRST202' ||
    code === '42883' ||
    /does not exist|could not find the table|could not find the function/i.test(message)
  );
}

// ============================================================================
// 1. PUBLIC READS (Customer Website, Menu, Offers, Settings, Tracking)
// ============================================================================

export async function fetchSupabaseSettings(): Promise<RestaurantSettings | null> {
  const supabase = requireClient();
  const {data, error} = await supabase
    .from('restaurant_settings')
    .select('*')
    .eq('id', 'main')
    .maybeSingle();
  if (error) throw new Error(formatSupabaseFriendlyError(error));
  return data ? mapSupabaseRowToSettings(data as Record<string, unknown>) : null;
}

export async function saveSupabaseSettings(settings: Partial<RestaurantSettings>): Promise<void> {
  const supabase = requireClient();
  const {error} = await supabase
    .from('restaurant_settings')
    .upsert(mapSettingsToSupabaseRow(settings), {onConflict: 'id'});
  if (error) throw new Error(formatSupabaseFriendlyError(error));
}

export async function fetchSupabasePublicCatalog(): Promise<{
  settings: RestaurantSettings | null;
  categories: MenuCategory[];
  menuItems: MenuItem[];
  dailyOffers: DailyOffer[];
  floors: Floor[];
  tables: DiningTable[];
  warnings: string[];
}> {
  const supabase = requireClient();
  const [settingsRes, catRes, itemRes, offerRes, floorRes, tables] = await Promise.all([
    supabase.from('restaurant_settings').select('*').eq('id', 'main').maybeSingle(),
    supabase.from('menu_categories').select('*').order('sort_order', {ascending: true}),
    supabase.from('menu_items').select('*').order('sort_order', {ascending: true}),
    supabase.from('daily_offers').select('*').order('created_at', {ascending: false}),
    supabase.from('floors').select('*').order('sort_order', {ascending: true}),
    fetchSupabaseTablesDirect().catch((err) => {
      console.warn('[DeraSupabase:Catalog] tables:', formatSupabaseFriendlyError(err));
      return [] as DiningTable[];
    }),
  ]);

  const warnings: string[] = [];
  const trackErr = (table: string, err: unknown) => {
    if (err) {
      const msg = `${table}: ${formatSupabaseFriendlyError(err)}`;
      warnings.push(msg);
      console.warn('[DeraSupabase:Catalog]', msg);
    }
  };
  trackErr('restaurant_settings', settingsRes.error);
  trackErr('menu_categories', catRes.error);
  trackErr('menu_items', itemRes.error);
  trackErr('daily_offers', offerRes.error);
  trackErr('floors', floorRes.error);

  return {
    settings: !settingsRes.error && settingsRes.data ? mapSupabaseRowToSettings(settingsRes.data as Record<string, unknown>) : null,
    categories: !catRes.error && Array.isArray(catRes.data) ? catRes.data.map((r) => mapSupabaseRowToCategory(r as Record<string, unknown>)) : [],
    menuItems: !itemRes.error && Array.isArray(itemRes.data) ? itemRes.data.map((r) => mapSupabaseRowToMenuItem(r as Record<string, unknown>)) : [],
    dailyOffers: !offerRes.error && Array.isArray(offerRes.data) ? offerRes.data.map((r) => mapSupabaseRowToDailyOffer(r as Record<string, unknown>)) : [],
    floors: !floorRes.error && Array.isArray(floorRes.data) ? floorRes.data.map((r) => mapSupabaseRowToFloor(r as Record<string, unknown>)) : [],
    tables,
    warnings,
  };
}

/**
 * Fetches live dining tables directly from Supabase via browser client.
 * Reads public.restaurant_tables (matching table_id) first, falling back to
 * public.dining_tables if restaurant_tables is absent or empty.
 */
export async function fetchSupabaseTablesDirect(): Promise<DiningTable[]> {
  const supabase = requireClient();
  const primary = await supabase.from('restaurant_tables').select('*');
  if (!primary.error && Array.isArray(primary.data) && primary.data.length > 0) {
    console.info(`[TablesSync] Loaded ${primary.data.length} rows from public.restaurant_tables`);
    return primary.data
      .map((r) => mapSupabaseRowToTable(r as Record<string, unknown>))
      .sort((a, b) => {
        const na = Number.parseInt(String(a.number), 10);
        const nb = Number.parseInt(String(b.number), 10);
        if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
        return String(a.number).localeCompare(String(b.number));
      });
  }
  if (primary.error) {
    console.warn('[TablesSync] public.restaurant_tables query error:', extractRawSupabaseError(primary.error));
  }

  const fallback = await supabase
    .from('dining_tables')
    .select('*')
    .order('table_number', {ascending: true});
  if (!fallback.error && Array.isArray(fallback.data) && fallback.data.length > 0) {
    console.info(`[TablesSync] Loaded ${fallback.data.length} rows from public.dining_tables (fallback)`);
    return fallback.data.map((r) => mapSupabaseRowToTable(r as Record<string, unknown>));
  }
  if (fallback.error) {
    console.warn('[TablesSync] public.dining_tables query error:', extractRawSupabaseError(fallback.error));
  }

  if (!primary.error && Array.isArray(primary.data)) {
    console.info(`[TablesSync] Loaded 0 rows from public.restaurant_tables`);
    return primary.data.map((r) => mapSupabaseRowToTable(r as Record<string, unknown>));
  }
  if (fallback.error && !isMissingRelationOrFnError(fallback.error)) {
    throw new Error(formatSupabaseFriendlyError(fallback.error));
  }
  if (primary.error && !isMissingRelationOrFnError(primary.error)) {
    throw new Error(formatSupabaseFriendlyError(primary.error));
  }
  return [];
}

export async function fetchPublicReviewsSupabase(limitCount = 150): Promise<OrderReview[]> {
  const supabase = requireClient();
  const {data, error} = await supabase
    .from('reviews')
    .select('*')
    .order('created_at', {ascending: false})
    .limit(limitCount);
  if (error) throw new Error(formatSupabaseFriendlyError(error));
  return (data || []).map((r) => mapSupabaseRowToReview(r as Record<string, unknown>));
}

export async function fetchPublicTableSupabase(candidates: string[]): Promise<DiningTable | null> {
  const supabase = requireClient();
  const clean = candidates.map((c) => c.trim()).filter(Boolean);
  if (clean.length === 0) return null;

  for (const cand of clean) {
    const restRes = await supabase.from('restaurant_tables').select('*').eq('table_id', cand).maybeSingle();
    if (!restRes.error && restRes.data) {
      return mapSupabaseRowToTable(restRes.data as Record<string, unknown>);
    }

    const col = isUuid(cand) ? 'id' : 'external_id';
    const {data, error} = await supabase.from('dining_tables').select('*').eq(col, cand).maybeSingle();
    if (!error && data) return mapSupabaseRowToTable(data as Record<string, unknown>);
    if (error && !isMissingRelationOrFnError(error) && restRes.error && !isMissingRelationOrFnError(restRes.error)) {
      throw new Error(formatSupabaseFriendlyError(error));
    }
  }
  return null;
}

export async function fetchSupabaseOrderTracking(orderNumberOrId: string): Promise<PublicOrderTracking | null> {
  const supabase = requireClient();
  const clean = orderNumberOrId.trim();
  if (!clean) return null;
  const rpcRes = await supabase.rpc('rpc_get_public_order_tracking', {p_ref: clean});
  if (!rpcRes.error && rpcRes.data && typeof rpcRes.data === 'object') {
    return mapSupabaseRowToPublicTracking(rpcRes.data as Record<string, unknown>);
  }
  const qVal = quotePostgrestFilterValue(clean);
  const orExpr = isUuid(clean)
    ? `order_id.eq.${qVal},order_number.eq.${qVal},external_id.eq.${qVal}`
    : `order_number.eq.${qVal},external_id.eq.${qVal}`;
  const {data, error} = await supabase
    .from('public_order_tracking')
    .select(
      'order_id, external_id, order_number, order_type, status, payment_method, payment_status, payment_verification_status, payment_rejected_reason, paid_pkr, remaining_balance_pkr, table_external_id, table_label, guest_count, total_pkr, preparation_started_at, preparation_target_minutes, ready_at, completed_at, rider_name, rider_lat, rider_lng, rider_location_updated_at, delivery_lat, delivery_lng, updated_at',
    )
    .or(orExpr)
    .maybeSingle();
  if (error) throw new Error(formatSupabaseFriendlyError(error));
  return data ? mapSupabaseRowToPublicTracking(data as Record<string, unknown>) : null;
}

// ============================================================================
// 2. FULL PORTAL SNAPSHOT LOADERS (Admin, Counter, Waiter, Rider)
// ============================================================================

export interface FetchSupabaseOrdersResult {
  orders: OrderRecord[];
  source: 'direct_full_join' | 'direct_items_join' | 'direct_plain' | 'direct_plain_unordered' | 'server_proxy';
  rowCount: number;
  totalCount?: number;
  hasMore?: boolean;
  error?: string;
  errorCode?: string;
}

function extractRawSupabaseError(err: unknown): {
  code?: string;
  message?: string;
  details?: string;
  hint?: string;
} {
  if (!err || typeof err !== 'object') {
    return {message: String(err ?? 'Unknown error')};
  }
  const e = err as Record<string, unknown>;
  return {
    code: e.code != null ? String(e.code) : undefined,
    message: e.message != null ? String(e.message) : undefined,
    details: e.details != null ? String(e.details) : undefined,
    hint: e.hint != null ? String(e.hint) : undefined,
  };
}

function mapOrderRowsSafely(rows: unknown[], contextLabel: string): OrderRecord[] {
  const mapped: OrderRecord[] = [];
  for (let i = 0; i < rows.length; i += 1) {
    const raw = rows[i];
    if (!raw || typeof raw !== 'object') continue;
    try {
      mapped.push(mapSupabaseRowToOrder(raw as Record<string, unknown>));
    } catch (err) {
      console.warn(
        `[DeraSupabase:Orders] Skipping malformed order row at index ${i} (${contextLabel}):`,
        err instanceof Error ? err.message : String(err),
      );
    }
  }
  return mapped;
}

export async function fetchSupabaseOrdersPage(params: {
  offset?: number;
  limit?: number;
} = {}): Promise<FetchSupabaseOrdersResult> {
  const supabase = requireClient();
  const safeLimit = Math.min(500, Math.max(1, Math.floor(params.limit ?? 200)));
  const safeOffset = Math.max(0, Math.floor(params.offset ?? 0));

  const res = await supabase
    .from('orders')
    .select('*', {count: 'exact'})
    .order('created_at', {ascending: false})
    .range(safeOffset, safeOffset + safeLimit - 1);

  if (!res.error) {
    const rows = Array.isArray(res.data) ? res.data : [];
    const orders = mapOrderRowsSafely(rows, 'direct_plain_page');
    const totalCount = typeof res.count === 'number' ? res.count : undefined;
    const hasMore = totalCount !== undefined ? safeOffset + rows.length < totalCount : rows.length >= safeLimit;
    console.info(
      `[OrdersSync] Loaded ${orders.length} rows from public.orders (offset=${safeOffset}, total=${totalCount ?? 'unknown'})`,
    );
    return {
      orders,
      source: 'direct_plain',
      rowCount: rows.length,
      totalCount,
      hasMore,
    };
  }

  const rawPageErr = extractRawSupabaseError(res.error);
  if (isRlsPermissionError(res.error)) {
    console.warn('[OrdersSync] Direct anon read denied on public.orders page (42501); trying /api/ops/orders proxy.', rawPageErr);
    return {
      orders: [],
      source: 'direct_plain',
      rowCount: 0,
      hasMore: false,
      error: formatSupabaseFriendlyError(res.error),
      errorCode: rawPageErr.code || '42501',
    };
  }
  console.error('[OrdersSync] Error loading public.orders page:', rawPageErr);
  throw new Error(formatSupabaseFriendlyError(res.error));
}

export async function fetchSupabaseOrdersWithMeta(limit = 200): Promise<FetchSupabaseOrdersResult> {
  const supabase = requireClient();
  const safeLimit = Math.min(1000, Math.max(1, Math.floor(limit)));

  // Direct single-table query first — no embedded joins (order_items/payments) and no server proxy wait.
  const plainRes = await supabase
    .from('orders')
    .select('*', {count: 'exact'})
    .order('created_at', {ascending: false})
    .range(0, safeLimit - 1);
  if (!plainRes.error) {
    const rows = Array.isArray(plainRes.data) ? plainRes.data : [];
    const orders = mapOrderRowsSafely(rows, 'direct_plain');
    const totalCount = typeof plainRes.count === 'number' ? plainRes.count : undefined;
    const hasMore = totalCount !== undefined ? rows.length < totalCount : rows.length >= safeLimit;
    console.info(
      `[OrdersSync] Loaded ${orders.length} rows from public.orders${totalCount !== undefined ? ` (total=${totalCount})` : ''}`,
    );
    return {
      orders,
      source: 'direct_plain',
      rowCount: rows.length,
      totalCount,
      hasMore,
    };
  }
  const rawPlainErr = extractRawSupabaseError(plainRes.error);
  if (isRlsPermissionError(plainRes.error)) {
    console.warn(
      '[OrdersSync] Direct anon read denied on public.orders (42501); attempting authenticated /api/ops/orders proxy.',
      rawPlainErr,
    );
  } else {
    console.error('[OrdersSync] Error loading public.orders:', rawPlainErr);
  }

  // Unordered fallback if created_at ordering fails (e.g., schema mismatch)
  if (!isRlsPermissionError(plainRes.error)) {
    const unorderedRes = await supabase
      .from('orders')
      .select('*')
      .limit(safeLimit);
    if (!unorderedRes.error) {
      const rows = Array.isArray(unorderedRes.data) ? unorderedRes.data : [];
      const orders = mapOrderRowsSafely(rows, 'direct_plain_unordered');
      console.info(`[OrdersSync] Loaded ${orders.length} rows from public.orders (unordered fallback)`);
      return {
        orders,
        source: 'direct_plain_unordered',
        rowCount: rows.length,
        hasMore: rows.length >= safeLimit,
      };
    }
    console.error('[OrdersSync] Error loading public.orders (unordered fallback):', extractRawSupabaseError(unorderedRes.error));
  }

  const finalError = plainRes.error;
  if (isRlsPermissionError(finalError)) {
    const msg = formatSupabaseFriendlyError(finalError);
    return {
      orders: [],
      source: 'direct_plain',
      rowCount: 0,
      hasMore: false,
      error: msg,
      errorCode: rawPlainErr.code || '42501',
    };
  }

  const errMsg = formatSupabaseFriendlyError(finalError);
  throw new Error(errMsg);
}

export async function fetchSupabaseOrders(limit = 200): Promise<OrderRecord[]> {
  const res = await fetchSupabaseOrdersWithMeta(limit);
  if (res.error) throw new Error(res.error);
  return res.orders;
}

export async function fetchSupabaseOrdersViaServerProxy(
  firebaseIdToken: string,
  limit = 350,
  offset = 0,
): Promise<FetchSupabaseOrdersResult> {
  const cleanToken = String(firebaseIdToken || '').trim();
  if (!cleanToken) {
    return {orders: [], source: 'server_proxy', rowCount: 0, error: 'Missing Firebase ID token.'};
  }
  const safeLimit = Math.min(1000, Math.max(1, Math.floor(limit)));
  const safeOffset = Math.max(0, Math.floor(offset));
  const resp = await fetch(`/api/ops/orders?limit=${safeLimit}&offset=${safeOffset}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${cleanToken}`,
      Accept: 'application/json',
    },
  });
  if (!resp.ok) {
    let errText = `HTTP ${resp.status}`;
    try {
      const body = (await resp.json()) as {error?: string; hint?: string; secretKeyKind?: string};
      if (body?.error) {
        errText = body.hint ? `${body.error} — ${body.hint}` : body.error;
      }
    } catch {
      // ignore non-JSON body
    }
    console.error(`[OrdersSync] Server proxy (/api/ops/orders) error: ${errText}`);
    return {orders: [], source: 'server_proxy', rowCount: 0, hasMore: false, error: errText};
  }
  const payload = (await resp.json()) as {
    orders?: OrderRecord[];
    count?: number;
    totalCount?: number;
    hasMore?: boolean;
  };
  const list = Array.isArray(payload.orders) ? payload.orders : [];
  const totalCount = typeof payload.totalCount === 'number' ? payload.totalCount : undefined;
  const hasMore =
    typeof payload.hasMore === 'boolean'
      ? payload.hasMore
      : totalCount !== undefined
        ? safeOffset + list.length < totalCount
        : list.length >= safeLimit;
  console.info(
    `[OrdersSync] Loaded ${list.length} rows from public.orders via /api/ops/orders${
      totalCount !== undefined ? ` (offset=${safeOffset}, total=${totalCount})` : ''
    }`,
  );
  return {
    orders: list,
    source: 'server_proxy',
    rowCount: list.length,
    totalCount,
    hasMore,
  };
}

export async function fetchSupabaseStaffPortalData(): Promise<{
  orders: OrderRecord[];
  ordersMeta: FetchSupabaseOrdersResult;
  customers: CustomerRecord[];
  khataTransactions: KhataTransaction[];
  riders: RiderRecord[];
  riderAssignments: RiderAssignment[];
  waiters: WaiterRecord[];
  staffAccess: AuthorizedStaffEmail[];
  staffMembers: StaffMember[];
  attendance: AttendanceRecord[];
  inventoryItems: InventoryItem[];
  stockMovements: StockMovement[];
  suppliers: SupplierRecord[];
  expenses: ExpenseRecord[];
  cashSessions: CashSession[];
  printJobs: PrintJob[];
  notifications: NotificationLog[];
  heldSales: HeldSale[];
  failedTables: string[];
}> {
  const supabase = requireClient();
  const failedTables: string[] = [];

  // Execute parallel queries; track failed/restricted tables instead of silently hiding errors as empty data
  const safeQuery = async <T,>(
    promise: PromiseLike<{data: unknown[] | null; error: unknown}>,
    mapper: (row: Record<string, unknown>) => T,
    tableName: string,
  ): Promise<T[]> => {
    const {data, error} = await promise;
    if (error) {
      failedTables.push(tableName);
      if (!isRlsPermissionError(error)) {
        console.warn(`[DataSync:${tableName}] Query failed:`, extractRawSupabaseError(error));
      } else {
        console.warn(`[DataSync:${tableName}] Restricted by RLS/permissions.`);
      }
      return [];
    }
    if (!Array.isArray(data)) return [];
    return data.map((row) => mapper(row as Record<string, unknown>));
  };

  const safeOrdersMeta = async (): Promise<FetchSupabaseOrdersResult> => {
    try {
      return await fetchSupabaseOrdersWithMeta(200);
    } catch (err) {
      const msg = formatSupabaseFriendlyError(err);
      console.error(`[OrdersSync] Direct fetch exception: ${msg}`);
      return {orders: [], source: 'direct_plain', rowCount: 0, error: msg};
    }
  };

  const hasSupaSession = Boolean((await supabase.auth.getSession().catch(() => null))?.data?.session);

  const [
    ordersMeta,
    customers,
    khataTransactions,
    riders,
    riderAssignments,
    waiters,
    staffAccess,
    staffMembers,
    attendance,
    inventoryItems,
    stockMovements,
    suppliers,
    expenses,
    cashSessions,
    printJobs,
    notifications,
    heldSales,
  ] = await Promise.all([
    safeOrdersMeta(),
    safeQuery(supabase.from('customers').select('*').order('updated_at', {ascending: false}).limit(400), mapSupabaseRowToCustomer, 'customers'),
    safeQuery(supabase.from('khata_transactions').select('*').order('created_at', {ascending: false}).limit(300), mapSupabaseRowToKhataTx, 'khata_transactions'),
    safeQuery(supabase.from('riders').select('*').order('name', {ascending: true}), mapSupabaseRowToRider, 'riders'),
    safeQuery(supabase.from('rider_assignments').select('*').order('assigned_at', {ascending: false}).limit(250), mapSupabaseRowToRiderAssignment, 'rider_assignments'),
    safeQuery(supabase.from('waiters').select('*').order('name', {ascending: true}), mapSupabaseRowToWaiter, 'waiters'),
    hasSupaSession
      ? safeQuery(supabase.from('staff_access').select('*').order('updated_at', {ascending: false}), mapSupabaseRowToStaffAccess, 'staff_access')
      : Promise.resolve([] as AuthorizedStaffEmail[]),
    safeQuery(supabase.from('staff_members').select('*').order('name', {ascending: true}), mapSupabaseRowToStaffMember, 'staff_members'),
    safeQuery(supabase.from('staff_attendance').select('*').order('date_key', {ascending: false}).limit(300), mapSupabaseRowToAttendance, 'staff_attendance'),
    safeQuery(supabase.from('inventory_items').select('*').order('name', {ascending: true}), mapSupabaseRowToInventoryItem, 'inventory_items'),
    safeQuery(supabase.from('stock_movements').select('*').order('created_at', {ascending: false}).limit(250), mapSupabaseRowToStockMovement, 'stock_movements'),
    safeQuery(supabase.from('suppliers').select('*').order('name', {ascending: true}), mapSupabaseRowToSupplier, 'suppliers'),
    safeQuery(supabase.from('expenses').select('*').order('created_at', {ascending: false}).limit(300), mapSupabaseRowToExpense, 'expenses'),
    safeQuery(supabase.from('cash_sessions').select('*').order('opened_at', {ascending: false}).limit(60), mapSupabaseRowToCashSession, 'cash_sessions'),
    safeQuery(supabase.from('print_jobs').select('*').order('created_at', {ascending: false}).limit(150), mapSupabaseRowToPrintJob, 'print_jobs'),
    safeQuery(supabase.from('notifications').select('*').order('created_at', {ascending: false}).limit(150), mapSupabaseRowToNotification, 'notifications'),
    safeQuery(supabase.from('held_sales').select('*').order('created_at', {ascending: false}).limit(50), mapSupabaseRowToHeldSale, 'held_sales'),
  ]);

  return {
    orders: ordersMeta.orders,
    ordersMeta,
    customers,
    khataTransactions,
    riders,
    riderAssignments,
    waiters,
    staffAccess,
    staffMembers,
    attendance,
    inventoryItems,
    stockMovements,
    suppliers,
    expenses,
    cashSessions,
    printJobs,
    notifications,
    heldSales,
    failedTables,
  };
}

// ============================================================================
// 3. ATOMIC TRANSACTIONAL RPC WRAPPERS
// ============================================================================

export async function createOrderAtomicSupabase(
  order: Partial<OrderRecord> & {items: OrderLineItem[]},
): Promise<{orderId: string; orderNumber: string; totalPkr: number; duplicate: boolean}> {
  const supabase = requireClient();
  const payloadOrder = {
    external_id: order.id || undefined,
    order_number: order.orderNumber || undefined,
    idempotency_key: order.idempotencyKey || `ord_${order.id || crypto.randomUUID()}`,
    channel: order.channel || 'counter_app',
    order_type: order.orderType || 'takeaway',
    status: order.status || 'pending',
    operational_state: order.operationalState || 'NEW',
    table_id: order.tableId || null,
    table_external_id: order.tableId || null,
    table_label: order.tableLabel || null,
    guest_count: order.guestCount ?? null,
    server_name: order.serverName || null,
    customer_name: order.customerName || null,
    customer_phone: order.customerPhone || null,
    delivery_address: order.deliveryAddress || null,
    delivery_lat: order.deliveryLat ?? null,
    delivery_lng: order.deliveryLng ?? null,
    delivery_address_label: order.deliveryAddressLabel || null,
    location_map_url: order.locationMapUrl || null,
    delivery_instructions: order.deliveryInstructions || null,
    discount_pkr: order.discountPkr ?? 0,
    tax_pkr: order.taxPkr ?? 0,
    delivery_fee_pkr: order.deliveryFeePkr ?? 0,
    extra_charges_pkr: order.extraChargesPkr ?? 0,
    paid_pkr: order.paidPkr ?? 0,
    payment_method: order.paymentMethod || 'Cash',
    payment_verification_status: order.paymentVerificationStatus || 'not_required',
    transaction_id: order.transactionId || null,
    payment_proof_url: order.paymentProofDataUrl || null,
    notes: order.notes || null,
    qr_verified_table: Boolean(order.qrVerifiedTable),
    created_device_id: order.createdDeviceId || 'web',
    created_by: order.createdBy || null,
    created_by_role: order.createdByRole || null,
  };

  const payloadItems = (order.items || []).map((item) => ({
    line_id: item.lineId,
    item_id: item.itemId,
    name: item.name,
    unit_price_pkr: item.unitPricePkr,
    quantity: item.quantity,
    line_total_pkr: item.lineTotalPkr,
    department: item.department || null,
    note: item.note || null,
    modifiers: item.modifiers || [],
    source: item.source || null,
    is_add_on: Boolean(item.isAddOn),
    batch_id: item.batchId || null,
  }));

  const {data, error} = await supabase.rpc('rpc_create_order_atomic', {
    p_order: payloadOrder,
    p_items: payloadItems,
  });
  if (error) throw new Error(formatSupabaseFriendlyError(error));
  const res = (data || {}) as Record<string, unknown>;
  return {
    orderId: String(res.order_id || order.id || ''),
    orderNumber: String(res.order_number || order.orderNumber || ''),
    totalPkr: Number(res.total_pkr || order.totalPkr || 0),
    duplicate: Boolean(res.duplicate),
  };
}

export async function resolveOrderUuidSupabase(orderIdOrExternalId: string): Promise<string> {
  if (isUuid(orderIdOrExternalId)) return orderIdOrExternalId;
  const supabase = requireClient();
  const {data, error} = await supabase
    .from('orders')
    .select('id')
    .eq('external_id', orderIdOrExternalId)
    .maybeSingle();
  if (error || !data) {
    throw new Error(`Order ${orderIdOrExternalId} could not be resolved in Supabase.`);
  }
  return String((data as {id: string}).id);
}

export interface TransitionOrderStageServerResult {
  ok: boolean;
  orderId: string;
  orderNumber?: string;
  fromStatus: string;
  toStatus: OrderStatus;
  operationalState?: string;
  acceptedAt?: string;
  acceptedBy?: string;
  orderRevision: number;
  updatedAt?: string;
  updatedBy?: string;
  viaRpc?: boolean;
  alreadyHandled?: boolean;
  conflict?: boolean;
  notFound?: boolean;
  message?: string;
}

export async function transitionOrderStageViaServerProxy(params: {
  firebaseIdToken: string;
  orderId: string;
  nextStatus: OrderStatus;
  targetStage?: string;
  expectedRevision?: number;
  note?: string;
}): Promise<TransitionOrderStageServerResult> {
  const token = String(params.firebaseIdToken || '').trim();
  if (!token) {
    return {
      ok: false,
      orderId: params.orderId,
      fromStatus: '',
      toStatus: params.nextStatus,
      orderRevision: params.expectedRevision || 1,
      message: 'Authentication required: please sign in with an authorized staff Google account.',
    };
  }

  const resp = await fetch('/api/ops/orders/transition-stage', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      orderId: params.orderId,
      nextStatus: params.nextStatus,
      targetStage: params.targetStage,
      expectedRevision: params.expectedRevision,
      note: params.note ?? null,
    }),
  });

  const body = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    orderId?: string;
    orderNumber?: string;
    fromStatus?: string;
    toStatus?: OrderStatus;
    operationalState?: string;
    acceptedAt?: string;
    acceptedBy?: string;
    orderRevision?: number;
    serverRevision?: number;
    updatedAt?: string;
    updatedBy?: string;
    viaRpc?: boolean;
    alreadyHandled?: boolean;
    conflict?: boolean;
    notFound?: boolean;
    error?: string;
  };

  if (!resp.ok || !body.ok) {
    return {
      ok: false,
      orderId: String(body.orderId || params.orderId),
      orderNumber: body.orderNumber ? String(body.orderNumber) : undefined,
      fromStatus: String(body.fromStatus || ''),
      toStatus: (body.toStatus as OrderStatus) || params.nextStatus,
      orderRevision: Number(body.serverRevision || body.orderRevision || params.expectedRevision || 1),
      alreadyHandled: Boolean(body.alreadyHandled),
      conflict: Boolean(body.conflict),
      notFound: Boolean(body.notFound || resp.status === 404),
      message: body.error || `Order transition failed (${resp.status}).`,
    };
  }

  return {
    ok: true,
    orderId: String(body.orderId || params.orderId),
    orderNumber: body.orderNumber ? String(body.orderNumber) : undefined,
    fromStatus: String(body.fromStatus || ''),
    toStatus: (body.toStatus as OrderStatus) || params.nextStatus,
    operationalState: body.operationalState ? String(body.operationalState) : undefined,
    acceptedAt: body.acceptedAt ? String(body.acceptedAt) : undefined,
    acceptedBy: body.acceptedBy ? String(body.acceptedBy) : undefined,
    orderRevision: Number(body.orderRevision || 1),
    updatedAt: body.updatedAt ? String(body.updatedAt) : undefined,
    updatedBy: body.updatedBy ? String(body.updatedBy) : undefined,
    viaRpc: Boolean(body.viaRpc),
  };
}

export async function transitionOrderStageSupabase(
  orderIdOrExternalId: string,
  nextStatus: OrderStatus,
  note?: string,
  options?: {firebaseIdToken?: string; targetStage?: string; expectedRevision?: number},
): Promise<{
  orderId: string;
  fromStatus: string;
  toStatus: string;
  operationalState?: string;
  acceptedAt?: string;
  acceptedBy?: string;
  orderRevision: number;
  updatedAt?: string;
  updatedBy?: string;
}> {
  const token = String(options?.firebaseIdToken || '').trim();
  if (!token) {
    throw new Error(
      'Permission denied: signed-in Firebase staff session required to transition order stage.',
    );
  }
  const result = await transitionOrderStageViaServerProxy({
    firebaseIdToken: token,
    orderId: orderIdOrExternalId,
    nextStatus,
    targetStage: options?.targetStage,
    expectedRevision: options?.expectedRevision,
    note,
  });
  if (!result.ok) {
    throw new Error(result.message || 'Unauthorized to transition order stage.');
  }
  return {
    orderId: result.orderId,
    fromStatus: result.fromStatus,
    toStatus: result.toStatus,
    operationalState: result.operationalState,
    acceptedAt: result.acceptedAt,
    acceptedBy: result.acceptedBy,
    orderRevision: result.orderRevision,
    updatedAt: result.updatedAt,
    updatedBy: result.updatedBy,
  };
}

export async function recordOrderPaymentSupabase(params: {
  orderId: string;
  amountPkr: number;
  method: string;
  idempotencyKey: string;
  transactionId?: string;
  note?: string;
  deviceId?: string;
}): Promise<{paymentId: string; paidPkr: number; remainingBalancePkr: number; paymentStatus: string; duplicate: boolean}> {
  const supabase = requireClient();
  const orderUuid = await resolveOrderUuidSupabase(params.orderId);
  const {data, error} = await supabase.rpc('rpc_record_order_payment', {
    p_order_id: orderUuid,
    p_amount_pkr: Math.round(params.amountPkr),
    p_method: params.method,
    p_idempotency_key: params.idempotencyKey,
    p_transaction_id: params.transactionId ?? null,
    p_note: params.note ?? null,
    p_device_id: params.deviceId ?? 'web',
  });
  if (error) throw new Error(formatSupabaseFriendlyError(error));
  const res = (data || {}) as Record<string, unknown>;
  return {
    paymentId: String(res.payment_id || ''),
    paidPkr: Number(res.paid_pkr || 0),
    remainingBalancePkr: Number(res.remaining_balance_pkr || 0),
    paymentStatus: String(res.payment_status || 'unpaid'),
    duplicate: Boolean(res.duplicate),
  };
}

export async function assignRiderAtomicSupabase(
  orderIdOrExternalId: string,
  riderIdOrExternalId: string,
): Promise<{assignmentId: string; orderId: string; riderId: string}> {
  const supabase = requireClient();
  const orderUuid = await resolveOrderUuidSupabase(orderIdOrExternalId);
  let riderUuid = riderIdOrExternalId;
  if (!isUuid(riderUuid)) {
    const {data} = await supabase.from('riders').select('id').eq('external_id', riderIdOrExternalId).maybeSingle();
    if (!data) throw new Error('Selected rider not found in Supabase.');
    riderUuid = String((data as {id: string}).id);
  }
  const {data, error} = await supabase.rpc('rpc_assign_rider_atomic', {
    p_order_id: orderUuid,
    p_rider_id: riderUuid,
  });
  if (error) throw new Error(formatSupabaseFriendlyError(error));
  const res = (data || {}) as Record<string, unknown>;
  return {
    assignmentId: String(res.assignment_id || ''),
    orderId: String(res.order_id || orderUuid),
    riderId: String(res.rider_id || riderUuid),
  };
}

export async function confirmCodHandoverSupabase(
  orderIdOrExternalId: string,
  confirmedAmountPkr: number,
  note?: string,
  idempotencyKey?: string,
): Promise<{orderId: string; confirmedPkr: number; shortagePkr: number; codStatus: string}> {
  const supabase = requireClient();
  const orderUuid = await resolveOrderUuidSupabase(orderIdOrExternalId);
  const {data, error} = await supabase.rpc('rpc_confirm_cod_handover', {
    p_order_id: orderUuid,
    p_confirmed_amount_pkr: Math.round(confirmedAmountPkr),
    p_note: note ?? null,
    p_idempotency_key: idempotencyKey ?? null,
  });
  if (error) throw new Error(formatSupabaseFriendlyError(error));
  const res = (data || {}) as Record<string, unknown>;
  return {
    orderId: String(res.order_id || orderUuid),
    confirmedPkr: Number(res.confirmed_pkr || confirmedAmountPkr),
    shortagePkr: Number(res.shortage_pkr || 0),
    codStatus: String(res.cod_status || 'received_at_counter'),
  };
}

export async function recordKhataEntrySupabase(params: {
  customerId: string;
  type: 'credit_charge' | 'repayment' | 'adjustment' | 'reversal';
  amountPkr: number;
  idempotencyKey: string;
  orderId?: string;
  orderNumber?: string;
  paymentMethod?: string;
  note?: string;
  deviceId?: string;
}): Promise<{transactionId: string; balanceBeforePkr: number; balanceAfterPkr: number; duplicate: boolean}> {
  const supabase = requireClient();
  let customerUuid = params.customerId;
  if (!isUuid(customerUuid)) {
    const qCust = quotePostgrestFilterValue(params.customerId);
    const {data, error: custLookupErr} = await supabase
      .from('customers')
      .select('id')
      .or(`external_id.eq.${qCust},phone.eq.${qCust}`)
      .maybeSingle();
    if (custLookupErr) throw new Error(formatSupabaseFriendlyError(custLookupErr));
    if (!data) throw new Error('Customer account not found in Supabase.');
    customerUuid = String((data as {id: string}).id);
  }
  const orderUuid = params.orderId ? await resolveOrderUuidSupabase(params.orderId).catch(() => null) : null;
  const {data, error} = await supabase.rpc('rpc_record_khata_entry', {
    p_customer_id: customerUuid,
    p_type: params.type,
    p_amount_pkr: Math.round(params.amountPkr),
    p_idempotency_key: params.idempotencyKey,
    p_order_id: orderUuid,
    p_order_number: params.orderNumber ?? null,
    p_payment_method: params.paymentMethod ?? null,
    p_note: params.note ?? null,
    p_device_id: params.deviceId ?? 'web',
  });
  if (error) throw new Error(formatSupabaseFriendlyError(error));
  const res = (data || {}) as Record<string, unknown>;
  return {
    transactionId: String(res.transaction_id || ''),
    balanceBeforePkr: Number(res.balance_before_pkr || 0),
    balanceAfterPkr: Number(res.balance_after_pkr || 0),
    duplicate: Boolean(res.duplicate),
  };
}

export async function transferTableAtomicSupabase(
  orderId: string,
  fromTableId: string,
  toTableId: string,
): Promise<void> {
  const supabase = requireClient();
  const orderUuid = await resolveOrderUuidSupabase(orderId);
  const resolveTable = async (id: string) => {
    if (isUuid(id)) return id;
    const rest = await supabase.from('restaurant_tables').select('table_id').eq('table_id', id).maybeSingle();
    if (!rest.error && rest.data) return String((rest.data as {table_id: string}).table_id);
    const {data} = await supabase.from('dining_tables').select('id').eq('external_id', id).maybeSingle();
    if (!data) throw new Error(`Table ${id} not found.`);
    return String((data as {id: string}).id);
  };
  const [fromUuid, toUuid] = await Promise.all([resolveTable(fromTableId), resolveTable(toTableId)]);
  const {error} = await supabase.rpc('rpc_transfer_table_atomic', {
    p_order_id: orderUuid,
    p_from_table_id: fromUuid,
    p_to_table_id: toUuid,
  });
  if (error) throw new Error(formatSupabaseFriendlyError(error));
}

export async function fetchSupabaseOrderHistory(orderIdOrExternalId: string): Promise<OrderEvent[]> {
  const supabase = requireClient();
  const orderUuid = await resolveOrderUuidSupabase(orderIdOrExternalId);
  const {data, error} = await supabase
    .from('order_history')
    .select('*')
    .eq('order_id', orderUuid)
    .order('created_at', {ascending: false})
    .limit(100);
  if (error) throw new Error(formatSupabaseFriendlyError(error));
  return (data || []).map((row) => {
    const r = row as Record<string, unknown>;
    return {
      id: String(r.id || ''),
      action: String(r.action || 'event'),
      fromStatus: r.from_status ? String(r.from_status) : undefined,
      toStatus: r.to_status ? String(r.to_status) : undefined,
      note: r.note ? String(r.note) : undefined,
      actorEmail: String(r.actor_email || 'system'),
      createdAt: String(r.created_at || new Date().toISOString()),
    };
  });
}

export async function cancelCustomerOrderSupabase(
  orderIdOrExternalId: string,
  reason?: string,
): Promise<{orderId: string; orderNumber: string; status: string}> {
  const supabase = requireClient();
  const orderUuid = await resolveOrderUuidSupabase(orderIdOrExternalId);
  const {data, error} = await supabase.rpc('rpc_customer_cancel_order', {
    p_order_id: orderUuid,
    p_reason: reason ?? null,
    p_external_id: isUuid(orderIdOrExternalId) ? null : orderIdOrExternalId,
  });
  if (error) throw new Error(formatSupabaseFriendlyError(error));
  const res = (data || {}) as Record<string, unknown>;
  return {
    orderId: String(res.order_id || orderUuid),
    orderNumber: String(res.order_number || ''),
    status: String(res.status || 'cancelled'),
  };
}

export async function addCustomerOrderItemsSupabase(params: {
  orderIdOrExternalId: string;
  items: OrderLineItem[];
  guestCount?: number;
  note?: string;
}): Promise<{orderId: string; orderNumber: string; totalPkr: number}> {
  const supabase = requireClient();
  const orderUuid = await resolveOrderUuidSupabase(params.orderIdOrExternalId);
  const payloadItems = (params.items || []).map((item) => ({
    line_id: item.lineId,
    item_id: item.itemId,
    name: item.name,
    unit_price_pkr: item.unitPricePkr,
    quantity: item.quantity,
    line_total_pkr: item.lineTotalPkr,
    department: item.department || null,
    note: item.note || null,
    modifiers: item.modifiers || [],
    source: item.source || 'customer_qr',
    is_add_on: true,
    batch_id: item.batchId || null,
  }));
  const {data, error} = await supabase.rpc('rpc_customer_add_order_items', {
    p_order_id: orderUuid,
    p_items: payloadItems,
    p_guest_count: params.guestCount ?? null,
    p_note: params.note ?? null,
  });
  if (error) throw new Error(formatSupabaseFriendlyError(error));
  const res = (data || {}) as Record<string, unknown>;
  return {
    orderId: String(res.order_id || orderUuid),
    orderNumber: String(res.order_number || ''),
    totalPkr: Number(res.total_pkr || 0),
  };
}

export async function resubmitPaymentProofSupabase(
  orderIdOrExternalId: string,
  transactionId?: string,
  paymentProofUrl?: string,
): Promise<void> {
  const supabase = requireClient();
  const orderUuid = await resolveOrderUuidSupabase(orderIdOrExternalId);
  const {error} = await supabase.rpc('rpc_resubmit_payment_proof', {
    p_order_id: orderUuid,
    p_transaction_id: transactionId?.trim() || null,
    p_payment_proof_url: paymentProofUrl || null,
    p_external_id: isUuid(orderIdOrExternalId) ? null : orderIdOrExternalId,
  });
  if (error) throw new Error(formatSupabaseFriendlyError(error));
}

export async function submitReviewSupabase(review: OrderReview): Promise<void> {
  const supabase = requireClient();
  const {error} = await supabase.rpc('rpc_submit_review', {
    p_review: {
      id: review.id,
      order_id: review.orderId,
      order_number: review.orderNumber,
      customer_name: review.customerName,
      item_rating: review.itemRating,
      item_comment: review.itemComment || null,
      item_ids: review.itemIds || [],
      item_names: review.itemNames || [],
      rider_id: review.riderId || null,
      rider_name: review.riderName || null,
      rider_rating: review.riderRating ?? null,
      rider_tags: review.riderTags || [],
      rider_comment: review.riderComment || null,
      via_whatsapp: Boolean(review.viaWhatsApp),
    },
  });
  if (error) throw new Error(formatSupabaseFriendlyError(error));
}

export async function upsertCustomerProfileSupabase(profile: {
  externalId?: string;
  phone: string;
  name: string;
  address?: string;
  deliveryInstructions?: string;
  addressLabel?: 'Home' | 'Office' | 'Other';
  lastLat?: number;
  lastLng?: number;
  locationMapUrl?: string;
  locationUpdatedAt?: string;
  websiteLoggedIn?: boolean;
  loggedInAt?: string;
  lastOrderAt?: string;
  clearGps?: boolean;
}): Promise<void> {
  const supabase = requireClient();
  const {error} = await supabase.rpc('rpc_upsert_customer_profile', {
    p_profile: {
      external_id: profile.externalId || null,
      phone: profile.phone,
      name: profile.name,
      address: profile.address || null,
      delivery_instructions: profile.deliveryInstructions || null,
      address_label: profile.addressLabel || null,
      last_lat: profile.lastLat ?? null,
      last_lng: profile.lastLng ?? null,
      location_map_url: profile.locationMapUrl || null,
      location_updated_at: profile.locationUpdatedAt || null,
      website_logged_in: Boolean(profile.websiteLoggedIn),
      logged_in_at: profile.loggedInAt || null,
      last_order_at: profile.lastOrderAt || null,
      clear_gps: Boolean(profile.clearGps),
    },
  });
  if (error) throw new Error(formatSupabaseFriendlyError(error));
}

// ============================================================================
// 4. GENERIC COLLECTION BRIDGE (Allows existing AdminDataContext calls to
//    route seamlessly to PostgreSQL tables without rewriting UI views)
// ============================================================================

const FIRESTORE_TO_SUPABASE_TABLE: Record<string, string> = {
  orders: 'orders',
  menuCategories: 'menu_categories',
  menuItems: 'menu_items',
  dailyOffers: 'daily_offers',
  floors: 'floors',
  tables: 'restaurant_tables',
  customers: 'customers',
  riders: 'riders',
  riderAssignments: 'rider_assignments',
  waiters: 'waiters',
  authorizedEmails: 'staff_access',
  inventoryItems: 'inventory_items',
  expenses: 'expenses',
  cashSessions: 'cash_sessions',
  printJobs: 'print_jobs',
  notifications: 'notifications',
  restaurantSettings: 'restaurant_settings',
  publicSettings: 'restaurant_settings',
  heldSales: 'held_sales',
  staff: 'staff_members',
  attendance: 'staff_attendance',
  suppliers: 'suppliers',
  reviews: 'reviews',
};

export async function upsertCollectionDocSupabase(
  firestoreCollection: string,
  docId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const supabase = requireClient();
  const table = FIRESTORE_TO_SUPABASE_TABLE[firestoreCollection];
  if (!table) return;

  if (table === 'restaurant_settings') {
    await saveSupabaseSettings(payload as Partial<RestaurantSettings>);
    return;
  }

  let row: Record<string, unknown>;
  switch (firestoreCollection) {
    case 'authorizedEmails':
      row = mapStaffAccessToSupabaseRow({...(payload as unknown as AuthorizedStaffEmail), id: docId, email: String(payload.email || docId)});
      break;
    case 'menuCategories':
      row = mapCategoryToSupabaseRow({...(payload as unknown as MenuCategory), id: docId});
      break;
    case 'menuItems':
      row = mapMenuItemToSupabaseRow({...(payload as unknown as MenuItem), id: docId});
      break;
    case 'dailyOffers':
      row = mapDailyOfferToSupabaseRow({...(payload as unknown as DailyOffer), id: docId});
      break;
    case 'floors':
      row = mapFloorToSupabaseRow({...(payload as unknown as Floor), id: docId});
      break;
    case 'tables': {
      const restRow = {
        table_id: String(payload.id || docId),
        status: payload.status === 'occupied' || payload.status === 'reserved' || payload.status === 'cleaning'
          ? payload.status
          : 'free',
        current_guests: Math.max(0, Number(payload.guestCount ?? payload.current_guests ?? 0) || 0),
        active_order_id: payload.activeOrderId ? String(payload.activeOrderId) : null,
        updated_at: typeof payload.updatedAt === 'string' && payload.updatedAt ? payload.updatedAt : new Date().toISOString(),
      };
      const restUpsert = await supabase.from('restaurant_tables').upsert(restRow, {onConflict: 'table_id'});
      if (!restUpsert.error) return;
      if (!isMissingRelationOrFnError(restUpsert.error)) {
        const diningRow = mapTableToSupabaseRow({...(payload as unknown as DiningTable), id: docId});
        const diningFallback = await supabase.from('dining_tables').upsert(diningRow, {onConflict: 'external_id'});
        if (!diningFallback.error) return;
        throw new Error(formatSupabaseFriendlyError(restUpsert.error));
      }
      const diningRow = mapTableToSupabaseRow({...(payload as unknown as DiningTable), id: docId});
      const diningRes = await supabase.from('dining_tables').upsert(diningRow, {onConflict: 'external_id'});
      if (diningRes.error) throw new Error(formatSupabaseFriendlyError(diningRes.error));
      return;
    }
    case 'customers':
      row = mapCustomerToSupabaseRow({...(payload as unknown as CustomerRecord), id: docId});
      break;
    case 'riders':
      row = mapRiderToSupabaseRow({...(payload as unknown as RiderRecord), id: docId});
      break;
    case 'waiters':
      row = mapWaiterToSupabaseRow({...(payload as unknown as WaiterRecord), id: docId});
      break;
    case 'inventoryItems':
      row = mapInventoryItemToSupabaseRow({...(payload as unknown as InventoryItem), id: docId});
      break;
    case 'expenses':
      row = mapExpenseToSupabaseRow({...(payload as unknown as ExpenseRecord), id: docId});
      break;
    case 'printJobs':
      row = mapPrintJobToSupabaseRow({...(payload as unknown as PrintJob), id: docId});
      break;
    case 'orders': {
      const orderPayload = {...(payload as unknown as OrderRecord), id: docId};
      const mappedOrder: Record<string, unknown> = {...mapOrderToSupabaseRow(orderPayload)};
      let savedOrder: {id: string} | null = null;
      let lastErr: unknown = null;

      for (let attempt = 0; attempt < 4; attempt += 1) {
        const res = await supabase
          .from('orders')
          .upsert(mappedOrder, {onConflict: 'external_id'})
          .select('id')
          .single();
        if (!res.error) {
          savedOrder = (res.data as {id: string}) || null;
          lastErr = null;
          break;
        }
        lastErr = res.error;
        const msg = String(res.error.message || '');
        const missingColMatch = msg.match(/Could not find the '([^']+)' column of 'orders' in the schema cache/i);
        if (missingColMatch && missingColMatch[1] && Object.prototype.hasOwnProperty.call(mappedOrder, missingColMatch[1])) {
          delete mappedOrder[missingColMatch[1]];
          continue;
        }
        break;
      }

      if (lastErr) throw new Error(formatSupabaseFriendlyError(lastErr));
      if (Array.isArray(orderPayload.items) && orderPayload.items.length > 0 && savedOrder) {
        const orderUuid = String(savedOrder.id);
        const {error: delItemsErr} = await supabase.from('order_items').delete().eq('order_id', orderUuid);
        if (delItemsErr) throw new Error(formatSupabaseFriendlyError(delItemsErr));
        const itemRows = orderPayload.items.map((it) => mapOrderItemToSupabaseRow(orderUuid, it));
        const {error: insItemsErr} = await supabase.from('order_items').insert(itemRows);
        if (insItemsErr) throw new Error(formatSupabaseFriendlyError(insItemsErr));
      }
      return;
    }
    default:
      row = {external_id: docId, ...payload};
  }

  const conflictCol = firestoreCollection === 'authorizedEmails' ? 'email' : 'external_id';
  const {error} = await supabase.from(table).upsert(row, {onConflict: conflictCol});
  if (error) throw new Error(formatSupabaseFriendlyError(error));
}

export async function deleteCollectionDocSupabase(
  firestoreCollection: string,
  docId: string,
): Promise<void> {
  const supabase = requireClient();
  const table = FIRESTORE_TO_SUPABASE_TABLE[firestoreCollection];
  if (!table) return;
  const col = firestoreCollection === 'authorizedEmails' ? 'email' : isUuid(docId) ? 'id' : 'external_id';
  const {error} = await supabase.from(table).delete().eq(col, docId);
  if (error) throw new Error(formatSupabaseFriendlyError(error));
}

// ============================================================================
// 5. RIDER PORTAL SPECIFIC UPDATES
// ============================================================================

export async function updateRiderLocationSupabase(
  riderIdOrEmail: string,
  lat: number,
  lng: number,
  accuracyMeters?: number,
  activeOrderId?: string,
): Promise<void> {
  const supabase = requireClient();
  const now = new Date().toISOString();
  const matchCol = isUuid(riderIdOrEmail)
    ? 'id'
    : riderIdOrEmail.includes('@')
      ? 'email'
      : 'external_id';

  const {error: riderErr} = await supabase
    .from('riders')
    .update({
      last_lat: lat,
      last_lng: lng,
      location_accuracy_meters: accuracyMeters ?? null,
      last_seen_at: now,
      is_online: true,
    })
    .eq(matchCol, riderIdOrEmail);
  if (riderErr) throw new Error(formatSupabaseFriendlyError(riderErr));

  if (activeOrderId) {
    const orderUuid = await resolveOrderUuidSupabase(activeOrderId).catch(() => null);
    if (orderUuid) {
      const [assignRes, trackRes] = await Promise.all([
        supabase
          .from('rider_assignments')
          .update({rider_lat: lat, rider_lng: lng, rider_location_updated_at: now})
          .eq('order_id', orderUuid),
        supabase
          .from('public_order_tracking')
          .update({rider_lat: lat, rider_lng: lng, rider_location_updated_at: now})
          .eq('order_id', orderUuid),
      ]);
      if (assignRes.error) throw new Error(formatSupabaseFriendlyError(assignRes.error));
      if (trackRes.error) throw new Error(formatSupabaseFriendlyError(trackRes.error));
    }
  }
}

export async function updateRiderAssignmentStatusSupabase(
  assignmentId: string,
  nextStatus: RiderAssignment['status'],
  extra?: Partial<{
    orderId: string;
    isCod: boolean;
    collectedCashPkr: number;
    cashHandoverStatus: RiderAssignment['cashHandoverStatus'];
    failureReason: string;
    declineReason: string;
  }>,
): Promise<void> {
  const supabase = requireClient();
  const now = new Date().toISOString();
  const patch: Record<string, unknown> = {
    status: nextStatus,
    updated_at: now,
  };
  if (nextStatus === 'accepted') patch.accepted_at = now;
  if (nextStatus === 'arrived_restaurant') patch.arrived_restaurant_at = now;
  if (nextStatus === 'picked_up') patch.picked_up_at = now;
  if (nextStatus === 'arrived_customer') patch.arrived_customer_at = now;
  if (nextStatus === 'delivered') patch.delivered_at = now;
  if (nextStatus === 'failed') {
    patch.failed_at = now;
    if (extra?.failureReason) patch.failure_reason = extra.failureReason;
  }
  if (nextStatus === 'declined') {
    patch.declined_at = now;
    if (extra?.declineReason) patch.decline_reason = extra.declineReason;
  }
  if (extra?.collectedCashPkr != null) {
    patch.collected_cash_pkr = Math.max(0, Math.round(extra.collectedCashPkr));
    patch.cash_collected_at = now;
  }
  if (extra?.cashHandoverStatus) {
    patch.cash_handover_status = extra.cashHandoverStatus;
    if (extra.cashHandoverStatus === 'submitted_by_rider') patch.cash_submitted_at = now;
  }

  const col = isUuid(assignmentId) ? 'id' : 'external_id';
  const {data: updatedAssign, error} = await supabase
    .from('rider_assignments')
    .update(patch)
    .eq(col, assignmentId)
    .select('order_id, is_cod')
    .maybeSingle();
  if (error) throw new Error(formatSupabaseFriendlyError(error));

  // Synchronize canonical public.orders status so Counter, Admin, and Customer Website update automatically.
  const targetOrderId = String(
    extra?.orderId || (updatedAssign as {order_id?: string} | null)?.order_id || '',
  ).trim();
  if (targetOrderId) {
    const orderPatch: Record<string, unknown> = {updated_at: now};
    if (nextStatus === 'picked_up' || nextStatus === 'arrived_customer') {
      orderPatch.status = 'dispatched';
      orderPatch.dispatched_at = now;
    } else if (nextStatus === 'delivered') {
      const isCod = extra?.isCod ?? Boolean((updatedAssign as {is_cod?: boolean} | null)?.is_cod);
      orderPatch.status = isCod ? 'delivered' : 'completed';
      orderPatch.delivered_at = now;
      if (!isCod) orderPatch.completed_at = now;
    } else if (nextStatus === 'failed' || nextStatus === 'declined') {
      orderPatch.status = 'ready';
      orderPatch.rider_id = null;
      orderPatch.rider_name = null;
    }
    if (Object.keys(orderPatch).length > 1) {
      const orderCol = isUuid(targetOrderId) ? 'id' : 'order_number';
      const {error: ordErr} = await supabase.from('orders').update(orderPatch).eq(orderCol, targetOrderId);
      if (ordErr) {
        console.warn('[RiderSync] Order status mirror update failed:', extractRawSupabaseError(ordErr));
      }
    }
  }
}

export async function fetchSupabaseTablesViaServerProxy(
  firebaseIdToken: string,
): Promise<DiningTable[]> {
  const cleanToken = String(firebaseIdToken || '').trim();
  if (!cleanToken) return [];
  const resp = await fetch('/api/ops/tables', {
    method: 'GET',
    headers: {Authorization: `Bearer ${cleanToken}`, Accept: 'application/json'},
  });
  if (!resp.ok) {
    const body = (await resp.json().catch(() => ({}))) as {error?: string};
    throw new Error(body.error || `HTTP ${resp.status}`);
  }
  const payload = (await resp.json()) as {tables?: DiningTable[]};
  const list = Array.isArray(payload.tables) ? payload.tables : [];
  console.info(`[TablesSync] Loaded ${list.length} rows via /api/ops/tables`);
  return list;
}

export async function fetchCustomerOrdersViaServerProxy(
  firebaseIdToken: string,
  limit = 50,
): Promise<Array<Partial<OrderRecord> & {id: string; orderNumber: string; totalPkr: number; status: OrderRecord['status']; createdAt: string}>> {
  const cleanToken = String(firebaseIdToken || '').trim();
  if (!cleanToken) return [];
  const resp = await fetch(`/api/customer/orders?limit=${Math.min(100, Math.max(1, Math.floor(limit)))}`, {
    method: 'GET',
    headers: {Authorization: `Bearer ${cleanToken}`, Accept: 'application/json'},
  });
  if (!resp.ok) {
    return [];
  }
  const payload = (await resp.json()) as {
    orders?: Array<Partial<OrderRecord> & {id: string; orderNumber: string; totalPkr: number; status: OrderRecord['status']; createdAt: string}>;
  };
  return Array.isArray(payload.orders) ? payload.orders : [];
}

export async function trackCustomerOrdersBatchViaProxy(
  refs: string[],
): Promise<Array<{
  id: string;
  orderNumber: string;
  status: OrderRecord['status'];
  paymentStatus?: string;
  totalPkr?: number;
  riderId?: string;
  riderName?: string;
  dispatchedAt?: string;
  deliveredAt?: string;
  completedAt?: string;
  updatedAt?: string;
}>> {
  const cleanRefs = Array.from(new Set(refs.map((r) => String(r || '').trim()).filter(Boolean))).slice(0, 30);
  if (cleanRefs.length === 0) return [];
  const resp = await fetch('/api/customer/track-batch', {
    method: 'POST',
    headers: {'Content-Type': 'application/json', Accept: 'application/json'},
    body: JSON.stringify({refs: cleanRefs}),
  });
  if (!resp.ok) return [];
  const payload = (await resp.json()) as {
    orders?: Array<{
      id: string;
      orderNumber: string;
      status: OrderRecord['status'];
      paymentStatus?: string;
      totalPkr?: number;
      riderId?: string;
      riderName?: string;
      dispatchedAt?: string;
      deliveredAt?: string;
      completedAt?: string;
      updatedAt?: string;
    }>;
  };
  return Array.isArray(payload.orders) ? payload.orders : [];
}

export async function fetchRiderStateViaServerProxy(
  firebaseIdToken: string,
): Promise<{rider: RiderRecord | null; assignments: RiderAssignment[]; riders?: RiderRecord[]}> {
  const cleanToken = String(firebaseIdToken || '').trim();
  if (!cleanToken) throw new Error('Missing Firebase ID token.');
  const resp = await fetch('/api/ops/rider-assignments', {
    method: 'GET',
    headers: {Authorization: `Bearer ${cleanToken}`, Accept: 'application/json'},
  });
  if (!resp.ok) {
    const body = (await resp.json().catch(() => ({}))) as {error?: string};
    throw new Error(body.error || `HTTP ${resp.status}`);
  }
  const payload = (await resp.json()) as {
    rider?: RiderRecord | null;
    riders?: RiderRecord[];
    assignments?: RiderAssignment[];
  };
  return {
    rider: payload.rider ?? null,
    riders: payload.riders,
    assignments: Array.isArray(payload.assignments) ? payload.assignments : [],
  };
}

export async function assignRiderViaServerProxy(
  firebaseIdToken: string,
  params: {orderId: string; riderId: string; allowReassign?: boolean},
): Promise<{assignmentId: string; orderId: string; riderId: string}> {
  const cleanToken = String(firebaseIdToken || '').trim();
  if (!cleanToken) throw new Error('Missing Firebase ID token.');
  const resp = await fetch('/api/ops/rider-assign', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cleanToken}`,
      Accept: 'application/json',
    },
    body: JSON.stringify(params),
  });
  const body = (await resp.json().catch(() => ({}))) as {
    error?: string;
    assignmentId?: string;
    orderId?: string;
    riderId?: string;
  };
  if (!resp.ok) {
    throw new Error(body.error || `HTTP ${resp.status}`);
  }
  return {
    assignmentId: String(body.assignmentId || ''),
    orderId: String(body.orderId || params.orderId),
    riderId: String(body.riderId || params.riderId),
  };
}

export async function updateRiderStatusViaServerProxy(
  firebaseIdToken: string,
  params: {
    assignmentId: string;
    orderId?: string;
    nextStatus: RiderAssignment['status'];
    isCod?: boolean;
    collectedCashPkr?: number;
    cashHandoverStatus?: RiderAssignment['cashHandoverStatus'];
    failureReason?: string;
    declineReason?: string;
  },
): Promise<void> {
  const cleanToken = String(firebaseIdToken || '').trim();
  if (!cleanToken) throw new Error('Missing Firebase ID token.');
  const resp = await fetch('/api/ops/rider-status', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cleanToken}`,
      Accept: 'application/json',
    },
    body: JSON.stringify(params),
  });
  if (!resp.ok) {
    const body = (await resp.json().catch(() => ({}))) as {error?: string};
    throw new Error(body.error || `HTTP ${resp.status}`);
  }
}

// ============================================================================
// 6. ATOMIC TABLE MANAGEMENT RPC WRAPPERS (Migration 006)
// ============================================================================

export async function tableOpenOrderSupabase(params: {
  tableRef: string;
  items: OrderLineItem[];
  guestCount: number;
  serverName?: string;
  notes?: string;
  channel?: 'counter_app' | 'waiter_app' | 'pos_walkin';
  idempotencyKey?: string;
  expectedVersion?: number;
}): Promise<{orderId: string; orderNumber: string; totalPkr: number; tableVersion: number}> {
  const supabase = requireClient();
  const payloadItems = params.items.map((item) => ({
    line_id: item.lineId,
    item_id: item.itemId,
    name: item.name,
    unit_price_pkr: item.unitPricePkr,
    quantity: item.quantity,
    line_total_pkr: item.lineTotalPkr,
    department: item.department || null,
    note: item.note || null,
    modifiers: item.modifiers || [],
  }));
  const {data, error} = await supabase.rpc('table_open_order', {
    p_table_ref: params.tableRef,
    p_items: payloadItems,
    p_guest_count: params.guestCount,
    p_server_name: params.serverName ?? null,
    p_notes: params.notes ?? null,
    p_channel: params.channel ?? 'counter_app',
    p_idempotency_key: params.idempotencyKey ?? null,
    p_expected_version: params.expectedVersion ?? null,
  });
  if (error) throw new Error(formatSupabaseFriendlyError(error));
  const res = (data || {}) as Record<string, unknown>;
  return {
    orderId: String(res.order_id || ''),
    orderNumber: String(res.order_number || ''),
    totalPkr: Number(res.total_pkr || 0),
    tableVersion: Number(res.table_version || 1),
  };
}

export async function tableAddItemsSupabase(params: {
  tableRef: string;
  items: OrderLineItem[];
  note?: string;
  actorSource?: string;
  expectedVersion?: number;
}): Promise<{orderId: string; orderNumber: string; totalPkr: number; batchId: string; tableVersion: number}> {
  const supabase = requireClient();
  const payloadItems = params.items.map((item) => ({
    line_id: item.lineId,
    item_id: item.itemId,
    name: item.name,
    unit_price_pkr: item.unitPricePkr,
    quantity: item.quantity,
    line_total_pkr: item.lineTotalPkr,
    department: item.department || null,
    note: item.note || null,
    modifiers: item.modifiers || [],
  }));
  const {data, error} = await supabase.rpc('table_add_items', {
    p_table_ref: params.tableRef,
    p_items: payloadItems,
    p_note: params.note ?? null,
    p_actor_source: params.actorSource ?? 'counter_app',
    p_expected_version: params.expectedVersion ?? null,
  });
  if (error) throw new Error(formatSupabaseFriendlyError(error));
  const res = (data || {}) as Record<string, unknown>;
  return {
    orderId: String(res.order_id || ''),
    orderNumber: String(res.order_number || ''),
    totalPkr: Number(res.total_pkr || 0),
    batchId: String(res.batch_id || ''),
    tableVersion: Number(res.table_version || 1),
  };
}

export async function tableUpdateGuestsSupabase(
  tableRef: string,
  guestCount: number,
  expectedVersion?: number,
): Promise<void> {
  const supabase = requireClient();
  const {error} = await supabase.rpc('table_update_guests', {
    p_table_ref: tableRef,
    p_guest_count: Math.max(0, Math.round(guestCount)),
    p_expected_version: expectedVersion ?? null,
  });
  if (error) throw new Error(formatSupabaseFriendlyError(error));
}

export async function tableTransferSupabase(
  fromTableRef: string,
  toTableRef: string,
  note?: string,
  expectedVersion?: number,
): Promise<void> {
  const supabase = requireClient();
  const {error} = await supabase.rpc('table_transfer', {
    p_from_table_ref: fromTableRef,
    p_to_table_ref: toTableRef,
    p_note: note ?? null,
    p_expected_version: expectedVersion ?? null,
  });
  if (error) throw new Error(formatSupabaseFriendlyError(error));
}

export async function tableMergeSupabase(
  sourceTableRef: string,
  destTableRef: string,
  note?: string,
): Promise<{destOrderId: string; destOrderNumber: string; mergedTotalPkr: number}> {
  const supabase = requireClient();
  const {data, error} = await supabase.rpc('table_merge', {
    p_source_table_ref: sourceTableRef,
    p_dest_table_ref: destTableRef,
    p_note: note ?? null,
  });
  if (error) throw new Error(formatSupabaseFriendlyError(error));
  const res = (data || {}) as Record<string, unknown>;
  return {
    destOrderId: String(res.dest_order_id || ''),
    destOrderNumber: String(res.dest_order_number || ''),
    mergedTotalPkr: Number(res.merged_total_pkr || 0),
  };
}

export async function tableSplitBillSupabase(
  tableRef: string,
  lineIds: string[],
  note?: string,
): Promise<{originalTotalPkr: number; splitOrderId: string; splitOrderNumber: string; splitTotalPkr: number}> {
  const supabase = requireClient();
  const {data, error} = await supabase.rpc('table_split_bill', {
    p_table_ref: tableRef,
    p_line_ids: lineIds,
    p_note: note ?? null,
  });
  if (error) throw new Error(formatSupabaseFriendlyError(error));
  const res = (data || {}) as Record<string, unknown>;
  return {
    originalTotalPkr: Number(res.original_total_pkr || 0),
    splitOrderId: String(res.split_order_id || ''),
    splitOrderNumber: String(res.split_order_number || ''),
    splitTotalPkr: Number(res.split_total_pkr || 0),
  };
}

export async function tableMoveItemSupabase(
  sourceTableRef: string,
  destTableRef: string,
  lineId: string,
): Promise<void> {
  const supabase = requireClient();
  const {error} = await supabase.rpc('table_move_item', {
    p_source_table_ref: sourceTableRef,
    p_dest_table_ref: destTableRef,
    p_line_id: lineId,
  });
  if (error) throw new Error(formatSupabaseFriendlyError(error));
}

export async function tableFreeSupabase(params: {
  tableRef: string;
  mode: 'orphan' | 'force' | 'release';
  reason?: string;
  acknowledgeUnpaid?: boolean;
  expectedVersion?: number;
}): Promise<{previousOrderId?: string}> {
  const supabase = requireClient();
  const {data, error} = await supabase.rpc('table_free', {
    p_table_ref: params.tableRef,
    p_mode: params.mode,
    p_reason: params.reason ?? null,
    p_acknowledge_unpaid: Boolean(params.acknowledgeUnpaid),
    p_expected_version: params.expectedVersion ?? null,
  });
  if (!error) {
    const res = (data || {}) as Record<string, unknown>;
    return {previousOrderId: res.previous_order_id ? String(res.previous_order_id) : undefined};
  }

  // Fallback direct table clear if the live DB uses restaurant_tables (table_id) or lacks the RPC
  if (isMissingRelationOrFnError(error)) {
    const cleanRef = String(params.tableRef || '').trim();
    const clearPatch = {
      status: 'free',
      active_order_id: null,
      guest_count: 0,
      server_name: null,
    };
    const restRes = await supabase
      .from('restaurant_tables')
      .update(clearPatch)
      .eq('table_id', cleanRef);
    if (!restRes.error) return {};

    const diningCol = isUuid(cleanRef) ? 'id' : 'external_id';
    const diningRes = await supabase
      .from('dining_tables')
      .update({...clearPatch, active_order_external_id: null, occupied_since: null})
      .eq(diningCol, cleanRef);
    if (!diningRes.error) return {};
  }

  throw new Error(formatSupabaseFriendlyError(error));
}

export async function tableReserveSupabase(
  tableRef: string,
  reservedFor: DiningTable['reservedFor'] | null,
  expectedVersion?: number,
): Promise<void> {
  const supabase = requireClient();
  const {error} = await supabase.rpc('table_reserve', {
    p_table_ref: tableRef,
    p_reserved_for: reservedFor ?? null,
    p_expected_version: expectedVersion ?? null,
  });
  if (error) throw new Error(formatSupabaseFriendlyError(error));
}

export async function tableSettleSupabase(params: {
  tableRef: string;
  paymentMethod: string;
  amountPkr: number;
  idempotencyKey: string;
  discountPkr?: number;
  completeAndFree?: boolean;
  note?: string;
}): Promise<void> {
  const supabase = requireClient();
  const {error} = await supabase.rpc('table_settle', {
    p_table_ref: params.tableRef,
    p_payment_method: params.paymentMethod,
    p_amount_pkr: Math.max(0, Math.round(params.amountPkr)),
    p_idempotency_key: params.idempotencyKey,
    p_discount_pkr: params.discountPkr ?? null,
    p_complete_and_free: params.completeAndFree !== false,
    p_note: params.note ?? null,
  });
  if (error) throw new Error(formatSupabaseFriendlyError(error));
}

export async function tableSetCleaningSupabase(
  tableRef: string,
  needsCleaning: boolean,
): Promise<void> {
  const supabase = requireClient();
  const {error} = await supabase.rpc('table_set_cleaning', {
    p_table_ref: tableRef,
    p_needs_cleaning: needsCleaning,
  });
  if (error) throw new Error(formatSupabaseFriendlyError(error));
}

export async function tableUpdateMetaSupabase(params: {
  tableRef: string;
  label?: string;
  seats?: number;
  shape?: 'round' | 'square';
}): Promise<void> {
  const supabase = requireClient();
  const {error} = await supabase.rpc('table_update_meta', {
    p_table_ref: params.tableRef,
    p_label: params.label ?? null,
    p_seats: params.seats ?? null,
    p_shape: params.shape ?? null,
  });
  if (error) throw new Error(formatSupabaseFriendlyError(error));
}

export async function repairTableOrphansSupabase(
  dryRun = false,
): Promise<{freedCount: number; relinkedCount: number; issuesCount: number}> {
  const supabase = requireClient();
  const {data, error} = await supabase.rpc('table_repair_orphans', {p_dry_run: dryRun});
  if (error) throw new Error(formatSupabaseFriendlyError(error));
  const res = (data || {}) as Record<string, unknown>;
  const issues = Array.isArray(res.issues) ? res.issues : [];
  return {
    freedCount: Number(res.freed_count || 0),
    relinkedCount: Number(res.relinked_count || 0),
    issuesCount: issues.length,
  };
}

export async function fetchStaffAccessByEmailSupabase(
  email: string,
  firebaseIdToken?: string,
): Promise<AuthorizedStaffEmail | null> {
  const clean = email.trim().toLowerCase();
  if (!clean) return null;
  if (firebaseIdToken) {
    const res = await fetchMyStaffAccessViaServerProxy(firebaseIdToken);
    return res.record;
  }
  const supabase = requireClient();
  const {data, error} = await supabase
    .from('staff_access')
    .select('*')
    .eq('email', clean)
    .maybeSingle();
  if (error) throw new Error(formatSupabaseFriendlyError(error));
  return data ? mapSupabaseRowToStaffAccess(data as Record<string, unknown>) : null;
}

export async function checkSupabaseOpsHealth(): Promise<{
  reachable: boolean;
  latencyMs: number;
  error?: string;
}> {
  const start = Date.now();
  try {
    const supabase = requireClient();
    const restProbe = await supabase.from('restaurant_tables').select('table_id', {count: 'exact', head: true});
    if (!restProbe.error) {
      return {reachable: true, latencyMs: Date.now() - start};
    }
    const {error} = await supabase.from('dining_tables').select('id', {count: 'exact', head: true});
    const latencyMs = Date.now() - start;
    if (error) {
      return {reachable: false, latencyMs, error: formatSupabaseFriendlyError(restProbe.error || error)};
    }
    return {reachable: true, latencyMs};
  } catch (err) {
    return {
      reachable: false,
      latencyMs: Date.now() - start,
      error: err instanceof Error ? err.message : 'Supabase unreachable.',
    };
  }
}

export async function softDeleteOrderViaServerProxy(params: {
  firebaseIdToken: string;
  orderId: string;
  reason: string;
}): Promise<{ok: boolean; orderId: string; deletedAt: string; deletedBy: string; deleteReason: string}> {
  const resp = await fetch('/api/ops/orders/soft-delete', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.firebaseIdToken}`,
    },
    body: JSON.stringify({
      orderId: params.orderId,
      reason: params.reason,
    }),
  });
  const body = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    orderId?: string;
    deletedAt?: string;
    deletedBy?: string;
    deleteReason?: string;
    error?: string;
  };
  if (!resp.ok || !body.ok) {
    throw new Error(body.error || `Archive/delete request failed (${resp.status}).`);
  }
  return {
    ok: true,
    orderId: String(body.orderId || params.orderId),
    deletedAt: String(body.deletedAt || new Date().toISOString()),
    deletedBy: String(body.deletedBy || ''),
    deleteReason: String(body.deleteReason || params.reason),
  };
}

// ============================================================================
// 8. SERVER-SIDE STAFF ACCESS CONTROL & SELF-AUTH PROXIES (FIREBASE -> SERVICE_ROLE)
// ============================================================================

export interface ServerStaffSelfAuthResponse {
  ok: boolean;
  authorized: boolean;
  isOwner: boolean;
  firebaseUid: string;
  email: string;
  roles: AuthorizedStaffEmail['roles'];
  permissions: NonNullable<AuthorizedStaffEmail['permissions']>;
  record: AuthorizedStaffEmail | null;
  denialReason?: string;
}

export async function fetchMyStaffAccessViaServerProxy(
  firebaseIdToken: string,
  portal?: 'customer' | 'admin' | 'counter' | 'waiter' | 'rider',
): Promise<ServerStaffSelfAuthResponse> {
  const query = portal ? `?portal=${encodeURIComponent(portal)}` : '';
  const resp = await fetch(`/api/ops/staff-access/me${query}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${firebaseIdToken}`,
    },
  });
  const body = (await resp.json().catch(() => ({}))) as Partial<ServerStaffSelfAuthResponse> & {
    error?: string;
  };
  if (!resp.ok || !body.ok) {
    throw new Error(body.error || `Unable to verify staff authorization (${resp.status}).`);
  }
  return {
    ok: true,
    authorized: Boolean(body.authorized),
    isOwner: Boolean(body.isOwner),
    firebaseUid: String(body.firebaseUid || ''),
    email: String(body.email || ''),
    roles: Array.isArray(body.roles) ? body.roles : [],
    permissions: (body.permissions || {}) as NonNullable<AuthorizedStaffEmail['permissions']>,
    record: (body.record as AuthorizedStaffEmail | null) || null,
    denialReason: body.denialReason,
  };
}

export async function fetchAllStaffAccessViaServerProxy(
  firebaseIdToken: string,
  filters?: {search?: string; role?: string; status?: string},
): Promise<AuthorizedStaffEmail[]> {
  const params = new URLSearchParams();
  if (filters?.search?.trim()) params.set('search', filters.search.trim());
  if (filters?.role && filters.role !== 'all') params.set('role', filters.role);
  if (filters?.status && filters.status !== 'all') params.set('status', filters.status);
  const qs = params.toString() ? `?${params.toString()}` : '';
  const resp = await fetch(`/api/ops/staff-access${qs}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${firebaseIdToken}`,
    },
  });
  const body = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    staff?: AuthorizedStaffEmail[];
    error?: string;
  };
  if (!resp.ok || !body.ok) {
    throw new Error(body.error || `Unable to load staff access records (${resp.status}).`);
  }
  return Array.isArray(body.staff) ? body.staff : [];
}

export async function upsertStaffAccessViaServerProxy(
  firebaseIdToken: string,
  payload: Partial<AuthorizedStaffEmail> & {email: string},
): Promise<{record: AuthorizedStaffEmail; created: boolean}> {
  const resp = await fetch('/api/ops/staff-access', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${firebaseIdToken}`,
    },
    body: JSON.stringify(payload),
  });
  const body = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    created?: boolean;
    record?: AuthorizedStaffEmail;
    error?: string;
  };
  if (!resp.ok || !body.ok || !body.record) {
    throw new Error(body.error || `Unable to save staff access record (${resp.status}).`);
  }
  return {record: body.record, created: Boolean(body.created)};
}

export async function updateStaffAccessViaServerProxy(
  firebaseIdToken: string,
  email: string,
  patch: Partial<AuthorizedStaffEmail> & {reason?: string},
): Promise<AuthorizedStaffEmail> {
  const cleanEmail = email.trim().toLowerCase();
  const resp = await fetch(`/api/ops/staff-access/${encodeURIComponent(cleanEmail)}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${firebaseIdToken}`,
    },
    body: JSON.stringify(patch),
  });
  const body = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    record?: AuthorizedStaffEmail;
    error?: string;
  };
  if (!resp.ok || !body.ok || !body.record) {
    throw new Error(body.error || `Unable to update staff access record (${resp.status}).`);
  }
  return body.record;
}

export async function deleteStaffAccessViaServerProxy(
  firebaseIdToken: string,
  email: string,
  reason?: string,
): Promise<{deletedEmail: string}> {
  const cleanEmail = email.trim().toLowerCase();
  const resp = await fetch(`/api/ops/staff-access/${encodeURIComponent(cleanEmail)}`, {
    method: 'DELETE',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${firebaseIdToken}`,
    },
    body: JSON.stringify({reason: reason || 'Removed by Owner'}),
  });
  const body = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    deletedEmail?: string;
    error?: string;
  };
  if (!resp.ok || !body.ok) {
    throw new Error(body.error || `Unable to remove staff access record (${resp.status}).`);
  }
  return {deletedEmail: String(body.deletedEmail || cleanEmail)};
}


