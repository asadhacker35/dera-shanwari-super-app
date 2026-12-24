import type {
  AdminRole,
  AiActionLog,
  AuthorizedStaffEmail,
  CashSession,
  CustomerRecord,
  DiningTable,
  ExpenseRecord,
  InventoryItem,
  MenuItem,
  OrderLineItem,
  OrderRecord,
  RestaurantSettings,
  RiderRecord,
  StaffRoleOption,
} from '../types';
import {isLockedOwnerEmail, normalizeEmailLower} from './adminResetHelpers';
import {
  computeCashDrawerSummary,
  resolveOpeningCashPkr,
  type BusinessCycleBounds,
} from './businessDay';
import {formatKarachiTime, formatPkr, generateOrderNumber, getKarachiDateKey} from './format';

export type AiResetScope =
  | 'expenses'
  | 'deliveries_and_cash'
  | 'riders'
  | 'orders'
  | 'non_owner_accounts'
  | 'all_zero';

export type AiActionType =
  | 'none'
  | 'get_table_status'
  | 'list_tables'
  | 'occupy_table'
  | 'create_table_order'
  | 'add_items_to_table'
  | 'update_order_item'
  | 'remove_items_from_table'
  | 'shift_table'
  | 'calculate_bill'
  | 'settle_free_table'
  | 'free_table_only'
  | 'print_table_kitchen'
  | 'print_table_bill'
  | 'get_kitchen_queue'
  | 'search_orders'
  | 'get_rider_status'
  | 'assign_rider'
  | 'get_sales_report'
  | 'get_inventory_status'
  | 'check_menu_price'
  | 'create_takeaway_order'
  | 'create_delivery_order'
  | 'update_order_status'
  | 'verify_payment'
  | 'generate_pdf_report'
  | 'grant_staff_access'
  | 'delete_staff_access'
  | 'delete_order_record'
  | 'delete_expense_record'
  | 'delete_rider_record'
  | 'delete_customer_record'
  | 'reset_records'
  | 'add_expense'
  | 'update_menu_item'
  | 'set_opening_cash';

export interface AiActionItemInput {
  menuItemId?: string;
  name: string;
  variantName?: string;
  quantity: number;
  note?: string;
}

export interface AiPosAction {
  type: AiActionType;
  tableNumber?: string;
  targetTableNumber?: string;
  guestCount?: number;
  paymentMethod?: string;
  customerName?: string;
  customerPhone?: string;
  deliveryAddress?: string;
  riderName?: string;
  riderId?: string;
  orderId?: string;
  orderQuery?: string;
  searchQuery?: string;
  dateRange?: 'today' | 'week' | 'month';
  targetStatus?: 'preparing' | 'ready' | 'served' | 'dispatched' | 'completed' | 'cancelled';
  paymentAction?: 'list_pending' | 'approve';
  tid?: string;
  exportPdf?: boolean;
  printMode?: 'kitchen' | 'customer' | 'both' | 'none';
  notes?: string;
  items?: AiActionItemInput[];
  /** Super Admin access & record management fields */
  targetEmail?: string;
  targetName?: string;
  staffRoles?: string[];
  expenseId?: string;
  expenseTitle?: string;
  expenseCategory?: string;
  amountPkr?: number;
  customerId?: string;
  resetScope?: AiResetScope;
  menuItemId?: string;
  menuItemName?: string;
  available?: boolean;
  /** Operator explicitly confirmed a gated/destructive action */
  confirmed?: boolean;
  /** Operator explicitly resolved conflict (e.g. confirmed adding to occupied table or settling unpaid table) */
  allowAddToOccupied?: boolean;
  confirmUnpaidSettle?: boolean;
}

export interface RoleCapabilities {
  role: AdminRole;
  canManageTables: boolean;
  canCreateDineInOrder: boolean;
  canEditOrRemoveItems: boolean;
  canPrintKitchen: boolean;
  canPrintCustomerBill: boolean;
  canSettleOrApprovePayment: boolean;
  canViewSalesAndReports: boolean;
  canAssignRider: boolean;
  canViewInventory: boolean;
  canViewKitchenQueue: boolean;
  canManageAdminRecords?: boolean;
}

export function getRoleCapabilities(role: AdminRole = 'cashier', isOwner = false): RoleCapabilities {
  if (isOwner) {
    return {
      role: 'owner',
      canManageTables: true,
      canCreateDineInOrder: true,
      canEditOrRemoveItems: true,
      canPrintKitchen: true,
      canPrintCustomerBill: true,
      canSettleOrApprovePayment: true,
      canViewSalesAndReports: true,
      canAssignRider: true,
      canViewInventory: true,
      canViewKitchenQueue: true,
      canManageAdminRecords: true,
    };
  }
  const effectiveRole: AdminRole = role === 'owner' ? 'cashier' : role;
  if (effectiveRole === 'manager') {
    return {
      role: 'manager',
      canManageTables: true,
      canCreateDineInOrder: true,
      canEditOrRemoveItems: true,
      canPrintKitchen: true,
      canPrintCustomerBill: true,
      canSettleOrApprovePayment: true,
      canViewSalesAndReports: false,
      canAssignRider: true,
      canViewInventory: true,
      canViewKitchenQueue: true,
    };
  }
  if (effectiveRole === 'cashier') {
    return {
      role: 'cashier',
      canManageTables: true,
      canCreateDineInOrder: true,
      canEditOrRemoveItems: true,
      canPrintKitchen: true,
      canPrintCustomerBill: true,
      canSettleOrApprovePayment: true,
      canViewSalesAndReports: false,
      canAssignRider: true,
      canViewInventory: true,
      canViewKitchenQueue: true,
    };
  }
  if (effectiveRole === 'waiter') {
    return {
      role: 'waiter',
      canManageTables: true,
      canCreateDineInOrder: true,
      canEditOrRemoveItems: false,
      canPrintKitchen: true,
      canPrintCustomerBill: false,
      canSettleOrApprovePayment: false,
      canViewSalesAndReports: false,
      canAssignRider: false,
      canViewInventory: false,
      canViewKitchenQueue: true,
    };
  }
  if (effectiveRole === 'kitchen') {
    return {
      role: 'kitchen',
      canManageTables: false,
      canCreateDineInOrder: false,
      canEditOrRemoveItems: false,
      canPrintKitchen: true,
      canPrintCustomerBill: false,
      canSettleOrApprovePayment: false,
      canViewSalesAndReports: false,
      canAssignRider: false,
      canViewInventory: true,
      canViewKitchenQueue: true,
    };
  }
  // accountant (financial summaries remain Super Admin only)
  return {
    role: effectiveRole,
    canManageTables: false,
    canCreateDineInOrder: false,
    canEditOrRemoveItems: false,
    canPrintKitchen: false,
    canPrintCustomerBill: false,
    canSettleOrApprovePayment: false,
    canViewSalesAndReports: false,
    canAssignRider: false,
    canViewInventory: true,
    canViewKitchenQueue: false,
  };
}

export interface PrinterStatusInfo {
  serialConnected: boolean;
  serialName: string | null;
  bridgeOnline: boolean;
  directHardwareReady: boolean;
  modeLabel: string;
}

export interface PrintOutcome {
  attempted: boolean;
  printerConnected: boolean;
  mode: 'usb_serial' | 'pos_bridge' | 'manual_fallback' | 'skipped' | 'failed';
  message: string;
}

export interface UndoDescriptor {
  kind: 'unoccupy_empty_table' | 'cancel_new_order' | 'revert_added_items';
  tableId?: string;
  tableNumber?: string;
  orderId?: string;
  addedLineIds?: string[];
  previousGuestCount?: number;
  label: string;
}

export interface ExecutedActionReceipt {
  badge: string;
  title: string;
  subtitle: string;
  order?: OrderRecord;
  itemsSummary: string[];
  totalPkr?: number;
  unmatchedItems?: string[];
  printOutcome?: PrintOutcome;
  duplicatePrevented?: boolean;
  blocked?: boolean;
  denied?: boolean;
  undo?: UndoDescriptor;
  idempotencyKey?: string;
  pdfExportRequest?: {
    period: 'daily' | 'weekly' | 'monthly';
  };
}

export type RiderLiveState = 'free' | 'picked_up' | 'assigned' | 'offline';

export interface RiderLiveStatusSummary {
  rider: RiderRecord;
  state: RiderLiveState;
  stateLabel: string;
  activeOrder?: OrderRecord;
}

export function classifyRiderLiveStatuses(
  riders: RiderRecord[],
  orders: OrderRecord[],
): RiderLiveStatusSummary[] {
  const openDeliveryOrders = orders.filter(
    (o) => !['completed', 'delivered', 'cancelled'].includes(o.status),
  );
  return riders.map((rider) => {
    const activeOrder =
      openDeliveryOrders.find((o) => o.riderId === rider.id) ||
      (rider.activeOrderId ? openDeliveryOrders.find((o) => o.id === rider.activeOrderId) : undefined);

    if (activeOrder) {
      const pickedUp =
        activeOrder.status === 'dispatched' ||
        Boolean(activeOrder.dispatchedAt);
      return {
        rider,
        state: pickedUp ? 'picked_up' : 'assigned',
        stateLabel: pickedUp ? 'Picked Up · On Delivery' : 'Assigned · Picking Up',
        activeOrder,
      };
    }

    if (rider.isOnline) {
      return {
        rider,
        state: 'free',
        stateLabel: 'Free · Online',
      };
    }

    return {
      rider,
      state: 'offline',
      stateLabel: 'Offline',
    };
  });
}

export interface ClarificationChoice {
  label: string;
  sublabel?: string;
  patchedAction: AiPosAction;
}

export interface AgentPlan {
  status: 'ready' | 'needs_confirmation' | 'needs_clarification' | 'blocked' | 'denied';
  action: AiPosAction;
  interpretedIntent: string;
  confidence: 'high' | 'medium' | 'low';
  reason?: string;
  confirmationPrompt?: string;
  table?: DiningTable;
  targetTable?: DiningTable;
  activeOrder?: OrderRecord;
  matchedLines: OrderLineItem[];
  unmatchedItems: {requested: string; suggestions: MenuItem[]}[];
  riderMatches: RiderRecord[];
  orderMatches: OrderRecord[];
  clarificationChoices?: ClarificationChoice[];
  idempotencyKey: string;
  replyPreview: string;
}

const URDU_DIGIT_MAP: Record<string, string> = {
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
};

const SPOKEN_NUMBER_WORDS: [RegExp, string][] = [
  [/\b(twenty|bees)\b|بیس/gi, '20'],
  [/\b(nineteen|unnees)\b|انیس/gi, '19'],
  [/\b(eighteen|atharah)\b|اٹھارہ/gi, '18'],
  [/\b(seventeen|satrah)\b|سترہ/gi, '17'],
  [/\b(sixteen|solah)\b|سولہ/gi, '16'],
  [/\b(fifteen|pandrah)\b|پندرہ/gi, '15'],
  [/\b(fourteen|chaudah)\b|چودہ/gi, '14'],
  [/\b(thirteen|terah)\b|تیرہ/gi, '13'],
  [/\b(twelve|barah|baara)\b|بارہ/gi, '12'],
  [/\b(eleven|gyarah|giyarah)\b|گیارہ/gi, '11'],
  [/\b(ten|das|dus)\b|دس/gi, '10'],
  [/\b(nine|nau|noo)\b|نو/gi, '9'],
  [/\b(eight|aath|ath)\b|آٹھ/gi, '8'],
  [/\b(seven|saat|sat)\b|سات/gi, '7'],
  [/\b(six|chhe|che|chay|chhey)\b|چھ/gi, '6'],
  [/\b(five|panch|paanch)\b|پانچ/gi, '5'],
  [/\b(four|char|chaar)\b|چار/gi, '4'],
  [/\b(three|teen)\b|تین/gi, '3'],
  [/\b(two|do)\b|دو/gi, '2'],
  [/\b(one|ek|aik|ak)\b|ایک/gi, '1'],
];

const URDU_POS_ALIASES: [RegExp, string][] = [
  [/ٹیبل|میز/g, ' table '],
  [/نمبر/g, ' number '],
  [/والی|والے|والا/g, ' wali '],
  [/بندوں|بندے|لوگوں|لوگ|مہمان|سیٹیں|سیٹوں|سیٹ/g, ' bande '],
  [/چکن\s*کڑاہی|چکن\s*کڑائی/g, ' chicken karahi '],
  [/مٹن\s*کڑاہی|مٹن\s*کڑائی/g, ' mutton karahi '],
  [/بیف\s*کڑاہی|بیف\s*کڑائی/g, ' beef karahi '],
  [/کڑاہی|کڑائی/g, ' karahi '],
  [/چکن\s*ہانڈی/g, ' chicken handi '],
  [/ہانڈی/g, ' handi '],
  [/گارلک\s*نان/g, ' garlic naan '],
  [/روغنی\s*نان/g, ' roghni naan '],
  [/سادہ\s*نان/g, ' plain naan '],
  [/نان/g, ' naan '],
  [/روٹیاں|روٹی/g, ' roti '],
  [/پراٹھے|پراٹھا/g, ' paratha '],
  [/زنگر\s*برگر|زنگر/g, ' zinger burger '],
  [/برگر/g, ' burger '],
  [/پیزا|پزا/g, ' pizza '],
  [/شوارما|شوارمہ/g, ' shawarma '],
  [/بریانی/g, ' biryani '],
  [/پلاؤ|پلاو/g, ' pulao '],
  [/رائتہ|رایتہ/g, ' raita '],
  [/سلاد/g, ' salad '],
  [/کولڈ\s*ڈرنک|بوتل|بوتلیں/g, ' cold drink '],
  [/پیپسی/g, ' pepsi '],
  [/چائے/g, ' tea '],
  [/پانی/g, ' water '],
  [/کھیر/g, ' kheer '],
  [/تکہ/g, ' tikka '],
  [/کباب/g, ' kabab '],
  [/بوٹی/g, ' boti '],
  [/فرائز/g, ' fries '],
  [/ہاف/g, ' half '],
  [/فل/g, ' full '],
  [/آکوپائی|اکوپائی|بزی|بٹھا/g, ' occupy '],
  [/فری|خالی|کلیئر/g, ' free '],
  [/پرچی|پرنٹ/g, ' print '],
  [/کچن/g, ' kitchen '],
  [/بل/g, ' bill '],
  [/ہٹا|نکال/g, ' remove '],
  [/شفٹ|تبدیل/g, ' shift '],
  [/ٹیک\s*اوے|پارسل/g, ' takeaway '],
  [/ڈلیوری/g, ' delivery '],
  [/رائڈر|رایدر/g, ' rider '],
  [/اسائن|دے دو|بھیجو/g, ' assign '],
  [/پینڈنگ|باقی/g, ' pending '],
  [/اسٹیٹس|حالت|حال/g, ' status '],
  [/سیل|کمائی|آمدنی/g, ' sale '],
  [/آج/g, ' today '],
  [/انوینٹری|سٹاک|اسٹاک/g, ' inventory '],
  [/کتنی|کتنا|کیا|کون\s*سے|بتاؤ|بتاو/g, ' status_query '],
  [/لگا|آرڈر/g, ' order '],
];

export function preprocessCommandText(raw: string): string {
  let out = raw.replace(/[۰-۹٠-٩]/g, (ch) => URDU_DIGIT_MAP[ch] ?? ch);
  for (const [rx, rep] of URDU_POS_ALIASES) {
    out = out.replace(rx, rep);
  }
  for (const [rx, digit] of SPOKEN_NUMBER_WORDS) {
    out = out.replace(rx, ` ${digit} `);
  }
  return out.replace(/\s+/g, ' ').trim();
}

export function normalizeText(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9\u0600-\u06ff\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function extractTableDigits(raw?: string): string {
  if (!raw) return '';
  const processed = preprocessCommandText(String(raw));
  const m = processed.match(/\d+/);
  return m ? m[0] : processed.trim();
}

export function findTableByNumber(tables: DiningTable[], rawNum?: string): DiningTable | undefined {
  const digits = extractTableDigits(rawNum);
  if (!digits) return undefined;
  return tables.find(
    (t) =>
      String(t.number).trim() === digits ||
      t.id === `table_${digits}` ||
      normalizeText(t.number) === normalizeText(rawNum || ''),
  );
}

export function resolveActiveOrderForTable(
  table: DiningTable,
  orders: OrderRecord[],
): OrderRecord | undefined {
  if (table.activeOrderId) {
    const byId = orders.find((o) => o.id === table.activeOrderId);
    if (byId && !['completed', 'delivered', 'cancelled'].includes(byId.status)) {
      return byId;
    }
  }
  return orders.find(
    (o) =>
      (o.tableId === table.id || o.tableLabel === `Table ${table.number}`) &&
      !['completed', 'delivered', 'cancelled'].includes(o.status),
  );
}

export function resolveCatalogItem(
  req: AiActionItemInput,
  catalog: MenuItem[],
): {item: MenuItem; displayName: string; unitPricePkr: number} | null {
  const available = catalog.filter((m) => m.available !== false);
  const pool = available.length > 0 ? available : catalog;

  let matched: MenuItem | undefined;
  if (req.menuItemId) {
    matched = pool.find((m) => m.id === req.menuItemId);
  }
  const targetNorm = normalizeText(preprocessCommandText(req.name || ''));
  if (!matched && targetNorm) {
    matched = pool.find((m) => normalizeText(m.name) === targetNorm);
  }
  if (!matched && targetNorm) {
    matched = pool.find((m) => {
      const n = normalizeText(m.name);
      return n.includes(targetNorm) || targetNorm.includes(n);
    });
  }
  if (!matched && targetNorm) {
    const tokens = targetNorm.split(' ').filter((tok) => tok.length >= 2);
    if (tokens.length > 0) {
      let bestScore = 0;
      for (const candidate of pool) {
        const candNorm = normalizeText(candidate.name);
        let score = 0;
        for (const tok of tokens) {
          if (candNorm.includes(tok)) score++;
        }
        // Require majority of tokens for multi-word queries or full single-token match to avoid matching "pasta" -> wrong item
        if (score > bestScore && score >= Math.ceil(tokens.length * 0.6)) {
          bestScore = score;
          matched = candidate;
        }
      }
    }
  }

  if (!matched) return null;

  let unitPricePkr = matched.pricePkr;
  let displayName = matched.name;
  if (matched.variants && matched.variants.length > 0) {
    const vNorm = normalizeText(req.variantName || '');
    const matchedVariant =
      (vNorm
        ? matched.variants.find((v) => {
            const vn = normalizeText(v.name);
            return vn === vNorm || vn.includes(vNorm) || vNorm.includes(vn);
          })
        : undefined) ||
      matched.variants.find((v) => {
        const vn = normalizeText(v.name);
        return targetNorm.includes(vn);
      }) ||
      matched.variants[0];
    if (matchedVariant) {
      unitPricePkr = matchedVariant.pricePkr ?? matched.pricePkr;
      displayName = `${matched.name} (${matchedVariant.name})`;
    }
  }

  return {item: matched, displayName, unitPricePkr};
}

export function suggestClosestMenuItems(query: string, catalog: MenuItem[], limit = 4): MenuItem[] {
  const pool = catalog.filter((m) => m.available !== false);
  const items = pool.length > 0 ? pool : catalog;
  const qNorm = normalizeText(preprocessCommandText(query));
  const tokens = qNorm.split(' ').filter((t) => t.length >= 2);

  const scored = items.map((m) => {
    const nameNorm = normalizeText(m.name);
    const catNorm = normalizeText(m.categoryName || '');
    let score = 0;
    for (const tok of tokens) {
      if (nameNorm.includes(tok)) score += 4;
      else if (catNorm.includes(tok)) score += 2;
      else if (nameNorm.slice(0, 3) === tok.slice(0, 3)) score += 1;
    }
    return {item: m, score};
  });

  scored.sort((a, b) => b.score - a.score || (a.item.orderCount ?? 0) - (b.item.orderCount ?? 0));
  const positive = scored.filter((s) => s.score > 0).map((s) => s.item);
  return (positive.length > 0 ? positive : items.slice(0, limit)).slice(0, limit);
}

const COMMAND_FILLER_TOKENS = new Set([
  'hello', 'hi', 'bhai', 'please', 'plz', 'table', 't', 'no', 'number', 'wali', 'wale', 'par', 'pe',
  'per', 'mein', 'me', 'ko', 'ka', 'ki', 'ke', 'ne', 'se', 'aur', 'and', 'with', 'for', 'the', 'a', 'an',
  'bande', 'bandon', 'banda', 'guests', 'guest', 'seats', 'seat', 'baithe', 'baitho', 'hain', 'hai', 'ho',
  'laga', 'lagao', 'order', 'add', 'kar', 'karo', 'kardo', 'karna', 'karni', 'karke', 'de', 'do', 'dena', 'chahiye', 'mangao',
  'print', 'parchi', 'kitchen', 'kot', 'receipt', 'bill', 'please', 'aik', 'ek', '1', '2', '3', '4', '5',
  '6', '7', '8', '9', '10', 'status_query', 'new', 'fresh', 'also', 'sirf', 'only', 'liye',
]);

function extractUnknownDishHints(promptLower: string, catalog: MenuItem[]): string[] {
  // Strip already matched catalog item words & common structural words to see if operator named an unknown food item
  const cleaned = promptLower
    .replace(/(?:table|t)\s*(?:no\.?|number|#)?\s*\d+/gi, ' ')
    .replace(/\d+\s*(?:number|wali)?\s*table/gi, ' ')
    .replace(/\d+\s*(?:bande|bandon|banda|guests?|people|persons?|log|seats?)/gi, ' ');

  const pool = catalog.filter((m) => m.available !== false);
  let remainder = ` ${cleaned} `;
  for (const item of pool) {
    const n = normalizeText(item.name);
    if (n.length >= 3) {
      remainder = remainder.replace(new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'), ' ');
    }
  }
  const leftoverWords = normalizeText(remainder)
    .split(' ')
    .filter((w) => w.length >= 3 && !COMMAND_FILLER_TOKENS.has(w) && !/^\d+$/.test(w));

  if (leftoverWords.length === 0) return [];
  return [leftoverWords.slice(0, 4).join(' ')];
}

function extractItemsFromPrompt(
  processedLower: string,
  catalog: MenuItem[],
): {items: AiActionItemInput[]; residualText: string} {
  const available = catalog.filter((m) => m.available !== false);
  const pool = [...(available.length > 0 ? available : catalog)].sort(
    (a, b) => b.name.length - a.name.length,
  );

  let remaining = ` ${processedLower} `;
  const found: AiActionItemInput[] = [];
  const usedIds = new Set<string>();

  const tryMatch = (item: MenuItem, phrase: string) => {
    if (usedIds.has(item.id) || phrase.length < 3) return false;
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rx = new RegExp(
      `(?:(\\d+)\\s*(?:x|pcs|plate|plates|kg|order)?\\s+)?(half|full|small|medium|large|1\\.5\\s*ltr|regular)?\\s*\\b${escaped}\\b(?:\\s+(half|full|small|medium|large))?`,
      'i',
    );
    const m = remaining.match(rx);
    if (!m) return false;
    const qty = Math.max(1, Math.min(50, Number(m[1]) || 1));
    const variantName = (m[2] || m[3] || '').trim() || undefined;
    found.push({
      menuItemId: item.id,
      name: item.name,
      variantName,
      quantity: qty,
    });
    usedIds.add(item.id);
    remaining = remaining.replace(m[0], ' ');
    return true;
  };

  for (const item of pool) {
    const cleanName = normalizeText(item.name);
    if (cleanName.length >= 3) {
      tryMatch(item, cleanName);
    }
  }

  const shortTerms = [
    'chicken karahi',
    'mutton karahi',
    'beef karahi',
    'chicken handi',
    'garlic naan',
    'roghni naan',
    'plain naan',
    'zinger burger',
    'cold drink',
    'mineral water',
    'chicken biryani',
    'kabli pulao',
    'chicken tikka',
    'malai boti',
    'seekh kabab',
    'shawarma',
    'zinger',
    'burger',
    'pizza',
    'biryani',
    'pulao',
    'karahi',
    'naan',
    'roti',
    'paratha',
    'raita',
    'salad',
    'kheer',
    'pepsi',
    'fries',
    'tea',
    'water',
  ];
  for (const term of shortTerms) {
    if (!new RegExp(`\\b${term.replace(/\s+/g, '\\s+')}\\b`, 'i').test(remaining)) continue;
    const candidate = pool.find((m) => !usedIds.has(m.id) && normalizeText(m.name).includes(term));
    if (candidate) {
      tryMatch(candidate, term);
    }
  }

  return {items: found, residualText: remaining};
}

function extractTableNumbersFromText(lower: string): string[] {
  const results: string[] = [];
  const patterns = [
    /(?:table|t)\s*(?:no\.?|number|#)?\s*(\d+)/gi,
    /(\d+)\s*(?:no\.?|number|wali)\s*table/gi,
  ];
  for (const rx of patterns) {
    for (const m of lower.matchAll(rx)) {
      if (m[1] && !results.includes(m[1])) {
        results.push(m[1]);
      }
    }
  }
  return results;
}

export function parseLocalPosCommand(
  rawPrompt: string,
  menuItems: MenuItem[],
  tables: DiningTable[],
  orders: OrderRecord[],
): AiPosAction | null {
  const processed = preprocessCommandText(rawPrompt);
  const lower = processed.toLowerCase();

  const tableMatches = extractTableNumbersFromText(lower);
  const primaryTableNum = tableMatches[0];
  const secondaryTableNum = tableMatches[1];

  const guestMatch = lower.match(/(\d+)\s*(?:bande|bandon|banda|guests?|people|persons?|log|seats?)/i);
  const guestCount = guestMatch ? Math.max(1, Math.min(40, Number(guestMatch[1]))) : undefined;

  const paymentMethod = /easypaisa/i.test(lower)
    ? 'EasyPaisa'
    : /jazzcash/i.test(lower)
      ? 'JazzCash'
      : /card/i.test(lower)
        ? 'Card'
        : /bank/i.test(lower)
          ? 'Bank Transfer'
          : 'Cash';

  // 0a. Opening Cash / Daraz Cash Float ("Opening time hai daraz Cash 5000 add akro", "5000 cash add karo", "Rs 5,000")
  const rawNumberMatches = Array.from(processed.matchAll(/\b(\d{1,3}(?:,\d{3})+|\d{2,7})\b/g)).map((m) =>
    Number(m[1].replace(/,/g, '')),
  );
  const cashAmountCandidate = rawNumberMatches.find((n) => Number.isFinite(n) && n > 0);
  if (
    !primaryTableNum &&
    cashAmountCandidate &&
    /\b(daraz|daraj|drawer|opening|float|cash)\b/i.test(lower) &&
    /\b(add|set|open|opening|rakho|rakh|daal|dal|daldo|daaldo|karo|kardo|kro|akro|krdo|kr|kar|update|shuru|start|save|enter|likh|float|daraz|daraj)\b/i.test(
      lower,
    ) &&
    !/\b(expense|kharcha|kharche|gas|bijli|electricity|salary|tankhwa|rent|kiraya|delete|remove|reset|order|delivery|takeaway|parcel|rider|settle|bill|paid|status_query|kitna|kitne)\b/i.test(
      lower,
    )
  ) {
    return {
      type: 'set_opening_cash',
      amountPkr: Math.round(cashAmountCandidate),
    };
  }

  // 0b. Explicit Expense Add ("Gas bill 3500 expense add kar do", "doodh 1200 kharcha add karo")
  if (
    !primaryTableNum &&
    cashAmountCandidate &&
    /\b(expense|kharcha|kharche)\b/i.test(lower) &&
    /\b(add|save|likh|daal|dal|karo|kardo|kro|akro|krdo|kar|kr|enter)\b/i.test(lower) &&
    !/\b(delete|remove|hata|hatao|reset|clear|saare|sab|all)\b/i.test(lower)
  ) {
    const cleanedTitle = rawPrompt
      .replace(/\b(expense|expenses|kharcha|kharche|add|save|likh|daal|dal|karo|kardo|kro|akro|krdo|kar|kr|do|dena|please|plz|rs\.?|pkr|rupees?|ka|ki|ke|mein|me|enter)\b/gi, ' ')
      .replace(/\b\d{1,7}\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return {
      type: 'add_expense',
      expenseTitle: cleanedTitle || 'General Expense',
      amountPkr: Math.round(cashAmountCandidate),
      expenseCategory: 'Operations',
    };
  }

  // 0c. Explicit Staff Access Grant or Remove by Email
  const emailMatch = rawPrompt.match(/([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})/i);
  if (emailMatch && !primaryTableNum) {
    const targetEmail = normalizeEmailLower(emailMatch[1]);
    if (/\b(remove|delete|revoke|hata|hatao|band|khatam|nikal|disable)\b/i.test(lower)) {
      return {
        type: 'delete_staff_access',
        targetEmail,
      };
    }
    if (/\b(access|grant|add|allow|de\s*do|dedo|banao|bana|enable|role|staff)\b/i.test(lower)) {
      const detectedRoles: string[] = [];
      for (const r of ['manager', 'counter', 'cashier', 'waiter', 'kitchen', 'rider']) {
        if (new RegExp(`\\b${r}\\b`, 'i').test(lower)) detectedRoles.push(r);
      }
      if (/\badmin\b/i.test(lower) && !detectedRoles.includes('manager')) {
        detectedRoles.push('manager');
      }
      return {
        type: 'grant_staff_access',
        targetEmail,
        staffRoles: detectedRoles.length > 0 ? detectedRoles : ['counter'],
      };
    }
  }

  // 1. Kitchen queue query
  if (
    /\b(kitchen|kds)\b/i.test(lower) &&
    /\b(pending|queue|orders?|kaun|list|show|status|status_query)\b/i.test(lower) &&
    !/\b(bhejo|send|mark|start|ready|serve|print)\b/i.test(lower) &&
    !primaryTableNum
  ) {
    return {type: 'get_kitchen_queue'};
  }

  // 1b. PDF Report generation ("aaj ki report pdf banao", "weekly pdf download", "monthly report pdf")
  if (
    /\b(pdf|download)\b/i.test(lower) &&
    /\b(report|sale|sales|summary|profit|income|hisab|khata|operations)\b/i.test(lower) &&
    !primaryTableNum
  ) {
    const dateRange: 'today' | 'week' | 'month' = /\b(month|monthly|mahina|mahine|30\s*days?)\b/i.test(lower)
      ? 'month'
      : /\b(week|weekly|hafta|hafte|7\s*days?)\b/i.test(lower)
        ? 'week'
        : 'today';
    return {
      type: 'generate_pdf_report',
      dateRange,
      exportPdf: true,
    };
  }

  // 2. Sales report query
  if (/\b(sale|sales|revenue|income|kamai|earning|report|department|profit|hisab)\b/i.test(lower) && !primaryTableNum) {
    const dateRange: 'today' | 'week' | 'month' = /\b(month|monthly|mahina|mahine|30\s*days?)\b/i.test(lower)
      ? 'month'
      : /\b(week|weekly|hafta|hafte|7\s*days?)\b/i.test(lower)
        ? 'week'
        : 'today';
    return {
      type: 'get_sales_report',
      dateRange,
      exportPdf: /\bpdf\b/i.test(lower),
    };
  }

  // 2b. Online Payment Verification (EasyPaisa / JazzCash / Bank Transfer)
  const explicitOrderNumMatch = lower.match(/ds[-_\s]*\d{3,4}[-_\s]*\d{2,4}/i);
  if (
    (/\b(easypaisa|jazzcash|bank|tid|screenshot|payment|online\s*payment)\b/i.test(lower) &&
      /\b(verify|approve|confirm|check|pending|unverified|paid|list|batao|dikhao|status_query)\b/i.test(lower)) &&
    !primaryTableNum
  ) {
    const isApprove = /\b(approve|confirm|verify\s+kar|paid\s+kar|mark\s+paid)\b/i.test(lower) &&
      !/\b(pending|list|kaun|unverified|dikhao|show)\b/i.test(lower);
    const tidMatch = rawPrompt.match(/\b(?:tid|trx|ref)[:\s#-]*([a-z0-9]{5,24})\b/i);
    return {
      type: 'verify_payment',
      paymentAction: isApprove ? 'approve' : 'list_pending',
      paymentMethod: /easypaisa/i.test(lower)
        ? 'EasyPaisa'
        : /jazzcash/i.test(lower)
          ? 'JazzCash'
          : /bank/i.test(lower)
            ? 'Bank Transfer'
            : undefined,
      orderQuery: explicitOrderNumMatch ? explicitOrderNumMatch[0] : undefined,
      tid: tidMatch ? tidMatch[1] : undefined,
    };
  }

  // 3. Inventory status query
  if (/\b(inventory|stock|low stock|shortage)\b/i.test(lower) && !primaryTableNum) {
    return {type: 'get_inventory_status'};
  }

  // 4. Rider assignment / live rider status (Free vs On Delivery / Picked Up)
  if (/\briders?\b/i.test(lower)) {
    const riderStopWords = new Set([
      'status',
      'list',
      'assign',
      'ko',
      'ka',
      'ki',
      'ke',
      'order',
      'free',
      'online',
      'offline',
      'available',
      'busy',
      'delivery',
      'kaun',
      'kon',
      'koi',
      'bhi',
      'all',
      'sab',
      'saray',
      'hai',
      'hain',
      'kahan',
      'send',
      'bhejo',
      'check',
      'show',
      'live',
      'status_query',
      'se',
      'par',
      'pe',
      'mein',
      'me',
      'abhi',
      'currently',
      'is',
      'are',
      'which',
      'who',
    ]);
    const afterMatch = lower.match(/\briders?\s+([a-z]{2,20})\b/i);
    const beforeMatch = lower.match(/\b([a-z]{2,20})\s+riders?\b/i);
    const candidateAfter = afterMatch && !riderStopWords.has(afterMatch[1]) ? afterMatch[1] : undefined;
    const candidateBefore = beforeMatch && !riderStopWords.has(beforeMatch[1]) ? beforeMatch[1] : undefined;
    const candidateName = candidateAfter || candidateBefore;

    if (/\b(assign|send|deliver|bhejo|dispatch|de\s+do|laga\s+do)\b/i.test(lower)) {
      return {
        type: 'assign_rider',
        riderName: candidateName,
        orderQuery: explicitOrderNumMatch ? explicitOrderNumMatch[0] : undefined,
      };
    }
    return {
      type: 'get_rider_status',
      riderName: candidateName,
    };
  }

  // 4b. Order lifecycle status transitions (Preparing + Kitchen print, Ready, Served, Completed, Cancelled)
  if (
    (explicitOrderNumMatch || primaryTableNum) &&
    (/\b(ready|tayyar|taiyar|served|serve|preparing|cook|kitchen\s*mein\s*bhejo|send\s*to\s*kitchen|complete|completed|delivered)\b/i.test(lower) ||
      (/\bcancel\b/i.test(lower) && Boolean(explicitOrderNumMatch))) &&
    !/\b(add|aur|more|remove|hata|shift|move|bill|settle|free|khali)\b/i.test(lower)
  ) {
    let targetStatus: AiPosAction['targetStatus'];
    if (/\b(cancel)\b/i.test(lower)) targetStatus = 'cancelled';
    else if (/\b(served|serve)\b/i.test(lower)) targetStatus = 'served';
    else if (/\b(ready|tayyar|taiyar)\b/i.test(lower)) targetStatus = 'ready';
    else if (/\b(complete|completed|delivered)\b/i.test(lower)) targetStatus = 'completed';
    else targetStatus = 'preparing';

    return {
      type: 'update_order_status',
      tableNumber: primaryTableNum,
      orderQuery: explicitOrderNumMatch ? explicitOrderNumMatch[0] : undefined,
      targetStatus,
      printMode:
        targetStatus === 'preparing' || /\b(print|parchi|kot|kitchen)\b/i.test(lower) ? 'kitchen' : 'none',
    };
  }

  // 5. Order search
  const explicitOrderMatch = lower.match(/(ds-\d{4}-\d{3}|\border\s+#?([a-z0-9-]+))/i);
  if (/\b(search|find|check|track)\b/i.test(lower) && explicitOrderMatch && !primaryTableNum) {
    return {
      type: 'search_orders',
      searchQuery: explicitOrderMatch[1],
    };
  }

  // 6. List all / free tables
  if (!primaryTableNum && /\btables?\b/i.test(lower) && /\b(free|occupied|list|all|kaun|status|available)\b/i.test(lower)) {
    return {type: 'list_tables'};
  }

  // 7. Table Status query ("Table 4 ka status batao")
  if (
    primaryTableNum &&
    /\b(status|history|halat|detail|details|check|status_query)\b/i.test(lower) &&
    !/\b(free|khali|clear|settle|bill|print|order|add|occupy|remove|shift)\b/i.test(lower)
  ) {
    return {
      type: 'get_table_status',
      tableNumber: primaryTableNum,
    };
  }

  // 8. Shift table
  if (primaryTableNum && secondaryTableNum && /\b(shift|move|transfer|change)\b/i.test(lower)) {
    return {
      type: 'shift_table',
      tableNumber: primaryTableNum,
      targetTableNumber: secondaryTableNum,
    };
  }

  // 9. Explicit settle vs free table only
  if (primaryTableNum && /\b(settle|clear|paid|pay)\b/i.test(lower) && !/\b(status_query|kitna)\b/i.test(lower)) {
    return {
      type: 'settle_free_table',
      tableNumber: primaryTableNum,
      paymentMethod,
      printMode: /\b(print|bill|receipt|parchi)\b/i.test(lower) ? 'customer' : 'none',
    };
  }

  if (primaryTableNum && /\b(free|khali|vacate|empty)\b/i.test(lower) && !/\b(status_query|kitna|bill)\b/i.test(lower)) {
    return {
      type: 'free_table_only',
      tableNumber: primaryTableNum,
      paymentMethod,
      printMode: 'none',
    };
  }

  // 10. Calculate / Print Table Bill ("Table number 4 ka bill bana do aur print kar do")
  if (primaryTableNum && /\bbill\b/i.test(lower) && !/\b(clear|settle|paid|pay)\b/i.test(lower)) {
    const wantsPrint = /\b(print|parchi|bana)\b/i.test(lower);
    return {
      type: 'calculate_bill',
      tableNumber: primaryTableNum,
      printMode: wantsPrint ? 'customer' : 'none',
    };
  }

  // Strip table & guest tokens before extracting food items
  const promptForItems = lower
    .replace(/(?:table|t)\s*(?:no\.?|number|#)?\s*\d+/gi, ' ')
    .replace(/\d+\s*(?:no\.?|number|wali)?\s*table/gi, ' ')
    .replace(/\d+\s*(?:bande|bandon|banda|guests?|people|persons?|log|seats?)/gi, ' ');
  const {items, residualText} = extractItemsFromPrompt(promptForItems, menuItems);

  // 11. Remove items from table
  if (primaryTableNum && items.length > 0 && /\b(remove|delete|hata|nikal|minus|cancel)\b/i.test(lower)) {
    return {
      type: 'remove_items_from_table',
      tableNumber: primaryTableNum,
      items,
    };
  }

  // 12. Takeaway / Delivery with items
  if (!primaryTableNum && items.length > 0 && /\b(takeaway|parcel|pack)\b/i.test(lower)) {
    return {
      type: 'create_takeaway_order',
      items,
      paymentMethod,
      printMode: 'both',
    };
  }
  if (!primaryTableNum && items.length > 0 && /\b(delivery|deliver)\b/i.test(lower)) {
    return {
      type: 'create_delivery_order',
      items,
      paymentMethod,
      printMode: 'both',
    };
  }

  // 13. Create / Add Table Order (detect explicit add vs new order intent + handle unknown dish hints!)
  const hasOrderVerb =
    /\b(order|add|laga|lagao|banao|mangao)\b/i.test(lower) ||
    (!/\b(print|parchi)\b/i.test(lower) && /\bdo\b/i.test(lower));
  const explicitAddIntent = /\b(add|more|aur|mazeed|extra)\b/i.test(lower);
  const unknownHints = items.length === 0 && hasOrderVerb ? extractUnknownDishHints(residualText, menuItems) : [];

  if (primaryTableNum && (items.length > 0 || unknownHints.length > 0)) {
    const finalItems: AiActionItemInput[] = [
      ...items,
      ...unknownHints.map((name) => ({name, quantity: 1})),
    ];

    if (finalItems.length > 0) {
      const table = findTableByNumber(tables, primaryTableNum);
      const hasActive = table ? Boolean(resolveActiveOrderForTable(table, orders)) : false;
      return {
        type: explicitAddIntent || hasActive ? 'add_items_to_table' : 'create_table_order',
        tableNumber: primaryTableNum,
        guestCount: guestCount ?? 2,
        paymentMethod,
        items: finalItems,
        printMode: /\b(kitchen|parchi|print)\b/i.test(lower) ? 'kitchen' : 'kitchen',
        allowAddToOccupied: explicitAddIntent,
      };
    }
  }

  // 14. Occupy table (guests only)
  if (
    primaryTableNum &&
    (/\b(occupy|busy|seat|book|reserve|bitha)\b/i.test(lower) || Boolean(guestCount)) &&
    !/\b(history|bill|kitna|status_query|sale|free|khali)\b/i.test(lower)
  ) {
    return {
      type: 'occupy_table',
      tableNumber: primaryTableNum,
      guestCount: guestCount ?? 2,
      printMode: 'none',
    };
  }

  // 15. Print Bill or Kitchen ticket for a table
  if (primaryTableNum && /\b(print|parchi)\b/i.test(lower)) {
    const isKitchen = /\b(kitchen|kot)\b/i.test(lower);
    return {
      type: isKitchen ? 'print_table_kitchen' : 'print_table_bill',
      tableNumber: primaryTableNum,
    };
  }

  // 16. Menu item price & availability check
  if (!primaryTableNum && (items.length > 0 || /\b(price|rate|qeemat|cost|menu)\b/i.test(lower))) {
    if (/\b(price|rate|qeemat|kitna|kitne|cost|how much|available)\b/i.test(lower)) {
      return {
        type: 'check_menu_price',
        searchQuery: items[0]?.name || residualText.trim() || rawPrompt.trim(),
        items,
      };
    }
  }

  return null;
}

export function isDeterministicFastPathEligible(action: AiPosAction | null): boolean {
  if (!action || action.type === 'none') return false;
  return [
    'create_table_order',
    'add_items_to_table',
    'occupy_table',
    'free_table_only',
    'calculate_bill',
    'settle_free_table',
    'get_table_status',
    'list_tables',
    'get_kitchen_queue',
    'get_sales_report',
    'get_inventory_status',
    'check_menu_price',
    'print_table_kitchen',
    'print_table_bill',
    'shift_table',
    'remove_items_from_table',
    'assign_rider',
    'get_rider_status',
    'create_takeaway_order',
    'create_delivery_order',
    'update_order_status',
    'verify_payment',
    'generate_pdf_report',
    'set_opening_cash',
    'add_expense',
    'grant_staff_access',
    'delete_staff_access',
  ].includes(action.type);
}

export class CommandIdempotencyGuard {
  private readonly executed = new Map<string, {atMs: number; receipt: ExecutedActionReceipt}>();
  private readonly windowMs: number;

  constructor(windowMs = 60_000) {
    this.windowMs = windowMs;
  }

  static computeKey(action: AiPosAction, actorUid: string): string {
    const itemsSig = (action.items || [])
      .map((i) => `${i.menuItemId || normalizeText(i.name)}:${normalizeText(i.variantName || '')}:${i.quantity}`)
      .sort()
      .join('|');
    return [
      actorUid || 'anon',
      action.type,
      extractTableDigits(action.tableNumber),
      extractTableDigits(action.targetTableNumber),
      action.guestCount ?? '',
      action.riderId || normalizeText(action.riderName || ''),
      action.orderId || normalizeText(action.orderQuery || ''),
      normalizeEmailLower(action.targetEmail || ''),
      action.expenseId || normalizeText(action.expenseTitle || ''),
      action.customerId || normalizeText(action.customerName || ''),
      action.resetScope || '',
      action.menuItemId || normalizeText(action.menuItemName || ''),
      typeof action.amountPkr === 'number' ? String(action.amountPkr) : '',
      typeof action.available === 'boolean' ? String(action.available) : '',
      itemsSig,
    ].join('::');
  }

  check(key: string, nowMs = Date.now()): ExecutedActionReceipt | null {
    const entry = this.executed.get(key);
    if (!entry) return null;
    if (nowMs - entry.atMs <= this.windowMs) {
      return entry.receipt;
    }
    this.executed.delete(key);
    return null;
  }

  record(key: string, receipt: ExecutedActionReceipt, nowMs = Date.now()): void {
    this.executed.set(key, {atMs: nowMs, receipt});
  }

  clear(key?: string): void {
    if (key) this.executed.delete(key);
    else this.executed.clear();
  }
}

const VALID_GRANTABLE_ROLES: StaffRoleOption[] = [
  'manager',
  'counter',
  'cashier',
  'waiter',
  'kitchen',
  'rider',
];

const SUPER_ADMIN_MANAGEMENT_ACTIONS: AiActionType[] = [
  'grant_staff_access',
  'delete_staff_access',
  'delete_order_record',
  'delete_expense_record',
  'delete_rider_record',
  'delete_customer_record',
  'reset_records',
  'add_expense',
  'update_menu_item',
  'set_opening_cash',
];

const RESET_SCOPE_LABELS: Record<AiResetScope, string> = {
  expenses: 'All Expenses (expenses)',
  deliveries_and_cash: 'All Delivery Assignments, SOS & Cash Sessions',
  riders: 'All Rider Profiles & Devices',
  orders: 'All Orders, Tracking, Khata History & Held Sales',
  non_owner_accounts: 'All Non-Owner Staff Access Accounts, Waiters & Riders (Master Owner stays locked)',
  all_zero: 'Fresh Zero Reset — All Orders, Deliveries, Cash, Expenses & Non-Owner Staff (Master Owner stays locked)',
};

export interface AgentEvaluationInput {
  action: AiPosAction;
  rawPrompt: string;
  actorUid: string;
  role: AdminRole;
  isOwner?: boolean;
  confidence?: 'high' | 'medium' | 'low';
  requiresConfirmationFromModel?: boolean;
  confirmationPromptFromModel?: string;
  tables: DiningTable[];
  orders: OrderRecord[];
  menuItems: MenuItem[];
  riders: RiderRecord[];
  expenses?: ExpenseRecord[];
  authorizedEmails?: AuthorizedStaffEmail[];
  customers?: CustomerRecord[];
  settings: RestaurantSettings;
}

export function evaluateAgentActionPlan(input: AgentEvaluationInput): AgentPlan {
  const {
    action,
    rawPrompt,
    actorUid,
    role,
    isOwner = false,
    confidence = 'high',
    requiresConfirmationFromModel = false,
    confirmationPromptFromModel,
    tables,
    orders,
    menuItems,
    riders,
    expenses = [],
    authorizedEmails = [],
    customers = [],
  } = input;

  const caps = getRoleCapabilities(role, isOwner);
  const idempotencyKey = CommandIdempotencyGuard.computeKey(action, actorUid);
  const nowIso = new Date().toISOString();

  // 1. Role permission enforcement BEFORE planning writes/reads
  const roleDeny = (msg: string): AgentPlan => ({
    status: 'denied',
    action,
    interpretedIntent: `${action.type} (${role})`,
    confidence,
    reason: msg,
    matchedLines: [],
    unmatchedItems: [],
    riderMatches: [],
    orderMatches: [],
    idempotencyKey,
    replyPreview: msg,
  });

  if (SUPER_ADMIN_MANAGEMENT_ACTIONS.includes(action.type) && !caps.canManageAdminRecords) {
    return roleDeny(
      `Permission denied: only Master Super Admin can run "${action.type}" (access grants, record deletions, resets, expenses, or menu updates).`,
    );
  }

  if ((action.type === 'get_sales_report' || action.type === 'generate_pdf_report') && !caps.canViewSalesAndReports) {
    return roleDeny(`Permission denied: role "${role}" cannot access sales or profit reports.`);
  }
  if (
    (action.type === 'settle_free_table' ||
      (action.type === 'verify_payment' && action.paymentAction === 'approve')) &&
    !caps.canSettleOrApprovePayment
  ) {
    return roleDeny(`Permission denied: role "${role}" cannot settle bills or approve payments.`);
  }
  if (action.type === 'assign_rider' && !caps.canAssignRider) {
    return roleDeny(`Permission denied: role "${role}" cannot assign delivery riders.`);
  }
  if ((action.type === 'remove_items_from_table' || action.type === 'update_order_item') && !caps.canEditOrRemoveItems) {
    return roleDeny(`Permission denied: role "${role}" cannot remove or edit saved order items.`);
  }
  if (action.type === 'print_table_bill' && !caps.canPrintCustomerBill) {
    return roleDeny(`Permission denied: role "${role}" cannot issue customer bills.`);
  }
  if (
    ['create_table_order', 'add_items_to_table', 'occupy_table', 'free_table_only', 'shift_table'].includes(action.type) &&
    !caps.canManageTables
  ) {
    return roleDeny(`Permission denied: role "${role}" cannot manage dining tables.`);
  }

  // 1B. Super Admin Access & Record Management Planners (all confirmation-gated)
  if (action.type === 'grant_staff_access') {
    const email = normalizeEmailLower(action.targetEmail || '');
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      const msg = 'Valid staff Gmail/email address is required to grant access (e.g. ali@gmail.com).';
      return {
        status: 'blocked',
        action,
        interpretedIntent: 'Grant Staff Access',
        confidence,
        reason: msg,
        matchedLines: [],
        unmatchedItems: [],
        riderMatches: [],
        orderMatches: [],
        idempotencyKey,
        replyPreview: msg,
      };
    }
    if (isLockedOwnerEmail(email)) {
      const msg = 'Master Super Admin account is permanently locked and already holds full access.';
      return {
        status: 'blocked',
        action,
        interpretedIntent: 'Grant Staff Access',
        confidence,
        reason: msg,
        matchedLines: [],
        unmatchedItems: [],
        riderMatches: [],
        orderMatches: [],
        idempotencyKey,
        replyPreview: msg,
      };
    }
    const normalizedRoles: StaffRoleOption[] = Array.from(
      new Set(
        (action.staffRoles || [])
          .map((r) => String(r).trim().toLowerCase())
          .map((r) => (r === 'admin' ? 'manager' : r))
          .filter((r): r is StaffRoleOption => (VALID_GRANTABLE_ROLES as string[]).includes(r)),
      ),
    );
    const rolesToGrant: StaffRoleOption[] = normalizedRoles.length > 0 ? normalizedRoles : ['counter'];
    const displayName = (action.targetName || email.split('@')[0] || 'Staff Member').trim();
    const patchedAction: AiPosAction = {
      ...action,
      targetEmail: email,
      targetName: displayName,
      staffRoles: rolesToGrant,
    };
    const promptMsg = `Confirm granting [${rolesToGrant.join(', ')}] access to ${displayName} (${email})?`;
    return {
      status: action.confirmed ? 'ready' : 'needs_confirmation',
      action: patchedAction,
      interpretedIntent: `Grant Access (${rolesToGrant.join(', ')}) -> ${email}`,
      confidence,
      confirmationPrompt: promptMsg,
      matchedLines: [],
      unmatchedItems: [],
      riderMatches: [],
      orderMatches: [],
      idempotencyKey,
      replyPreview: promptMsg,
    };
  }

  if (action.type === 'delete_staff_access') {
    const emailQuery = normalizeEmailLower(action.targetEmail || '');
    const nameQuery = normalizeText(action.targetName || action.searchQuery || '');
    if (isLockedOwnerEmail(emailQuery)) {
      const msg =
        'Master Super Admin account (derashanwariresturantfastfood@gmail.com) is permanently locked and cannot be deleted or revoked.';
      return {
        status: 'blocked',
        action,
        interpretedIntent: 'Protected Master Owner Account',
        confidence,
        reason: msg,
        matchedLines: [],
        unmatchedItems: [],
        riderMatches: [],
        orderMatches: [],
        idempotencyKey,
        replyPreview: msg,
      };
    }
    const matches = authorizedEmails.filter((acc) => {
      const accEmail = normalizeEmailLower(acc.email || acc.id);
      if (emailQuery && accEmail === emailQuery) return true;
      if (emailQuery && accEmail.includes(emailQuery)) return true;
      if (nameQuery && (normalizeText(acc.name || '').includes(nameQuery) || accEmail.includes(nameQuery))) {
        return true;
      }
      return false;
    });
    if (matches.some((m) => isLockedOwnerEmail(m.email) || isLockedOwnerEmail(m.id)) && matches.length === 1) {
      const msg =
        'Master Super Admin account (derashanwariresturantfastfood@gmail.com) is permanently locked and cannot be deleted or revoked.';
      return {
        status: 'blocked',
        action,
        interpretedIntent: 'Protected Master Owner Account',
        confidence,
        reason: msg,
        matchedLines: [],
        unmatchedItems: [],
        riderMatches: [],
        orderMatches: [],
        idempotencyKey,
        replyPreview: msg,
      };
    }
    const deletableMatches = matches.filter((m) => !isLockedOwnerEmail(m.email) && !isLockedOwnerEmail(m.id));
    if (deletableMatches.length === 0) {
      const msg = `No removable staff access account matched "${action.targetEmail || action.targetName || '?'}".`;
      return {
        status: 'blocked',
        action,
        interpretedIntent: 'Delete Staff Access',
        confidence,
        reason: msg,
        matchedLines: [],
        unmatchedItems: [],
        riderMatches: [],
        orderMatches: [],
        idempotencyKey,
        replyPreview: msg,
      };
    }
    if (deletableMatches.length > 1) {
      const choices: ClarificationChoice[] = deletableMatches.slice(0, 5).map((acc) => ({
        label: `Delete ${acc.name || acc.email} (${acc.role})`,
        sublabel: acc.email,
        patchedAction: {
          ...action,
          targetEmail: acc.email,
          targetName: acc.name,
          confirmed: true,
        },
      }));
      const msg = 'Multiple staff accounts matched. Select the exact account to permanently remove:';
      return {
        status: 'needs_clarification',
        action,
        interpretedIntent: 'Select Staff Account to Delete',
        confidence: 'medium',
        reason: msg,
        matchedLines: [],
        unmatchedItems: [],
        riderMatches: [],
        orderMatches: [],
        clarificationChoices: choices,
        idempotencyKey,
        replyPreview: msg,
      };
    }
    const target = deletableMatches[0];
    const patchedAction: AiPosAction = {
      ...action,
      targetEmail: target.email,
      targetName: target.name || target.email,
    };
    const promptMsg = `Confirm permanently removing staff access for ${target.name || target.email} (${target.email} · ${target.role})?`;
    return {
      status: action.confirmed ? 'ready' : 'needs_confirmation',
      action: patchedAction,
      interpretedIntent: `Delete Staff Access · ${target.email}`,
      confidence,
      confirmationPrompt: promptMsg,
      matchedLines: [],
      unmatchedItems: [],
      riderMatches: [],
      orderMatches: [],
      idempotencyKey,
      replyPreview: promptMsg,
    };
  }

  if (action.type === 'delete_order_record') {
    const q = normalizeText(action.orderQuery || action.searchQuery || action.customerName || '');
    const candidates = orders.filter((o) => {
      if (action.orderId && o.id === action.orderId) return true;
      if (!q) return false;
      const num = normalizeText(o.orderNumber || '');
      const cust = normalizeText(o.customerName || '');
      const phone = normalizeText(o.customerPhone || '');
      const tbl = normalizeText(o.tableLabel || '');
      return num.includes(q) || o.id.toLowerCase().includes(q) || cust.includes(q) || phone.includes(q) || tbl.includes(q);
    });
    if (candidates.length === 0) {
      const msg = `No order record matched "${action.orderQuery || action.orderId || '?'}".`;
      return {
        status: 'blocked',
        action,
        interpretedIntent: 'Delete Order Record',
        confidence,
        reason: msg,
        matchedLines: [],
        unmatchedItems: [],
        riderMatches: [],
        orderMatches: [],
        idempotencyKey,
        replyPreview: msg,
      };
    }
    if (candidates.length > 1) {
      const choices: ClarificationChoice[] = candidates.slice(0, 5).map((o) => ({
        label: `Delete #${o.orderNumber} (${formatPkr(o.totalPkr)} · ${o.status})`,
        sublabel: `${o.customerName} · ${o.tableLabel || o.orderType}`,
        patchedAction: {
          ...action,
          orderId: o.id,
          orderQuery: o.orderNumber,
          confirmed: true,
        },
      }));
      const msg = 'Multiple orders matched. Select the exact order to permanently delete:';
      return {
        status: 'needs_clarification',
        action,
        interpretedIntent: 'Select Order to Delete',
        confidence: 'medium',
        reason: msg,
        matchedLines: [],
        unmatchedItems: [],
        riderMatches: [],
        orderMatches: candidates,
        clarificationChoices: choices,
        idempotencyKey,
        replyPreview: msg,
      };
    }
    const ord = candidates[0];
    const patchedAction: AiPosAction = {...action, orderId: ord.id, orderQuery: ord.orderNumber};
    const promptMsg = `Confirm permanently deleting Order #${ord.orderNumber} (${ord.customerName} · ${formatPkr(ord.totalPkr)} · ${ord.status})?`;
    return {
      status: action.confirmed ? 'ready' : 'needs_confirmation',
      action: patchedAction,
      interpretedIntent: `Delete Order #${ord.orderNumber}`,
      confidence,
      confirmationPrompt: promptMsg,
      activeOrder: ord,
      matchedLines: [],
      unmatchedItems: [],
      riderMatches: [],
      orderMatches: [ord],
      idempotencyKey,
      replyPreview: promptMsg,
    };
  }

  if (action.type === 'delete_expense_record') {
    const titleQ = normalizeText(action.expenseTitle || action.searchQuery || '');
    const amtQ = typeof action.amountPkr === 'number' && action.amountPkr > 0 ? Math.round(action.amountPkr) : 0;
    const candidates = expenses.filter((e) => {
      if (action.expenseId && e.id === action.expenseId) return true;
      const titleMatch = titleQ ? normalizeText(`${e.title} ${e.category}`).includes(titleQ) : false;
      const amtMatch = amtQ > 0 ? Math.round(e.amountPkr) === amtQ : false;
      if (titleQ && amtQ > 0) return titleMatch && amtMatch;
      return titleMatch || amtMatch;
    });
    if (candidates.length === 0) {
      const msg = `No expense record matched "${action.expenseTitle || action.expenseId || (amtQ ? `Rs ${amtQ}` : '?')}".`;
      return {
        status: 'blocked',
        action,
        interpretedIntent: 'Delete Expense Record',
        confidence,
        reason: msg,
        matchedLines: [],
        unmatchedItems: [],
        riderMatches: [],
        orderMatches: [],
        idempotencyKey,
        replyPreview: msg,
      };
    }
    if (candidates.length > 1) {
      const choices: ClarificationChoice[] = candidates.slice(0, 5).map((e) => ({
        label: `Delete "${e.title}" (${formatPkr(e.amountPkr)})`,
        sublabel: `${e.category} · ${e.dateKey}`,
        patchedAction: {
          ...action,
          expenseId: e.id,
          expenseTitle: e.title,
          amountPkr: e.amountPkr,
          confirmed: true,
        },
      }));
      const msg = 'Multiple expenses matched. Select the exact expense record to permanently delete:';
      return {
        status: 'needs_clarification',
        action,
        interpretedIntent: 'Select Expense to Delete',
        confidence: 'medium',
        reason: msg,
        matchedLines: [],
        unmatchedItems: [],
        riderMatches: [],
        orderMatches: [],
        clarificationChoices: choices,
        idempotencyKey,
        replyPreview: msg,
      };
    }
    const exp = candidates[0];
    const patchedAction: AiPosAction = {
      ...action,
      expenseId: exp.id,
      expenseTitle: exp.title,
      amountPkr: exp.amountPkr,
    };
    const promptMsg = `Confirm permanently deleting expense "${exp.title}" (${formatPkr(exp.amountPkr)} · ${exp.dateKey})?`;
    return {
      status: action.confirmed ? 'ready' : 'needs_confirmation',
      action: patchedAction,
      interpretedIntent: `Delete Expense · ${exp.title}`,
      confidence,
      confirmationPrompt: promptMsg,
      matchedLines: [],
      unmatchedItems: [],
      riderMatches: [],
      orderMatches: [],
      idempotencyKey,
      replyPreview: promptMsg,
    };
  }

  if (action.type === 'delete_rider_record') {
    const q = normalizeText(action.riderName || action.searchQuery || '');
    const candidates = riders.filter((r) => {
      if (action.riderId && r.id === action.riderId) return true;
      if (!q) return false;
      return (
        normalizeText(r.name).includes(q) ||
        normalizeText(r.phone || '').includes(q) ||
        normalizeText(r.email || '').includes(q)
      );
    });
    if (candidates.length === 0) {
      const msg = `No rider profile matched "${action.riderName || action.riderId || '?'}".`;
      return {
        status: 'blocked',
        action,
        interpretedIntent: 'Delete Rider Profile',
        confidence,
        reason: msg,
        matchedLines: [],
        unmatchedItems: [],
        riderMatches: [],
        orderMatches: [],
        idempotencyKey,
        replyPreview: msg,
      };
    }
    if (candidates.length > 1) {
      const choices: ClarificationChoice[] = candidates.slice(0, 5).map((r) => ({
        label: `Delete Rider ${r.name}`,
        sublabel: `${r.phone}${r.email ? ` · ${r.email}` : ''}`,
        patchedAction: {
          ...action,
          riderId: r.id,
          riderName: r.name,
          confirmed: true,
        },
      }));
      const msg = 'Multiple riders matched. Select the rider profile to permanently delete:';
      return {
        status: 'needs_clarification',
        action,
        interpretedIntent: 'Select Rider to Delete',
        confidence: 'medium',
        reason: msg,
        matchedLines: [],
        unmatchedItems: [],
        riderMatches: candidates,
        orderMatches: [],
        clarificationChoices: choices,
        idempotencyKey,
        replyPreview: msg,
      };
    }
    const rider = candidates[0];
    const patchedAction: AiPosAction = {...action, riderId: rider.id, riderName: rider.name};
    const promptMsg = `Confirm permanently deleting rider profile "${rider.name}" (${rider.phone})?`;
    return {
      status: action.confirmed ? 'ready' : 'needs_confirmation',
      action: patchedAction,
      interpretedIntent: `Delete Rider · ${rider.name}`,
      confidence,
      confirmationPrompt: promptMsg,
      matchedLines: [],
      unmatchedItems: [],
      riderMatches: [rider],
      orderMatches: [],
      idempotencyKey,
      replyPreview: promptMsg,
    };
  }

  if (action.type === 'delete_customer_record') {
    const q = normalizeText(action.customerName || action.customerPhone || action.searchQuery || '');
    const candidates = customers.filter((c) => {
      if (action.customerId && c.id === action.customerId) return true;
      if (!q) return false;
      return normalizeText(c.name || '').includes(q) || normalizeText(c.phone || '').includes(q);
    });
    if (candidates.length === 0) {
      const msg = `No customer record matched "${action.customerName || action.customerPhone || action.customerId || '?'}".`;
      return {
        status: 'blocked',
        action,
        interpretedIntent: 'Delete Customer Record',
        confidence,
        reason: msg,
        matchedLines: [],
        unmatchedItems: [],
        riderMatches: [],
        orderMatches: [],
        idempotencyKey,
        replyPreview: msg,
      };
    }
    if (candidates.length > 1) {
      const choices: ClarificationChoice[] = candidates.slice(0, 5).map((c) => ({
        label: `Delete Customer ${c.name}`,
        sublabel: `${c.phone} · Khata ${formatPkr(c.khataBalancePkr || 0)}`,
        patchedAction: {
          ...action,
          customerId: c.id,
          customerName: c.name,
          confirmed: true,
        },
      }));
      const msg = 'Multiple customers matched. Select the exact customer record to delete:';
      return {
        status: 'needs_clarification',
        action,
        interpretedIntent: 'Select Customer to Delete',
        confidence: 'medium',
        reason: msg,
        matchedLines: [],
        unmatchedItems: [],
        riderMatches: [],
        orderMatches: [],
        clarificationChoices: choices,
        idempotencyKey,
        replyPreview: msg,
      };
    }
    const cust = candidates[0];
    const patchedAction: AiPosAction = {...action, customerId: cust.id, customerName: cust.name};
    const promptMsg = `Confirm permanently deleting customer "${cust.name}" (${cust.phone || 'No phone'} · Khata ${formatPkr(cust.khataBalancePkr || 0)})?`;
    return {
      status: action.confirmed ? 'ready' : 'needs_confirmation',
      action: patchedAction,
      interpretedIntent: `Delete Customer · ${cust.name}`,
      confidence,
      confirmationPrompt: promptMsg,
      matchedLines: [],
      unmatchedItems: [],
      riderMatches: [],
      orderMatches: [],
      idempotencyKey,
      replyPreview: promptMsg,
    };
  }

  if (action.type === 'reset_records') {
    const scope = action.resetScope;
    if (!scope || !(scope in RESET_SCOPE_LABELS)) {
      const msg = 'Please specify what records to reset: expenses, deliveries_and_cash, riders, orders, non_owner_accounts, or all_zero.';
      return {
        status: 'blocked',
        action,
        interpretedIntent: 'Reset Records',
        confidence,
        reason: msg,
        matchedLines: [],
        unmatchedItems: [],
        riderMatches: [],
        orderMatches: [],
        idempotencyKey,
        replyPreview: msg,
      };
    }
    const promptMsg = `DANGER: Confirm permanent delete — ${RESET_SCOPE_LABELS[scope]}? This cannot be undone.`;
    return {
      status: action.confirmed ? 'ready' : 'needs_confirmation',
      action,
      interpretedIntent: `Bulk Delete / Reset (${scope})`,
      confidence,
      confirmationPrompt: promptMsg,
      matchedLines: [],
      unmatchedItems: [],
      riderMatches: [],
      orderMatches: [],
      idempotencyKey,
      replyPreview: promptMsg,
    };
  }

  if (action.type === 'add_expense') {
    const title = (action.expenseTitle || '').trim();
    const amountPkr = Math.round(Number(action.amountPkr) || 0);
    if (!title || amountPkr <= 0) {
      const msg = 'Expense title and a positive PKR amount are required (e.g. "Gas bill 4500 expense add kar do").';
      return {
        status: 'blocked',
        action,
        interpretedIntent: 'Add Expense',
        confidence,
        reason: msg,
        matchedLines: [],
        unmatchedItems: [],
        riderMatches: [],
        orderMatches: [],
        idempotencyKey,
        replyPreview: msg,
      };
    }
    const category = (action.expenseCategory || 'Operations').trim();
    const patchedAction: AiPosAction = {...action, expenseTitle: title, amountPkr, expenseCategory: category};
    const promptMsg = `Confirm adding expense "${title}" for ${formatPkr(amountPkr)} (${category})?`;
    return {
      status: action.confirmed ? 'ready' : 'needs_confirmation',
      action: patchedAction,
      interpretedIntent: `Add Expense · ${title} (${formatPkr(amountPkr)})`,
      confidence,
      confirmationPrompt: promptMsg,
      matchedLines: [],
      unmatchedItems: [],
      riderMatches: [],
      orderMatches: [],
      idempotencyKey,
      replyPreview: promptMsg,
    };
  }

  if (action.type === 'update_menu_item') {
    const q = normalizeText(action.menuItemName || action.searchQuery || '');
    const candidates = menuItems.filter((m) => {
      if (action.menuItemId && m.id === action.menuItemId) return true;
      if (!q) return false;
      return normalizeText(m.name).includes(q);
    });
    if (candidates.length === 0) {
      const msg = `No menu item matched "${action.menuItemName || action.menuItemId || '?'}".`;
      return {
        status: 'blocked',
        action,
        interpretedIntent: 'Update Menu Item',
        confidence,
        reason: msg,
        matchedLines: [],
        unmatchedItems: [],
        riderMatches: [],
        orderMatches: [],
        idempotencyKey,
        replyPreview: msg,
      };
    }
    const nextPrice = typeof action.amountPkr === 'number' && action.amountPkr > 0 ? Math.round(action.amountPkr) : undefined;
    const nextAvail = typeof action.available === 'boolean' ? action.available : undefined;
    if (nextPrice === undefined && nextAvail === undefined) {
      const msg = 'Specify a new price (PKR) or availability (available/unavailable) to update this dish.';
      return {
        status: 'blocked',
        action,
        interpretedIntent: 'Update Menu Item',
        confidence,
        reason: msg,
        matchedLines: [],
        unmatchedItems: [],
        riderMatches: [],
        orderMatches: [],
        idempotencyKey,
        replyPreview: msg,
      };
    }
    if (candidates.length > 1) {
      const choices: ClarificationChoice[] = candidates.slice(0, 5).map((m) => ({
        label: `Update ${m.name} (Currently ${formatPkr(m.pricePkr)})`,
        sublabel: m.categoryName,
        patchedAction: {
          ...action,
          menuItemId: m.id,
          menuItemName: m.name,
          confirmed: true,
        },
      }));
      const msg = 'Multiple menu items matched. Select the exact dish to update:';
      return {
        status: 'needs_clarification',
        action,
        interpretedIntent: 'Select Menu Item to Update',
        confidence: 'medium',
        reason: msg,
        matchedLines: [],
        unmatchedItems: [],
        riderMatches: [],
        orderMatches: [],
        clarificationChoices: choices,
        idempotencyKey,
        replyPreview: msg,
      };
    }
    const dish = candidates[0];
    const changeSummary = [
      nextPrice !== undefined ? `Price: ${formatPkr(dish.pricePkr)} -> ${formatPkr(nextPrice)}` : '',
      nextAvail !== undefined ? `Available: ${nextAvail ? 'Yes (In Stock)' : 'No (Out of Stock)'}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    const patchedAction: AiPosAction = {
      ...action,
      menuItemId: dish.id,
      menuItemName: dish.name,
      amountPkr: nextPrice,
      available: nextAvail,
    };
    const promptMsg = `Confirm updating "${dish.name}" (${changeSummary})?`;
    return {
      status: action.confirmed ? 'ready' : 'needs_confirmation',
      action: patchedAction,
      interpretedIntent: `Update Menu · ${dish.name}`,
      confidence,
      confirmationPrompt: promptMsg,
      matchedLines: [],
      unmatchedItems: [],
      riderMatches: [],
      orderMatches: [],
      idempotencyKey,
      replyPreview: promptMsg,
    };
  }

  if (action.type === 'set_opening_cash') {
    const amountPkr = Math.round(Number(action.amountPkr) || 0);
    if (amountPkr <= 0 || amountPkr > 50_000_000) {
      const msg = 'Valid positive PKR amount is required to set Opening Cash / Daraz Float (e.g. "Daraz cash 5000 add karo").';
      return {
        status: 'blocked',
        action,
        interpretedIntent: 'Set Opening Cash / Daraz Float',
        confidence,
        reason: msg,
        matchedLines: [],
        unmatchedItems: [],
        riderMatches: [],
        orderMatches: [],
        idempotencyKey,
        replyPreview: msg,
      };
    }
    const patchedAction: AiPosAction = {...action, amountPkr};
    const promptMsg = `Confirm setting Opening Cash / Daraz Float to ${formatPkr(amountPkr)} (updates Cash Drawer & Settings)?`;
    return {
      status: action.confirmed ? 'ready' : 'needs_confirmation',
      action: patchedAction,
      interpretedIntent: `Set Opening Cash · ${formatPkr(amountPkr)}`,
      confidence,
      confirmationPrompt: promptMsg,
      matchedLines: [],
      unmatchedItems: [],
      riderMatches: [],
      orderMatches: [],
      idempotencyKey,
      replyPreview: promptMsg,
    };
  }

  // 2. Table validation for table-scoped operations
  const needsTable = [
    'get_table_status',
    'occupy_table',
    'create_table_order',
    'add_items_to_table',
    'update_order_item',
    'remove_items_from_table',
    'shift_table',
    'calculate_bill',
    'settle_free_table',
    'free_table_only',
    'print_table_kitchen',
    'print_table_bill',
  ].includes(action.type);

  const table = needsTable ? findTableByNumber(tables, action.tableNumber) : undefined;
  if (needsTable && !table) {
    const validNums = tables.map((t) => `T${t.number}`).join(', ') || 'None';
    const msg = `Table ${action.tableNumber || '?'} does not exist. Valid tables: ${validNums}.`;
    return {
      status: 'blocked',
      action,
      interpretedIntent: `Lookup Table ${action.tableNumber || '?'}`,
      confidence,
      reason: msg,
      matchedLines: [],
      unmatchedItems: [],
      riderMatches: [],
      orderMatches: [],
      idempotencyKey,
      replyPreview: msg,
    };
  }

  let targetTable: DiningTable | undefined;
  if (action.type === 'shift_table') {
    targetTable = findTableByNumber(tables, action.targetTableNumber);
    if (!targetTable) {
      const msg = `Destination Table ${action.targetTableNumber || '?'} does not exist.`;
      return {
        status: 'blocked',
        action,
        interpretedIntent: `Shift Table ${table?.number} -> ${action.targetTableNumber || '?'}`,
        confidence,
        reason: msg,
        table,
        matchedLines: [],
        unmatchedItems: [],
        riderMatches: [],
        orderMatches: [],
        idempotencyKey,
        replyPreview: msg,
      };
    }
  }

  const activeOrder = table ? resolveActiveOrderForTable(table, orders) : undefined;

  // 3. Resolve & verify real menu catalog items + detect unknown dishes
  const matchedLines: OrderLineItem[] = [];
  const unmatchedItems: {requested: string; suggestions: MenuItem[]}[] = [];

  for (const reqItem of action.items || []) {
    const qty = Math.max(1, Math.min(50, Math.round(Number(reqItem.quantity) || 1)));
    const resolved = resolveCatalogItem(reqItem, menuItems);
    if (!resolved) {
      unmatchedItems.push({
        requested: `${qty}x ${reqItem.name}`,
        suggestions: suggestClosestMenuItems(reqItem.name, menuItems, 4),
      });
      continue;
    }
    matchedLines.push({
      lineId: `ai_${resolved.item.id}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      itemId: resolved.item.id,
      name: resolved.displayName,
      unitPricePkr: resolved.unitPricePkr,
      quantity: qty,
      note: reqItem.note,
      lineTotalPkr: resolved.unitPricePkr * qty,
      addedAt: nowIso,
    });
  }

  // Unknown item triggers clarification (NEVER create invalid items or silently drop!)
  if (
    ['create_table_order', 'add_items_to_table', 'create_takeaway_order', 'create_delivery_order'].includes(action.type) &&
    unmatchedItems.length > 0
  ) {
    const firstUnknown = unmatchedItems[0];
    const choices: ClarificationChoice[] = firstUnknown.suggestions.map((sug) => {
      const nextItems: AiActionItemInput[] = [
        ...matchedLines.map((l) => ({menuItemId: l.itemId, name: l.name, quantity: l.quantity})),
        {menuItemId: sug.id, name: sug.name, quantity: 1},
      ];
      return {
        label: `${sug.name} (${formatPkr(sug.pricePkr)})`,
        sublabel: sug.categoryName,
        patchedAction: {
          ...action,
          items: nextItems,
          allowAddToOccupied: true,
        },
      };
    });
    const msg = `"${firstUnknown.requested}" menu catalog mein nahi mila. Neeche real menu options mein se select karein:`;
    return {
      status: 'needs_clarification',
      action,
      interpretedIntent: `Clarify unknown menu item (${firstUnknown.requested})`,
      confidence: 'medium',
      reason: msg,
      table,
      activeOrder,
      matchedLines,
      unmatchedItems,
      riderMatches: [],
      orderMatches: [],
      clarificationChoices: choices,
      idempotencyKey,
      replyPreview: msg,
    };
  }

  // 4. Occupied table conflict protection!
  // If Table already has an active unpaid order and command sounds like a NEW dine-in order (allowAddToOccupied !== true),
  // require explicit operator confirmation/resolution instead of silently duplicating or overwriting.
  if (action.type === 'create_table_order' && table && activeOrder && !action.allowAddToOccupied) {
    const msg = `Table ${table.number} already has active order #${activeOrder.orderNumber} (${formatPkr(
      activeOrder.totalPkr,
    )}). Add ${matchedLines.map((l) => `${l.quantity}x ${l.name}`).join(', ')} to this existing order?`;
    return {
      status: 'needs_confirmation',
      action: {
        ...action,
        type: 'add_items_to_table',
        allowAddToOccupied: true,
      },
      interpretedIntent: `Occupied Table ${table.number} Conflict (#${activeOrder.orderNumber})`,
      confidence,
      reason: msg,
      confirmationPrompt: msg,
      table,
      activeOrder,
      matchedLines,
      unmatchedItems: [],
      riderMatches: [],
      orderMatches: [],
      idempotencyKey,
      replyPreview: msg,
    };
  }

  // 5. Free Table vs Unpaid Active Order Safeguard
  if (action.type === 'free_table_only' && table) {
    if (activeOrder && (activeOrder.paymentStatus !== 'paid' || !['completed', 'cancelled', 'delivered'].includes(activeOrder.status))) {
      if (!caps.canSettleOrApprovePayment) {
        const msg = `Table ${table.number} cannot be freed: active unpaid order #${activeOrder.orderNumber} (${formatPkr(
          activeOrder.totalPkr,
        )}) requires Cashier/Manager settlement first.`;
        return {
          status: 'blocked',
          action,
          interpretedIntent: `Free Table ${table.number} Blocked (Unpaid Order)`,
          confidence,
          reason: msg,
          table,
          activeOrder,
          matchedLines: [],
          unmatchedItems: [],
          riderMatches: [],
          orderMatches: [],
          idempotencyKey,
          replyPreview: msg,
        };
      }
      const msg = `Table ${table.number} cannot be freed directly because unpaid order #${activeOrder.orderNumber} (${formatPkr(
        activeOrder.totalPkr,
      )}, ${activeOrder.paymentStatus.toUpperCase()}) is active. Settle & collect payment first (order history will be preserved)?`;
      return {
        status: 'blocked',
        action: {
          type: 'settle_free_table',
          tableNumber: table.number,
          paymentMethod: action.paymentMethod || 'Cash',
          printMode: 'customer',
          confirmUnpaidSettle: true,
        },
        interpretedIntent: `Free Table ${table.number} Blocked — Unpaid Bill ${formatPkr(activeOrder.totalPkr)}`,
        confidence,
        reason: msg,
        confirmationPrompt: msg,
        table,
        activeOrder,
        matchedLines: [],
        unmatchedItems: [],
        riderMatches: [],
        orderMatches: [],
        clarificationChoices: [
          {
            label: `Settle Cash (${formatPkr(activeOrder.totalPkr)}) & Free Table ${table.number}`,
            sublabel: `Closes #${activeOrder.orderNumber} as Paid & preserves history`,
            patchedAction: {
              type: 'settle_free_table',
              tableNumber: table.number,
              paymentMethod: 'Cash',
              printMode: 'customer',
              confirmUnpaidSettle: true,
            },
          },
        ],
        idempotencyKey,
        replyPreview: msg,
      };
    }
  }

  // 6. Rider assignment resolution with LIVE Free / Picked Up / Offline awareness
  if (action.type === 'assign_rider') {
    const queryName = normalizeText(action.riderName || '');
    const approvedRiders = riders.filter((r) => r.status === 'approved');
    const riderPool = approvedRiders.length > 0 ? approvedRiders : riders;
    const riderStatuses = classifyRiderLiveStatuses(riderPool, orders);

    let matchedStatuses = action.riderId
      ? riderStatuses.filter((rs) => rs.rider.id === action.riderId)
      : queryName
        ? riderStatuses.filter((rs) => normalizeText(rs.rider.name).includes(queryName))
        : riderStatuses;

    // Smart auto-filter: if operator didn't name a specific rider, prefer FREE online riders first!
    if (!action.riderId && !queryName) {
      const freeOnly = matchedStatuses.filter((rs) => rs.state === 'free');
      if (freeOnly.length > 0) {
        matchedStatuses = freeOnly;
      }
    }

    const matchedRiders = matchedStatuses.map((rs) => rs.rider);

    if (matchedRiders.length === 0) {
      const msg = queryName
        ? `No approved rider matching "${action.riderName}" found.`
        : 'No riders available to assign.';
      return {
        status: 'blocked',
        action,
        interpretedIntent: 'Assign Delivery Rider',
        confidence,
        reason: msg,
        matchedLines: [],
        unmatchedItems: [],
        riderMatches: [],
        orderMatches: [],
        idempotencyKey,
        replyPreview: msg,
      };
    }

    const qOrder = normalizeText(action.orderQuery || '');
    const eligibleOrders = orders.filter(
      (o) =>
        o.orderType === 'delivery' &&
        !['completed', 'delivered', 'cancelled'].includes(o.status) &&
        (!action.orderId ? true : o.id === action.orderId) &&
        (!qOrder
          ? !o.riderId
          : normalizeText(o.orderNumber).includes(qOrder) || normalizeText(o.customerName || '').includes(qOrder)),
    );

    if (eligibleOrders.length === 0) {
      const msg = 'No unassigned active delivery order found right now.';
      return {
        status: 'blocked',
        action,
        interpretedIntent: 'Assign Delivery Rider',
        confidence,
        reason: msg,
        matchedLines: [],
        unmatchedItems: [],
        riderMatches: matchedRiders,
        orderMatches: [],
        idempotencyKey,
        replyPreview: msg,
      };
    }

    if (matchedStatuses.length > 1 || eligibleOrders.length > 1) {
      const choices: ClarificationChoice[] = [];
      for (const rs of matchedStatuses.slice(0, 4)) {
        for (const o of eligibleOrders.slice(0, 2)) {
          choices.push({
            label: `${rs.rider.name} (${rs.stateLabel}) -> #${o.orderNumber} (${formatPkr(o.totalPkr)})`,
            sublabel: `${o.customerName || 'Customer'} · ${o.deliveryAddress || 'Address check'}`,
            patchedAction: {
              ...action,
              riderId: rs.rider.id,
              riderName: rs.rider.name,
              orderId: o.id,
              orderQuery: o.orderNumber,
            },
          });
        }
      }
      const freeCount = riderStatuses.filter((rs) => rs.state === 'free').length;
      const msg =
        matchedStatuses.length > 1
          ? `${freeCount} rider(s) free right now. Select rider & delivery order:`
          : `Multiple delivery orders are waiting. Select which order to assign to ${matchedStatuses[0].rider.name}:`;
      return {
        status: 'needs_clarification',
        action,
        interpretedIntent: 'Clarify Rider / Delivery Order Match',
        confidence: 'medium',
        reason: msg,
        matchedLines: [],
        unmatchedItems: [],
        riderMatches: matchedRiders,
        orderMatches: eligibleOrders,
        clarificationChoices: choices,
        idempotencyKey,
        replyPreview: msg,
      };
    }

    // Exact 1 rider & 1 order — warn if chosen rider is already busy or offline!
    const chosenSummary = matchedStatuses[0];
    const resolvedAction: AiPosAction = {
      ...action,
      riderId: chosenSummary.rider.id,
      riderName: chosenSummary.rider.name,
      orderId: eligibleOrders[0].id,
      orderQuery: eligibleOrders[0].orderNumber,
    };
    const isBusyOrOffline = chosenSummary.state !== 'free';
    const busyWarning =
      chosenSummary.state === 'picked_up'
        ? `Warning: ${chosenSummary.rider.name} is currently ON DELIVERY (#${chosenSummary.activeOrder?.orderNumber || 'active'}). Still assign #${eligibleOrders[0].orderNumber}?`
        : chosenSummary.state === 'assigned'
          ? `Warning: ${chosenSummary.rider.name} already has assigned order #${chosenSummary.activeOrder?.orderNumber || 'active'}. Still assign #${eligibleOrders[0].orderNumber}?`
          : chosenSummary.state === 'offline'
            ? `Warning: ${chosenSummary.rider.name} is currently OFFLINE. Still assign #${eligibleOrders[0].orderNumber}?`
            : undefined;

    return {
      status: requiresConfirmationFromModel || (isBusyOrOffline && !action.riderId) ? 'needs_confirmation' : 'ready',
      action: resolvedAction,
      interpretedIntent: `Assign Rider ${chosenSummary.rider.name} to #${eligibleOrders[0].orderNumber}`,
      confidence,
      confirmationPrompt:
        busyWarning ||
        confirmationPromptFromModel ||
        `Assign ${chosenSummary.rider.name} (${chosenSummary.stateLabel}) to #${eligibleOrders[0].orderNumber} (${formatPkr(
          eligibleOrders[0].totalPkr,
        )}) & notify rider?`,
      matchedLines: [],
      unmatchedItems: [],
      riderMatches: matchedRiders,
      orderMatches: eligibleOrders,
      idempotencyKey,
      replyPreview: `Rider ${chosenSummary.rider.name} (${chosenSummary.stateLabel}) -> #${eligibleOrders[0].orderNumber}`,
    };
  }

  // 6b. Update Order Status (Preparing + Kitchen KOT, Ready, Served, Completed, Cancelled)
  if (action.type === 'update_order_status') {
    const qOrder = normalizeText(action.orderQuery || '');
    const matchedTable = action.tableNumber ? findTableByNumber(tables, action.tableNumber) : undefined;
    const tableOrder = matchedTable ? resolveActiveOrderForTable(matchedTable, orders) : undefined;
    const foundOrders = action.orderId
      ? orders.filter((o) => o.id === action.orderId)
      : tableOrder
        ? [tableOrder]
        : qOrder
          ? orders.filter(
              (o) =>
                normalizeText(o.orderNumber).includes(qOrder) ||
                normalizeText(o.customerName || '').includes(qOrder),
            )
          : orders.filter((o) => ['new', 'pending', 'accepted', 'preparing', 'ready'].includes(o.status));

    if (foundOrders.length === 0) {
      const msg = action.orderQuery
        ? `Order "${action.orderQuery}" nahi mila.`
        : 'No matching active order found to update.';
      return {
        status: 'blocked',
        action,
        interpretedIntent: 'Update Order Status',
        confidence,
        reason: msg,
        matchedLines: [],
        unmatchedItems: [],
        riderMatches: [],
        orderMatches: [],
        idempotencyKey,
        replyPreview: msg,
      };
    }

    if (foundOrders.length > 1) {
      const choices: ClarificationChoice[] = foundOrders.slice(0, 4).map((o) => ({
        label: `#${o.orderNumber} (${o.tableLabel || o.orderType}) -> ${(action.targetStatus || 'preparing').toUpperCase()}`,
        sublabel: `${formatPkr(o.totalPkr)} · Currently ${o.status.toUpperCase()}`,
        patchedAction: {
          ...action,
          orderId: o.id,
          orderQuery: o.orderNumber,
        },
      }));
      const msg = `Select which order to mark ${(action.targetStatus || 'preparing').toUpperCase()}:`;
      return {
        status: 'needs_clarification',
        action,
        interpretedIntent: 'Select Order to Update Status',
        confidence: 'medium',
        reason: msg,
        matchedLines: [],
        unmatchedItems: [],
        riderMatches: [],
        orderMatches: foundOrders,
        clarificationChoices: choices,
        idempotencyKey,
        replyPreview: msg,
      };
    }

    const targetOrd = foundOrders[0];
    const nextStatus = action.targetStatus || 'preparing';
    const resolvedAction: AiPosAction = {
      ...action,
      orderId: targetOrd.id,
      orderQuery: targetOrd.orderNumber,
      targetStatus: nextStatus,
    };
    if (nextStatus === 'cancelled') {
      const msg = `Confirm cancelling order #${targetOrd.orderNumber} (${formatPkr(targetOrd.totalPkr)})?`;
      return {
        status: 'needs_confirmation',
        action: resolvedAction,
        interpretedIntent: `Cancel #${targetOrd.orderNumber}`,
        confidence,
        confirmationPrompt: msg,
        activeOrder: targetOrd,
        matchedLines: [],
        unmatchedItems: [],
        riderMatches: [],
        orderMatches: [targetOrd],
        idempotencyKey,
        replyPreview: msg,
      };
    }
    return {
      status: 'ready',
      action: resolvedAction,
      interpretedIntent: `Mark #${targetOrd.orderNumber} -> ${nextStatus.toUpperCase()}`,
      confidence,
      activeOrder: targetOrd,
      matchedLines: [],
      unmatchedItems: [],
      riderMatches: [],
      orderMatches: [targetOrd],
      idempotencyKey,
      replyPreview: `#${targetOrd.orderNumber} -> ${nextStatus.toUpperCase()}`,
    };
  }

  // 6c. Verify Online Payment (EasyPaisa / JazzCash / Bank Transfer)
  if (action.type === 'verify_payment') {
    const onlinePending = orders.filter((o) => {
      if (o.status === 'cancelled') return false;
      const pm = (o.paymentMethod || '').toLowerCase();
      const isDigital = pm.includes('easy') || pm.includes('jazz') || pm.includes('bank') || Boolean(o.paymentProofDataUrl) || Boolean(o.transactionId);
      const isPending = o.paymentStatus !== 'paid' || o.paymentVerificationStatus === 'pending_verification';
      return isDigital && isPending;
    });

    if (action.paymentAction === 'approve') {
      const qOrder = normalizeText(action.orderQuery || '');
      const candidates = action.orderId
        ? orders.filter((o) => o.id === action.orderId)
        : qOrder
          ? orders.filter(
              (o) =>
                normalizeText(o.orderNumber).includes(qOrder) ||
                normalizeText(o.customerName || '').includes(qOrder) ||
                normalizeText(o.transactionId || '').includes(qOrder),
            )
          : onlinePending;

      if (candidates.length === 0) {
        const msg = 'No pending EasyPaisa / JazzCash / Bank payment order found to approve.';
        return {
          status: 'blocked',
          action,
          interpretedIntent: 'Verify Online Payment',
          confidence,
          reason: msg,
          matchedLines: [],
          unmatchedItems: [],
          riderMatches: [],
          orderMatches: [],
          idempotencyKey,
          replyPreview: msg,
        };
      }
      if (candidates.length > 1) {
        const choices: ClarificationChoice[] = candidates.slice(0, 4).map((o) => ({
          label: `Approve #${o.orderNumber} (${formatPkr(o.totalPkr)} · ${o.paymentMethod})`,
          sublabel: `${o.customerName}${o.transactionId ? ` · TID: ${o.transactionId}` : ''}`,
          patchedAction: {
            ...action,
            orderId: o.id,
            orderQuery: o.orderNumber,
            paymentMethod: o.paymentMethod,
          },
        }));
        const msg = 'Multiple pending digital payments found. Select order to approve:';
        return {
          status: 'needs_clarification',
          action,
          interpretedIntent: 'Select Payment Order to Approve',
          confidence: 'medium',
          reason: msg,
          matchedLines: [],
          unmatchedItems: [],
          riderMatches: [],
          orderMatches: candidates,
          clarificationChoices: choices,
          idempotencyKey,
          replyPreview: msg,
        };
      }
      const ord = candidates[0];
      return {
        status: 'ready',
        action: {
          ...action,
          orderId: ord.id,
          orderQuery: ord.orderNumber,
          paymentMethod: action.paymentMethod || ord.paymentMethod,
        },
        interpretedIntent: `Approve ${ord.paymentMethod} Payment #${ord.orderNumber}`,
        confidence,
        activeOrder: ord,
        matchedLines: [],
        unmatchedItems: [],
        riderMatches: [],
        orderMatches: [ord],
        idempotencyKey,
        replyPreview: `Approving ${formatPkr(ord.totalPkr)} for #${ord.orderNumber}`,
      };
    }

    return {
      status: 'ready',
      action: {...action, paymentAction: 'list_pending'},
      interpretedIntent: 'Pending EasyPaisa / JazzCash Payments',
      confidence,
      matchedLines: [],
      unmatchedItems: [],
      riderMatches: [],
      orderMatches: onlinePending,
      idempotencyKey,
      replyPreview: `${onlinePending.length} pending online payment(s)`,
    };
  }

  // 7. Financial settlements / destructive removals / shifts / low confidence require explicit confirmation!
  const needsConfirmationGate =
    requiresConfirmationFromModel ||
    confidence === 'low' ||
    action.type === 'remove_items_from_table' ||
    action.type === 'shift_table' ||
    (action.type === 'settle_free_table' && Boolean(activeOrder) && !action.confirmUnpaidSettle);

  if (needsConfirmationGate) {
    const promptMsg =
      confirmationPromptFromModel ||
      (action.type === 'settle_free_table' && table && activeOrder
        ? `Confirm settlement for Table ${table.number} (#${activeOrder.orderNumber}) — ${formatPkr(
            activeOrder.totalPkr,
          )} via ${action.paymentMethod || 'Cash'}, mark order Paid & free table?`
        : action.type === 'remove_items_from_table' && table
          ? `Confirm removing items from Table ${table.number} (${rawPrompt})?`
          : action.type === 'shift_table' && table && targetTable
            ? `Confirm shifting Table ${table.number} to Table ${targetTable.number}?`
            : `Please confirm: "${rawPrompt}"`);

    return {
      status: 'needs_confirmation',
      action,
      interpretedIntent: `${action.type}${table ? ` (Table ${table.number})` : ''}`,
      confidence,
      confirmationPrompt: promptMsg,
      table,
      targetTable,
      activeOrder,
      matchedLines,
      unmatchedItems: [],
      riderMatches: [],
      orderMatches: [],
      idempotencyKey,
      replyPreview: promptMsg,
    };
  }

  return {
    status: 'ready',
    action,
    interpretedIntent: `${action.type}${table ? ` (Table ${table.number})` : ''}`,
    confidence,
    table,
    targetTable,
    activeOrder,
    matchedLines,
    unmatchedItems: [],
    riderMatches: [],
    orderMatches: [],
    idempotencyKey,
    replyPreview: `Executing ${action.type}`,
  };
}

export interface AgentBackendTransactionInput {
  plan: AgentPlan;
  rawPrompt: string;
  actorEmail: string;
  actorRole: AdminRole;
  settings: RestaurantSettings;
  orders: OrderRecord[];
  tables: DiningTable[];
  expenses: ExpenseRecord[];
  menuItems: MenuItem[];
  inventoryItems: InventoryItem[];
  riders: RiderRecord[];
  businessCycle?: BusinessCycleBounds;
  printerStatus: PrinterStatusInfo;
}

/**
 * Port interface isolating Firestore atomic transactions / printing / audit persistence
 * so both the real Firestore implementation and automated concurrency tests exercise the exact same orchestration rules!
 */
export interface AgentStoragePort {
  createTableOrderTx: (params: {
    tableId: string;
    order: OrderRecord;
    guestCount: number;
    actorEmail: string;
    eventNote: string;
  }) => Promise<{ok: true; order: OrderRecord} | {ok: false; conflictOrder?: OrderRecord; error: string}>;

  addItemsToTableTx: (params: {
    tableId: string;
    orderId: string;
    addedLines: OrderLineItem[];
    guestCount?: number;
    actorEmail: string;
    taxPercent: number;
  }) => Promise<{ok: true; order: OrderRecord} | {ok: false; error: string}>;

  updateOrRemoveTableItemsTx: (params: {
    tableId: string;
    orderId: string;
    itemsToRemove: AiActionItemInput[];
    actorEmail: string;
    taxPercent: number;
  }) => Promise<{ok: true; order: OrderRecord; removedLabels: string[]} | {ok: false; error: string}>;

  occupyTableTx: (params: {
    tableId: string;
    guestCount: number;
  }) => Promise<{ok: true; previousGuestCount: number} | {ok: false; error: string}>;

  freeTableOnlyTx: (params: {
    tableId: string;
  }) => Promise<{ok: true} | {ok: false; unpaidOrder?: OrderRecord; error: string}>;

  settleAndFreeTableTx: (params: {
    tableId: string;
    orderId?: string;
    paymentMethod: string;
    actorEmail: string;
  }) => Promise<{ok: true; settledOrder?: OrderRecord} | {ok: false; error: string}>;

  shiftTableTx: (params: {
    fromTableId: string;
    toTableId: string;
    actorEmail: string;
  }) => Promise<{ok: true; shiftedOrder?: OrderRecord} | {ok: false; error: string}>;

  createWalkinOrder: (order: OrderRecord, actorEmail: string) => Promise<void>;

  assignRiderAndNotify: (params: {
    order: OrderRecord;
    rider: RiderRecord;
    actorEmail: string;
  }) => Promise<{ok: true; notified: boolean} | {ok: false; error: string}>;

  printOrder: (
    order: OrderRecord,
    mode: 'kitchen' | 'customer' | 'both' | 'kitchen_addon',
  ) => Promise<PrintOutcome>;

  undoActionTx: (undo: UndoDescriptor, actorEmail: string) => Promise<{ok: boolean; message: string}>;

  updateOrderStatusTx?: (params: {
    orderId: string;
    targetStatus: 'preparing' | 'ready' | 'served' | 'dispatched' | 'completed' | 'cancelled';
    actorEmail: string;
    note?: string;
  }) => Promise<{ok: true; order: OrderRecord} | {ok: false; error: string}>;

  verifyOrderPaymentTx?: (params: {
    orderId: string;
    paymentMethod?: string;
    tid?: string;
    actorEmail: string;
    note?: string;
  }) => Promise<{ok: true; order: OrderRecord} | {ok: false; error: string}>;

  grantStaffAccessTx?: (params: {
    email: string;
    name: string;
    roles: StaffRoleOption[];
    actorEmail: string;
  }) => Promise<{ok: true; message: string} | {ok: false; error: string}>;

  deleteStaffAccessTx?: (params: {
    email: string;
    name: string;
    actorEmail: string;
  }) => Promise<{ok: true; message: string} | {ok: false; error: string}>;

  deleteOrderTx?: (params: {
    order: OrderRecord;
    reason: string;
  }) => Promise<{ok: true; message: string} | {ok: false; error: string}>;

  deleteExpenseTx?: (params: {
    expenseId: string;
    title: string;
  }) => Promise<{ok: true; message: string} | {ok: false; error: string}>;

  deleteRiderTx?: (params: {
    riderId: string;
    riderName: string;
    reason: string;
  }) => Promise<{ok: true; message: string} | {ok: false; error: string}>;

  deleteCustomerTx?: (params: {
    customerId: string;
    customerName: string;
    reason: string;
  }) => Promise<{ok: true; message: string} | {ok: false; error: string}>;

  resetRecordsTx?: (params: {
    scope: AiResetScope;
    actorEmail: string;
  }) => Promise<{ok: true; deletedCount: number; message: string} | {ok: false; error: string}>;

  addExpenseTx?: (params: {
    title: string;
    amountPkr: number;
    category: string;
    actorEmail: string;
  }) => Promise<{ok: true; expenseId: string; message: string} | {ok: false; error: string}>;

  updateMenuItemTx?: (params: {
    menuItemId: string;
    name: string;
    pricePkr?: number;
    available?: boolean;
  }) => Promise<{ok: true; message: string} | {ok: false; error: string}>;

  setOpeningCashTx?: (params: {
    amountPkr: number;
    actorEmail: string;
  }) => Promise<{ok: true; message: string; sessionId?: string} | {ok: false; error: string}>;

  writeAuditLog: (log: AiActionLog) => Promise<void>;
}

export async function executeAgentPlan(
  plan: AgentPlan,
  ctx: AgentBackendTransactionInput,
  storage: AgentStoragePort,
  idempotencyGuard?: CommandIdempotencyGuard,
): Promise<ExecutedActionReceipt> {
  const nowIso = new Date().toISOString();
  const auditBase = {
    id: `ai_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    prompt: ctx.rawPrompt,
    intent: plan.interpretedIntent,
    actionType: plan.action.type,
    idempotencyKey: plan.idempotencyKey,
    targetTable: plan.table ? `Table ${plan.table.number}` : undefined,
    actorEmail: ctx.actorEmail,
    actorRole: ctx.actorRole,
    createdAt: nowIso,
  };

  if (plan.status === 'denied') {
    const receipt: ExecutedActionReceipt = {
      badge: 'PERMISSION DENIED',
      title: 'Action Restricted by Role',
      subtitle: plan.reason || 'Insufficient role permissions.',
      itemsSummary: [],
      denied: true,
    };
    await storage.writeAuditLog({
      ...auditBase,
      responseSummary: receipt.subtitle,
      resultStatus: 'denied',
    });
    return receipt;
  }

  if (plan.status === 'blocked') {
    const receipt: ExecutedActionReceipt = {
      badge: 'BLOCKED SAFELY',
      title: plan.interpretedIntent,
      subtitle: plan.reason || 'Operation blocked by safety check.',
      order: plan.activeOrder,
      itemsSummary: plan.activeOrder
        ? plan.activeOrder.items.map((l) => `${l.quantity}x ${l.name} — ${formatPkr(l.lineTotalPkr)}`)
        : [],
      totalPkr: plan.activeOrder?.totalPkr,
      blocked: true,
    };
    await storage.writeAuditLog({
      ...auditBase,
      responseSummary: receipt.subtitle,
      orderId: plan.activeOrder?.id,
      orderNumber: plan.activeOrder?.orderNumber,
      resultStatus: 'blocked',
    });
    return receipt;
  }

  if (plan.status === 'needs_clarification' || plan.status === 'needs_confirmation') {
    const receipt: ExecutedActionReceipt = {
      badge: plan.status === 'needs_clarification' ? 'CLARIFICATION NEEDED' : 'CONFIRMATION REQUIRED',
      title: plan.interpretedIntent,
      subtitle: plan.confirmationPrompt || plan.reason || 'Operator decision required.',
      itemsSummary: [],
    };
    await storage.writeAuditLog({
      ...auditBase,
      responseSummary: receipt.subtitle,
      resultStatus: 'clarification',
    });
    return receipt;
  }

  // Idempotency protection on state-mutating commands
  const isMutating =
    ![
      'none',
      'get_table_status',
      'list_tables',
      'calculate_bill',
      'get_kitchen_queue',
      'search_orders',
      'get_rider_status',
      'get_sales_report',
      'generate_pdf_report',
      'get_inventory_status',
      'check_menu_price',
    ].includes(plan.action.type) &&
    !(plan.action.type === 'verify_payment' && plan.action.paymentAction !== 'approve');

  if (isMutating && idempotencyGuard) {
    const cached = idempotencyGuard.check(plan.idempotencyKey);
    if (cached) {
      const deduped: ExecutedActionReceipt = {
        ...cached,
        badge: 'DUPLICATE PREVENTED',
        subtitle: `Already executed moments ago — duplicate skipped (${cached.title})`,
        duplicatePrevented: true,
      };
      await storage.writeAuditLog({
        ...auditBase,
        responseSummary: deduped.subtitle,
        orderId: cached.order?.id,
        orderNumber: cached.order?.orderNumber,
        resultStatus: 'blocked',
      });
      return deduped;
    }
  }

  const finishAndRecord = async (
    receipt: ExecutedActionReceipt,
    beforeState?: string,
    afterState?: string,
  ): Promise<ExecutedActionReceipt> => {
    if (isMutating && idempotencyGuard && !receipt.blocked && !receipt.denied) {
      idempotencyGuard.record(plan.idempotencyKey, receipt);
    }
    await storage.writeAuditLog({
      ...auditBase,
      responseSummary: `${receipt.title}: ${receipt.subtitle}`,
      beforeState,
      afterState,
      orderId: receipt.order?.id,
      orderNumber: receipt.order?.orderNumber,
      resultStatus: receipt.blocked ? 'blocked' : 'executed',
    });
    return receipt;
  };

  const action = plan.action;

  // --- READ / REPORT TOOLS ---
  if (action.type === 'list_tables') {
    const summaryLines = ctx.tables.map((t) => {
      const act = resolveActiveOrderForTable(t, ctx.orders);
      return `Table ${t.number} (${t.floorName || 'Hall'}, ${t.seats}S): ${
        act ? `OCCUPIED #${act.orderNumber} (${formatPkr(act.totalPkr)})` : t.status.toUpperCase()
      }`;
    });
    return finishAndRecord({
      badge: 'LIVE TABLES',
      title: `${ctx.tables.length} Tables Status`,
      subtitle: `${ctx.tables.filter((t) => Boolean(resolveActiveOrderForTable(t, ctx.orders)) || t.status === 'occupied').length} Occupied`,
      itemsSummary: summaryLines,
    });
  }

  if (action.type === 'get_table_status' && plan.table) {
    const act = plan.activeOrder;
    const recentClosed = !act
      ? ctx.orders.find(
          (o) =>
            (o.tableId === plan.table!.id || o.tableLabel === `Table ${plan.table!.number}`) &&
            ['completed', 'delivered'].includes(o.status),
        )
      : undefined;

    return finishAndRecord({
      badge: `TABLE ${plan.table.number} · ${act || plan.table.status === 'occupied' ? 'OCCUPIED' : 'FREE'}`,
      title: `Table ${plan.table.number} (${plan.table.floorName || 'Hall'})`,
      subtitle: act
        ? `Active #${act.orderNumber} · ${act.guestCount || plan.table.guestCount || 0} Guests · ${formatKarachiTime(act.createdAt)}`
        : recentClosed
          ? `Currently Free · Last Completed #${recentClosed.orderNumber} (${recentClosed.guestCount || 0} Guests · ${formatPkr(recentClosed.totalPkr)})`
          : `Available (${plan.table.seats} seats)`,
      order: act || recentClosed,
      itemsSummary: act
        ? act.items.map((l) => `${l.quantity}x ${l.name} — ${formatPkr(l.lineTotalPkr)}`)
        : recentClosed
          ? recentClosed.items.map((l) => `${l.quantity}x ${l.name} — ${formatPkr(l.lineTotalPkr)}`)
          : [],
      totalPkr: act?.totalPkr ?? recentClosed?.totalPkr,
    });
  }

  if (action.type === 'check_menu_price') {
    const matches = suggestClosestMenuItems(action.searchQuery || ctx.rawPrompt, ctx.menuItems, 6);
    return finishAndRecord({
      badge: `MENU CATALOG (${matches.length})`,
      title: `Price Check: ${action.searchQuery || 'Menu Items'}`,
      subtitle: matches.length > 0 ? 'Live prices from restaurant catalog' : 'No matching menu item found',
      itemsSummary: matches.map((m) => {
        const varTxt =
          m.variants && m.variants.length > 0
            ? ` [${m.variants.map((v) => `${v.name}: ${formatPkr(v.pricePkr ?? m.pricePkr)}`).join(', ')}]`
            : '';
        return `${m.name}: ${formatPkr(m.pricePkr)}${varTxt} · ${m.available !== false ? 'Available' : 'Unavailable'}`;
      }),
    });
  }

  if (action.type === 'get_kitchen_queue') {
    const queue = ctx.orders.filter((o) => ['new', 'pending', 'accepted', 'preparing', 'ready'].includes(o.status));
    return finishAndRecord({
      badge: `KITCHEN QUEUE (${queue.length})`,
      title: `${queue.length} Active Kitchen Order(s)`,
      subtitle: queue.length === 0 ? 'Kitchen queue is clear' : 'Live pending / preparing tickets',
      itemsSummary: queue
        .slice(0, 12)
        .map(
          (o) =>
            `#${o.orderNumber} [${o.status.toUpperCase()}] ${o.tableLabel || o.orderType.toUpperCase()}: ${o.items
              .map((i) => `${i.quantity}x ${i.name}`)
              .join(', ')}`,
        ),
    });
  }

  if (action.type === 'search_orders') {
    const q = normalizeText(action.searchQuery || '');
    const found = ctx.orders
      .filter(
        (o) =>
          normalizeText(o.orderNumber).includes(q) ||
          normalizeText(o.customerName || '').includes(q) ||
          normalizeText(o.customerPhone || '').includes(q) ||
          normalizeText(o.tableLabel || '').includes(q),
      )
      .slice(0, 8);
    return finishAndRecord({
      badge: `SEARCH (${found.length})`,
      title: `Orders matching "${action.searchQuery || ''}"`,
      subtitle: found.length ? `Top ${found.length} matching records` : 'No matching orders found',
      order: found[0],
      itemsSummary: found.map(
        (o) => `#${o.orderNumber} · ${o.status.toUpperCase()} · ${o.paymentStatus.toUpperCase()} · ${formatPkr(o.totalPkr)}`,
      ),
    });
  }

  if (action.type === 'get_rider_status') {
    const q = normalizeText(action.riderName || '');
    const summaries = classifyRiderLiveStatuses(ctx.riders, ctx.orders);
    const list = q ? summaries.filter((s) => normalizeText(s.rider.name).includes(q)) : summaries;
    const freeCount = list.filter((s) => s.state === 'free').length;
    const onDeliveryCount = list.filter((s) => s.state === 'picked_up' || s.state === 'assigned').length;
    const offlineCount = list.filter((s) => s.state === 'offline').length;
    return finishAndRecord({
      badge: `RIDERS · ${freeCount} FREE`,
      title: q ? `Rider Status: ${list[0]?.rider.name || action.riderName}` : 'Live Delivery Riders',
      subtitle: `${freeCount} Free · ${onDeliveryCount} On Delivery · ${offlineCount} Offline`,
      itemsSummary: list.map((s) => {
        const orderNote = s.activeOrder
          ? ` → #${s.activeOrder.orderNumber} (${s.activeOrder.customerName || 'Customer'}, ${formatPkr(s.activeOrder.totalPkr)})`
          : '';
        return `${s.rider.name} (${s.rider.phone}) — ${s.stateLabel}${orderNote}`;
      }),
    });
  }

  if (action.type === 'get_inventory_status') {
    const low = ctx.inventoryItems.filter((i) => i.currentStock <= i.minThreshold);
    return finishAndRecord({
      badge: low.length > 0 ? `LOW STOCK (${low.length})` : 'STOCK HEALTHY',
      title: `Inventory Status (${ctx.inventoryItems.length} items)`,
      subtitle: low.length > 0 ? `${low.length} item(s) at or below minimum threshold` : 'All tracked items above minimum stock',
      itemsSummary: (low.length > 0 ? low : ctx.inventoryItems.slice(0, 8)).map(
        (i) => `${i.name}: ${i.currentStock} ${i.unit} (Min: ${i.minThreshold})`,
      ),
    });
  }

  if (action.type === 'get_sales_report' || action.type === 'generate_pdf_report') {
    const todayKey = getKarachiDateKey();
    const range = action.dateRange || 'today';
    const startKey =
      range === 'month'
        ? getKarachiDateKey(new Date(Date.now() - 29 * 86_400_000))
        : range === 'week'
          ? getKarachiDateKey(new Date(Date.now() - 6 * 86_400_000))
          : todayKey;
    const cycleStart = ctx.businessCycle?.effectiveStartIso;
    const periodOrders = ctx.orders.filter((o) => {
      if (range === 'today' && cycleStart) {
        return Boolean(o.createdAt) && o.createdAt >= cycleStart;
      }
      const dk = getKarachiDateKey(o.createdAt);
      return Boolean(dk) && dk >= startKey && dk <= todayKey;
    });
    const periodExpenses = ctx.expenses.filter((e) => e.dateKey >= startKey && e.dateKey <= todayKey);
    const summary = computeCashDrawerSummary({
      orders: periodOrders,
      expenses: periodExpenses,
      openingCashPkr: ctx.settings.openingCashPkr || 0,
    });
    const paidOrders = periodOrders.filter((o) => o.status !== 'cancelled' && o.paymentStatus === 'paid');
    const unpaidOrders = periodOrders.filter((o) => o.status !== 'cancelled' && o.paymentStatus !== 'paid');
    const paidTotal = paidOrders.reduce((s, o) => s + (o.paidPkr || o.totalPkr), 0);
    const pendingTotal = unpaidOrders.reduce((s, o) => s + Math.max(0, o.totalPkr - (o.paidPkr || 0)), 0);

    // Profit honesty check: never invent missing COGS
    const valid = periodOrders.filter((o) => o.status !== 'cancelled');
    const costMap = new Map(ctx.menuItems.map((m) => [m.id, m.costPricePkr]));
    let hasAllCogs = valid.length > 0;
    for (const o of valid) {
      for (const li of o.items) {
        if (typeof costMap.get(li.itemId) !== 'number') {
          hasAllCogs = false;
          break;
        }
      }
      if (!hasAllCogs) break;
    }

    const pdfPeriod: 'daily' | 'weekly' | 'monthly' =
      range === 'month' ? 'monthly' : range === 'week' ? 'weekly' : 'daily';
    const wantsPdf = action.type === 'generate_pdf_report' || Boolean(action.exportPdf);

    return finishAndRecord({
      badge: wantsPdf
        ? `${pdfPeriod.toUpperCase()} PDF REPORT`
        : range === 'month'
          ? '30-DAY SALES REPORT'
          : range === 'week'
            ? '7-DAY SALES REPORT'
            : 'TODAY BUSINESS DAY SALES',
      title: `Net Sales: ${formatPkr(summary.netSalesPkr)}`,
      subtitle: `${summary.validOrdersCount} valid order(s) · ${summary.cancelledOrdersCount} cancelled${
        wantsPdf ? ' · PDF ready' : ''
      }`,
      totalPkr: summary.netSalesPkr,
      pdfExportRequest: wantsPdf ? {period: pdfPeriod} : undefined,
      itemsSummary: [
        `Gross Item Sales: ${formatPkr(summary.grossSalesPkr)}`,
        `Paid Collected: ${formatPkr(paidTotal)} (${paidOrders.length} orders)`,
        `Pending / Unpaid: ${formatPkr(pendingTotal)} (${unpaidOrders.length} orders)`,
        `Discounts Given: ${formatPkr(summary.discountsPkr)}`,
        `Cancelled Orders: ${summary.cancelledOrdersCount}`,
        `Expenses Recorded: ${formatPkr(summary.totalExpensesPkr)}`,
        hasAllCogs
          ? 'Cost Data: Complete COGS configured'
          : 'Profit Note: Exact net profit unavailable (missing dish costPricePkr on menu items)',
      ],
    });
  }

  if (action.type === 'verify_payment') {
    if (action.paymentAction === 'approve' && plan.activeOrder) {
      if (!storage.verifyOrderPaymentTx) {
        return finishAndRecord({
          badge: 'UNSUPPORTED',
          title: 'Payment Approval Unavailable',
          subtitle: 'Storage handler does not support payment approval.',
          itemsSummary: [],
          blocked: true,
        });
      }
      const txRes = await storage.verifyOrderPaymentTx({
        orderId: plan.activeOrder.id,
        paymentMethod: action.paymentMethod || plan.activeOrder.paymentMethod,
        tid: action.tid || plan.activeOrder.transactionId,
        actorEmail: ctx.actorEmail,
        note: action.notes || 'Verified via AI Operations Agent',
      });
      if (!txRes.ok) {
        return finishAndRecord({
          badge: 'VERIFY FAILED',
          title: `Could not verify #${plan.activeOrder.orderNumber}`,
          subtitle: txRes.error,
          itemsSummary: [],
          blocked: true,
        });
      }
      return finishAndRecord(
        {
          badge: 'PAYMENT VERIFIED',
          title: `#${txRes.order.orderNumber} Marked Paid`,
          subtitle: `${txRes.order.paymentMethod} · ${formatPkr(txRes.order.totalPkr)}${
            txRes.order.transactionId ? ` · TID ${txRes.order.transactionId}` : ''
          }`,
          order: txRes.order,
          totalPkr: txRes.order.totalPkr,
          itemsSummary: [
            `Customer: ${txRes.order.customerName}`,
            `Method: ${txRes.order.paymentMethod}`,
            `Amount: ${formatPkr(txRes.order.totalPkr)} · VERIFIED PAID`,
          ],
        },
        `payment=${plan.activeOrder.paymentStatus}`,
        `payment=paid,verified=true`,
      );
    }

    const pendingList = plan.orderMatches;
    return finishAndRecord({
      badge: `ONLINE PAYMENTS (${pendingList.length})`,
      title:
        pendingList.length > 0
          ? `${pendingList.length} Pending Digital Payment(s)`
          : 'No Pending EasyPaisa / JazzCash Payments',
      subtitle:
        pendingList.length > 0
          ? 'Upload screenshot or say "Approve #OrderNumber payment" to verify.'
          : 'All online payments are verified.',
      order: pendingList[0],
      itemsSummary: pendingList.slice(0, 10).map(
        (o) =>
          `#${o.orderNumber} · ${o.paymentMethod} · ${formatPkr(o.totalPkr)} · ${o.customerName}${
            o.transactionId ? ` · TID: ${o.transactionId}` : ''
          }${o.paymentProofDataUrl ? ' · Screenshot Attached' : ''}`,
      ),
    });
  }

  if (action.type === 'update_order_status' && plan.activeOrder) {
    if (!storage.updateOrderStatusTx) {
      return finishAndRecord({
        badge: 'UNSUPPORTED',
        title: 'Status Update Unavailable',
        subtitle: 'Storage handler does not support order status updates.',
        itemsSummary: [],
        blocked: true,
      });
    }
    const targetStatus = action.targetStatus || 'preparing';
    const txRes = await storage.updateOrderStatusTx({
      orderId: plan.activeOrder.id,
      targetStatus,
      actorEmail: ctx.actorEmail,
      note: `Status updated to ${targetStatus} via AI Agent`,
    });
    if (!txRes.ok) {
      return finishAndRecord({
        badge: 'UPDATE FAILED',
        title: `Could not update #${plan.activeOrder.orderNumber}`,
        subtitle: txRes.error,
        itemsSummary: [],
        blocked: true,
      });
    }
    let printOutcome: PrintOutcome | undefined;
    if (targetStatus === 'preparing' || action.printMode === 'kitchen') {
      printOutcome = await storage.printOrder(txRes.order, 'kitchen');
    }
    return finishAndRecord(
      {
        badge: `ORDER ${targetStatus.toUpperCase()}`,
        title: `#${txRes.order.orderNumber} → ${targetStatus.toUpperCase()}`,
        subtitle: `${txRes.order.tableLabel || txRes.order.orderType.toUpperCase()}${
          printOutcome ? ` · ${printOutcome.message}` : ''
        }`,
        order: txRes.order,
        totalPkr: txRes.order.totalPkr,
        printOutcome,
        itemsSummary: txRes.order.items.map((l) => `${l.quantity}x ${l.name} — ${formatPkr(l.lineTotalPkr)}`),
      },
      `status=${plan.activeOrder.status}`,
      `status=${targetStatus}`,
    );
  }

  if (action.type === 'calculate_bill' && plan.table) {
    const act = plan.activeOrder;
    if (!act) {
      return finishAndRecord({
        badge: `TABLE ${plan.table.number} · FREE`,
        title: `No Active Order on Table ${plan.table.number}`,
        subtitle: 'Table currently has no unpaid bill.',
        itemsSummary: [],
        blocked: true,
      });
    }
    let printOutcome: PrintOutcome | undefined;
    if (action.printMode && action.printMode !== 'none') {
      printOutcome = await storage.printOrder(act, 'customer');
    }
    return finishAndRecord({
      badge: `BILL · TABLE ${plan.table.number}`,
      title: `Table ${plan.table.number} · #${act.orderNumber}`,
      subtitle: `${act.paymentStatus.toUpperCase()} · Total ${formatPkr(act.totalPkr)}`,
      order: act,
      totalPkr: act.totalPkr,
      printOutcome,
      itemsSummary: [
        ...act.items.map((l) => `${l.quantity}x ${l.name} — ${formatPkr(l.lineTotalPkr)}`),
        `Subtotal: ${formatPkr(act.subtotalPkr)}${act.taxPkr ? ` · Tax: ${formatPkr(act.taxPkr)}` : ''}${
          act.discountPkr ? ` · Discount: -${formatPkr(act.discountPkr)}` : ''
        }`,
      ],
    });
  }

  // --- TRANSACTIONAL WRITE TOOLS ---

  // 1. Occupy Table (no items)
  if (action.type === 'occupy_table' && plan.table) {
    const guestCount = Math.max(1, Math.round(Number(action.guestCount) || 2));
    const txRes = await storage.occupyTableTx({tableId: plan.table.id, guestCount});
    if (!txRes.ok) {
      return finishAndRecord({
        badge: 'BLOCKED',
        title: `Cannot Occupy Table ${plan.table.number}`,
        subtitle: txRes.error,
        itemsSummary: [],
        blocked: true,
      });
    }
    return finishAndRecord(
      {
        badge: `TABLE ${plan.table.number} OCCUPIED`,
        title: `Table ${plan.table.number} Marked Occupied`,
        subtitle: `${guestCount} Guests seated on Dashboard`,
        itemsSummary: [`Table ${plan.table.number} (${plan.table.floorName || 'Hall'}) · ${guestCount} Guests`],
        undo: {
          kind: 'unoccupy_empty_table',
          tableId: plan.table.id,
          tableNumber: plan.table.number,
          previousGuestCount: txRes.previousGuestCount,
          label: `Release empty Table ${plan.table.number}`,
        },
      },
      `status=${plan.table.status}`,
      `status=occupied,guests=${guestCount}`,
    );
  }

  // 2. Create Dine-In Table Order (atomic runTransaction + print ONLY after save succeeds!)
  if (action.type === 'create_table_order' && plan.table) {
    const guestCount = Math.max(1, Math.round(Number(action.guestCount) || 2));
    const subtotal = plan.matchedLines.reduce((s, l) => s + l.lineTotalPkr, 0);
    const taxPercent = Math.max(0, Number(ctx.settings.taxPercent) || 0);
    const taxPkr = taxPercent > 0 ? Math.round((subtotal * taxPercent) / 100) : 0;
    const totalPkr = subtotal + taxPkr;
    const orderId = `ord_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const orderNumber = generateOrderNumber();

    const newOrder: OrderRecord = {
      id: orderId,
      idempotencyKey: plan.idempotencyKey,
      orderNumber,
      channel: 'pos_walkin',
      orderType: 'dine_in',
      status: 'preparing',
      tableId: plan.table.id,
      tableLabel: `Table ${plan.table.number}`,
      guestCount,
      customerName: `Table ${plan.table.number} (${guestCount}G)`,
      items: plan.matchedLines,
      subtotalPkr: subtotal,
      discountPkr: 0,
      taxPkr,
      deliveryFeePkr: 0,
      extraChargesPkr: 0,
      totalPkr,
      paidPkr: 0,
      paymentMethod: action.paymentMethod || 'Cash',
      paymentStatus: 'unpaid',
      notes: action.notes || 'Created by AI Operations Agent',
      preparationStartedAt: nowIso,
      preparationTargetMinutes: ctx.settings.prepTargetMinutes || 20,
      createdBy: ctx.actorEmail,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const txRes = await storage.createTableOrderTx({
      tableId: plan.table.id,
      order: newOrder,
      guestCount,
      actorEmail: ctx.actorEmail,
      eventNote: `AI Agent opened Table ${plan.table.number} (${guestCount}G)`,
    });

    if (!txRes.ok) {
      return finishAndRecord({
        badge: 'CONFLICT DETECTED',
        title: `Table ${plan.table.number} Write Conflict`,
        subtitle: txRes.error,
        order: txRes.conflictOrder,
        itemsSummary: [],
        blocked: true,
      });
    }

    // Print kitchen ticket strictly AFTER backend/Firestore transaction succeeds!
    let printOutcome: PrintOutcome | undefined;
    if (action.printMode !== 'none') {
      const pm = action.printMode === 'customer' || action.printMode === 'both' ? action.printMode : 'kitchen';
      printOutcome = await storage.printOrder(txRes.order, pm);
    }

    return finishAndRecord(
      {
        badge: `TABLE ${plan.table.number} OCCUPIED`,
        title: `Table ${plan.table.number} · ${txRes.order.orderNumber}`,
        subtitle: `${guestCount} Guests · Preparing${printOutcome ? ` · ${printOutcome.message}` : ''}`,
        order: txRes.order,
        itemsSummary: txRes.order.items.map((l) => `${l.quantity}x ${l.name} — ${formatPkr(l.lineTotalPkr)}`),
        totalPkr: txRes.order.totalPkr,
        printOutcome,
        idempotencyKey: plan.idempotencyKey,
        undo: {
          kind: 'cancel_new_order',
          tableId: plan.table.id,
          tableNumber: plan.table.number,
          orderId: txRes.order.id,
          label: `Cancel ${txRes.order.orderNumber} & Free T${plan.table.number}`,
        },
      },
      `table=${plan.table.status}`,
      `order=${txRes.order.orderNumber},total=${txRes.order.totalPkr}`,
    );
  }

  // 3. Add Items to Existing Table Order (or open if free & explicit add-on)
  if (action.type === 'add_items_to_table' && plan.table) {
    if (!plan.activeOrder) {
      // Delegate safely to create_table_order if table is free
      return executeAgentPlan(
        {...plan, action: {...action, type: 'create_table_order'}},
        ctx,
        storage,
        idempotencyGuard,
      );
    }

    const txRes = await storage.addItemsToTableTx({
      tableId: plan.table.id,
      orderId: plan.activeOrder.id,
      addedLines: plan.matchedLines,
      guestCount: action.guestCount,
      actorEmail: ctx.actorEmail,
      taxPercent: Math.max(0, Number(ctx.settings.taxPercent) || 0),
    });

    if (!txRes.ok) {
      return finishAndRecord({
        badge: 'UPDATE BLOCKED',
        title: `Table ${plan.table.number} Add-On Failed`,
        subtitle: txRes.error,
        itemsSummary: [],
        blocked: true,
      });
    }

    let printOutcome: PrintOutcome | undefined;
    if (action.printMode !== 'none') {
      printOutcome = await storage.printOrder(txRes.order, 'kitchen_addon');
    }

    return finishAndRecord(
      {
        badge: `TABLE ${plan.table.number} UPDATED`,
        title: `Table ${plan.table.number} · ${txRes.order.orderNumber}`,
        subtitle: `Added to active order${printOutcome ? ` · ${printOutcome.message}` : ''}`,
        order: txRes.order,
        itemsSummary: plan.matchedLines.map((l) => `+ ${l.quantity}x ${l.name} (${formatPkr(l.lineTotalPkr)})`),
        totalPkr: txRes.order.totalPkr,
        printOutcome,
        idempotencyKey: plan.idempotencyKey,
        undo: {
          kind: 'revert_added_items',
          tableId: plan.table.id,
          tableNumber: plan.table.number,
          orderId: txRes.order.id,
          addedLineIds: plan.matchedLines.map((l) => l.lineId),
          label: `Remove added items from ${txRes.order.orderNumber}`,
        },
      },
      `total=${plan.activeOrder.totalPkr}`,
      `total=${txRes.order.totalPkr}`,
    );
  }

  // 4. Remove Items from Table
  if (action.type === 'remove_items_from_table' && plan.table) {
    if (!plan.activeOrder) {
      return finishAndRecord({
        badge: 'NO ORDER',
        title: `Table ${plan.table.number} has no active order`,
        subtitle: 'Cannot remove items because no active order exists.',
        itemsSummary: [],
        blocked: true,
      });
    }
    const txRes = await storage.updateOrRemoveTableItemsTx({
      tableId: plan.table.id,
      orderId: plan.activeOrder.id,
      itemsToRemove: action.items || [],
      actorEmail: ctx.actorEmail,
      taxPercent: Math.max(0, Number(ctx.settings.taxPercent) || 0),
    });
    if (!txRes.ok) {
      return finishAndRecord({
        badge: 'REMOVE FAILED',
        title: `Table ${plan.table.number}`,
        subtitle: txRes.error,
        itemsSummary: [],
        blocked: true,
      });
    }
    return finishAndRecord(
      {
        badge: `TABLE ${plan.table.number} EDITED`,
        title: `Table ${plan.table.number} · ${txRes.order.orderNumber}`,
        subtitle: `Items updated · New Total ${formatPkr(txRes.order.totalPkr)}`,
        order: txRes.order,
        itemsSummary: txRes.removedLabels,
        totalPkr: txRes.order.totalPkr,
      },
      `total=${plan.activeOrder.totalPkr}`,
      `total=${txRes.order.totalPkr}`,
    );
  }

  // 5. Free Table Only (Strictly blocks if unpaid/active order exists)
  if (action.type === 'free_table_only' && plan.table) {
    const txRes = await storage.freeTableOnlyTx({tableId: plan.table.id});
    if (!txRes.ok) {
      return finishAndRecord({
        badge: 'BLOCKED — UNPAID BILL',
        title: `Table ${plan.table.number} Not Freed`,
        subtitle: txRes.error,
        order: txRes.unpaidOrder,
        itemsSummary: txRes.unpaidOrder
          ? txRes.unpaidOrder.items.map((l) => `${l.quantity}x ${l.name} — ${formatPkr(l.lineTotalPkr)}`)
          : [],
        totalPkr: txRes.unpaidOrder?.totalPkr,
        blocked: true,
      });
    }
    return finishAndRecord(
      {
        badge: `TABLE ${plan.table.number} FREE`,
        title: `Table ${plan.table.number} Marked Free`,
        subtitle: 'Eligible to vacate · All historical order records preserved',
        itemsSummary: [`Table ${plan.table.number} is now Available`],
      },
      `status=${plan.table.status}`,
      `status=free`,
    );
  }

  // 6. Settle & Free Table (Explicitly confirmed payment settlement + preserve history)
  if (action.type === 'settle_free_table' && plan.table) {
    const paymentMethod = action.paymentMethod || 'Cash';
    const txRes = await storage.settleAndFreeTableTx({
      tableId: plan.table.id,
      orderId: plan.activeOrder?.id,
      paymentMethod,
      actorEmail: ctx.actorEmail,
    });
    if (!txRes.ok) {
      return finishAndRecord({
        badge: 'SETTLE FAILED',
        title: `Table ${plan.table.number}`,
        subtitle: txRes.error,
        itemsSummary: [],
        blocked: true,
      });
    }
    let printOutcome: PrintOutcome | undefined;
    if (txRes.settledOrder && action.printMode !== 'none') {
      printOutcome = await storage.printOrder(
        txRes.settledOrder,
        action.printMode === 'kitchen' ? 'kitchen' : 'customer',
      );
    }
    return finishAndRecord(
      {
        badge: `TABLE ${plan.table.number} FREE`,
        title: `Table ${plan.table.number} Settled & Freed`,
        subtitle: txRes.settledOrder
          ? `${txRes.settledOrder.orderNumber} · Paid ${formatPkr(txRes.settledOrder.totalPkr)} (${paymentMethod})`
          : 'Table marked Free on Dashboard',
        order: txRes.settledOrder,
        itemsSummary: txRes.settledOrder
          ? txRes.settledOrder.items.map((l) => `${l.quantity}x ${l.name} — ${formatPkr(l.lineTotalPkr)}`)
          : ['Table is now available'],
        totalPkr: txRes.settledOrder?.totalPkr,
        printOutcome,
      },
      `status=${plan.table.status}`,
      `status=free,paid=${txRes.settledOrder?.totalPkr ?? 0}`,
    );
  }

  // 7. Shift Table
  if (action.type === 'shift_table' && plan.table && plan.targetTable) {
    const txRes = await storage.shiftTableTx({
      fromTableId: plan.table.id,
      toTableId: plan.targetTable.id,
      actorEmail: ctx.actorEmail,
    });
    if (!txRes.ok) {
      return finishAndRecord({
        badge: 'SHIFT BLOCKED',
        title: `Cannot Shift T${plan.table.number} -> T${plan.targetTable.number}`,
        subtitle: txRes.error,
        itemsSummary: [],
        blocked: true,
      });
    }
    return finishAndRecord(
      {
        badge: `SHIFTED T${plan.table.number} → T${plan.targetTable.number}`,
        title: txRes.shiftedOrder
          ? `${txRes.shiftedOrder.orderNumber} Moved to Table ${plan.targetTable.number}`
          : `Guests Moved to Table ${plan.targetTable.number}`,
        subtitle: `Table ${plan.table.number} is now Free`,
        order: txRes.shiftedOrder,
        itemsSummary: txRes.shiftedOrder ? txRes.shiftedOrder.items.map((l) => `${l.quantity}x ${l.name}`) : [],
        totalPkr: txRes.shiftedOrder?.totalPkr,
      },
      `table=T${plan.table.number}`,
      `table=T${plan.targetTable.number}`,
    );
  }

  // 8. Print Table Kitchen / Bill directly
  if ((action.type === 'print_table_kitchen' || action.type === 'print_table_bill') && plan.table) {
    const targetOrder =
      plan.activeOrder ||
      ctx.orders.find((o) => o.tableId === plan.table!.id || o.tableLabel === `Table ${plan.table!.number}`);
    if (!targetOrder) {
      return finishAndRecord({
        badge: 'NO ORDER TO PRINT',
        title: `Table ${plan.table.number}`,
        subtitle: 'No order found for this table.',
        itemsSummary: [],
        blocked: true,
      });
    }
    const pm = action.type === 'print_table_kitchen' ? 'kitchen' : 'customer';
    const printOutcome = await storage.printOrder(targetOrder, pm);
    return finishAndRecord({
      badge: pm === 'kitchen' ? 'KITCHEN PARCHI' : 'CUSTOMER BILL',
      title: `Print · Table ${plan.table.number} (${targetOrder.orderNumber})`,
      subtitle: printOutcome.message,
      order: targetOrder,
      itemsSummary: targetOrder.items.map((l) => `${l.quantity}x ${l.name} — ${formatPkr(l.lineTotalPkr)}`),
      totalPkr: targetOrder.totalPkr,
      printOutcome,
    });
  }

  // 9. Assign Rider
  if (action.type === 'assign_rider') {
    const rider = plan.riderMatches[0];
    const order = plan.orderMatches[0];
    if (!rider || !order) {
      return finishAndRecord({
        badge: 'ASSIGNMENT BLOCKED',
        title: 'Rider or Order unresolved',
        subtitle: 'Select an approved rider and active delivery order.',
        itemsSummary: [],
        blocked: true,
      });
    }
    const assignRes = await storage.assignRiderAndNotify({
      order,
      rider,
      actorEmail: ctx.actorEmail,
    });
    if (!assignRes.ok) {
      return finishAndRecord({
        badge: 'ASSIGNMENT FAILED',
        title: `Could not assign ${rider.name}`,
        subtitle: assignRes.error,
        itemsSummary: [],
        blocked: true,
      });
    }
    return finishAndRecord(
      {
        badge: 'RIDER ASSIGNED',
        title: `${rider.name} Assigned -> #${order.orderNumber}`,
        subtitle: assignRes.notified
          ? `Order dispatched · Rider notified live`
          : `Order dispatched · Rider app synced`,
        order: {...order, riderId: rider.id, riderName: rider.name, riderPhone: rider.phone, status: 'dispatched'},
        itemsSummary: [
          `Rider: ${rider.name} (${rider.phone})`,
          `Customer: ${order.customerName} · ${order.deliveryAddress || 'Address check'}`,
          `Collect: ${formatPkr(order.totalPkr)} (${order.paymentStatus})`,
        ],
        totalPkr: order.totalPkr,
      },
      `rider=unassigned`,
      `rider=${rider.name},order=${order.orderNumber}`,
    );
  }

  // 10. Takeaway / Delivery Order
  if (action.type === 'create_takeaway_order' || action.type === 'create_delivery_order') {
    if (plan.matchedLines.length === 0) {
      return finishAndRecord({
        badge: 'ITEMS REQUIRED',
        title: 'No menu items matched',
        subtitle: 'Please specify valid menu dishes for the order.',
        itemsSummary: [],
        blocked: true,
      });
    }
    const isDelivery = action.type === 'create_delivery_order';
    const subtotal = plan.matchedLines.reduce((s, l) => s + l.lineTotalPkr, 0);
    const deliveryFee = isDelivery ? ctx.settings.defaultDeliveryFeePkr || 0 : 0;
    const totalPkr = subtotal + deliveryFee;
    const orderId = `ord_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const orderNumber = generateOrderNumber();

    const newOrder: OrderRecord = {
      id: orderId,
      idempotencyKey: plan.idempotencyKey,
      orderNumber,
      channel: 'pos_walkin',
      orderType: isDelivery ? 'delivery' : 'takeaway',
      status: 'preparing',
      customerName: action.customerName || (isDelivery ? 'Delivery Customer' : 'Takeaway Customer'),
      customerPhone: action.customerPhone || '',
      deliveryAddress: isDelivery ? action.deliveryAddress || '' : undefined,
      items: plan.matchedLines,
      subtotalPkr: subtotal,
      discountPkr: 0,
      taxPkr: 0,
      deliveryFeePkr: deliveryFee,
      extraChargesPkr: 0,
      totalPkr,
      paidPkr: 0,
      paymentMethod: action.paymentMethod || 'Cash',
      paymentStatus: 'unpaid',
      notes: action.notes || 'Created by AI Operations Agent',
      preparationStartedAt: nowIso,
      preparationTargetMinutes: ctx.settings.prepTargetMinutes || 20,
      createdBy: ctx.actorEmail,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await storage.createWalkinOrder(newOrder, ctx.actorEmail);
    let printOutcome: PrintOutcome | undefined;
    if (action.printMode !== 'none') {
      printOutcome = await storage.printOrder(newOrder, action.printMode || 'both');
    }
    return finishAndRecord(
      {
        badge: isDelivery ? 'DELIVERY ORDER' : 'TAKEAWAY ORDER',
        title: `${orderNumber} · ${newOrder.customerName}`,
        subtitle: `Saved to POS${printOutcome ? ` · ${printOutcome.message}` : ''}`,
        order: newOrder,
        itemsSummary: newOrder.items.map((l) => `${l.quantity}x ${l.name} — ${formatPkr(l.lineTotalPkr)}`),
        totalPkr,
        printOutcome,
        idempotencyKey: plan.idempotencyKey,
      },
      'none',
      `order=${orderNumber},total=${totalPkr}`,
    );
  }

  // 11. Super Admin Access & Record Management Executors
  if (action.type === 'grant_staff_access') {
    const email = normalizeEmailLower(action.targetEmail || '');
    const roles = (action.staffRoles || ['counter']) as StaffRoleOption[];
    const name = (action.targetName || email.split('@')[0] || 'Staff').trim();
    if (!storage.grantStaffAccessTx || !email || isLockedOwnerEmail(email)) {
      return finishAndRecord({
        badge: 'BLOCKED',
        title: 'Grant Staff Access Failed',
        subtitle: 'Valid non-owner email and Super Admin storage port required.',
        itemsSummary: [],
        blocked: true,
      });
    }
    const res = await storage.grantStaffAccessTx({email, name, roles, actorEmail: ctx.actorEmail});
    if (!res.ok) {
      return finishAndRecord({
        badge: 'FAILED',
        title: `Could not grant access to ${email}`,
        subtitle: res.error,
        itemsSummary: [],
        blocked: true,
      });
    }
    return finishAndRecord(
      {
        badge: 'ACCESS GRANTED',
        title: `Staff Access Active · ${name}`,
        subtitle: res.message,
        itemsSummary: [`Email: ${email}`, `Roles: ${roles.join(', ')}`],
      },
      'staff=unchanged',
      `staff=${email},roles=${roles.join(',')}`,
    );
  }

  if (action.type === 'delete_staff_access') {
    const email = normalizeEmailLower(action.targetEmail || '');
    const name = (action.targetName || email).trim();
    if (isLockedOwnerEmail(email)) {
      return finishAndRecord({
        badge: 'PROTECTED',
        title: 'Master Super Admin Locked',
        subtitle: 'derashanwariresturantfastfood@gmail.com cannot be deleted.',
        itemsSummary: [],
        blocked: true,
      });
    }
    if (!storage.deleteStaffAccessTx || !email) {
      return finishAndRecord({
        badge: 'BLOCKED',
        title: 'Delete Staff Access Failed',
        subtitle: 'Storage handler or staff email missing.',
        itemsSummary: [],
        blocked: true,
      });
    }
    const res = await storage.deleteStaffAccessTx({email, name, actorEmail: ctx.actorEmail});
    if (!res.ok) {
      return finishAndRecord({
        badge: 'FAILED',
        title: `Could not remove ${email}`,
        subtitle: res.error,
        itemsSummary: [],
        blocked: true,
      });
    }
    return finishAndRecord(
      {
        badge: 'STAFF REMOVED',
        title: `Access Deleted · ${name}`,
        subtitle: res.message,
        itemsSummary: [`Removed Email: ${email}`],
      },
      `staff=${email}`,
      'staff=deleted',
    );
  }

  if (action.type === 'delete_order_record') {
    const ord = plan.activeOrder || ctx.orders.find((o) => o.id === action.orderId);
    if (!storage.deleteOrderTx || !ord) {
      return finishAndRecord({
        badge: 'BLOCKED',
        title: 'Delete Order Failed',
        subtitle: 'Target order was not found.',
        itemsSummary: [],
        blocked: true,
      });
    }
    const res = await storage.deleteOrderTx({
      order: ord,
      reason: `Deleted via AI Operations Agent by ${ctx.actorEmail}`,
    });
    if (!res.ok) {
      return finishAndRecord({
        badge: 'FAILED',
        title: `Could not delete #${ord.orderNumber}`,
        subtitle: res.error,
        itemsSummary: [],
        blocked: true,
      });
    }
    return finishAndRecord(
      {
        badge: 'ORDER DELETED',
        title: `Order #${ord.orderNumber} Deleted`,
        subtitle: res.message,
        itemsSummary: [`Customer: ${ord.customerName}`, `Amount: ${formatPkr(ord.totalPkr)}`],
      },
      `order=${ord.orderNumber}`,
      'order=deleted',
    );
  }

  if (action.type === 'delete_expense_record') {
    if (!storage.deleteExpenseTx || !action.expenseId) {
      return finishAndRecord({
        badge: 'BLOCKED',
        title: 'Delete Expense Failed',
        subtitle: 'Target expense ID was not found.',
        itemsSummary: [],
        blocked: true,
      });
    }
    const res = await storage.deleteExpenseTx({
      expenseId: action.expenseId,
      title: action.expenseTitle || action.expenseId,
    });
    if (!res.ok) {
      return finishAndRecord({
        badge: 'FAILED',
        title: 'Could not delete expense',
        subtitle: res.error,
        itemsSummary: [],
        blocked: true,
      });
    }
    return finishAndRecord(
      {
        badge: 'EXPENSE DELETED',
        title: `Expense Removed · ${action.expenseTitle || action.expenseId}`,
        subtitle: res.message,
        itemsSummary: [
          action.amountPkr ? `Amount: ${formatPkr(action.amountPkr)}` : 'Record removed from Firestore',
        ],
      },
      `expense=${action.expenseId}`,
      'expense=deleted',
    );
  }

  if (action.type === 'delete_rider_record') {
    if (!storage.deleteRiderTx || !action.riderId) {
      return finishAndRecord({
        badge: 'BLOCKED',
        title: 'Delete Rider Failed',
        subtitle: 'Target rider ID was not found.',
        itemsSummary: [],
        blocked: true,
      });
    }
    const res = await storage.deleteRiderTx({
      riderId: action.riderId,
      riderName: action.riderName || action.riderId,
      reason: `Deleted via AI Operations Agent by ${ctx.actorEmail}`,
    });
    if (!res.ok) {
      return finishAndRecord({
        badge: 'FAILED',
        title: `Could not delete rider ${action.riderName || ''}`,
        subtitle: res.error,
        itemsSummary: [],
        blocked: true,
      });
    }
    return finishAndRecord(
      {
        badge: 'RIDER DELETED',
        title: `Rider Removed · ${action.riderName || action.riderId}`,
        subtitle: res.message,
        itemsSummary: ['Rider profile permanently deleted from Firestore'],
      },
      `rider=${action.riderId}`,
      'rider=deleted',
    );
  }

  if (action.type === 'delete_customer_record') {
    if (!storage.deleteCustomerTx || !action.customerId) {
      return finishAndRecord({
        badge: 'BLOCKED',
        title: 'Delete Customer Failed',
        subtitle: 'Target customer ID was not found.',
        itemsSummary: [],
        blocked: true,
      });
    }
    const res = await storage.deleteCustomerTx({
      customerId: action.customerId,
      customerName: action.customerName || action.customerId,
      reason: `Deleted via AI Operations Agent by ${ctx.actorEmail}`,
    });
    if (!res.ok) {
      return finishAndRecord({
        badge: 'FAILED',
        title: `Could not delete customer ${action.customerName || ''}`,
        subtitle: res.error,
        itemsSummary: [],
        blocked: true,
      });
    }
    return finishAndRecord(
      {
        badge: 'CUSTOMER DELETED',
        title: `Customer Removed · ${action.customerName || action.customerId}`,
        subtitle: res.message,
        itemsSummary: ['Customer record permanently deleted from Firestore'],
      },
      `customer=${action.customerId}`,
      'customer=deleted',
    );
  }

  if (action.type === 'reset_records') {
    if (!storage.resetRecordsTx || !action.resetScope) {
      return finishAndRecord({
        badge: 'BLOCKED',
        title: 'Reset Records Failed',
        subtitle: 'Reset scope or storage handler missing.',
        itemsSummary: [],
        blocked: true,
      });
    }
    const res = await storage.resetRecordsTx({
      scope: action.resetScope,
      actorEmail: ctx.actorEmail,
    });
    if (!res.ok) {
      return finishAndRecord({
        badge: 'FAILED',
        title: 'Reset Failed',
        subtitle: res.error,
        itemsSummary: [],
        blocked: true,
      });
    }
    return finishAndRecord(
      {
        badge: 'RECORDS CLEARED',
        title: `Bulk Delete Completed (${res.deletedCount} records)`,
        subtitle: res.message,
        itemsSummary: [
          `Scope: ${action.resetScope}`,
          'Master Super Admin account remains permanently locked & safe.',
        ],
      },
      `scope=${action.resetScope}`,
      `deleted=${res.deletedCount}`,
    );
  }

  if (action.type === 'add_expense') {
    const title = (action.expenseTitle || '').trim();
    const amountPkr = Math.round(Number(action.amountPkr) || 0);
    const category = (action.expenseCategory || 'Operations').trim();
    if (!storage.addExpenseTx || !title || amountPkr <= 0) {
      return finishAndRecord({
        badge: 'BLOCKED',
        title: 'Add Expense Failed',
        subtitle: 'Valid title and amount are required.',
        itemsSummary: [],
        blocked: true,
      });
    }
    const res = await storage.addExpenseTx({title, amountPkr, category, actorEmail: ctx.actorEmail});
    if (!res.ok) {
      return finishAndRecord({
        badge: 'FAILED',
        title: 'Could not save expense',
        subtitle: res.error,
        itemsSummary: [],
        blocked: true,
      });
    }
    return finishAndRecord(
      {
        badge: 'EXPENSE SAVED',
        title: `${title} · ${formatPkr(amountPkr)}`,
        subtitle: res.message,
        itemsSummary: [`Category: ${category}`, `Recorded by: ${ctx.actorEmail}`],
        totalPkr: amountPkr,
      },
      'expense=none',
      `expense=${res.expenseId},amount=${amountPkr}`,
    );
  }

  if (action.type === 'update_menu_item') {
    if (!storage.updateMenuItemTx || !action.menuItemId) {
      return finishAndRecord({
        badge: 'BLOCKED',
        title: 'Menu Update Failed',
        subtitle: 'Menu item ID or storage handler missing.',
        itemsSummary: [],
        blocked: true,
      });
    }
    const res = await storage.updateMenuItemTx({
      menuItemId: action.menuItemId,
      name: action.menuItemName || action.menuItemId,
      pricePkr: typeof action.amountPkr === 'number' && action.amountPkr > 0 ? Math.round(action.amountPkr) : undefined,
      available: typeof action.available === 'boolean' ? action.available : undefined,
    });
    if (!res.ok) {
      return finishAndRecord({
        badge: 'FAILED',
        title: `Could not update ${action.menuItemName || 'menu item'}`,
        subtitle: res.error,
        itemsSummary: [],
        blocked: true,
      });
    }
    return finishAndRecord(
      {
        badge: 'MENU UPDATED',
        title: `Menu Updated · ${action.menuItemName || action.menuItemId}`,
        subtitle: res.message,
        itemsSummary: [
          ...(typeof action.amountPkr === 'number' && action.amountPkr > 0
            ? [`New Price: ${formatPkr(action.amountPkr)}`]
            : []),
          ...(typeof action.available === 'boolean'
            ? [`Status: ${action.available ? 'Available' : 'Unavailable'}`]
            : []),
        ],
      },
      `menu=${action.menuItemId}`,
      'menu=updated',
    );
  }

  if (action.type === 'set_opening_cash') {
    const amountPkr = Math.round(Number(action.amountPkr) || 0);
    if (!storage.setOpeningCashTx || amountPkr <= 0) {
      return finishAndRecord({
        badge: 'BLOCKED',
        title: 'Opening Cash Update Failed',
        subtitle: 'Valid opening cash amount and storage handler are required.',
        itemsSummary: [],
        blocked: true,
      });
    }
    const res = await storage.setOpeningCashTx({amountPkr, actorEmail: ctx.actorEmail});
    if (!res.ok) {
      return finishAndRecord({
        badge: 'FAILED',
        title: 'Could not update Opening Cash',
        subtitle: res.error,
        itemsSummary: [],
        blocked: true,
      });
    }
    return finishAndRecord(
      {
        badge: 'OPENING CASH SET',
        title: `Daraz / Opening Cash · ${formatPkr(amountPkr)}`,
        subtitle: res.message,
        itemsSummary: [
          `Opening Float: ${formatPkr(amountPkr)}`,
          `Updated by: ${ctx.actorEmail}`,
          ...(res.sessionId ? [`Cash Session: ${res.sessionId}`] : []),
        ],
        totalPkr: amountPkr,
      },
      `openingCash=${ctx.settings.openingCashPkr ?? 0}`,
      `openingCash=${amountPkr}`,
    );
  }

  return finishAndRecord({
    badge: 'INFO',
    title: 'Command Processed',
    subtitle: 'No database changes required.',
    itemsSummary: [],
  });
}

export interface LocalQuestionFallbackParams {
  prompt: string;
  isOwner: boolean;
  canViewSalesAndReports: boolean;
  orders: OrderRecord[];
  tables: DiningTable[];
  expenses: ExpenseRecord[];
  riders: RiderRecord[];
  customers: CustomerRecord[];
  authorizedEmails: AuthorizedStaffEmail[];
  settings: RestaurantSettings;
  cashSessions: CashSession[];
  todayKey: string;
}

/**
 * Built-in local restaurant assistant fallback that answers live-data questions directly
 * from Firestore snapshots whenever the cloud AI server is unreachable, cold-starting, or
 * running on a static domain.
 */
export function answerRestaurantQuestionLocally(params: LocalQuestionFallbackParams): string {
  const {
    prompt,
    isOwner,
    canViewSalesAndReports,
    orders,
    tables,
    expenses,
    riders,
    customers,
    authorizedEmails,
    settings,
    cashSessions,
    todayKey,
  } = params;

  const lower = preprocessCommandText(prompt).toLowerCase();
  const validOrders = orders.filter((o) => o.status !== 'cancelled');
  const todayOrders = validOrders.filter((o) => getKarachiDateKey(o.createdAt ?? '') === todayKey);
  const dineInToday = todayOrders.filter((o) => o.orderType === 'dine_in');
  const takeawayToday = todayOrders.filter((o) => o.orderType === 'takeaway');
  const deliveryToday = todayOrders.filter((o) => o.orderType === 'delivery');
  const dineInGuests = dineInToday.reduce((sum, o) => sum + Math.max(1, Number(o.guestCount) || 1), 0);
  const estimatedVisitors = dineInGuests + takeawayToday.length + deliveryToday.length;

  const openingCashPkr = resolveOpeningCashPkr(settings, cashSessions);
  const todayExpenses = expenses.filter((e) => e.dateKey === todayKey);
  const drawer = computeCashDrawerSummary({
    orders: todayOrders,
    expenses: todayExpenses,
    openingCashPkr,
  });

  // 1. Visitors / guests / people today
  if (/\b(visit|visitor|visitors|guest|guests|people|person|bande|log|mehman|customer|customers)\b/i.test(lower)) {
    return (
      `Aaj (${todayKey}) ka live visitor summary:\n` +
      `• Estimated Total Visitors: ${estimatedVisitors}\n` +
      `• Dine-In Guests: ${dineInGuests} (${dineInToday.length} tables/orders)\n` +
      `• Takeaway Orders: ${takeawayToday.length} | Delivery Orders: ${deliveryToday.length}\n` +
      `• Total Orders Today: ${todayOrders.length} | Registered Customers: ${customers.length}`
    );
  }

  // 2. Daraz / Cash Drawer / Opening Float query
  if (/\b(daraz|daraj|drawer|opening|float|cash|paisa|paise)\b/i.test(lower)) {
    if (!canViewSalesAndReports && !isOwner) {
      return `Opening Cash / Daraz Float abhi ${formatPkr(openingCashPkr)} par set hai. Mukammal cash sales summary sirf Master Owner dekh sakta hai.`;
    }
    return (
      `Live Cash Drawer / Daraz Summary (${todayKey}):\n` +
      `• Opening Cash (Daraz): ${formatPkr(drawer.openingCashPkr)}\n` +
      `• Today Cash Sales: ${formatPkr(drawer.cashSalesPkr)} | Digital: ${formatPkr(drawer.digitalSalesPkr)}\n` +
      `• Today Cash Expenses: ${formatPkr(drawer.cashOutExpensesPkr)}\n` +
      `• Expected Cash in Drawer: ${formatPkr(drawer.expectedCashInDrawerPkr)}\n` +
      `Tip: Opening cash badalne ke liye likhein: "Daraz cash 5000 add karo".`
    );
  }

  // 3. Staff access / directory query
  if (/\b(staff|access|directory|admins?|team|account|accounts)\b/i.test(lower)) {
    if (!isOwner) {
      return 'Staff Access Directory sirf Master Super Admin dekh aur manage kar sakta hai.';
    }
    const list = authorizedEmails
      .slice(0, 10)
      .map((a) => `• ${a.name || a.email} (${a.email}) — ${(a.roles || [a.role]).join(', ')} [${a.status || (a.active ? 'active' : 'suspended')}]`)
      .join('\n');
    return `Staff Directory (${authorizedEmails.length} accounts):\n${list || 'No staff accounts found.'}`;
  }

  // 4. General live restaurant snapshot (never dead-end!)
  const occupiedTables = tables.filter((t) => Boolean(resolveActiveOrderForTable(t, orders)) || t.status === 'occupied').length;
  const activeOrders = orders.filter((o) => ['new', 'pending', 'accepted', 'preparing', 'ready', 'dispatched'].includes(o.status)).length;
  const riderSummary = classifyRiderLiveStatuses(riders, orders);
  const freeRiders = riderSummary.filter((r) => r.state === 'free').length;

  const lines = [
    `Live Restaurant Snapshot (${todayKey}):`,
    `• Orders Today: ${todayOrders.length} (${activeOrders} active) | Visitors: ${estimatedVisitors}`,
    `• Tables: ${occupiedTables}/${tables.length} occupied | Riders: ${freeRiders}/${riders.length} free`,
    `• Opening Cash (Daraz): ${formatPkr(openingCashPkr)}`,
  ];
  if (canViewSalesAndReports || isOwner) {
    lines.push(
      `• Today Net Sales: ${formatPkr(drawer.netSalesPkr)} | Expenses: ${formatPkr(drawer.totalExpensesPkr)} | Drawer: ${formatPkr(drawer.expectedCashInDrawerPkr)}`,
    );
  }
  lines.push(
    'Direct commands ready: "Daraz cash 5000 add karo", "Gas bill 3500 expense add karo", "Table 2 par 1 chicken karahi laga do", ya "ali@gmail.com ko counter access de do".',
  );
  return lines.join('\n');
}
