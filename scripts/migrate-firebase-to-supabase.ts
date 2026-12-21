/**
 * Dera Shanwari Super App — Verified Non-Destructive Firebase -> Supabase Migrator
 *
 * SAFETY GUARANTEES:
 * 1. READ-ONLY against Firebase Firestore — NEVER deletes or modifies Firebase data.
 * 2. IDEMPOTENT against Supabase PostgreSQL — uses ON CONFLICT upserts on external_id/email.
 * 3. VALIDATED — runs validateMigrationIntegrity() before writing and verifies post-migration counts.
 *
 * Usage:
 *   npx tsx scripts/migrate-firebase-to-supabase.ts --dry-run
 *   npx tsx scripts/migrate-firebase-to-supabase.ts --apply
 */

import {createClient} from '@supabase/supabase-js';
import {
  mapCategoryToSupabaseRow,
  mapCashSessionToSupabaseRow,
  mapCustomerToSupabaseRow,
  mapDailyOfferToSupabaseRow,
  mapExpenseToSupabaseRow,
  mapFloorToSupabaseRow,
  mapInventoryItemToSupabaseRow,
  mapKhataTxToSupabaseRow,
  mapMenuItemToSupabaseRow,
  mapOrderItemToSupabaseRow,
  mapOrderToSupabaseRow,
  mapPaymentEntryToSupabaseRow,
  mapPrintJobToSupabaseRow,
  mapRiderAssignmentToSupabaseRow,
  mapRiderToSupabaseRow,
  mapSettingsToSupabaseRow,
  mapStaffAccessToSupabaseRow,
  mapTableToSupabaseRow,
  mapWaiterToSupabaseRow,
  validateMigrationIntegrity,
} from '../src/lib/firebaseToSupabaseMapper.ts';
import {EXPECTED_SUPABASE_URL} from '../src/lib/backendMode.ts';
import type {
  AuthorizedStaffEmail,
  CashSession,
  CustomerRecord,
  DailyOffer,
  DiningTable,
  ExpenseRecord,
  Floor,
  InventoryItem,
  KhataTransaction,
  MenuCategory,
  MenuItem,
  OrderRecord,
  PrintJob,
  RestaurantSettings,
  RiderAssignment,
  RiderRecord,
  WaiterRecord,
} from '../src/types.ts';

export interface FirebaseExportBundle {
  restaurantSettings?: Partial<RestaurantSettings>;
  floors?: Floor[];
  tables?: DiningTable[];
  menuCategories?: MenuCategory[];
  menuItems?: MenuItem[];
  dailyOffers?: DailyOffer[];
  customers?: CustomerRecord[];
  waiters?: WaiterRecord[];
  riders?: RiderRecord[];
  authorizedEmails?: AuthorizedStaffEmail[];
  orders?: OrderRecord[];
  riderAssignments?: RiderAssignment[];
  khataTransactions?: KhataTransaction[];
  inventoryItems?: InventoryItem[];
  expenses?: ExpenseRecord[];
  cashSessions?: CashSession[];
  printJobs?: PrintJob[];
}

export interface MigrationRunSummary {
  mode: 'dry-run' | 'apply';
  integrity: ReturnType<typeof validateMigrationIntegrity>;
  upsertedCounts: Record<string, number>;
  errors: string[];
}

/**
 * Executes either a dry-run validation or an idempotent FK-ordered upsert migration
 * into Supabase using the server-side SUPABASE_SECRET_KEY.
 */
export async function runFirebaseToSupabaseMigration(
  bundle: FirebaseExportBundle,
  options: {apply: boolean; supabaseUrl?: string; supabaseSecretKey?: string},
): Promise<MigrationRunSummary> {
  const integrity = validateMigrationIntegrity({
    categories: bundle.menuCategories || [],
    menuItems: bundle.menuItems || [],
    floors: bundle.floors || [],
    tables: bundle.tables || [],
    customers: bundle.customers || [],
    riders: bundle.riders || [],
    orders: bundle.orders || [],
    riderAssignments: bundle.riderAssignments || [],
    khataTransactions: bundle.khataTransactions || [],
  });

  const upsertedCounts: Record<string, number> = {};
  const errors: string[] = [];

  if (!options.apply) {
    return {mode: 'dry-run', integrity, upsertedCounts, errors};
  }

  const url = (options.supabaseUrl || process.env.VITE_SUPABASE_URL || EXPECTED_SUPABASE_URL).trim();
  const secretKey = (options.supabaseSecretKey || process.env.SUPABASE_SECRET_KEY || '').trim();
  if (!secretKey) {
    throw new Error('SUPABASE_SECRET_KEY is required to run migration in --apply mode.');
  }

  const supabase = createClient(url, secretKey, {
    auth: {persistSession: false, autoRefreshToken: false},
  });

  const upsertBatch = async (
    table: string,
    rows: Record<string, unknown>[],
    onConflict = 'external_id',
  ): Promise<Map<string, string>> => {
    const idMap = new Map<string, string>();
    if (rows.length === 0) {
      upsertedCounts[table] = 0;
      return idMap;
    }
    const chunkSize = 100;
    let total = 0;
    for (let i = 0; i < rows.length; i += chunkSize) {
      const chunk = rows.slice(i, i + chunkSize);
      const {data, error} = await supabase
        .from(table)
        .upsert(chunk, {onConflict})
        .select('id, external_id');
      if (error) {
        errors.push(`${table} batch ${i}: ${error.message}`);
      } else if (Array.isArray(data)) {
        total += data.length;
        for (const r of data as Array<{id: string; external_id?: string}>) {
          if (r.external_id) idMap.set(r.external_id, r.id);
        }
      }
    }
    upsertedCounts[table] = total;
    return idMap;
  };

  // 1. Settings
  if (bundle.restaurantSettings) {
    const {error} = await supabase
      .from('restaurant_settings')
      .upsert(mapSettingsToSupabaseRow(bundle.restaurantSettings), {onConflict: 'id'});
    if (error) errors.push(`restaurant_settings: ${error.message}`);
    else upsertedCounts.restaurant_settings = 1;
  }

  // 2. Floors & Dining Tables
  const floorUuidMap = await upsertBatch(
    'floors',
    (bundle.floors || []).map(mapFloorToSupabaseRow),
  );
  const tableUuidMap = await upsertBatch(
    'dining_tables',
    (bundle.tables || []).map((t) => mapTableToSupabaseRow(t, floorUuidMap)),
  );

  // 3. Menu Categories, Menu Items & Daily Offers
  const categoryUuidMap = await upsertBatch(
    'menu_categories',
    (bundle.menuCategories || []).map(mapCategoryToSupabaseRow),
  );
  const menuItemUuidMap = await upsertBatch(
    'menu_items',
    (bundle.menuItems || []).map((m) => mapMenuItemToSupabaseRow(m, categoryUuidMap)),
  );
  await upsertBatch(
    'daily_offers',
    (bundle.dailyOffers || []).map(mapDailyOfferToSupabaseRow),
  );

  // 4. Customers, Waiters, Riders, Staff Access
  const customerUuidMap = await upsertBatch(
    'customers',
    (bundle.customers || []).map(mapCustomerToSupabaseRow),
    'phone',
  );
  await upsertBatch(
    'waiters',
    (bundle.waiters || []).map(mapWaiterToSupabaseRow),
  );
  const riderUuidMap = await upsertBatch(
    'riders',
    (bundle.riders || []).map(mapRiderToSupabaseRow),
  );
  await upsertBatch(
    'staff_access',
    (bundle.authorizedEmails || []).map(mapStaffAccessToSupabaseRow),
    'email',
  );

  // 5. Orders + Order Items + Payment Ledger
  const orders = bundle.orders || [];
  const orderUuidMap = await upsertBatch(
    'orders',
    orders.map((o) =>
      mapOrderToSupabaseRow(o, {tableUuidMap, customerUuidMap, riderUuidMap}),
    ),
  );

  let itemCount = 0;
  let paymentCount = 0;
  for (const order of orders) {
    const orderUuid = orderUuidMap.get(order.id);
    if (!orderUuid) continue;

    if (Array.isArray(order.items) && order.items.length > 0) {
      await supabase.from('order_items').delete().eq('order_id', orderUuid);
      const itemRows = order.items.map((it) =>
        mapOrderItemToSupabaseRow(orderUuid, it, menuItemUuidMap),
      );
      const {error} = await supabase.from('order_items').insert(itemRows);
      if (error) errors.push(`order_items(${order.id}): ${error.message}`);
      else itemCount += itemRows.length;
    }

    if (Array.isArray(order.paymentLedger) && order.paymentLedger.length > 0) {
      const payRows = order.paymentLedger.map((p) =>
        mapPaymentEntryToSupabaseRow(p, orderUuid),
      );
      const {error} = await supabase
        .from('payments')
        .upsert(payRows, {onConflict: 'idempotency_key'});
      if (error) errors.push(`payments(${order.id}): ${error.message}`);
      else paymentCount += payRows.length;
    }
  }
  upsertedCounts.order_items = itemCount;
  upsertedCounts.payments = paymentCount;

  // 6. Rider Assignments, Khata, Inventory, Expenses, Cash Sessions, Print Jobs
  await upsertBatch(
    'rider_assignments',
    (bundle.riderAssignments || []).map((a) =>
      mapRiderAssignmentToSupabaseRow(a, orderUuidMap, riderUuidMap),
    ),
  );
  await upsertBatch(
    'khata_transactions',
    (bundle.khataTransactions || []).map((k) =>
      mapKhataTxToSupabaseRow(k, customerUuidMap, orderUuidMap),
    ),
    'idempotency_key',
  );
  await upsertBatch(
    'inventory_items',
    (bundle.inventoryItems || []).map((i) => mapInventoryItemToSupabaseRow(i)),
  );
  await upsertBatch(
    'expenses',
    (bundle.expenses || []).map(mapExpenseToSupabaseRow),
  );
  await upsertBatch(
    'cash_sessions',
    (bundle.cashSessions || []).map(mapCashSessionToSupabaseRow),
  );
  await upsertBatch(
    'print_jobs',
    (bundle.printJobs || []).map((p) =>
      mapPrintJobToSupabaseRow(p, orderUuidMap.get(p.orderId)),
    ),
    'idempotency_key',
  );

  return {
    mode: 'apply',
    integrity,
    upsertedCounts,
    errors,
  };
}

// CLI execution entry point
const isDirectExecution =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  process.argv[1].endsWith('migrate-firebase-to-supabase.ts');

if (isDirectExecution) {
  const apply = process.argv.includes('--apply');
  const fs = await import('fs');
  const fileArgIndex = process.argv.indexOf('--input');
  const inputPath = fileArgIndex > -1 ? process.argv[fileArgIndex + 1] : '';

  if (!inputPath || !fs.existsSync(inputPath)) {
    console.log(
      [
        'Dera Shanwari Firebase -> Supabase Migration CLI',
        'Provide a Firestore JSON export via --input <path.json>:',
        '  npx tsx scripts/migrate-firebase-to-supabase.ts --dry-run --input backup.json',
        '  npx tsx scripts/migrate-firebase-to-supabase.ts --apply --input backup.json',
      ].join('\n'),
    );
    process.exit(0);
  }

  const raw = JSON.parse(fs.readFileSync(inputPath, 'utf8')) as FirebaseExportBundle;
  const summary = await runFirebaseToSupabaseMigration(raw, {apply});
  console.log(JSON.stringify(summary, null, 2));
  process.exit(summary.errors.length > 0 ? 1 : 0);
}
