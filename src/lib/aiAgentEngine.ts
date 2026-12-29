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
  OrderStatus,
  RestaurantSettings,
  RiderRecord,
  StaffRoleOption,
} from '../types';
import { isLockedOwnerEmail, normalizeEmailLower } from './adminResetHelpers';
import { resolveOpeningCashPkr } from './businessDay';
import { getKarachiDateKey } from './format';
import {
  areRecipeUnitsCompatible,
  buildAiInventoryAddMovements,
  buildDailyShoppingList,
  canAccessInventoryRecords,
  formatDailyShoppingListRomanUrdu,
  getKarachiDayKeyFromIso,
  parseRomanUrduInventoryAdd,
  parseRomanUrduRecipeTraining,
  validateRecipeQty,
  type InventoryAddLine,
  type MenuRecipe,
  type RecipeIngredientLine,
} from './inventoryRecipeEngine';
import type { StockMovement } from '../types';

export {
  answerAdminDailyQuestion,
  computeOrderTimings,
  computeShoppingList,
  computeTodaySale,
  detectAdminDailyQuestion,
  isAdminDailyAllowed,
  type AdminDailyAnswer,
  type AdminDailyQuestionKind,
} from './adminDailyAgent';

export type AiResetScope =
  | 'expenses'
  | 'deliveries_and_cash'
  | 'riders'
  | 'orders'
  | 'non_owner_accounts'
  | 'fresh_start';

export interface AiActionItemInput {
  menuItemId?: string;
  name: string;
  quantity?: number;
  variantName?: string;
}

export type AiPosActionType =
  | 'none'
  | 'create_table_order'
  | 'add_items_to_table'
  | 'update_or_remove_table_items'
  | 'occupy_table'
  | 'free_table_only'
  | 'settle_free_table'
  | 'shift_table'
  | 'create_walkin_order'
  | 'get_table_status'
  | 'check_menu_price'
  | 'get_sales_report'
  | 'generate_pdf_report'
  | 'assign_rider'
  | 'get_rider_status'
  | 'update_order_status'
  | 'verify_payment'
  | 'grant_staff_access'
  | 'delete_staff_access'
  | 'delete_order_record'
  | 'delete_expense_record'
  | 'delete_rider_record'
  | 'delete_customer_record'
  | 'reset_records'
  | 'add_expense'
  | 'update_menu_item'
  | 'set_opening_cash'
  | 'train_recipe'
  | 'add_inventory_stock'
  | 'get_low_stock_list';

export interface AiPosAction {
  type: AiPosActionType;
  tableNumber?: string;
  toTableNumber?: string;
  guestCount?: number;
  items?: AiActionItemInput[];
  printMode?: 'none' | 'kitchen' | 'customer' | 'both' | 'kitchen_addon';
  allowAddToOccupied?: boolean;
  paymentMethod?: string;
  orderType?: 'dine_in' | 'takeaway' | 'delivery';
  customerName?: string;
  customerPhone?: string;
  deliveryAddress?: string;
  orderId?: string;
  orderQuery?: string;
  riderId?: string;
  riderName?: string;
  targetStatus?: OrderStatus | 'served';
  paymentAction?: 'list_pending' | 'approve';
  tid?: string;
  dateRange?: 'today' | 'week' | 'month';
  targetEmail?: string;
  targetName?: string;
  staffRoles?: StaffRoleOption[];
  expenseTitle?: string;
  expenseCategory?: string;
  amountPkr?: number;
  menuItemName?: string;
  available?: boolean;
  resetScope?: AiResetScope;
  // Recipe/inventory (Admin-only): parsed lines confirmation ke baad save
  recipeDishId?: string;
  recipeDishName?: string;
  recipeLines?: RecipeIngredientLine[];
  inventoryAddLines?: InventoryAddLine[];
  inventoryQuestions?: string[];
  confirmed?: boolean;
  reason?: string;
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
  mode: 'usb_serial' | 'pos_bridge' | 'manual_fallback' | 'skipped';
  message: string;
}

export interface UndoDescriptor {
  kind: 'unoccupy_empty_table' | 'cancel_new_order' | 'revert_added_items';
  label: string;
  tableId?: string;
  tableNumber?: string;
  orderId?: string;
  addedLineIds?: string[];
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
  reason?: string;
  confirmationPrompt?: string;
  clarificationChoices?: ClarificationChoice[];
  matchedLines: OrderLineItem[];
  unmatchedItems: AiActionItemInput[];
  resolvedTable?: DiningTable;
  resolvedToTable?: DiningTable;
  resolvedOrder?: OrderRecord;
  resolvedRider?: RiderRecord;
  resolvedExpense?: ExpenseRecord;
  resolvedCustomer?: CustomerRecord;
  resolvedMenuItem?: MenuItem;
  idempotencyKey: string;
}

export interface ExecutedActionReceipt {
  badge: string;
  title: string;
  subtitle: string;
  itemsSummary: string[];
  totalPkr?: number;
  order?: OrderRecord;
  printOutcome?: PrintOutcome;
  undo?: UndoDescriptor;
  idempotencyKey?: string;
  blocked?: boolean;
  denied?: boolean;
  duplicatePrevented?: boolean;
  pdfExportRequest?: { period: 'daily' | 'weekly' | 'monthly' };
}

export interface AgentStoragePort {
  createTableOrderTx: (params: {
    tableId: string;
    order: OrderRecord;
    guestCount: number;
    actorEmail: string;
    eventNote: string;
  }) => Promise<{ ok: boolean; order?: OrderRecord; conflictOrder?: OrderRecord; error?: string }>;
  addItemsToTableTx: (params: {
    tableId: string;
    orderId: string;
    addedLines: OrderLineItem[];
    guestCount?: number;
    actorEmail: string;
    taxPercent: number;
  }) => Promise<{ ok: boolean; order?: OrderRecord; error?: string }>;
  updateOrRemoveTableItemsTx: (params: {
    orderId: string;
    itemsToRemove: AiActionItemInput[];
    actorEmail: string;
    taxPercent: number;
  }) => Promise<{ ok: boolean; order?: OrderRecord; removedLabels?: string[]; error?: string }>;
  occupyTableTx: (params: {
    tableId: string;
    guestCount: number;
  }) => Promise<{ ok: boolean; previousGuestCount?: number; error?: string }>;
  freeTableOnlyTx: (params: {
    tableId: string;
  }) => Promise<{ ok: boolean; unpaidOrder?: OrderRecord; error?: string }>;
  settleAndFreeTableTx: (params: {
    tableId: string;
    orderId?: string;
    paymentMethod: string;
    actorEmail: string;
  }) => Promise<{ ok: boolean; settledOrder?: OrderRecord; error?: string }>;
  shiftTableTx: (params: {
    fromTableId: string;
    toTableId: string;
    actorEmail: string;
  }) => Promise<{ ok: boolean; shiftedOrder?: OrderRecord; error?: string }>;
  createWalkinOrder: (order: OrderRecord, actorEmail: string) => Promise<void>;
  assignRiderAndNotify: (params: {
    order: OrderRecord;
    rider: RiderRecord;
  }) => Promise<{ ok: boolean; notified?: boolean; error?: string }>;
  printOrder: (
    order: OrderRecord,
    mode: 'both' | 'kitchen' | 'customer' | 'kitchen_addon',
  ) => Promise<PrintOutcome>;
  undoActionTx: (
    undo: UndoDescriptor,
    actorEmail: string,
  ) => Promise<{ ok: boolean; message: string }>;
  updateOrderStatusTx?: (params: {
    orderId: string;
    targetStatus: OrderStatus | 'served';
    actorEmail: string;
    note?: string;
  }) => Promise<{ ok: boolean; order?: OrderRecord; error?: string }>;
  verifyOrderPaymentTx?: (params: {
    orderId: string;
    paymentMethod?: string;
    tid?: string;
    actorEmail: string;
    note?: string;
  }) => Promise<{ ok: boolean; order?: OrderRecord; error?: string }>;
  grantStaffAccessTx?: (params: {
    email: string;
    name: string;
    roles: StaffRoleOption[];
    actorEmail: string;
  }) => Promise<{ ok: boolean; message?: string; error?: string }>;
  deleteStaffAccessTx?: (params: {
    email: string;
  }) => Promise<{ ok: boolean; message?: string; error?: string }>;
  deleteOrderTx?: (params: {
    order: OrderRecord;
    reason?: string;
  }) => Promise<{ ok: boolean; message?: string; error?: string }>;
  deleteExpenseTx?: (params: {
    expenseId: string;
    title: string;
  }) => Promise<{ ok: boolean; message?: string; error?: string }>;
  deleteRiderTx?: (params: {
    riderId: string;
    riderName: string;
    reason?: string;
  }) => Promise<{ ok: boolean; message?: string; error?: string }>;
  deleteCustomerTx?: (params: {
    customerId: string;
    customerName: string;
    reason?: string;
  }) => Promise<{ ok: boolean; message?: string; error?: string }>;
  resetRecordsTx?: (params: {
    scope: AiResetScope;
    actorEmail: string;
  }) => Promise<{ ok: boolean; deletedCount?: number; message?: string; error?: string }>;
  addExpenseTx?: (params: {
    title: string;
    amountPkr: number;
    category: string;
    actorEmail: string;
  }) => Promise<{ ok: boolean; expenseId?: string; message?: string; error?: string }>;
  updateMenuItemTx?: (params: {
    menuItemId: string;
    name: string;
    pricePkr?: number;
    available?: boolean;
  }) => Promise<{ ok: boolean; message?: string; error?: string }>;
  setOpeningCashTx?: (params: {
    amountPkr: number;
    actorEmail: string;
  }) => Promise<{ ok: boolean; sessionId?: string; message?: string; error?: string }>;
  saveMenuRecipeTx?: (params: {
    dish: { id: string; name: string };
    lines: RecipeIngredientLine[];
    actorEmail: string;
  }) => Promise<{ ok: boolean; recipe?: MenuRecipe; message?: string; error?: string }>;
  addInventoryStockTx?: (params: {
    lines: InventoryAddLine[];
    movements: StockMovement[];
    updatedInventory: InventoryItem[];
    actorEmail: string;
    idempotencyKey: string;
  }) => Promise<{ ok: boolean; duplicate?: boolean; message?: string; error?: string }>;
  writeAuditLog: (log: AiActionLog) => Promise<void>;
}

export interface RoleCapabilities {
  role: string;
  canViewSalesAndReports: boolean;
  canSettleOrApprovePayment: boolean;
  canManageAdminRecords: boolean;
  canManageOrders: boolean;
  canAssignRiders: boolean;
}

export interface RiderLiveStatus {
  rider: RiderRecord;
  state: 'free' | 'assigned' | 'picked_up' | 'offline';
  stateLabel: string;
  activeOrder?: OrderRecord;
}

// ============================================================================
// TEXT PREPROCESSING & NORMALIZATION (URDU + ROMAN URDU + ENGLISH)
// ============================================================================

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

const WORD_NUMBERS: Array<[RegExp, string]> = [
  [/\b(aik|ek|one)\b|ایک/gi, '1'],
  [/\b(do|two)\b|دو/gi, '2'],
  [/\b(teen|three)\b|تین/gi, '3'],
  [/\b(chaar|char|four)\b|چار/gi, '4'],
  [/\b(paanch|panch|five)\b|پانچ/gi, '5'],
  [/\b(chay|chhay|che|six)\b|چھ/gi, '6'],
  [/\b(saat|sat|seven)\b|سات/gi, '7'],
  [/\b(aath|ath|eight)\b|آٹھ/gi, '8'],
  [/\b(nau|nine)\b|نو/gi, '9'],
  [/\b(das|ten)\b|دس/gi, '10'],
];

const URDU_FOOD_TRANSLITERATION: Array<[RegExp, string]> = [
  [/زنگر/g, 'zinger'],
  [/برگر/g, 'burger'],
  [/چکن/g, 'chicken'],
  [/مٹن/g, 'mutton'],
  [/کڑاہی|کڑائی/g, 'karahi'],
  [/گارلک/g, 'garlic'],
  [/روغنی/g, 'roghni'],
  [/نان/g, 'naan'],
  [/پیزا|پزا/g, 'pizza'],
  [/بریانی/g, 'biryani'],
  [/کباب/g, 'kabab'],
  [/تکہ/g, 'tikka'],
  [/کولڈ\s*ڈرنک|بوتل/g, 'cold drink'],
  [/ہاف/g, 'half'],
  [/فل/g, 'full'],
  [/ٹیبل/g, 'table'],
  [/نمبر/g, 'number'],
  [/بندے|مہمان|لوگ/g, 'guests'],
  [/کچن/g, 'kitchen'],
  [/پرچی/g, 'ticket'],
  [/پرنٹ/g, 'print'],
  [/فری|خالی/g, 'free'],
  [/لگا\s*دو|بٹھاؤ|بٹھا\s*دو/g, 'create'],
];

export function preprocessCommandText(raw: string): string {
  let out = String(raw || '');
  out = out.replace(/[۰-۹٠-٩]/g, (ch) => URDU_DIGIT_MAP[ch] ?? ch);
  for (const [rx, rep] of URDU_FOOD_TRANSLITERATION) {
    out = out.replace(rx, ` ${rep} `);
  }
  for (const [rx, digit] of WORD_NUMBERS) {
    out = out.replace(rx, ` ${digit} `);
  }
  return out.replace(/\s+/g, ' ').trim();
}

export function normalizeText(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// ============================================================================
// ROLE CAPABILITIES & SUPER ADMIN LOCK
// ============================================================================

export function getRoleCapabilities(role: string, isOwner = false): RoleCapabilities {
  const norm = String(role || 'cashier').toLowerCase().trim();
  const effectiveIsOwner = Boolean(isOwner);
  // Clamp spoofed 'owner' role to 'cashier' when isOwner is false
  const effectiveRole = norm === 'owner' && !effectiveIsOwner ? 'cashier' : norm;

  const isSuperAdmin = effectiveIsOwner && effectiveRole === 'owner';
  const canSettleOrApprovePayment =
    isSuperAdmin ||
    effectiveRole === 'manager' ||
    effectiveRole === 'cashier' ||
    effectiveRole === 'counter';
  const canManageOrders =
    isSuperAdmin ||
    effectiveRole === 'manager' ||
    effectiveRole === 'cashier' ||
    effectiveRole === 'counter' ||
    effectiveRole === 'waiter' ||
    effectiveRole === 'kitchen';
  const canAssignRiders =
    isSuperAdmin ||
    effectiveRole === 'manager' ||
    effectiveRole === 'cashier' ||
    effectiveRole === 'counter';

  return {
    role: effectiveRole,
    canViewSalesAndReports: isSuperAdmin,
    canSettleOrApprovePayment,
    canManageAdminRecords: isSuperAdmin,
    canManageOrders,
    canAssignRiders,
  };
}

// ============================================================================
// TABLE & RIDER LIVE RESOLUTION
// ============================================================================

const CLOSED_ORDER_STATUSES = new Set(['completed', 'delivered', 'cancelled']);

export function resolveActiveOrderForTable(
  table: DiningTable,
  orders: OrderRecord[],
): OrderRecord | undefined {
  if (table.activeOrderId) {
    const byId = orders.find(
      (o) => o.id === table.activeOrderId && !CLOSED_ORDER_STATUSES.has(o.status),
    );
    if (byId) return byId;
  }
  return orders.find(
    (o) =>
      !CLOSED_ORDER_STATUSES.has(o.status) &&
      (o.tableId === table.id ||
        String(o.tableLabel || '').toLowerCase() === `table ${String(table.number).toLowerCase()}`),
  );
}

export function classifyRiderLiveStatuses(
  riders: RiderRecord[],
  orders: OrderRecord[],
): RiderLiveStatus[] {
  return (riders || []).map((rider) => {
    const activeOrder = (orders || []).find(
      (o) =>
        !CLOSED_ORDER_STATUSES.has(o.status) &&
        (o.riderId === rider.id || (rider.activeOrderId && o.id === rider.activeOrderId)),
    );

    if (!rider.isOnline) {
      return {
        rider,
        state: 'offline',
        stateLabel: 'OFFLINE',
        activeOrder,
      };
    }

    if (activeOrder) {
      const isPickedUp = activeOrder.status === 'dispatched';
      return {
        rider,
        state: isPickedUp ? 'picked_up' : 'assigned',
        stateLabel: isPickedUp ? 'ON DELIVERY' : 'ASSIGNED',
        activeOrder,
      };
    }

    return {
      rider,
      state: 'free',
      stateLabel: 'FREE',
      activeOrder: undefined,
    };
  });
}

// ============================================================================
// COMMAND IDEMPOTENCY GUARD
// ============================================================================

export class CommandIdempotencyGuard {
  private readonly ttlMs: number;
  private readonly entries = new Map<string, { expiresAt: number; receipt?: ExecutedActionReceipt }>();

  constructor(ttlMs = 60_000) {
    this.ttlMs = Math.max(1000, ttlMs);
  }

  private prune(now = Date.now()) {
    for (const [k, v] of this.entries.entries()) {
      if (v.expiresAt <= now) this.entries.delete(k);
    }
  }

  has(key: string): boolean {
    this.prune();
    return this.entries.has(key);
  }

  get(key: string): ExecutedActionReceipt | undefined {
    this.prune();
    return this.entries.get(key)?.receipt;
  }

  mark(key: string, receipt?: ExecutedActionReceipt): void {
    this.prune();
    this.entries.set(key, { expiresAt: Date.now() + this.ttlMs, receipt });
  }

  clear(key: string): void {
    this.entries.delete(key);
  }
}

// ============================================================================
// DETERMINISTIC LOCAL POS COMMAND PARSER
// ============================================================================

const FAST_PATH_TYPES = new Set<AiPosActionType>([
  'create_table_order',
  'add_items_to_table',
  'free_table_only',
  'occupy_table',
  'check_menu_price',
  'set_opening_cash',
  'add_expense',
  'grant_staff_access',
  'delete_staff_access',
  'update_order_status',
  'verify_payment',
  'generate_pdf_report',
  'get_rider_status',
  'assign_rider',
  'train_recipe',
  'add_inventory_stock',
  'get_low_stock_list',
]);

export function isDeterministicFastPathEligible(action: AiPosAction | null | undefined): boolean {
  if (!action || action.type === 'none') return false;
  return FAST_PATH_TYPES.has(action.type);
}

function parseAmountPkr(text: string): number | undefined {
  const m = text.match(/(?:rs\.?\s*|pkr\s*)?(\d{1,3}(?:,\d{3})+|\d{2,7})\b/i);
  if (!m) return undefined;
  const val = Number(m[1].replace(/,/g, ''));
  return Number.isFinite(val) && val > 0 ? val : undefined;
}

function extractTableNumber(preprocessed: string): string | undefined {
  // "table number 4", "table 4", "4 number table", "table #4"
  const m1 = preprocessed.match(/\btable\s*(?:number|no\.?|#)?\s*(\d{1,3})\b/i);
  if (m1) return m1[1];
  const m2 = preprocessed.match(/\b(\d{1,3})\s*(?:number|no\.?)\s*table\b/i);
  if (m2) return m2[1];
  return undefined;
}

function extractGuestCount(preprocessed: string): number | undefined {
  const m = preprocessed.match(/\b(\d{1,2})\s*(?:guests?|bande|banday|persons?|people|pax|log)\b/i);
  if (m) return Math.max(1, Number(m[1]));
  return undefined;
}

function extractOrderCode(raw: string): string | undefined {
  const m = raw.match(/\b(DS-[A-Z0-9-]{3,20})\b/i);
  if (m) return m[1].toUpperCase();
  const m2 = raw.match(/order\s*(?:#|number|no\.?)?\s*(\d{3,8})\b/i);
  if (m2) return m2[1];
  return undefined;
}

function extractMenuItemsFromText(
  preprocessed: string,
  menuItems: MenuItem[],
): AiActionItemInput[] {
  const lower = preprocessed.toLowerCase();
  const found: AiActionItemInput[] = [];
  const sortedMenu = [...menuItems].sort((a, b) => b.name.length - a.name.length);
  const usedIds = new Set<string>();

  for (const item of sortedMenu) {
    const itemNorm = normalizeText(item.name);
    if (!itemNorm || usedIds.has(item.id)) continue;
    const escaped = itemNorm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    const rx = new RegExp(`(?:(\\d{1,2})\\s*(?:x\\s*)?)?\\b${escaped}\\b(?:\\s+(half|full|large|medium|small))?`, 'i');
    const m = lower.match(rx);
    if (m) {
      usedIds.add(item.id);
      const qty = m[1] ? Math.max(1, Number(m[1])) : 1;
      const variantName = m[2] ? m[2] : undefined;
      found.push({
        menuItemId: item.id,
        name: item.name,
        quantity: qty,
        variantName,
      });
    }
  }

  return found;
}

function extractUnknownDishCandidate(preprocessed: string): string | undefined {
  // e.g. "table 4 pe 1 cheese pasta create aur kitchen ticket print kar do"
  let cleaned = preprocessed.toLowerCase();
  cleaned = cleaned
    .replace(/\btable\s*(?:number|no\.?|#)?\s*\d+\b/gi, ' ')
    .replace(/\b\d+\s*(?:number|no\.?)\s*table\b/gi, ' ')
    .replace(/\b\d+\s*(?:guests?|bande|persons?|people)\b/gi, ' ')
    .replace(/\b(?:kitchen|ticket|parchi|print|bill|slip|kar\s*do|laga\s*do|create|add|order|for|with|and|aur|par|pe|per|ko|ka|ki|ke|mein|me|hain|hai|baithay|baithe)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const m = cleaned.match(/(?:\d+\s+)?([a-z]{3,}(?:\s+[a-z]{3,}){0,2})/);
  return m?.[1]?.trim();
}

export function parseLocalPosCommand(
  prompt: string,
  menuItems: MenuItem[],
  tables: DiningTable[],
  orders: OrderRecord[],
  inventoryItems: InventoryItem[] = [],
): AiPosAction | null {
  const raw = String(prompt || '').trim();
  if (!raw) return null;
  const preprocessed = preprocessCommandText(raw);
  const lower = preprocessed.toLowerCase();

  // 0. Recipe training / inventory add / kam stock list (Admin-only, local
  // deterministic parse, Gemini andaza nahi. Confirmation evaluate mein.)
  if (/\b(kam stock|daily lani|lani list|kya lana hai|shopping list)\b/i.test(lower)) {
    return { type: 'get_low_stock_list' };
  }
  if (
    /\b(recipe|train|sikhao|yaad rakho|brain)\b/i.test(lower) ||
    /\b(lagti hai|lagta hai|lagti hain)\b/i.test(lower)
  ) {
    const parsed = parseRomanUrduRecipeTraining(raw, menuItems, inventoryItems);
    return {
      type: 'train_recipe',
      recipeDishId: parsed.dish?.id,
      recipeDishName: parsed.dish?.name,
      recipeLines: parsed.lines,
      inventoryQuestions: parsed.questions,
    };
  }
  if (
    /\b(inventory|godam)\b/i.test(lower) &&
    /\b(add|dalo|daal|dal|aaya|aya|aayi|laya|mangwaya|stock mein)\b/i.test(lower)
  ) {
    const parsed = parseRomanUrduInventoryAdd(raw, inventoryItems);
    return {
      type: 'add_inventory_stock',
      inventoryAddLines: parsed.lines,
      inventoryQuestions: parsed.questions,
    };
  }

  // 1. Opening cash / Daraz cash
  if (
    /\b(opening\s*cash|daraz|cash\s*drawer|drawer\s*cash)\b/i.test(lower) ||
    (/\b\d[\d,]*\s*(?:rs\.?\s*)?cash\s*add\b/i.test(lower) && !/\bexpense|kharcha\b/i.test(lower)) ||
    (/\bcash\s*(?:rs\.?\s*)?\d[\d,]*\s*(?:add|set)\b/i.test(lower) && !/\bexpense|kharcha\b/i.test(lower))
  ) {
    const amountPkr = parseAmountPkr(raw);
    if (amountPkr) {
      return { type: 'set_opening_cash', amountPkr };
    }
  }

  // 2. Grant / Delete Staff Access
  const emailMatch = raw.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  if (emailMatch && /\b(access|role|staff|remove|delete|revoke|hatao|band|de\s*do|grant|add)\b/i.test(lower)) {
    const targetEmail = emailMatch[0].toLowerCase();
    if (/\b(remove|delete|revoke|hatao|cancel|block|hatado)\b/i.test(lower)) {
      return { type: 'delete_staff_access', targetEmail };
    }
    const roleMatches: StaffRoleOption[] = [];
    const roleCandidates: StaffRoleOption[] = ['counter', 'rider', 'waiter', 'manager', 'accountant'];
    for (const r of roleCandidates) {
      if (new RegExp(`\\b${r}\\b`, 'i').test(lower)) {
        roleMatches.push(r);
      }
    }
    return {
      type: 'grant_staff_access',
      targetEmail,
      staffRoles: roleMatches.length > 0 ? roleMatches : ['counter'],
    };
  }

  // 3. Add Expense
  if (/\b(expense|kharcha)\b/i.test(lower) && /\b(add|save|likh|record|daal|dal|kar)\b/i.test(lower)) {
    const amountPkr = parseAmountPkr(raw);
    if (amountPkr) {
      const title = raw
        .replace(/(?:rs\.?\s*)?\d[\d,]*/gi, '')
        .replace(/\b(expense|kharcha|add|save|kar\s*do|karo|please)\b/gi, '')
        .replace(/\s+/g, ' ')
        .trim();
      return {
        type: 'add_expense',
        expenseTitle: title || 'General Expense',
        amountPkr,
      };
    }
  }

  // 4. PDF Sales Report
  if (/\bpdf\b/i.test(lower) && /\b(report|sale|sales|summary)\b/i.test(lower)) {
    const dateRange = /\b(month|mahina|monthly)\b/i.test(lower)
      ? 'month'
      : /\b(week|hafta|weekly)\b/i.test(lower)
        ? 'week'
        : 'today';
    return { type: 'generate_pdf_report', dateRange };
  }

  // 5. Sales / Profit Report
  if (/\b(profit|munafa|total\s*sale|aaj\s*ki\s*(?:total\s*)?sale|sales\s*report)\b/i.test(lower)) {
    const dateRange = /\b(month|mahina)\b/i.test(lower)
      ? 'month'
      : /\b(week|hafta)\b/i.test(lower)
        ? 'week'
        : 'today';
    return { type: 'get_sales_report', dateRange };
  }

  // 6. Payment verification / pending digital payments
  if (/\b(easypaisa|jazzcash|payment|payments)\b/i.test(lower)) {
    const orderCode = extractOrderCode(raw);
    if (/\b(pending|dikhao|show|list)\b/i.test(lower) && !/\b(verify|approve|confirm)\b/i.test(lower)) {
      return { type: 'verify_payment', paymentAction: 'list_pending' };
    }
    if (/\b(verify|approve|confirm|paid)\b/i.test(lower)) {
      return {
        type: 'verify_payment',
        paymentAction: 'approve',
        orderQuery: orderCode,
      };
    }
  }

  // 7. Rider assignment or Rider status
  if (/\brider\b/i.test(lower)) {
    const orderCode = extractOrderCode(raw);
    if (/\b(assign|bhej|bhejo|dispatch|de\s*do)\b/i.test(lower) || orderCode) {
      const mAfter = lower.match(/\brider\s+([a-z]{2,20})\b/i);
      const mBefore = lower.match(/\b([a-z]{2,20})\s+rider\b/i);
      const stopWords = new Set(['ko', 'free', 'online', 'kisi', 'assign', 'ka', 'ki', 'se', 'a', 'the']);
      const candidate =
        (mAfter && !stopWords.has(mAfter[1]) ? mAfter[1] : undefined) ||
        (mBefore && !stopWords.has(mBefore[1]) ? mBefore[1] : undefined);
      return {
        type: 'assign_rider',
        orderQuery: orderCode,
        riderName: candidate,
      };
    }
    if (/\b(kahan|where|status|free|online|busy|kaun)\b/i.test(lower)) {
      const mBefore = lower.match(/\b([a-z]{2,20})\s+rider\b/i);
      const mAfter = lower.match(/\brider\s+([a-z]{2,20})\b/i);
      const stopWords = new Set(['kaun', 'sa', 'kahan', 'free', 'status', 'hai', 'hain', 'is', 'which', 'are']);
      const candidate =
        (mBefore && !stopWords.has(mBefore[1]) ? mBefore[1] : undefined) ||
        (mAfter && !stopWords.has(mAfter[1]) ? mAfter[1] : undefined);
      return {
        type: 'get_rider_status',
        riderName: candidate,
      };
    }
  }

  // 8. Menu Price Query
  if (/\b(price|rate|qeemat|qimat|kitne\s*ka|kitnay\s*ka|cost)\b/i.test(lower)) {
    const matched = extractMenuItemsFromText(preprocessed, menuItems);
    if (matched.length > 0) {
      return {
        type: 'check_menu_price',
        menuItemName: matched[0].name,
        items: matched,
      };
    }
  }

  // 9. Update Order Status (ready / kitchen preparing / served)
  const tableNumber = extractTableNumber(preprocessed);
  const orderCode = extractOrderCode(raw);
  if (
    (tableNumber || orderCode) &&
    /\b(ready|tayyar|tayar|preparing|served|serve)\b/i.test(lower)
  ) {
    const targetStatus: OrderStatus | 'served' = /\b(ready|tayyar|tayar)\b/i.test(lower)
      ? 'ready'
      : /\b(served|serve)\b/i.test(lower)
        ? 'served'
        : 'preparing';
    return {
      type: 'update_order_status',
      tableNumber,
      orderQuery: orderCode,
      targetStatus,
    };
  }
  if (orderCode && /\bkitchen\b/i.test(lower) && /\b(bhej|bhejo|send|start)\b/i.test(lower)) {
    return {
      type: 'update_order_status',
      orderQuery: orderCode,
      targetStatus: 'preparing',
      printMode: 'kitchen',
    };
  }

  // 10. Free Table
  if (tableNumber && /\b(free|khali|clear|release)\b/i.test(lower)) {
    return {
      type: 'free_table_only',
      tableNumber,
    };
  }

  // 11. Table Order Creation / Add Items
  if (tableNumber) {
    const guestCount = extractGuestCount(preprocessed);
    const items = extractMenuItemsFromText(preprocessed, menuItems);
    const wantsKitchenPrint = /\b(kitchen|kot|ticket|parchi|print)\b/i.test(lower);
    const printMode: AiPosAction['printMode'] = wantsKitchenPrint ? 'kitchen' : 'none';

    if (items.length > 0) {
      return {
        type: 'create_table_order',
        tableNumber,
        guestCount,
        items,
        printMode,
      };
    }

    // Check if user mentioned an unknown dish name with an order verb
    if (/\b(create|laga|order|add)\b/i.test(lower)) {
      const unknownDish = extractUnknownDishCandidate(preprocessed);
      if (unknownDish) {
        return {
          type: 'create_table_order',
          tableNumber,
          guestCount,
          items: [{ name: unknownDish, quantity: 1 }],
          printMode,
        };
      }
    }

    if (guestCount) {
      return {
        type: 'occupy_table',
        tableNumber,
        guestCount,
      };
    }
  }

  // Reference tables/orders length cleanly (avoids unused param warnings)
  void tables;
  void orders;
  return null;
}

// ============================================================================
// LOCAL RESTAURANT QUESTION ANSWERING FALLBACK
// ============================================================================

export function answerRestaurantQuestionLocally(params: {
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
}): string {
  const {
    prompt,
    canViewSalesAndReports,
    orders,
    tables,
    expenses,
    riders,
    settings,
    cashSessions,
    todayKey,
  } = params;
  const lower = String(prompt || '').toLowerCase();

  const todayOrders = orders.filter(
    (o) => !o.deletedAt && o.status !== 'cancelled' && getKarachiDateKey(o.createdAt ?? '') === todayKey,
  );
  const dineInToday = todayOrders.filter((o) => o.orderType === 'dine_in');
  const takeawayToday = todayOrders.filter((o) => o.orderType === 'takeaway');
  const deliveryToday = todayOrders.filter((o) => o.orderType === 'delivery');
  const dineInGuests = dineInToday.reduce((sum, o) => sum + Math.max(1, Number(o.guestCount) || 1), 0);
  const estimatedVisitors = dineInGuests + takeawayToday.length + deliveryToday.length;

  const openingCash = resolveOpeningCashPkr(settings, cashSessions);
  const cashSalesToday = todayOrders
    .filter((o) => o.paymentStatus === 'paid' && /cash/i.test(o.paymentMethod || 'Cash'))
    .reduce((sum, o) => sum + (Number(o.paidPkr) || Number(o.totalPkr) || 0), 0);
  const todayExpensesTotal = expenses
    .filter((e) => e.dateKey === todayKey)
    .reduce((sum, e) => sum + (Number(e.amountPkr) || 0), 0);
  const expectedCashInDrawer = openingCash + cashSalesToday - todayExpensesTotal;

  if (/\b(visit|visitor|visitors|people|log|guests|kitne\s*log)\b/i.test(lower)) {
    return [
      `Today's Live Visitors (${todayKey}):`,
      `- Estimated Total Visitors: ${estimatedVisitors}`,
      `- Total Orders Today: ${todayOrders.length} (Dine-in: ${dineInToday.length}, Takeaway: ${takeawayToday.length}, Delivery: ${deliveryToday.length})`,
    ].join('\n');
  }

  if (/\b(daraz|drawer|cash|opening)\b/i.test(lower)) {
    if (!canViewSalesAndReports) {
      return 'Permission denied: Only Super Admin can view Cash Drawer and financial balances.';
    }
    return [
      `Live Cash Drawer Summary (${todayKey}):`,
      `- Opening Cash (Daraz): Rs ${openingCash.toLocaleString()}`,
      `- Cash Sales Today: Rs ${cashSalesToday.toLocaleString()}`,
      `- Today Expenses: Rs ${todayExpensesTotal.toLocaleString()}`,
      `- Expected Cash in Drawer: Rs ${expectedCashInDrawer.toLocaleString()}`,
    ].join('\n');
  }

  if (/\b(rider|riders)\b/i.test(lower)) {
    const statuses = classifyRiderLiveStatuses(riders, orders);
    const free = statuses.filter((s) => s.state === 'free').map((s) => s.rider.name);
    const busy = statuses.filter((s) => s.state === 'picked_up' || s.state === 'assigned').map((s) => s.rider.name);
    return `Riders Live: ${free.length} Free (${free.join(', ') || 'none'}), ${busy.length} On Delivery (${busy.join(', ') || 'none'}).`;
  }

  const occupied = tables.filter((t) => Boolean(resolveActiveOrderForTable(t, orders)) || t.status === 'occupied').length;
  if (canViewSalesAndReports) {
    const netSales = todayOrders.reduce((s, o) => s + (Number(o.totalPkr) || 0), 0);
    return `Today (${todayKey}): ${todayOrders.length} orders · Net Sales Rs ${netSales.toLocaleString()} · Opening Cash Rs ${openingCash.toLocaleString()} · Tables Occupied ${occupied}/${tables.length}.`;
  }
  return `Live Operations (${todayKey}): ${todayOrders.length} orders · Tables Occupied ${occupied}/${tables.length}.`;
}

// ============================================================================
// PLAN EVALUATION (RBAC + VALIDATION + CONFIRMATION GATES)
// ============================================================================

const OWNER_ONLY_ACTIONS = new Set<AiPosActionType>([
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
  'generate_pdf_report',
]);

function resolveMenuLines(
  requested: AiActionItemInput[] | undefined,
  menuItems: MenuItem[],
): { matchedLines: OrderLineItem[]; unmatchedItems: AiActionItemInput[] } {
  const matchedLines: OrderLineItem[] = [];
  const unmatchedItems: AiActionItemInput[] = [];

  for (const req of requested || []) {
    const qty = Math.max(1, Math.round(Number(req.quantity) || 1));
    const normReq = normalizeText(preprocessCommandText(req.name || ''));
    const item =
      (req.menuItemId ? menuItems.find((m) => m.id === req.menuItemId) : undefined) ||
      menuItems.find((m) => normalizeText(m.name) === normReq) ||
      menuItems.find((m) => normReq && normalizeText(m.name).includes(normReq)) ||
      menuItems.find((m) => normReq && normReq.includes(normalizeText(m.name)));

    if (!item) {
      unmatchedItems.push(req);
      continue;
    }

    let unitPricePkr = item.pricePkr;
    let displayName = item.name;
    if (req.variantName && item.variants?.length) {
      const v = item.variants.find(
        (vr) => normalizeText(vr.name) === normalizeText(req.variantName || ''),
      );
      if (v) {
        unitPricePkr = typeof v.pricePkr === 'number' ? v.pricePkr : item.pricePkr + (v.priceDeltaPkr || 0);
        displayName = `${item.name} (${v.name})`;
      }
    }

    matchedLines.push({
      lineId: `li_ai_${item.id}_${matchedLines.length}_${Date.now()}`,
      itemId: item.id,
      name: displayName,
      unitPricePkr,
      quantity: qty,
      lineTotalPkr: unitPricePkr * qty,
    });
  }

  return { matchedLines, unmatchedItems };
}

function findTableByNumber(tableNumber: string | undefined, tables: DiningTable[]): DiningTable | undefined {
  if (!tableNumber) return undefined;
  const clean = String(tableNumber).trim().toLowerCase().replace(/^table\s*/i, '');
  return tables.find((t) => String(t.number).trim().toLowerCase() === clean);
}

function findOrderByQuery(
  orderId: string | undefined,
  orderQuery: string | undefined,
  tableNumber: string | undefined,
  tables: DiningTable[],
  orders: OrderRecord[],
): OrderRecord | undefined {
  if (orderId) {
    const exact = orders.find((o) => o.id === orderId);
    if (exact) return exact;
  }
  if (orderQuery) {
    const q = orderQuery.trim().toLowerCase();
    const byNum = orders.find(
      (o) =>
        o.id.toLowerCase() === q ||
        o.orderNumber.toLowerCase() === q ||
        o.orderNumber.toLowerCase().endsWith(q),
    );
    if (byNum) return byNum;
  }
  if (tableNumber) {
    const tb = findTableByNumber(tableNumber, tables);
    if (tb) {
      const active = resolveActiveOrderForTable(tb, orders);
      if (active) return active;
    }
  }
  return undefined;
}

export function evaluateAgentActionPlan(params: {
  action: AiPosAction;
  rawPrompt: string;
  actorUid: string;
  role: string;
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
  inventoryItems?: InventoryItem[];
}): AgentPlan {
  const {
    action,
    rawPrompt,
    actorUid,
    role,
    isOwner = false,
    tables,
    orders,
    menuItems,
    riders,
    expenses = [],
    customers = [],
  } = params;

  const caps = getRoleCapabilities(role, isOwner);
  const idempotencyKey = `${actorUid}::${action.type}::${normalizeText(preprocessCommandText(rawPrompt))}::${action.tableNumber || ''}::${action.orderQuery || ''}`;

  const base: AgentPlan = {
    status: 'ready',
    action: { ...action },
    interpretedIntent: action.type,
    matchedLines: [],
    unmatchedItems: [],
    idempotencyKey,
  };

  if (action.type === 'none') {
    return base;
  }

  // 0. Recipe/inventory sirf Admin. Counter/Waiter/Kitchen/Cashier/Manager
  // ko inventory ya recipe record nahi milega, sale record ki tarah.
  if (
    action.type === 'train_recipe' ||
    action.type === 'add_inventory_stock' ||
    action.type === 'get_low_stock_list'
  ) {
    if (!canAccessInventoryRecords(role, isOwner)) {
      return {
        ...base,
        status: 'denied',
        reason: 'Inventory aur recipe sirf Admin ke liye hai. Counter ya Waiter ko ye record nahi milega.',
      };
    }
    const invItems = params.inventoryItems || [];
    if (action.type === 'get_low_stock_list') {
      return { ...base, interpretedIntent: 'Kam stock daily lani list' };
    }
    if (action.type === 'train_recipe') {
      const parsed =
        action.recipeLines && action.recipeDishId
          ? null
          : parseRomanUrduRecipeTraining(rawPrompt, menuItems, invItems);
      const questions = parsed ? parsed.questions : action.inventoryQuestions || [];
      const dishId = parsed?.dish?.id || action.recipeDishId;
      const dishName = parsed?.dish?.name || action.recipeDishName;
      const lines = parsed ? parsed.lines : action.recipeLines || [];
      const lineError = lines
        .map((l) => {
          const inv = invItems.find((i) => i.id === l.inventoryItemId);
          if (!inv) return `${l.ingredientName} inventory mein nahi hai.`;
          return validateRecipeQty(l.qtyPerUnit, l.unit) ||
            (!areRecipeUnitsCompatible(l.unit, inv.unit)
              ? `${l.ingredientName} ka unit ${l.unit} stock unit ${inv.unit} se nahi milta.`
              : null);
        })
        .find(Boolean);
      if (questions.length > 0 || !dishId || !dishName || lines.length === 0 || lineError) {
        return {
          ...base,
          status: 'needs_clarification',
          reason:
            questions.join(' ') || lineError ||
            'Recipe adhoori hai. Dish, ingredient, quantity aur unit saaf batao, andaza nahi lagaunga.',
        };
      }
      const nextAction: AiPosAction = {
        ...action,
        recipeDishId: dishId,
        recipeDishName: dishName,
        recipeLines: lines,
        inventoryQuestions: [],
      };
      if (action.confirmed) return { ...base, action: nextAction, interpretedIntent: 'Recipe train save' };
      const parts = lines.map((l) => `${l.ingredientName} ${l.qtyPerUnit} ${l.unit}`).join(', ');
      return {
        ...base,
        action: nextAction,
        status: 'needs_confirmation',
        interpretedIntent: 'Recipe train confirmation',
        confirmationPrompt: `Recipe samajh gaya: 1 ${dishName} mein ${parts} lagega. Save karoon? Haan kaho to brain mein add ho jayega, galat hai to sahi quantity batao.`,
      };
    }
    const parsedAdd =
      action.inventoryAddLines && action.inventoryAddLines.length > 0
        ? null
        : parseRomanUrduInventoryAdd(rawPrompt, invItems);
    const addQuestions = parsedAdd ? parsedAdd.questions : action.inventoryQuestions || [];
    const addLines = parsedAdd ? parsedAdd.lines : action.inventoryAddLines || [];
    const addLineError = addLines
      .map((l) => {
        const inv = invItems.find((i) => i.id === l.inventoryItemId);
        if (!inv) return `${l.itemName} inventory mein nahi hai.`;
        if (!(l.deltaInStockUnit > 0)) return `${l.itemName} ki quantity 0 se zyada honi chahiye.`;
        return validateRecipeQty(l.qty, l.unit) ||
          (!areRecipeUnitsCompatible(l.unit, inv.unit)
            ? `${l.itemName} ka unit ${l.unit} stock unit ${inv.unit} se nahi milta.`
            : null);
      })
      .find(Boolean);
    if (addQuestions.length > 0 || addLines.length === 0 || addLineError) {
      return {
        ...base,
        status: 'needs_clarification',
        reason:
          addQuestions.join(' ') || addLineError ||
          'Inventory add adhoora hai. Item, quantity aur unit saaf batao, andaza nahi lagaunga.',
      };
    }
    const nextAddAction: AiPosAction = {
      ...action,
      inventoryAddLines: addLines,
      inventoryQuestions: [],
    };
    if (action.confirmed) {
      return { ...base, action: nextAddAction, interpretedIntent: 'Inventory add save' };
    }
    const addParts = addLines
      .map((l) => `${l.itemName} +${l.qty} ${l.unit} (stock ${l.stockBefore} se ${l.stockAfter} ${l.stockUnit})`)
      .join(', ');
    return {
      ...base,
      action: nextAddAction,
      status: 'needs_confirmation',
      interpretedIntent: 'Inventory add confirmation',
      confirmationPrompt: `Inventory add samajh gaya, tareekh ${getKarachiDayKeyFromIso()}: ${addParts}. Save karoon? Haan kaho to record ban jayega.`,
    };
  }

  // 1. Strict Super Admin Lock
  if (OWNER_ONLY_ACTIONS.has(action.type)) {
    if (!caps.canManageAdminRecords) {
      return {
        ...base,
        status: 'denied',
        reason: `Permission denied: "${caps.role}" role cannot execute Super Admin action "${action.type}".`,
      };
    }

    if (action.type === 'generate_pdf_report') {
      return base;
    }

    if (action.type === 'delete_staff_access') {
      const targetEmail = normalizeEmailLower(action.targetEmail || '');
      if (!targetEmail) {
        return { ...base, status: 'blocked', reason: 'Target staff email is required.' };
      }
      if (isLockedOwnerEmail(targetEmail)) {
        return {
          ...base,
          status: 'blocked',
          reason: `Master Super Admin account (${targetEmail}) is permanently locked and cannot be removed.`,
        };
      }
      if (!action.confirmed) {
        return {
          ...base,
          status: 'needs_confirmation',
          confirmationPrompt: `Confirm permanently removing staff access for ${targetEmail}?`,
        };
      }
      return base;
    }

    if (action.type === 'grant_staff_access') {
      const targetEmail = normalizeEmailLower(action.targetEmail || '');
      if (!targetEmail) {
        return { ...base, status: 'blocked', reason: 'Valid staff email is required.' };
      }
      if (!action.confirmed) {
        return {
          ...base,
          status: 'needs_confirmation',
          confirmationPrompt: `Confirm granting [${(action.staffRoles || ['counter']).join(', ')}] access to ${targetEmail}?`,
        };
      }
      return base;
    }

    if (action.type === 'delete_order_record') {
      const ord = findOrderByQuery(action.orderId, action.orderQuery, action.tableNumber, tables, orders);
      if (!ord) return { ...base, status: 'blocked', reason: `Order "${action.orderQuery || ''}" not found.` };
      base.resolvedOrder = ord;
      if (!action.confirmed) {
        return {
          ...base,
          status: 'needs_confirmation',
          confirmationPrompt: `Confirm permanently deleting Order #${ord.orderNumber} (Rs ${ord.totalPkr})?`,
        };
      }
      return base;
    }

    if (action.type === 'delete_expense_record') {
      const q = normalizeText(action.expenseTitle || '');
      const exp = expenses.find(
        (e) => normalizeText(e.title).includes(q) || normalizeText(e.category).includes(q),
      );
      if (!exp) return { ...base, status: 'blocked', reason: `Expense "${action.expenseTitle || ''}" not found.` };
      base.resolvedExpense = exp;
      if (!action.confirmed) {
        return {
          ...base,
          status: 'needs_confirmation',
          confirmationPrompt: `Confirm deleting expense "${exp.title}" (Rs ${exp.amountPkr})?`,
        };
      }
      return base;
    }

    if (action.type === 'delete_rider_record') {
      const q = normalizeText(action.riderName || '');
      const rid = riders.find((r) => normalizeText(r.name).includes(q) || r.id === action.riderId);
      if (!rid) return { ...base, status: 'blocked', reason: `Rider "${action.riderName || ''}" not found.` };
      base.resolvedRider = rid;
      if (!action.confirmed) {
        return {
          ...base,
          status: 'needs_confirmation',
          confirmationPrompt: `Confirm permanently deleting rider "${rid.name}"?`,
        };
      }
      return base;
    }

    if (action.type === 'delete_customer_record') {
      const q = normalizeText(action.customerName || '');
      const cust = customers.find((c) => normalizeText(c.name).includes(q) || c.phone.includes(q));
      if (!cust) return { ...base, status: 'blocked', reason: `Customer "${action.customerName || ''}" not found.` };
      base.resolvedCustomer = cust;
      if (!action.confirmed) {
        return {
          ...base,
          status: 'needs_confirmation',
          confirmationPrompt: `Confirm deleting customer "${cust.name}"?`,
        };
      }
      return base;
    }

    if (action.type === 'reset_records') {
      const validResetScopes: AiResetScope[] = [
        'expenses',
        'deliveries_and_cash',
        'riders',
        'orders',
        'non_owner_accounts',
        'fresh_start',
      ];
      if (!action.resetScope || !validResetScopes.includes(action.resetScope)) {
        return {
          ...base,
          status: 'blocked',
          reason: 'Reset scope saaf nahi hai, is liye koi record delete nahi hoga. Scope tay karke dobara kaho.',
        };
      }
      if (!action.confirmed) {
        return {
          ...base,
          status: 'needs_confirmation',
          confirmationPrompt: `Confirm resetting "${action.resetScope || 'expenses'}" records? This action cannot be undone.`,
        };
      }
      return base;
    }

    if (action.type === 'add_expense') {
      if (!action.amountPkr || action.amountPkr <= 0) {
        return { ...base, status: 'blocked', reason: 'Valid expense amount is required.' };
      }
      if (!action.confirmed) {
        return {
          ...base,
          status: 'needs_confirmation',
          confirmationPrompt: `Confirm saving expense "${action.expenseTitle || 'Expense'}" for Rs ${action.amountPkr.toLocaleString()}?`,
        };
      }
      return base;
    }

    if (action.type === 'update_menu_item') {
      const q = normalizeText(action.menuItemName || '');
      const item = menuItems.find((m) => normalizeText(m.name).includes(q));
      if (!item) return { ...base, status: 'blocked', reason: `Menu item "${action.menuItemName || ''}" not found.` };
      base.resolvedMenuItem = item;
      if (!action.confirmed) {
        return {
          ...base,
          status: 'needs_confirmation',
          confirmationPrompt: `Confirm updating "${item.name}"${action.amountPkr ? ` to Rs ${action.amountPkr}` : ''}?`,
        };
      }
      return base;
    }

    if (action.type === 'set_opening_cash') {
      if (typeof action.amountPkr !== 'number' || action.amountPkr < 0) {
        return { ...base, status: 'blocked', reason: 'Valid opening cash amount is required.' };
      }
      if (!action.confirmed) {
        return {
          ...base,
          status: 'needs_confirmation',
          confirmationPrompt: `Confirm setting Opening Cash (Daraz) to Rs ${action.amountPkr.toLocaleString()}?`,
        };
      }
      return base;
    }
  }

  // 2. Sales & Profit Reports
  if (action.type === 'get_sales_report') {
    if (!caps.canViewSalesAndReports) {
      return {
        ...base,
        status: 'denied',
        reason: `Permission denied: "${caps.role}" role cannot access sales or profit reports.`,
      };
    }
    return base;
  }

  // 3. Settle & Free Table / Payment Verification
  if (action.type === 'settle_free_table') {
    if (!caps.canSettleOrApprovePayment) {
      return {
        ...base,
        status: 'denied',
        reason: `Permission denied: "${caps.role}" role cannot settle bills or approve payments.`,
      };
    }
    const tb = findTableByNumber(action.tableNumber, tables);
    if (!tb) return { ...base, status: 'blocked', reason: `Table ${action.tableNumber || ''} does not exist.` };
    base.resolvedTable = tb;
    base.resolvedOrder = resolveActiveOrderForTable(tb, orders);
    if (!action.confirmed) {
      const ord = base.resolvedOrder;
      return {
        ...base,
        status: 'needs_confirmation',
        confirmationPrompt: ord
          ? `Table ${tb.number} ka Order #${ord.orderNumber} kul Rs ${Number(ord.totalPkr || 0).toLocaleString('en-US')} hai. Payment ${action.paymentMethod || 'Cash'} se pakki karke table free kar dun?`
          : `Table ${tb.number} par chal raha order nahi mila. Phir bhi settle karke free kar dun?`,
      };
    }
    return base;
  }

  if (action.type === 'verify_payment') {
    if (action.paymentAction === 'approve' && !caps.canSettleOrApprovePayment) {
      return {
        ...base,
        status: 'denied',
        reason: `Permission denied: "${caps.role}" role cannot approve payments.`,
      };
    }
    if (action.paymentAction === 'approve') {
      const ord = findOrderByQuery(action.orderId, action.orderQuery, action.tableNumber, tables, orders);
      if (!ord) return { ...base, status: 'blocked', reason: `Order "${action.orderQuery || ''}" not found.` };
      base.resolvedOrder = ord;
      if (!action.confirmed) {
        return {
          ...base,
          status: 'needs_confirmation',
          confirmationPrompt: `Order #${ord.orderNumber} ki payment Rs ${Number(ord.totalPkr || 0).toLocaleString('en-US')} approve karke paid kar dun?`,
        };
      }
    }
    return base;
  }

  // 4. Rider Assignment
  if (action.type === 'assign_rider') {
    if (!caps.canAssignRiders) {
      return { ...base, status: 'denied', reason: `Permission denied: "${caps.role}" cannot assign riders.` };
    }
    const targetOrder =
      findOrderByQuery(action.orderId, action.orderQuery, action.tableNumber, tables, orders) ||
      orders.find((o) => o.orderType === 'delivery' && !CLOSED_ORDER_STATUSES.has(o.status) && !o.riderId);
    if (!targetOrder) {
      return { ...base, status: 'blocked', reason: 'No matching delivery order found to assign.' };
    }
    base.resolvedOrder = targetOrder;

    const riderStatuses = classifyRiderLiveStatuses(riders, orders);
    if (action.riderId || action.riderName) {
      const q = normalizeText(action.riderName || '');
      const matched = riderStatuses.find(
        (rs) =>
          (action.riderId && rs.rider.id === action.riderId) ||
          (q && normalizeText(rs.rider.name).includes(q)),
      );
      if (!matched) {
        return { ...base, status: 'blocked', reason: `Rider "${action.riderName || ''}" was not found.` };
      }
      base.resolvedRider = matched.rider;
      base.action.riderId = matched.rider.id;
      base.action.riderName = matched.rider.name;

      if (!action.confirmed && matched.state !== 'free') {
        const warning =
          matched.state === 'offline'
            ? `Rider ${matched.rider.name} is currently OFFLINE. Confirm if you still want to assign #${targetOrder.orderNumber}?`
            : `Rider ${matched.rider.name} is currently ON DELIVERY (#${matched.activeOrder?.orderNumber || ''}). Confirm if you still want to assign #${targetOrder.orderNumber}?`;
        return {
          ...base,
          status: 'needs_confirmation',
          confirmationPrompt: warning,
        };
      }
      return base;
    }

    // Auto-select free online rider
    const freeRider = riderStatuses.find((rs) => rs.state === 'free');
    if (!freeRider) {
      return { ...base, status: 'blocked', reason: 'No free online rider is currently available.' };
    }
    base.resolvedRider = freeRider.rider;
    base.action.riderId = freeRider.rider.id;
    base.action.riderName = freeRider.rider.name;
    return base;
  }

  // 5. Update Order Status
  if (action.type === 'update_order_status') {
    const ord = findOrderByQuery(action.orderId, action.orderQuery, action.tableNumber, tables, orders);
    if (!ord) {
      return { ...base, status: 'blocked', reason: 'No active order found to update.' };
    }
    base.resolvedOrder = ord;
    return base;
  }

  // 6. Free Table Only
  if (action.type === 'free_table_only') {
    const tb = findTableByNumber(action.tableNumber, tables);
    if (!tb) return { ...base, status: 'blocked', reason: `Table ${action.tableNumber || ''} does not exist.` };
    base.resolvedTable = tb;
    const unpaid = resolveActiveOrderForTable(tb, orders);
    if (unpaid) {
      return {
        ...base,
        status: 'blocked',
        resolvedOrder: unpaid,
        reason: `Cannot free Table ${tb.number}: active unpaid order #${unpaid.orderNumber} (Rs ${unpaid.totalPkr}) exists.`,
        clarificationChoices: caps.canSettleOrApprovePayment
          ? [
              {
                label: `Settle #${unpaid.orderNumber} (Cash) & Free Table ${tb.number}`,
                patchedAction: {
                  type: 'settle_free_table',
                  tableNumber: tb.number,
                  orderId: unpaid.id,
                  paymentMethod: 'Cash',
                  confirmed: true,
                },
              },
            ]
          : undefined,
      };
    }
    return base;
  }

  // 7. Create Table Order / Add Items to Table
  if (action.type === 'create_table_order' || action.type === 'add_items_to_table') {
    const tb = findTableByNumber(action.tableNumber, tables);
    if (!tb) {
      return { ...base, status: 'blocked', reason: `Table ${action.tableNumber || ''} does not exist.` };
    }
    base.resolvedTable = tb;

    const { matchedLines, unmatchedItems } = resolveMenuLines(action.items, menuItems);
    base.matchedLines = matchedLines;
    base.unmatchedItems = unmatchedItems;

    if (unmatchedItems.length > 0 || matchedLines.length === 0) {
      const suggestions: ClarificationChoice[] = menuItems.slice(0, 4).map((m) => ({
        label: `${m.name} (Rs ${m.pricePkr})`,
        sublabel: m.categoryName,
        patchedAction: {
          ...action,
          items: [
            ...matchedLines.map((l) => ({ menuItemId: l.itemId, name: l.name, quantity: l.quantity })),
            { menuItemId: m.id, name: m.name, quantity: unmatchedItems[0]?.quantity || 1 },
          ],
        },
      }));
      return {
        ...base,
        status: 'needs_clarification',
        reason: `Menu item not found: ${unmatchedItems.map((u) => u.name).join(', ') || 'none specified'}. Please select a valid item from the menu.`,
        clarificationChoices: suggestions,
      };
    }

    const activeOrder = resolveActiveOrderForTable(tb, orders);
    if (activeOrder) {
      base.resolvedOrder = activeOrder;
      if (action.type === 'create_table_order' && !action.allowAddToOccupied) {
        return {
          ...base,
          status: 'needs_confirmation',
          action: {
            ...action,
            type: 'add_items_to_table',
            allowAddToOccupied: true,
            orderId: activeOrder.id,
          },
          confirmationPrompt: `Table ${tb.number} is already occupied with order #${activeOrder.orderNumber}. Add these items to the active order?`,
        };
      }
    }

    return base;
  }

  // 8. Get Table Status
  if (action.type === 'get_table_status') {
    const tb = findTableByNumber(action.tableNumber, tables);
    if (!tb) return { ...base, status: 'blocked', reason: `Table ${action.tableNumber || ''} does not exist.` };
    base.resolvedTable = tb;
    base.resolvedOrder =
      resolveActiveOrderForTable(tb, orders) ||
      orders.find(
        (o) =>
          o.tableId === tb.id ||
          String(o.tableLabel || '').toLowerCase() === `table ${String(tb.number).toLowerCase()}`,
      );
    return base;
  }

  // 9. Occupy Table
  if (action.type === 'occupy_table') {
    const tb = findTableByNumber(action.tableNumber, tables);
    if (!tb) return { ...base, status: 'blocked', reason: `Table ${action.tableNumber || ''} does not exist.` };
    base.resolvedTable = tb;
    return base;
  }

  // 10. Shift Table
  if (action.type === 'shift_table') {
    const fromTb = findTableByNumber(action.tableNumber, tables);
    const toTb = findTableByNumber(action.toTableNumber, tables);
    if (!fromTb || !toTb) {
      return { ...base, status: 'blocked', reason: 'Source or destination table does not exist.' };
    }
    base.resolvedTable = fromTb;
    base.resolvedToTable = toTb;
    return base;
  }

  return base;
}

// ============================================================================
// PLAN EXECUTION (ATOMIC STORAGE + PRINT-AFTER-SAVE + AUDIT LOGGING)
// ============================================================================

export async function executeAgentPlan(
  plan: AgentPlan,
  ctx: {
    plan: AgentPlan;
    rawPrompt: string;
    actorEmail: string;
    actorRole: string;
    settings: RestaurantSettings;
    orders: OrderRecord[];
    tables: DiningTable[];
    expenses: ExpenseRecord[];
    menuItems: MenuItem[];
    inventoryItems: InventoryItem[];
    riders: RiderRecord[];
    businessCycle?: unknown;
    printerStatus: PrinterStatusInfo;
  },
  storage: AgentStoragePort,
  guard?: CommandIdempotencyGuard,
): Promise<ExecutedActionReceipt> {
  const writeLog = async (
    resultStatus: AiActionLog['resultStatus'],
    summary: string,
    order?: OrderRecord,
  ) => {
    await storage.writeAuditLog({
      id: `ai_log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      prompt: ctx.rawPrompt,
      intent: plan.interpretedIntent,
      actionType: plan.action.type,
      responseSummary: summary,
      orderId: order?.id,
      orderNumber: order?.orderNumber,
      resultStatus,
      actorEmail: ctx.actorEmail,
      actorRole: ctx.actorRole as AdminRole | undefined,
      createdAt: new Date().toISOString(),
    });
  };

  if (plan.status === 'denied') {
    const msg = plan.reason || 'Permission denied.';
    await writeLog('denied', msg);
    return {
      badge: 'PERMISSION DENIED',
      title: 'Action Denied',
      subtitle: msg,
      itemsSummary: [],
      denied: true,
      blocked: true,
    };
  }

  if (plan.status === 'needs_confirmation') {
    const msg = plan.confirmationPrompt || 'Pehle confirmation lazmi hai, baghair confirmation koi action nahi hoga.';
    await writeLog('blocked', msg);
    return {
      badge: 'CONFIRMATION REQUIRED',
      title: 'Confirmation Lazmi Hai',
      subtitle: msg,
      itemsSummary: [],
      blocked: true,
    };
  }

  if (plan.status === 'needs_clarification') {
    const msg = plan.reason || 'Please clarify menu items.';
    await writeLog('clarification', msg);
    return {
      badge: 'CLARIFICATION NEEDED',
      title: 'Clarification Needed',
      subtitle: msg,
      itemsSummary: [],
      blocked: true,
    };
  }

  if (plan.status === 'blocked') {
    const msg = plan.reason || 'Action blocked.';
    await writeLog('blocked', msg);
    return {
      badge: 'BLOCKED',
      title: 'Action Blocked',
      subtitle: msg,
      itemsSummary: [],
      blocked: true,
    };
  }

  if (plan.action.type === 'none') {
    return {
      badge: 'INFO',
      title: 'Completed',
      subtitle: 'No database changes required.',
      itemsSummary: [],
    };
  }

  // Recipe/inventory (Admin-only, confirmation ke baad hi yahan aata hai).
  // Execute par role aur confirmation dobara jaancho: plan seedha bana kar
  // evaluate wala gate paar karna mumkin na ho.
  if (
    plan.action.type === 'get_low_stock_list' ||
    plan.action.type === 'train_recipe' ||
    plan.action.type === 'add_inventory_stock'
  ) {
    if (!canAccessInventoryRecords(ctx.actorRole, ctx.actorRole === 'owner')) {
      const msg = 'Inventory sirf Admin ke liye hai.';
      await writeLog('denied', msg);
      return { badge: 'PERMISSION DENIED', title: 'Action Denied', subtitle: msg, itemsSummary: [], denied: true, blocked: true };
    }
    if (plan.action.type !== 'get_low_stock_list' && plan.action.confirmed !== true) {
      const msg = 'Pehle confirmation lazmi hai, baghair confirmation recipe ya inventory save nahi hoga.';
      await writeLog('blocked', msg);
      return { badge: 'CONFIRMATION REQUIRED', title: 'Confirmation Lazmi Hai', subtitle: msg, itemsSummary: [], blocked: true };
    }
  }
  if (plan.action.type === 'get_low_stock_list') {
    const rows = buildDailyShoppingList(ctx.inventoryItems || []);
    const text = formatDailyShoppingListRomanUrdu(rows, getKarachiDayKeyFromIso());
    await writeLog('executed', text);
    return {
      badge: 'DAILY LANI LIST',
      title: 'Kam Stock List',
      subtitle: text,
      itemsSummary: rows.map((r) => r.suggestedQty > 0 ? `${r.name}: ${r.currentStock}/${r.minThreshold} ${r.unit}, lana ${r.suggestedQty} ${r.unit}` : `${r.name}: ${r.currentStock}/${r.minThreshold} ${r.unit}, had par hai, aaj la lo`),
    };
  }
  if (plan.action.type === 'train_recipe') {
    const dishId = plan.action.recipeDishId;
    const dishName = plan.action.recipeDishName;
    const lines = plan.action.recipeLines || [];
    if (!dishId || !dishName || lines.length === 0) {
      const msg = 'Recipe adhoori hai, save nahi hua. Dish, ingredient, quantity aur unit saaf batao.';
      await writeLog('blocked', msg);
      return { badge: 'BLOCKED', title: 'Recipe Save Nahi Hua', subtitle: msg, itemsSummary: [], blocked: true };
    }
    if (!storage.saveMenuRecipeTx) {
      const msg = 'Recipe save ka raasta is screen par juda nahi hai, save nahi hua.';
      await writeLog('blocked', msg);
      return { badge: 'BLOCKED', title: 'Recipe Save Nahi Hua', subtitle: msg, itemsSummary: [], blocked: true };
    }
    const res = await storage.saveMenuRecipeTx({
      dish: { id: dishId, name: dishName },
      lines,
      actorEmail: ctx.actorEmail,
    });
    if (!res.ok) {
      const msg = res.error || res.message || 'Recipe save fail ho gaya.';
      await writeLog('blocked', msg);
      return { badge: 'BLOCKED', title: 'Recipe Save Nahi Hua', subtitle: msg, itemsSummary: [], blocked: true };
    }
    const summary = `Recipe brain mein save: 1 ${dishName} mein ${lines.map((l) => `${l.ingredientName} ${l.qtyPerUnit} ${l.unit}`).join(', ')}. Order tayyar/complete par ye quantity inventory se automatic minus hogi.`;
    await writeLog('executed', summary);
    return {
      badge: 'RECIPE TRAINED',
      title: `${dishName} Recipe Save`,
      subtitle: summary,
      itemsSummary: lines.map((l) => `${l.ingredientName} ${l.qtyPerUnit} ${l.unit}`),
    };
  }
  if (plan.action.type === 'add_inventory_stock') {
    const lines = plan.action.inventoryAddLines || [];
    if (lines.length === 0) {
      const msg = 'Inventory add adhoora hai, save nahi hua. Item, quantity aur unit saaf batao.';
      await writeLog('blocked', msg);
      return { badge: 'BLOCKED', title: 'Inventory Add Nahi Hua', subtitle: msg, itemsSummary: [], blocked: true };
    }
    if (!storage.addInventoryStockTx) {
      const msg = 'Inventory add ka raasta is screen par juda nahi hai, save nahi hua.';
      await writeLog('blocked', msg);
      return { badge: 'BLOCKED', title: 'Inventory Add Nahi Hua', subtitle: msg, itemsSummary: [], blocked: true };
    }
    const built = buildAiInventoryAddMovements({
      lines,
      actorEmail: ctx.actorEmail,
      nowIso: new Date().toISOString(),
      idempotencyKey: plan.idempotencyKey,
      inventoryItems: ctx.inventoryItems || [],
    });
    const res = await storage.addInventoryStockTx({
      lines,
      movements: built.movements,
      updatedInventory: built.updatedInventory,
      actorEmail: ctx.actorEmail,
      idempotencyKey: plan.idempotencyKey,
    });
    if (!res.ok) {
      const msg = res.error || res.message || 'Inventory add fail ho gaya.';
      await writeLog('blocked', msg);
      return { badge: 'BLOCKED', title: 'Inventory Add Nahi Hua', subtitle: msg, itemsSummary: [], blocked: true };
    }
    const summary = res.duplicate
      ? 'Ye inventory add pehle save ho chuka tha, duplicate record nahi banaya.'
      : `Inventory add save: ${lines.map((l) => `${l.itemName} +${l.qty} ${l.unit}`).join(', ')}. Record Admin ke paas tareekh aur add karne wale ke naam ke saath hai.`;
    await writeLog('executed', summary);
    return {
      badge: res.duplicate ? 'DUPLICATE PREVENTED' : 'INVENTORY ADDED',
      title: 'Inventory Add',
      subtitle: summary,
      itemsSummary: lines.map((l) => `${l.itemName} +${l.qty} ${l.unit}, stock ${l.stockAfter} ${l.stockUnit}`),
      duplicatePrevented: Boolean(res.duplicate),
    };
  }

  // Idempotency check for mutating actions
  const mutating = new Set<AiPosActionType>([
    'create_table_order',
    'add_items_to_table',
    'create_walkin_order',
  ]);
  if (guard && mutating.has(plan.action.type) && guard.has(plan.idempotencyKey)) {
    const existing = guard.get(plan.idempotencyKey);
    return {
      badge: 'DUPLICATE PREVENTED',
      title: 'Duplicate Command Prevented',
      subtitle: 'This exact command was already executed moments ago.',
      itemsSummary: existing?.itemsSummary || [],
      order: existing?.order,
      totalPkr: existing?.totalPkr,
      idempotencyKey: plan.idempotencyKey,
      duplicatePrevented: true,
    };
  }

  const nowIso = new Date().toISOString();
  const taxPercent = Number(ctx.settings.taxPercent) || 0;

  // 1. CREATE TABLE ORDER
  if (plan.action.type === 'create_table_order' && plan.resolvedTable) {
    const tb = plan.resolvedTable;
    const guestCount = plan.action.guestCount || 2;
    const subtotalPkr = plan.matchedLines.reduce((s, l) => s + l.lineTotalPkr, 0);
    const taxPkr = taxPercent > 0 ? Math.round((subtotalPkr * taxPercent) / 100) : 0;
    const totalPkr = subtotalPkr + taxPkr;
    const orderId = `ord_ai_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    const orderNumber = `DS-${String(Date.now()).slice(-4)}-${tb.number}`;

    const newOrder: OrderRecord = {
      id: orderId,
      orderNumber,
      channel: 'pos_walkin',
      orderType: 'dine_in',
      status: 'preparing',
      tableId: tb.id,
      tableLabel: `Table ${tb.number}`,
      guestCount,
      customerName: `Table ${tb.number} (${guestCount}G)`,
      items: plan.matchedLines,
      subtotalPkr,
      discountPkr: 0,
      taxPkr,
      deliveryFeePkr: 0,
      extraChargesPkr: 0,
      totalPkr,
      paidPkr: 0,
      paymentMethod: 'Cash',
      paymentStatus: 'unpaid',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const res = await storage.createTableOrderTx({
      tableId: tb.id,
      order: newOrder,
      guestCount,
      actorEmail: ctx.actorEmail,
      eventNote: ctx.rawPrompt,
    });

    if (!res.ok || !res.order) {
      await writeLog('failed', res.error || 'Failed to save order');
      return {
        badge: 'FAILED',
        title: 'Order Not Saved',
        subtitle: res.error || 'Could not save table order.',
        itemsSummary: [],
        blocked: true,
      };
    }

    // Print strictly AFTER successful save
    let printOutcome: PrintOutcome | undefined;
    if (plan.action.printMode && plan.action.printMode !== 'none') {
      printOutcome = await storage.printOrder(res.order, plan.action.printMode);
    }

    const receipt: ExecutedActionReceipt = {
      badge: `TABLE ${tb.number} ORDER`,
      title: `Order #${res.order.orderNumber} Created`,
      subtitle: `Table ${tb.number} · ${guestCount} Guests`,
      itemsSummary: res.order.items.map((i) => `${i.quantity}x ${i.name} (Rs ${i.lineTotalPkr})`),
      totalPkr: res.order.totalPkr,
      order: res.order,
      printOutcome,
      idempotencyKey: plan.idempotencyKey,
      undo: {
        kind: 'cancel_new_order',
        label: `Cancel #${res.order.orderNumber} & Free Table ${tb.number}`,
        tableId: tb.id,
        tableNumber: tb.number,
        orderId: res.order.id,
      },
    };
    guard?.mark(plan.idempotencyKey, receipt);
    await writeLog('executed', `${receipt.title} (${receipt.subtitle})`, res.order);
    return receipt;
  }

  // 2. ADD ITEMS TO OCCUPIED TABLE
  if (plan.action.type === 'add_items_to_table' && plan.resolvedTable && plan.resolvedOrder) {
    const tb = plan.resolvedTable;
    const res = await storage.addItemsToTableTx({
      tableId: tb.id,
      orderId: plan.resolvedOrder.id,
      addedLines: plan.matchedLines,
      guestCount: plan.action.guestCount,
      actorEmail: ctx.actorEmail,
      taxPercent,
    });
    if (!res.ok || !res.order) {
      await writeLog('failed', res.error || 'Failed to add items');
      return {
        badge: 'FAILED',
        title: 'Could Not Add Items',
        subtitle: res.error || 'Failed to add items to active order.',
        itemsSummary: [],
        blocked: true,
      };
    }
    let printOutcome: PrintOutcome | undefined;
    if (plan.action.printMode && plan.action.printMode !== 'none') {
      printOutcome = await storage.printOrder(res.order, 'kitchen_addon');
    }
    const receipt: ExecutedActionReceipt = {
      badge: `TABLE ${tb.number} UPDATED`,
      title: `Added Items to #${res.order.orderNumber}`,
      subtitle: `Table ${tb.number} · Updated Total Rs ${res.order.totalPkr}`,
      itemsSummary: plan.matchedLines.map((i) => `+${i.quantity}x ${i.name}`),
      totalPkr: res.order.totalPkr,
      order: res.order,
      printOutcome,
      idempotencyKey: plan.idempotencyKey,
      undo: {
        kind: 'revert_added_items',
        label: `Revert added items on #${res.order.orderNumber}`,
        orderId: res.order.id,
        addedLineIds: plan.matchedLines.map((l) => l.lineId),
      },
    };
    guard?.mark(plan.idempotencyKey, receipt);
    await writeLog('executed', receipt.title, res.order);
    return receipt;
  }

  // 3. FREE TABLE ONLY
  if (plan.action.type === 'free_table_only' && plan.resolvedTable) {
    const tb = plan.resolvedTable;
    const res = await storage.freeTableOnlyTx({ tableId: tb.id });
    if (!res.ok) {
      await writeLog('blocked', res.error || 'Cannot free table');
      return {
        badge: 'BLOCKED',
        title: `Table ${tb.number} Not Freed`,
        subtitle: res.error || 'Unpaid active order exists.',
        itemsSummary: [],
        blocked: true,
      };
    }
    await writeLog('executed', `Table ${tb.number} freed`);
    return {
      badge: `TABLE ${tb.number} FREE`,
      title: `Table ${tb.number} Freed`,
      subtitle: 'Table is now available for new guests.',
      itemsSummary: [],
    };
  }

  // 4. SETTLE & FREE TABLE
  if (plan.action.type === 'settle_free_table' && plan.resolvedTable) {
    const tb = plan.resolvedTable;
    const method = plan.action.paymentMethod || 'Cash';
    const res = await storage.settleAndFreeTableTx({
      tableId: tb.id,
      orderId: plan.resolvedOrder?.id,
      paymentMethod: method,
      actorEmail: ctx.actorEmail,
    });
    if (!res.ok) {
      await writeLog('failed', res.error || 'Settlement failed');
      return { badge: 'FAILED', title: 'Settlement Failed', subtitle: res.error || '', itemsSummary: [], blocked: true };
    }
    await writeLog('executed', `Table ${tb.number} settled via ${method}`, res.settledOrder);
    return {
      badge: `TABLE ${tb.number} SETTLED`,
      title: `Table ${tb.number} Settled & Freed`,
      subtitle: `Paid via ${method}`,
      itemsSummary: [],
      totalPkr: res.settledOrder?.totalPkr,
      order: res.settledOrder,
    };
  }

  // 5. OCCUPY TABLE
  if (plan.action.type === 'occupy_table' && plan.resolvedTable) {
    const tb = plan.resolvedTable;
    const guestCount = plan.action.guestCount || 2;
    const res = await storage.occupyTableTx({ tableId: tb.id, guestCount });
    if (!res.ok) {
      return { badge: 'FAILED', title: 'Occupy Failed', subtitle: res.error || '', itemsSummary: [], blocked: true };
    }
    await writeLog('executed', `Table ${tb.number} occupied (${guestCount} guests)`);
    return {
      badge: `TABLE ${tb.number} OCCUPIED`,
      title: `Table ${tb.number} Occupied`,
      subtitle: `${guestCount} Guests seated`,
      itemsSummary: [],
      undo: {
        kind: 'unoccupy_empty_table',
        label: `Revert Table ${tb.number} to Free`,
        tableId: tb.id,
        tableNumber: tb.number,
      },
    };
  }

  // 6. GET TABLE STATUS
  if (plan.action.type === 'get_table_status' && plan.resolvedTable) {
    const tb = plan.resolvedTable;
    const ord = plan.resolvedOrder;
    const guests = ord?.guestCount ?? tb.guestCount ?? 0;
    const statusText = resolveActiveOrderForTable(tb, ctx.orders) ? 'Occupied' : 'Free';
    return {
      badge: `TABLE ${tb.number} STATUS`,
      title: `Table ${tb.number} (${statusText})`,
      subtitle: ord
        ? `${guests} Guests · Last Order #${ord.orderNumber} (${ord.status})`
        : `${guests} Guests · No recent orders`,
      itemsSummary: ord ? ord.items.map((i) => `${i.quantity}x ${i.name}`) : [],
      totalPkr: ord?.totalPkr,
      order: ord,
    };
  }

  // 7. CHECK MENU PRICE
  if (plan.action.type === 'check_menu_price') {
    const q = normalizeText(plan.action.menuItemName || plan.action.items?.[0]?.name || '');
    const matched = ctx.menuItems.filter((m) => normalizeText(m.name).includes(q));
    return {
      badge: 'MENU PRICE',
      title: matched[0] ? `${matched[0].name} — Rs ${matched[0].pricePkr}` : 'Menu Price Lookup',
      subtitle: matched.length > 0 ? `${matched.length} item(s) found` : 'No matching item found',
      itemsSummary: matched.slice(0, 5).map((m) => `${m.name}: Rs ${m.pricePkr}`),
      totalPkr: matched[0]?.pricePkr,
    };
  }

  // 8. ASSIGN RIDER
  if (plan.action.type === 'assign_rider' && plan.resolvedOrder && plan.resolvedRider) {
    const res = await storage.assignRiderAndNotify({
      order: plan.resolvedOrder,
      rider: plan.resolvedRider,
    });
    if (!res.ok) {
      await writeLog('failed', res.error || 'Rider assignment failed', plan.resolvedOrder);
      return {
        badge: 'FAILED',
        title: 'Rider Assignment Failed',
        subtitle: res.error || 'Could not assign rider.',
        itemsSummary: [],
        blocked: true,
      };
    }
    await writeLog(
      'executed',
      `Assigned ${plan.resolvedRider.name} to #${plan.resolvedOrder.orderNumber}`,
      plan.resolvedOrder,
    );
    return {
      badge: 'RIDER ASSIGNED',
      title: `Assigned ${plan.resolvedRider.name}`,
      subtitle: `Order #${plan.resolvedOrder.orderNumber} dispatched`,
      itemsSummary: [`Rider: ${plan.resolvedRider.name} (${plan.resolvedRider.phone})`],
      order: plan.resolvedOrder,
    };
  }

  // 9. GET RIDER STATUS
  if (plan.action.type === 'get_rider_status') {
    const statuses = classifyRiderLiveStatuses(ctx.riders, ctx.orders);
    const filtered = plan.action.riderName
      ? statuses.filter((s) =>
          normalizeText(s.rider.name).includes(normalizeText(plan.action.riderName || '')),
        )
      : statuses;
    return {
      badge: 'RIDER STATUS',
      title: 'Live Riders Status',
      subtitle: `${statuses.filter((s) => s.state === 'free').length} Free / ${statuses.length} Total`,
      itemsSummary: filtered.map(
        (s) =>
          `${s.rider.name}: ${s.stateLabel}${s.activeOrder ? ` (#${s.activeOrder.orderNumber})` : ''}`,
      ),
    };
  }

  // 10. UPDATE ORDER STATUS
  if (plan.action.type === 'update_order_status' && plan.resolvedOrder && plan.action.targetStatus) {
    if (!storage.updateOrderStatusTx) {
      return { badge: 'FAILED', title: 'Unavailable', subtitle: 'Status handler missing.', itemsSummary: [], blocked: true };
    }
    const res = await storage.updateOrderStatusTx({
      orderId: plan.resolvedOrder.id,
      targetStatus: plan.action.targetStatus,
      actorEmail: ctx.actorEmail,
    });
    if (!res.ok || !res.order) {
      return { badge: 'FAILED', title: 'Status Update Failed', subtitle: res.error || '', itemsSummary: [], blocked: true };
    }
    let printOutcome: PrintOutcome | undefined;
    if (plan.action.printMode && plan.action.printMode !== 'none') {
      printOutcome = await storage.printOrder(res.order, plan.action.printMode);
    }
    await writeLog('executed', `Order #${res.order.orderNumber} -> ${plan.action.targetStatus}`, res.order);
    return {
      badge: `ORDER ${String(plan.action.targetStatus).toUpperCase()}`,
      title: `Order #${res.order.orderNumber} Updated`,
      subtitle: `Status changed to ${plan.action.targetStatus}`,
      itemsSummary: [],
      order: res.order,
      printOutcome,
    };
  }

  // 11. VERIFY PAYMENT
  if (plan.action.type === 'verify_payment') {
    if (plan.action.paymentAction === 'list_pending') {
      const pending = ctx.orders.filter(
        (o) =>
          o.status !== 'cancelled' &&
          (o.paymentVerificationStatus === 'pending_verification' ||
            (/easy|jazz|bank/i.test(o.paymentMethod || '') && o.paymentStatus !== 'paid')),
      );
      return {
        badge: 'PENDING PAYMENTS',
        title: `${pending.length} Pending Digital Payment(s)`,
        subtitle: 'EasyPaisa / JazzCash / Bank transfers awaiting verification',
        itemsSummary: pending.map((o) => `#${o.orderNumber} · ${o.paymentMethod} · Rs ${o.totalPkr}`),
      };
    }
    if (plan.resolvedOrder && storage.verifyOrderPaymentTx) {
      const res = await storage.verifyOrderPaymentTx({
        orderId: plan.resolvedOrder.id,
        paymentMethod: plan.action.paymentMethod,
        tid: plan.action.tid,
        actorEmail: ctx.actorEmail,
      });
      if (!res.ok || !res.order) {
        return { badge: 'FAILED', title: 'Verification Failed', subtitle: res.error || '', itemsSummary: [], blocked: true };
      }
      await writeLog('executed', `Verified payment for #${res.order.orderNumber}`, res.order);
      return {
        badge: 'PAYMENT VERIFIED',
        title: `Order #${res.order.orderNumber} Paid`,
        subtitle: `Verified${plan.action.tid ? ` · TID ${plan.action.tid}` : ''}`,
        itemsSummary: [],
        totalPkr: res.order.totalPkr,
        order: res.order,
      };
    }
  }

  // 12. GENERATE PDF REPORT
  if (plan.action.type === 'generate_pdf_report') {
    const period: 'daily' | 'weekly' | 'monthly' =
      plan.action.dateRange === 'month'
        ? 'monthly'
        : plan.action.dateRange === 'week'
          ? 'weekly'
          : 'daily';
    await writeLog('executed', `Generated ${period} PDF report`);
    return {
      badge: 'PDF REPORT',
      title: `${period.toUpperCase()} PDF Report Ready`,
      subtitle: 'Downloading operations & 4-department PDF report.',
      itemsSummary: [],
      pdfExportRequest: { period },
    };
  }

  // 13. SUPER ADMIN ACTIONS
  if (plan.action.type === 'grant_staff_access' && storage.grantStaffAccessTx) {
    const email = normalizeEmailLower(plan.action.targetEmail || '');
    const roles = plan.action.staffRoles?.length ? plan.action.staffRoles : (['counter'] as StaffRoleOption[]);
    const res = await storage.grantStaffAccessTx({
      email,
      name: plan.action.targetName || email.split('@')[0] || 'Staff',
      roles,
      actorEmail: ctx.actorEmail,
    });
    if (!res.ok) return { badge: 'FAILED', title: 'Grant Failed', subtitle: res.error || '', itemsSummary: [], blocked: true };
    await writeLog('executed', res.message || `Granted access to ${email}`);
    return { badge: 'ACCESS GRANTED', title: 'Staff Access Granted', subtitle: res.message || '', itemsSummary: [] };
  }

  if (plan.action.type === 'delete_staff_access' && storage.deleteStaffAccessTx) {
    const email = normalizeEmailLower(plan.action.targetEmail || '');
    const res = await storage.deleteStaffAccessTx({ email });
    if (!res.ok) return { badge: 'FAILED', title: 'Delete Failed', subtitle: res.error || '', itemsSummary: [], blocked: true };
    await writeLog('executed', res.message || `Removed ${email}`);
    return { badge: 'STAFF REMOVED', title: 'Staff Access Removed', subtitle: res.message || '', itemsSummary: [] };
  }

  if (plan.action.type === 'delete_order_record' && plan.resolvedOrder && storage.deleteOrderTx) {
    const res = await storage.deleteOrderTx({ order: plan.resolvedOrder, reason: plan.action.reason });
    if (!res.ok) return { badge: 'FAILED', title: 'Delete Failed', subtitle: res.error || '', itemsSummary: [], blocked: true };
    await writeLog('executed', res.message || `Deleted #${plan.resolvedOrder.orderNumber}`, plan.resolvedOrder);
    return { badge: 'ORDER DELETED', title: 'Order Deleted', subtitle: res.message || '', itemsSummary: [] };
  }

  if (plan.action.type === 'delete_expense_record' && plan.resolvedExpense && storage.deleteExpenseTx) {
    const res = await storage.deleteExpenseTx({
      expenseId: plan.resolvedExpense.id,
      title: plan.resolvedExpense.title,
    });
    if (!res.ok) return { badge: 'FAILED', title: 'Delete Failed', subtitle: res.error || '', itemsSummary: [], blocked: true };
    await writeLog('executed', res.message || `Deleted ${plan.resolvedExpense.title}`);
    return { badge: 'EXPENSE DELETED', title: 'Expense Deleted', subtitle: res.message || '', itemsSummary: [] };
  }

  if (plan.action.type === 'delete_rider_record' && plan.resolvedRider && storage.deleteRiderTx) {
    const res = await storage.deleteRiderTx({
      riderId: plan.resolvedRider.id,
      riderName: plan.resolvedRider.name,
      reason: plan.action.reason,
    });
    if (!res.ok) return { badge: 'FAILED', title: 'Delete Failed', subtitle: res.error || '', itemsSummary: [], blocked: true };
    await writeLog('executed', res.message || `Deleted rider ${plan.resolvedRider.name}`);
    return { badge: 'RIDER DELETED', title: 'Rider Deleted', subtitle: res.message || '', itemsSummary: [] };
  }

  if (plan.action.type === 'delete_customer_record' && plan.resolvedCustomer && storage.deleteCustomerTx) {
    const res = await storage.deleteCustomerTx({
      customerId: plan.resolvedCustomer.id,
      customerName: plan.resolvedCustomer.name,
      reason: plan.action.reason,
    });
    if (!res.ok) return { badge: 'FAILED', title: 'Delete Failed', subtitle: res.error || '', itemsSummary: [], blocked: true };
    await writeLog('executed', res.message || `Deleted customer ${plan.resolvedCustomer.name}`);
    return { badge: 'CUSTOMER DELETED', title: 'Customer Deleted', subtitle: res.message || '', itemsSummary: [] };
  }

  if (plan.action.type === 'reset_records' && storage.resetRecordsTx) {
    const scope = plan.action.resetScope || 'expenses';
    const res = await storage.resetRecordsTx({ scope, actorEmail: ctx.actorEmail });
    if (!res.ok) return { badge: 'FAILED', title: 'Reset Failed', subtitle: res.error || '', itemsSummary: [], blocked: true };
    await writeLog('executed', res.message || `Cleared ${scope}`);
    return { badge: 'RECORDS CLEARED', title: 'Records Cleared', subtitle: res.message || '', itemsSummary: [] };
  }

  if (plan.action.type === 'add_expense' && storage.addExpenseTx) {
    const res = await storage.addExpenseTx({
      title: plan.action.expenseTitle || 'General Expense',
      amountPkr: plan.action.amountPkr || 0,
      category: plan.action.expenseCategory || 'General',
      actorEmail: ctx.actorEmail,
    });
    if (!res.ok) return { badge: 'FAILED', title: 'Expense Failed', subtitle: res.error || '', itemsSummary: [], blocked: true };
    await writeLog('executed', res.message || 'Expense saved');
    return {
      badge: 'EXPENSE SAVED',
      title: 'Expense Saved',
      subtitle: res.message || '',
      itemsSummary: [],
      totalPkr: plan.action.amountPkr,
    };
  }

  if (plan.action.type === 'update_menu_item' && plan.resolvedMenuItem && storage.updateMenuItemTx) {
    const res = await storage.updateMenuItemTx({
      menuItemId: plan.resolvedMenuItem.id,
      name: plan.resolvedMenuItem.name,
      pricePkr: plan.action.amountPkr,
      available: plan.action.available,
    });
    if (!res.ok) return { badge: 'FAILED', title: 'Menu Update Failed', subtitle: res.error || '', itemsSummary: [], blocked: true };
    await writeLog('executed', res.message || `Updated ${plan.resolvedMenuItem.name}`);
    return { badge: 'MENU UPDATED', title: 'Menu Item Updated', subtitle: res.message || '', itemsSummary: [] };
  }

  if (plan.action.type === 'set_opening_cash' && storage.setOpeningCashTx) {
    const res = await storage.setOpeningCashTx({
      amountPkr: plan.action.amountPkr || 0,
      actorEmail: ctx.actorEmail,
    });
    if (!res.ok) return { badge: 'FAILED', title: 'Opening Cash Failed', subtitle: res.error || '', itemsSummary: [], blocked: true };
    await writeLog('executed', res.message || 'Opening cash updated');
    return {
      badge: 'OPENING CASH SET',
      title: 'Opening Cash Updated',
      subtitle: res.message || '',
      itemsSummary: [],
      totalPkr: plan.action.amountPkr,
    };
  }

  return {
    badge: 'DONE',
    title: 'Action Processed',
    subtitle: 'Completed.',
    itemsSummary: [],
  };
}
