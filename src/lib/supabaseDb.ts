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
  OrderLineItem,
  OrderRecord,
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
}> {
  const supabase = requireClient();
  const [settingsRes, catRes, itemRes, offerRes, floorRes, tableRes] = await Promise.all([
    supabase.from('restaurant_settings').select('*').eq('id', 'main').maybeSingle(),
    supabase.from('menu_categories').select('*').order('sort_order', {ascending: true}),
    supabase.from('menu_items').select('*').order('sort_order', {ascending: true}),
    supabase.from('daily_offers').select('*').order('created_at', {ascending: false}),
    supabase.from('floors').select('*').order('sort_order', {ascending: true}),
    supabase.from('dining_tables').select('*').order('table_number', {ascending: true}),
  ]);

  return {
    settings: settingsRes.data ? mapSupabaseRowToSettings(settingsRes.data as Record<string, unknown>) : null,
    categories: (catRes.data || []).map((r) => mapSupabaseRowToCategory(r as Record<string, unknown>)),
    menuItems: (itemRes.data || []).map((r) => mapSupabaseRowToMenuItem(r as Record<string, unknown>)),
    dailyOffers: (offerRes.data || []).map((r) => mapSupabaseRowToDailyOffer(r as Record<string, unknown>)),
    floors: (floorRes.data || []).map((r) => mapSupabaseRowToFloor(r as Record<string, unknown>)),
    tables: (tableRes.data || []).map((r) => mapSupabaseRowToTable(r as Record<string, unknown>)),
  };
}

export async function fetchSupabaseOrderTracking(orderNumberOrId: string): Promise<PublicOrderTracking | null> {
  const supabase = requireClient();
  const clean = orderNumberOrId.trim();
  const {data, error} = await supabase
    .from('public_order_tracking')
    .select('*')
    .or(`order_number.eq.${clean},external_id.eq.${clean}`)
    .maybeSingle();
  if (error) throw new Error(formatSupabaseFriendlyError(error));
  return data ? mapSupabaseRowToPublicTracking(data as Record<string, unknown>) : null;
}

// ============================================================================
// 2. FULL PORTAL SNAPSHOT LOADERS (Admin, Counter, Waiter, Rider)
// ============================================================================

export async function fetchSupabaseOrders(limit = 300): Promise<OrderRecord[]> {
  const supabase = requireClient();
  const {data, error} = await supabase
    .from('orders')
    .select('*, order_items(*), payments(*)')
    .order('created_at', {ascending: false})
    .limit(limit);
  if (error) throw new Error(formatSupabaseFriendlyError(error));
  return (data || []).map((r) => mapSupabaseRowToOrder(r as Record<string, unknown>));
}

export async function fetchSupabaseStaffPortalData(): Promise<{
  orders: OrderRecord[];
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
}> {
  const supabase = requireClient();

  // Execute safe parallel queries; tolerate restricted tables for non-admin roles via RLS
  const safeQuery = async <T,>(
    promise: PromiseLike<{data: unknown[] | null; error: unknown}>,
    mapper: (row: Record<string, unknown>) => T,
  ): Promise<T[]> => {
    try {
      const {data, error} = await promise;
      if (error || !Array.isArray(data)) return [];
      return data.map((row) => mapper(row as Record<string, unknown>));
    } catch {
      return [];
    }
  };

  const [
    orders,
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
    fetchSupabaseOrders(350).catch(() => []),
    safeQuery(supabase.from('customers').select('*').order('updated_at', {ascending: false}).limit(400), mapSupabaseRowToCustomer),
    safeQuery(supabase.from('khata_transactions').select('*').order('created_at', {ascending: false}).limit(300), mapSupabaseRowToKhataTx),
    safeQuery(supabase.from('riders').select('*').order('name', {ascending: true}), mapSupabaseRowToRider),
    safeQuery(supabase.from('rider_assignments').select('*').order('assigned_at', {ascending: false}).limit(250), mapSupabaseRowToRiderAssignment),
    safeQuery(supabase.from('waiters').select('*').order('name', {ascending: true}), mapSupabaseRowToWaiter),
    safeQuery(supabase.from('staff_access').select('*').order('updated_at', {ascending: false}), mapSupabaseRowToStaffAccess),
    safeQuery(supabase.from('staff_members').select('*').order('name', {ascending: true}), mapSupabaseRowToStaffMember),
    safeQuery(supabase.from('staff_attendance').select('*').order('date_key', {ascending: false}).limit(300), mapSupabaseRowToAttendance),
    safeQuery(supabase.from('inventory_items').select('*').order('name', {ascending: true}), mapSupabaseRowToInventoryItem),
    safeQuery(supabase.from('stock_movements').select('*').order('created_at', {ascending: false}).limit(250), mapSupabaseRowToStockMovement),
    safeQuery(supabase.from('suppliers').select('*').order('name', {ascending: true}), mapSupabaseRowToSupplier),
    safeQuery(supabase.from('expenses').select('*').order('created_at', {ascending: false}).limit(300), mapSupabaseRowToExpense),
    safeQuery(supabase.from('cash_sessions').select('*').order('opened_at', {ascending: false}).limit(60), mapSupabaseRowToCashSession),
    safeQuery(supabase.from('print_jobs').select('*').order('created_at', {ascending: false}).limit(150), mapSupabaseRowToPrintJob),
    safeQuery(supabase.from('notifications').select('*').order('created_at', {ascending: false}).limit(150), mapSupabaseRowToNotification),
    safeQuery(supabase.from('held_sales').select('*').order('created_at', {ascending: false}).limit(50), mapSupabaseRowToHeldSale),
  ]);

  return {
    orders,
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

export async function transitionOrderStageSupabase(
  orderIdOrExternalId: string,
  nextStatus: OrderStatus,
  note?: string,
): Promise<{orderId: string; fromStatus: string; toStatus: string; orderRevision: number}> {
  const supabase = requireClient();
  const orderUuid = await resolveOrderUuidSupabase(orderIdOrExternalId);
  const {data, error} = await supabase.rpc('rpc_transition_order_stage', {
    p_order_id: orderUuid,
    p_next_status: nextStatus,
    p_note: note ?? null,
  });
  if (error) throw new Error(formatSupabaseFriendlyError(error));
  const res = (data || {}) as Record<string, unknown>;
  return {
    orderId: String(res.order_id || orderUuid),
    fromStatus: String(res.from_status || ''),
    toStatus: String(res.to_status || nextStatus),
    orderRevision: Number(res.order_revision || 1),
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
    const {data} = await supabase
      .from('customers')
      .select('id')
      .or(`external_id.eq.${params.customerId},phone.eq.${params.customerId}`)
      .maybeSingle();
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
  tables: 'dining_tables',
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
    case 'tables':
      row = mapTableToSupabaseRow({...(payload as unknown as DiningTable), id: docId});
      break;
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
      const mappedOrder = mapOrderToSupabaseRow(orderPayload);
      const {data: savedOrder, error: ordErr} = await supabase
        .from('orders')
        .upsert(mappedOrder, {onConflict: 'external_id'})
        .select('id')
        .single();
      if (ordErr) throw new Error(formatSupabaseFriendlyError(ordErr));
      if (Array.isArray(orderPayload.items) && orderPayload.items.length > 0 && savedOrder) {
        const orderUuid = String((savedOrder as {id: string}).id);
        await supabase.from('order_items').delete().eq('order_id', orderUuid);
        const itemRows = orderPayload.items.map((it) => mapOrderItemToSupabaseRow(orderUuid, it));
        await supabase.from('order_items').insert(itemRows);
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

  await supabase
    .from('riders')
    .update({
      last_lat: lat,
      last_lng: lng,
      location_accuracy_meters: accuracyMeters ?? null,
      last_seen_at: now,
      is_online: true,
    })
    .eq(matchCol, riderIdOrEmail);

  if (activeOrderId) {
    const orderUuid = await resolveOrderUuidSupabase(activeOrderId).catch(() => null);
    if (orderUuid) {
      await Promise.all([
        supabase
          .from('rider_assignments')
          .update({rider_lat: lat, rider_lng: lng, rider_location_updated_at: now})
          .eq('order_id', orderUuid),
        supabase
          .from('public_order_tracking')
          .update({rider_lat: lat, rider_lng: lng, rider_location_updated_at: now})
          .eq('order_id', orderUuid),
      ]);
    }
  }
}

export async function updateRiderAssignmentStatusSupabase(
  assignmentId: string,
  nextStatus: RiderAssignment['status'],
  extra?: Partial<{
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
  const {error} = await supabase.from('rider_assignments').update(patch).eq(col, assignmentId);
  if (error) throw new Error(formatSupabaseFriendlyError(error));
}
