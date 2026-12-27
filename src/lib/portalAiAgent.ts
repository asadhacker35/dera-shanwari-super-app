import type {
  DiningTable,
  InventoryItem,
  MenuItem,
  OrderRecord,
  RiderAssignment,
  RiderRecord,
} from '../types';
import { getKarachiDateKey, toSafeDate } from './format';

export type AgentPortalRole = 'customer' | 'counter' | 'admin' | 'rider' | 'waiter';

export type AgentActionType =
  | 'navigate'
  | 'search_menu'
  | 'add_to_cart'
  | 'remove_from_cart'
  | 'clear_cart'
  | 'set_order_details'
  | 'place_order'
  | 'add_items_to_active_order'
  | 'kitchen_print'
  | 'update_order_status'
  | 'mark_table_served'
  | 'verify_payment'
  | 'update_menu_item'
  | 'upsert_inventory_item'
  | 'save_recipe_rule'
  | 'save_training_note'
  | 'edit_portal_ui'
  | 'toggle_rider_online'
  | 'toggle_rider_gps'
  | 'update_delivery_status';

export interface AgentActionPayload {
  type: AgentActionType;
  target?: string;
  query?: string;
  itemName?: string;
  variantName?: string;
  variantLabel?: string;
  quantity?: number;
  orderType?: 'dine_in' | 'takeaway' | 'delivery';
  customerName?: string;
  customerPhone?: string;
  deliveryAddress?: string;
  tableNumber?: string;
  guestCount?: number;
  slipType?: 'kitchen' | 'bill';
  orderRef?: string;
  status?: string;
  paymentMethod?: string;
  transactionId?: string;
  pricePkr?: number;
  available?: boolean;
  stockName?: string;
  stockQuantity?: number;
  stockUnit?: string;
  minThreshold?: number;
  recipeDishName?: string;
  ingredients?: Array<{ name: string; quantity: number; unit: string }>;
  note?: string;
  enabled?: boolean;
  // Live UI Studio / Portal Editor fields (admin-only)
  targetPortal?: AgentPortalRole;
  uiOperation?:
    | 'rename_button'
    | 'add_button'
    | 'update_button'
    | 'delete_button'
    | 'move_button_up'
    | 'move_button_down'
    | 'set_banner'
    | 'reset_portal';
  buttonKey?: string;
  buttonLabel?: string;
  buttonAction?: string;
  bannerText?: string;
}

export interface AgentActionResult {
  type: AgentActionType;
  ok: boolean;
  summary: string;
}

export interface TrainedRecipeIngredient {
  name: string;
  quantity: number;
  unit: string;
}

export interface TrainedRecipeRule {
  id: string;
  dishName: string;
  ingredients: TrainedRecipeIngredient[];
  updatedAt: string;
}

export interface TrainedNote {
  id: string;
  text: string;
  createdAt: string;
}

export interface AiTrainingMemory {
  recipes: TrainedRecipeRule[];
  notes: TrainedNote[];
  updatedAt?: string;
}

export const AI_TRAINING_STORAGE_KEY = 'dera_ai_training_memory_v1';

export const ALLOWED_ACTIONS_BY_PORTAL: Record<AgentPortalRole, readonly AgentActionType[]> = {
  customer: [
    'navigate',
    'search_menu',
    'add_to_cart',
    'remove_from_cart',
    'clear_cart',
    'set_order_details',
    'place_order',
    'add_items_to_active_order',
  ],
  counter: [
    'navigate',
    'search_menu',
    'add_to_cart',
    'remove_from_cart',
    'clear_cart',
    'set_order_details',
    'place_order',
    'kitchen_print',
    'update_order_status',
    'mark_table_served',
    'verify_payment',
  ],
  waiter: [
    'navigate',
    'search_menu',
    'add_to_cart',
    'remove_from_cart',
    'clear_cart',
    'set_order_details',
    'place_order',
    'kitchen_print',
    'mark_table_served',
  ],
  admin: [
    'navigate',
    'update_order_status',
    'mark_table_served',
    'verify_payment',
    'update_menu_item',
    'upsert_inventory_item',
    'save_recipe_rule',
    'save_training_note',
    'edit_portal_ui',
    'kitchen_print',
  ],
  rider: [
    'navigate',
    'toggle_rider_online',
    'toggle_rider_gps',
    'update_delivery_status',
  ],
};

export function filterAllowedAgentActions(
  portal: AgentPortalRole,
  rawActions: unknown,
): AgentActionPayload[] {
  if (!Array.isArray(rawActions)) return [];
  const allowSet = new Set<string>(ALLOWED_ACTIONS_BY_PORTAL[portal] || []);
  const out: AgentActionPayload[] = [];
  for (const raw of rawActions.slice(0, 12)) {
    if (!raw || typeof raw !== 'object') continue;
    const obj = raw as Record<string, unknown>;
    const type = String(obj.type || '').trim() as AgentActionType;
    if (!allowSet.has(type)) continue;
    // Strip financial keys for rider unconditionally
    if (portal === 'rider') {
      out.push({
        type,
        target: typeof obj.target === 'string' ? obj.target.slice(0, 80) : undefined,
        orderRef: typeof obj.orderRef === 'string' ? obj.orderRef.slice(0, 80) : undefined,
        status: typeof obj.status === 'string' ? obj.status.slice(0, 40) : undefined,
        enabled: typeof obj.enabled === 'boolean' ? obj.enabled : undefined,
      });
      continue;
    }
    const rawTargetPortal = typeof obj.targetPortal === 'string' ? obj.targetPortal.toLowerCase().trim() : '';
    const targetPortal: AgentPortalRole | undefined =
      rawTargetPortal === 'customer' ||
      rawTargetPortal === 'counter' ||
      rawTargetPortal === 'admin' ||
      rawTargetPortal === 'waiter' ||
      rawTargetPortal === 'rider'
        ? rawTargetPortal
        : undefined;
    const rawUiOp = typeof obj.uiOperation === 'string' ? obj.uiOperation.trim() : '';
    const uiOperation =
      rawUiOp === 'rename_button' ||
      rawUiOp === 'add_button' ||
      rawUiOp === 'update_button' ||
      rawUiOp === 'delete_button' ||
      rawUiOp === 'move_button_up' ||
      rawUiOp === 'move_button_down' ||
      rawUiOp === 'set_banner' ||
      rawUiOp === 'reset_portal'
        ? rawUiOp
        : undefined;

    out.push({
      type,
      target: typeof obj.target === 'string' ? obj.target.slice(0, 80) : undefined,
      query: typeof obj.query === 'string' ? obj.query.slice(0, 120) : undefined,
      itemName: typeof obj.itemName === 'string' ? obj.itemName.slice(0, 120) : undefined,
      variantName: typeof obj.variantName === 'string' ? obj.variantName.slice(0, 60) : undefined,
      variantLabel: typeof obj.variantLabel === 'string' ? obj.variantLabel.slice(0, 60) : undefined,
      quantity:
        typeof obj.quantity === 'number' && Number.isFinite(obj.quantity)
          ? Math.max(1, Math.min(99, Math.round(obj.quantity)))
          : undefined,
      orderType:
        obj.orderType === 'dine_in' || obj.orderType === 'takeaway' || obj.orderType === 'delivery'
          ? obj.orderType
          : undefined,
      customerName: typeof obj.customerName === 'string' ? obj.customerName.slice(0, 100) : undefined,
      customerPhone: typeof obj.customerPhone === 'string' ? obj.customerPhone.slice(0, 32) : undefined,
      deliveryAddress:
        typeof obj.deliveryAddress === 'string' ? obj.deliveryAddress.slice(0, 200) : undefined,
      tableNumber:
        typeof obj.tableNumber === 'string' || typeof obj.tableNumber === 'number'
          ? String(obj.tableNumber).slice(0, 20)
          : undefined,
      guestCount:
        typeof obj.guestCount === 'number' && Number.isFinite(obj.guestCount)
          ? Math.max(1, Math.min(50, Math.round(obj.guestCount)))
          : undefined,
      slipType: obj.slipType === 'bill' ? 'bill' : obj.slipType === 'kitchen' ? 'kitchen' : undefined,
      orderRef: typeof obj.orderRef === 'string' ? obj.orderRef.slice(0, 80) : undefined,
      status: typeof obj.status === 'string' ? obj.status.slice(0, 40) : undefined,
      paymentMethod:
        typeof obj.paymentMethod === 'string' ? obj.paymentMethod.slice(0, 40) : undefined,
      transactionId:
        typeof obj.transactionId === 'string' ? obj.transactionId.slice(0, 64) : undefined,
      pricePkr:
        typeof obj.pricePkr === 'number' && Number.isFinite(obj.pricePkr) && obj.pricePkr >= 0
          ? Math.round(obj.pricePkr)
          : undefined,
      available: typeof obj.available === 'boolean' ? obj.available : undefined,
      stockName: typeof obj.stockName === 'string' ? obj.stockName.slice(0, 80) : undefined,
      stockQuantity:
        typeof obj.stockQuantity === 'number' && Number.isFinite(obj.stockQuantity)
          ? Number(obj.stockQuantity)
          : undefined,
      stockUnit: typeof obj.stockUnit === 'string' ? obj.stockUnit.slice(0, 24) : undefined,
      minThreshold:
        typeof obj.minThreshold === 'number' && Number.isFinite(obj.minThreshold)
          ? Math.max(0, Number(obj.minThreshold))
          : undefined,
      recipeDishName:
        typeof obj.recipeDishName === 'string' ? obj.recipeDishName.slice(0, 100) : undefined,
      ingredients: Array.isArray(obj.ingredients)
        ? obj.ingredients
            .slice(0, 15)
            .map((ing) => {
              const r = (ing || {}) as Record<string, unknown>;
              return {
                name: String(r.name || '').trim().slice(0, 60),
                quantity: Number(r.quantity) || 0,
                unit: String(r.unit || 'g').trim().slice(0, 20),
              };
            })
            .filter((i) => i.name && i.quantity > 0)
        : undefined,
      note: typeof obj.note === 'string' ? obj.note.slice(0, 300) : undefined,
      enabled: typeof obj.enabled === 'boolean' ? obj.enabled : undefined,
      targetPortal,
      uiOperation,
      buttonKey: typeof obj.buttonKey === 'string' ? obj.buttonKey.slice(0, 64) : undefined,
      buttonLabel: typeof obj.buttonLabel === 'string' ? obj.buttonLabel.slice(0, 60) : undefined,
      buttonAction: typeof obj.buttonAction === 'string' ? obj.buttonAction.slice(0, 120) : undefined,
      bannerText: typeof obj.bannerText === 'string' ? obj.bannerText.slice(0, 220) : undefined,
    });
  }
  return out;
}

// Common Urdu/Roman-Urdu phonetic aliases to English menu terms (NO /g flag so .test() is stateless)
const URDU_MENU_SYNONYMS: Array<[RegExp, string]> = [
  [/زنگر|zinger/i, 'zinger'],
  [/برگر|burger/i, 'burger'],
  [/پیزا|پزا|pizza/i, 'pizza'],
  [/کڑاہی|کڑائی|karahi|karai/i, 'karahi'],
  [/چکن|مرغی|chicken/i, 'chicken'],
  [/مٹن|بکرا|mutton/i, 'mutton'],
  [/بیف|beef/i, 'beef'],
  [/نان|naan/i, 'naan'],
  [/روٹی|roti/i, 'roti'],
  [/بریانی|biryani/i, 'biryani'],
  [/پلاؤ|pulao/i, 'pulao'],
  [/تکہ|ٹکہ|tikka/i, 'tikka'],
  [/کباب|kabab|kebab/i, 'kabab'],
  [/ملائی بوٹی|malai boti/i, 'malai boti'],
  [/شوارما|شوارمہ|shawarma/i, 'shawarma'],
  [/رول|پراٹھا رول|roll/i, 'roll'],
  [/فرائز|چپس|fries/i, 'fries'],
  [/ونگز|wings/i, 'wings'],
  [/پاستا|pasta/i, 'pasta'],
  [/چائے|chai|tea/i, 'chai'],
  [/بوتل|کولڈ ڈرنک|ڈرنک|پانی|drink|water|cola|pepsi|sprite/i, 'drink'],
  [/رائتہ|raita/i, 'raita'],
  [/سلاد|salad/i, 'salad'],
  [/ہانڈی|handi/i, 'handi'],
  [/ڈیل|deal/i, 'deal'],
  [/کھیر|kheer/i, 'kheer'],
  [/حلوہ|halwa/i, 'halwa'],
];

export function normalizeFoodQuery(raw: string): string {
  let s = String(raw || '').trim().toLowerCase();
  for (const [pattern, replacement] of URDU_MENU_SYNONYMS) {
    if (pattern.test(s)) {
      s = `${s} ${replacement}`;
    }
  }
  return s.replace(/[^\p{L}\p{N}\s]+/gu, ' ').replace(/\s+/g, ' ').trim();
}

export function findBestMenuItemMatch(query: string, menuItems: MenuItem[]): MenuItem | null {
  const norm = normalizeFoodQuery(query);
  if (!norm) return null;
  const tokens = norm.split(' ').filter((w) => w.length >= 2);
  if (tokens.length === 0) return null;

  let best: { item: MenuItem; score: number } | null = null;
  for (const item of menuItems) {
    const nameLower = `${item.name} ${item.urduName || ''}`.toLowerCase();
    const normName = normalizeFoodQuery(nameLower);
    if (normName === norm || item.name.toLowerCase() === query.trim().toLowerCase()) {
      return item;
    }
    let score = 0;
    if (item.name.toLowerCase().includes(query.trim().toLowerCase())) {
      score += 12;
    }
    for (const tok of tokens) {
      if (normName.includes(tok)) {
        score += tok.length >= 4 ? 4 : 2;
      }
    }
    if (score > 0) {
      const tieBreaker = Math.max(0, 1 - item.name.length / 200);
      const total = score + tieBreaker;
      if (!best || total > best.score) {
        best = { item, score: total };
      }
    }
  }
  return best && best.score >= 3 ? best.item : null;
}

export function findBestTableMatch(
  tableQuery: string | undefined,
  tables: DiningTable[],
): DiningTable | null {
  if (!tableQuery || !tables.length) return null;
  const clean = String(tableQuery).trim().toLowerCase();
  const digits = clean.replace(/\D+/g, '');
  for (const t of tables) {
    const numStr = String(t.number || '').toLowerCase();
    const labelStr = String(t.label || '').toLowerCase();
    if (
      numStr === clean ||
      (digits && numStr === digits) ||
      labelStr === clean ||
      labelStr === `table ${digits}` ||
      `t${numStr}` === clean
    ) {
      return t;
    }
  }
  if (digits) {
    const byDigits = tables.find((t) => String(t.number).replace(/\D+/g, '') === digits);
    if (byDigits) return byDigits;
  }
  return null;
}

export function findBestOrderMatch(
  orderRef: string | undefined,
  orders: OrderRecord[],
): OrderRecord | null {
  const activeOrRecent = orders.filter((o) => !o.deletedAt);
  if (activeOrRecent.length === 0) return null;
  const clean = String(orderRef || '').trim().toLowerCase();

  if (!clean || /^(latest|last|current|recent|newest|آخری|نیا)$/i.test(clean)) {
    const nonDone = activeOrRecent.find(
      (o) => !['completed', 'delivered', 'cancelled'].includes(o.status),
    );
    return nonDone || activeOrRecent[0] || null;
  }

  const digitsOnly = clean.replace(/\D+/g, '');

  const exact = activeOrRecent.find((o) => {
    const ordNum = String(o.orderNumber || '').toLowerCase();
    return (
      ordNum === clean ||
      ordNum.endsWith(clean) ||
      (digitsOnly.length >= 3 && ordNum.replace(/\D+/g, '').endsWith(digitsOnly)) ||
      o.id.toLowerCase() === clean
    );
  });
  if (exact) return exact;

  if (clean.includes('table') || clean.includes('ٹیبل') || /^t\d+$/i.test(clean) || (digitsOnly && digitsOnly.length <= 2)) {
    const tableOrder = activeOrRecent.find((o) => {
      if (['completed', 'delivered', 'cancelled'].includes(o.status)) return false;
      const tbl = String(o.tableLabel || o.tableId || '').toLowerCase();
      return (digitsOnly && tbl.replace(/\D+/g, '') === digitsOnly) || tbl.includes(clean);
    });
    if (tableOrder) return tableOrder;
  }

  const byCustomer = activeOrRecent.find(
    (o) =>
      (o.customerName || '').toLowerCase().includes(clean) ||
      (digitsOnly.length >= 4 && (o.customerPhone || '').replace(/\D+/g, '').includes(digitsOnly)),
  );
  return byCustomer || null;
}

export function loadAiTrainingMemory(): AiTrainingMemory {
  if (typeof window === 'undefined') return { recipes: [], notes: [] };
  try {
    const raw = window.localStorage.getItem(AI_TRAINING_STORAGE_KEY);
    if (!raw) return { recipes: [], notes: [] };
    const parsed = JSON.parse(raw) as Partial<AiTrainingMemory>;
    return {
      recipes: Array.isArray(parsed.recipes) ? parsed.recipes : [],
      notes: Array.isArray(parsed.notes) ? parsed.notes : [],
      updatedAt: parsed.updatedAt,
    };
  } catch {
    return { recipes: [], notes: [] };
  }
}

export function saveAiTrainingMemory(memory: AiTrainingMemory): AiTrainingMemory {
  const normalized: AiTrainingMemory = {
    recipes: memory.recipes.slice(0, 100),
    notes: memory.notes.slice(0, 100),
    updatedAt: new Date().toISOString(),
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(AI_TRAINING_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // ignore quota errors
    }
  }
  return normalized;
}

export function upsertRecipeInMemory(
  memory: AiTrainingMemory,
  dishName: string,
  ingredients: TrainedRecipeIngredient[],
): AiTrainingMemory {
  const cleanDish = dishName.trim();
  const key = cleanDish.toLowerCase();
  const existingIdx = memory.recipes.findIndex((r) => r.dishName.trim().toLowerCase() === key);
  const nextRule: TrainedRecipeRule = {
    id: existingIdx >= 0 ? memory.recipes[existingIdx].id : `rec_${Date.now()}`,
    dishName: cleanDish,
    ingredients,
    updatedAt: new Date().toISOString(),
  };
  const nextRecipes =
    existingIdx >= 0
      ? memory.recipes.map((r, i) => (i === existingIdx ? nextRule : r))
      : [nextRule, ...memory.recipes];
  return saveAiTrainingMemory({ ...memory, recipes: nextRecipes });
}

export function addNoteToMemory(memory: AiTrainingMemory, text: string): AiTrainingMemory {
  const clean = text.trim();
  if (!clean) return memory;
  const deduped = memory.notes.filter((n) => n.text.trim().toLowerCase() !== clean.toLowerCase());
  const nextNotes: TrainedNote[] = [
    { id: `note_${Date.now()}`, text: clean, createdAt: new Date().toISOString() },
    ...deduped,
  ];
  return saveAiTrainingMemory({ ...memory, notes: nextNotes });
}

export interface OrderSpeedSummary {
  orderNumber: string;
  customerOrTable: string;
  status: string;
  durationMinutes: number;
}

export interface AdminOrderInsights {
  todayDateKey: string;
  todayTotalOrders: number;
  todayActiveOrders: number;
  todayCompletedOrders: number;
  todayCancelledOrders: number;
  todayRevenuePkr: number;
  prepTargetMinutes: number;
  averageCompletionMinutes: number | null;
  lateOrders: OrderSpeedSummary[];
  fastestOrders: OrderSpeedSummary[];
}

export function computeAdminOrderInsights(
  orders: OrderRecord[],
  prepTargetMinutes = 20,
  nowMs = Date.now(),
): AdminOrderInsights {
  const todayKey = getKarachiDateKey(new Date(nowMs));
  const target = Math.max(5, Number(prepTargetMinutes) || 20);
  const todayOrders = orders.filter((o) => !o.deletedAt && getKarachiDateKey(o.createdAt) === todayKey);

  let todayActiveOrders = 0;
  let todayCompletedOrders = 0;
  let todayCancelledOrders = 0;
  let todayRevenuePkr = 0;

  const lateOrders: OrderSpeedSummary[] = [];
  const completedSpeeds: OrderSpeedSummary[] = [];

  for (const o of todayOrders) {
    const label = o.tableLabel || o.customerName || o.orderType || 'Order';
    const createdMs = toSafeDate(o.createdAt)?.getTime() ?? nowMs;

    if (o.status === 'cancelled') {
      todayCancelledOrders += 1;
      continue;
    }

    todayRevenuePkr += Number(o.totalPkr) || 0;

    if (o.status === 'completed' || o.status === 'delivered') {
      todayCompletedOrders += 1;
      const doneMs = toSafeDate(o.deliveredAt || o.completedAt || o.updatedAt)?.getTime() ?? createdMs;
      const mins = Math.max(1, Math.round((doneMs - createdMs) / 60_000));
      const entry: OrderSpeedSummary = {
        orderNumber: o.orderNumber,
        customerOrTable: label,
        status: o.status,
        durationMinutes: mins,
      };
      completedSpeeds.push(entry);
      if (mins > target) {
        lateOrders.push(entry);
      }
    } else {
      todayActiveOrders += 1;
      const elapsedMins = Math.max(0, Math.round((nowMs - createdMs) / 60_000));
      if (elapsedMins > target) {
        lateOrders.push({
          orderNumber: o.orderNumber,
          customerOrTable: label,
          status: o.status,
          durationMinutes: elapsedMins,
        });
      }
    }
  }

  lateOrders.sort((a, b) => b.durationMinutes - a.durationMinutes);
  completedSpeeds.sort((a, b) => a.durationMinutes - b.durationMinutes);

  const avgMins =
    completedSpeeds.length > 0
      ? Math.round(
          completedSpeeds.reduce((s, x) => s + x.durationMinutes, 0) / completedSpeeds.length,
        )
      : null;

  return {
    todayDateKey: todayKey,
    todayTotalOrders: todayOrders.length,
    todayActiveOrders,
    todayCompletedOrders,
    todayCancelledOrders,
    todayRevenuePkr,
    prepTargetMinutes: target,
    averageCompletionMinutes: avgMins,
    lateOrders: lateOrders.slice(0, 8),
    fastestOrders: completedSpeeds.slice(0, 5),
  };
}

function normalizeUnitToBase(quantity: number, unit: string): { value: number; baseUnit: string } {
  const u = unit.trim().toLowerCase();
  if (u === 'g' || u === 'gm' || u === 'grams' || u === 'gram') {
    return { value: quantity / 1000, baseUnit: 'kg' };
  }
  if (u === 'kg' || u === 'kgs' || u === 'kilo' || u === 'kilogram') {
    return { value: quantity, baseUnit: 'kg' };
  }
  if (u === 'ml' || u === 'milliliter') {
    return { value: quantity / 1000, baseUnit: 'L' };
  }
  if (u === 'l' || u === 'ltr' || u === 'liter' || u === 'litre') {
    return { value: quantity, baseUnit: 'L' };
  }
  return { value: quantity, baseUnit: u || 'pcs' };
}

export interface TrainedStockConsumptionItem {
  ingredient: string;
  usedToday: number;
  unit: string;
  currentStock: number | null;
  estimatedRemaining: number | null;
  lowStock: boolean;
}

export function computeTrainedStockAnalysis(
  orders: OrderRecord[],
  inventoryItems: InventoryItem[],
  recipes: TrainedRecipeRule[],
  nowMs = Date.now(),
): TrainedStockConsumptionItem[] {
  if (recipes.length === 0) return [];
  const todayKey = getKarachiDateKey(new Date(nowMs));
  const todayOrders = orders.filter(
    (o) => !o.deletedAt && o.status !== 'cancelled' && getKarachiDateKey(o.createdAt) === todayKey,
  );

  const usageMap = new Map<string, { displayName: string; totalBase: number; baseUnit: string }>();

  for (const order of todayOrders) {
    for (const line of order.items || []) {
      const lineNorm = normalizeFoodQuery(line.name);
      const matchedRecipe = recipes.find((r) => {
        const recNorm = normalizeFoodQuery(r.dishName);
        if (!recNorm) return false;
        if (lineNorm.includes(recNorm) || recNorm.includes(lineNorm)) return true;
        const recTokens = recNorm.split(' ').filter((t) => t.length >= 3);
        return recTokens.length > 0 && recTokens.every((t) => lineNorm.includes(t));
      });
      if (!matchedRecipe) continue;
      const qty = Math.max(1, Number(line.quantity) || 1);
      for (const ing of matchedRecipe.ingredients) {
        const conv = normalizeUnitToBase(ing.quantity * qty, ing.unit);
        const key = `${ing.name.trim().toLowerCase()}::${conv.baseUnit}`;
        const prev = usageMap.get(key);
        usageMap.set(key, {
          displayName: prev?.displayName || ing.name.trim(),
          totalBase: (prev?.totalBase || 0) + conv.value,
          baseUnit: conv.baseUnit,
        });
      }
    }
  }

  const results: TrainedStockConsumptionItem[] = [];
  for (const entry of usageMap.values()) {
    const inv = inventoryItems.find(
      (i) =>
        i.name.trim().toLowerCase() === entry.displayName.toLowerCase() ||
        i.name.trim().toLowerCase().includes(entry.displayName.toLowerCase()) ||
        entry.displayName.toLowerCase().includes(i.name.trim().toLowerCase()),
    );
    const invBase = inv ? normalizeUnitToBase(Number(inv.currentStock) || 0, inv.unit) : null;
    const sameUnit = invBase && invBase.baseUnit === entry.baseUnit;
    const currentStock = sameUnit ? Number(invBase.value.toFixed(3)) : inv ? Number(inv.currentStock) : null;
    const usedRounded = Number(entry.totalBase.toFixed(3));
    const estRemaining =
      sameUnit && currentStock !== null
        ? Number(Math.max(0, currentStock - usedRounded).toFixed(3))
        : null;
    const thresholdBase =
      inv && sameUnit ? normalizeUnitToBase(Number(inv.minThreshold) || 0, inv.unit).value : null;

    results.push({
      ingredient: entry.displayName,
      usedToday: usedRounded,
      unit: entry.baseUnit,
      currentStock,
      estimatedRemaining: estRemaining,
      lowStock:
        estRemaining !== null && thresholdBase !== null
          ? estRemaining <= thresholdBase
          : Boolean(inv && inv.currentStock <= inv.minThreshold),
    });
  }

  return results;
}

// ============================================================================
// COUNTER ONLINE ORDER AUTOPILOT (STRICTLY ONLINE ORDERS ONLY)
// Local POS / walk-in / counter / waiter / phone orders remain 100% manual.
// ============================================================================

export const ONLINE_AUTOPILOT_STORAGE_KEY = 'dera_counter_ai_autopilot_v1';

export interface OnlineAutopilotConfig {
  enabled: boolean;
  /** Grace window before Counter AI auto-accepts & prints an unreviewed online order (0-5 min, default 3 min). */
  autoAcceptDelayMinutes: number;
  /** Prep duration after which online order auto-marks Ready & assigns free online rider (10-20 min, default 15 min). */
  autoAssignDelayMinutes: number;
}

export const DEFAULT_ONLINE_AUTOPILOT_CONFIG: OnlineAutopilotConfig = {
  enabled: true,
  autoAcceptDelayMinutes: 3,
  autoAssignDelayMinutes: 15,
};

export function loadOnlineAutopilotConfig(): OnlineAutopilotConfig {
  if (typeof window === 'undefined') return { ...DEFAULT_ONLINE_AUTOPILOT_CONFIG };
  try {
    const raw = window.localStorage.getItem(ONLINE_AUTOPILOT_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_ONLINE_AUTOPILOT_CONFIG };
    const parsed = JSON.parse(raw) as Partial<OnlineAutopilotConfig>;
    const acceptMin =
      typeof parsed.autoAcceptDelayMinutes === 'number' && Number.isFinite(parsed.autoAcceptDelayMinutes)
        ? Math.max(0, Math.min(5, Math.round(parsed.autoAcceptDelayMinutes)))
        : DEFAULT_ONLINE_AUTOPILOT_CONFIG.autoAcceptDelayMinutes;
    const assignMin =
      typeof parsed.autoAssignDelayMinutes === 'number' && Number.isFinite(parsed.autoAssignDelayMinutes)
        ? Math.max(10, Math.min(20, Math.round(parsed.autoAssignDelayMinutes)))
        : DEFAULT_ONLINE_AUTOPILOT_CONFIG.autoAssignDelayMinutes;
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : true,
      autoAcceptDelayMinutes: acceptMin,
      autoAssignDelayMinutes: assignMin,
    };
  } catch {
    return { ...DEFAULT_ONLINE_AUTOPILOT_CONFIG };
  }
}

export function saveOnlineAutopilotConfig(cfg: OnlineAutopilotConfig): OnlineAutopilotConfig {
  const safe: OnlineAutopilotConfig = {
    enabled: Boolean(cfg.enabled),
    autoAcceptDelayMinutes: Math.max(0, Math.min(5, Math.round(Number(cfg.autoAcceptDelayMinutes) || 0))),
    autoAssignDelayMinutes: Math.max(10, Math.min(20, Math.round(Number(cfg.autoAssignDelayMinutes) || 15))),
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(ONLINE_AUTOPILOT_STORAGE_KEY, JSON.stringify(safe));
    } catch {
      // ignore storage errors
    }
  }
  return safe;
}

export function isOnlineAutoManagedOrder(order: OrderRecord): boolean {
  if (!order || order.deletedAt || order.status === 'cancelled') return false;
  return order.channel === 'customer_web' || order.channel === 'whatsapp';
}

export function isOnlinePaymentMethod(paymentMethod: string | undefined): boolean {
  const m = String(paymentMethod || '').toLowerCase();
  return /easypaisa|jazzcash|online|bank|transfer|raast|sadapay|nayapay|card|wallet/.test(m);
}

const ACTIVE_RIDER_ASSIGNMENT_STATUSES = new Set([
  'assigned',
  'accepted',
  'arrived_restaurant',
  'picked_up',
  'arrived_customer',
]);

export function pickBestFreeOnlineRider(
  riders: RiderRecord[],
  riderAssignments: RiderAssignment[],
  excludeRiderIds: Set<string> = new Set(),
): RiderRecord | null {
  const activeCountByRider = new Map<string, number>();
  for (const a of riderAssignments || []) {
    if (!a || !a.riderId) continue;
    if (ACTIVE_RIDER_ASSIGNMENT_STATUSES.has(a.status)) {
      activeCountByRider.set(a.riderId, (activeCountByRider.get(a.riderId) || 0) + 1);
    }
  }

  const freeOnline = (riders || []).filter((r) => {
    if (!r || r.status !== 'approved' || !r.isOnline) return false;
    if (excludeRiderIds.has(r.id)) return false;
    if ((activeCountByRider.get(r.id) || 0) > 0) return false;
    return true;
  });

  if (freeOnline.length === 0) return null;
  freeOnline.sort((a, b) => (Number(a.totalDeliveries) || 0) - (Number(b.totalDeliveries) || 0));
  return freeOnline[0];
}

export interface AutopilotProcessedState {
  verifiedPaymentOrderIds: Set<string>;
  autoAcceptedOrderIds: Set<string>;
  printedAddOnKeys: Set<string>;
  autoReadyOrAssignedOrderIds: Set<string>;
}

export interface AutopilotEvaluationResult {
  ordersToVerifyPayment: OrderRecord[];
  ordersToAutoAcceptAndPrint: OrderRecord[];
  ordersToReprintAddOn: Array<{ order: OrderRecord; addOnKey: string }>;
  ordersToMarkReadyAndAssign: Array<{ order: OrderRecord; rider: RiderRecord | null }>;
}

export function evaluateOnlineOrderAutopilot(
  orders: OrderRecord[],
  riders: RiderRecord[],
  riderAssignments: RiderAssignment[],
  nowMs: number,
  config: OnlineAutopilotConfig,
  processed: AutopilotProcessedState,
): AutopilotEvaluationResult {
  const empty: AutopilotEvaluationResult = {
    ordersToVerifyPayment: [],
    ordersToAutoAcceptAndPrint: [],
    ordersToReprintAddOn: [],
    ordersToMarkReadyAndAssign: [],
  };
  if (!config.enabled) return empty;

  const acceptDelayMs = Math.max(0, Math.min(5, Number(config.autoAcceptDelayMinutes) || 0)) * 60_000;
  const assignDelayMs = Math.max(10, Math.min(20, Number(config.autoAssignDelayMinutes) || 15)) * 60_000;
  const claimedRiderIds = new Set<string>();

  for (const order of orders || []) {
    if (!isOnlineAutoManagedOrder(order)) continue;
    if (order.status === 'completed' || order.status === 'delivered') continue;

    if (
      isOnlinePaymentMethod(order.paymentMethod) &&
      order.paymentProofDataUrl &&
      order.paymentVerificationStatus === 'pending_verification' &&
      !processed.verifiedPaymentOrderIds.has(order.id)
    ) {
      empty.ordersToVerifyPayment.push(order);
    }

    if (
      (order.status === 'new' || order.status === 'pending') &&
      !processed.autoAcceptedOrderIds.has(order.id)
    ) {
      const createdMs = toSafeDate(order.createdAt)?.getTime() ?? nowMs;
      if (nowMs - createdMs >= acceptDelayMs) {
        empty.ordersToAutoAcceptAndPrint.push(order);
      }
      continue;
    }

    if (
      (order.status === 'accepted' || order.status === 'preparing' || order.status === 'ready') &&
      order.lastAddOnItems &&
      order.lastAddOnItems.length > 0
    ) {
      const addOnKey = `${order.id}::${order.lastAddOnId || order.lastAddOnAt || order.items.length}`;
      if (!processed.printedAddOnKeys.has(addOnKey)) {
        empty.ordersToReprintAddOn.push({ order, addOnKey });
      }
    }

    const needsReady = order.status === 'accepted' || order.status === 'preparing';
    const needsRiderOnly =
      order.status === 'ready' &&
      order.orderType === 'delivery' &&
      !order.riderId;

    if ((needsReady || needsRiderOnly) && !processed.autoReadyOrAssignedOrderIds.has(order.id)) {
      const startRef = order.preparationStartedAt || order.acceptedAt || order.createdAt;
      const startedMs = toSafeDate(startRef)?.getTime() ?? nowMs;
      if (nowMs - startedMs >= assignDelayMs) {
        let chosenRider: RiderRecord | null = null;
        if (order.orderType === 'delivery' && !order.riderId) {
          chosenRider = pickBestFreeOnlineRider(riders, riderAssignments, claimedRiderIds);
          if (chosenRider) {
            claimedRiderIds.add(chosenRider.id);
          }
        }
        empty.ordersToMarkReadyAndAssign.push({ order, rider: chosenRider });
      }
    }
  }

  return empty;
}

// ============================================================================
// ADMIN AI LIVE UI STUDIO / PORTAL BUTTON & BANNER EDITOR
// Syncs across Customer, Counter, Admin, Waiter, and Rider portals in real time.
// ============================================================================

export const PORTAL_UI_OVERRIDES_STORAGE_KEY = 'dera_portal_ui_overrides_v1';
export const PORTAL_UI_OVERRIDES_EVENT = 'dera:portal-ui-overrides-updated';

export interface PortalCustomButton {
  id: string;
  label: string;
  action: string;
  variant?: 'primary' | 'secondary' | 'accent';
}

export interface SinglePortalUiConfig {
  buttonLabels: Record<string, string>;
  customButtons: PortalCustomButton[];
  bannerText?: string;
}

export type PortalUiOverrides = Record<AgentPortalRole, SinglePortalUiConfig>;

export const DEFAULT_PORTAL_UI_OVERRIDES: PortalUiOverrides = {
  customer: { buttonLabels: {}, customButtons: [], bannerText: '' },
  counter: { buttonLabels: {}, customButtons: [], bannerText: '' },
  admin: { buttonLabels: {}, customButtons: [], bannerText: '' },
  waiter: { buttonLabels: {}, customButtons: [], bannerText: '' },
  rider: { buttonLabels: {}, customButtons: [], bannerText: '' },
};

export function normalizePortalUiOverrides(raw: unknown): PortalUiOverrides {
  const base: PortalUiOverrides = {
    customer: { buttonLabels: {}, customButtons: [], bannerText: '' },
    counter: { buttonLabels: {}, customButtons: [], bannerText: '' },
    admin: { buttonLabels: {}, customButtons: [], bannerText: '' },
    waiter: { buttonLabels: {}, customButtons: [], bannerText: '' },
    rider: { buttonLabels: {}, customButtons: [], bannerText: '' },
  };
  if (!raw || typeof raw !== 'object') return base;
  const src = raw as Record<string, unknown>;
  for (const role of ['customer', 'counter', 'admin', 'waiter', 'rider'] as const) {
    const entry = src[role];
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const labels: Record<string, string> = {};
    if (obj.buttonLabels && typeof obj.buttonLabels === 'object') {
      for (const [k, v] of Object.entries(obj.buttonLabels as Record<string, unknown>)) {
        if (typeof v === 'string' && v.trim()) {
          labels[k.slice(0, 64)] = v.trim().slice(0, 60);
        }
      }
    }
    const buttons: PortalCustomButton[] = Array.isArray(obj.customButtons)
      ? obj.customButtons
          .slice(0, 12)
          .map((b, idx) => {
            const br = (b || {}) as Record<string, unknown>;
            return {
              id: String(br.id || `btn_${idx}_${Date.now()}`).slice(0, 64),
              label: String(br.label || '').trim().slice(0, 60),
              action: String(br.action || '').trim().slice(0, 120),
              variant:
                br.variant === 'primary' || br.variant === 'accent' ? br.variant : 'secondary',
            } as PortalCustomButton;
          })
          .filter((b) => Boolean(b.label))
      : [];
    base[role] = {
      buttonLabels: labels,
      customButtons: buttons,
      bannerText: typeof obj.bannerText === 'string' ? obj.bannerText.trim().slice(0, 220) : '',
    };
  }
  return base;
}

export function loadPortalUiOverrides(): PortalUiOverrides {
  if (typeof window === 'undefined') return normalizePortalUiOverrides(null);
  try {
    const raw = window.localStorage.getItem(PORTAL_UI_OVERRIDES_STORAGE_KEY);
    if (!raw) return normalizePortalUiOverrides(null);
    return normalizePortalUiOverrides(JSON.parse(raw));
  } catch {
    return normalizePortalUiOverrides(null);
  }
}

export function savePortalUiOverrides(overrides: PortalUiOverrides): PortalUiOverrides {
  const clean = normalizePortalUiOverrides(overrides);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(PORTAL_UI_OVERRIDES_STORAGE_KEY, JSON.stringify(clean));
      window.dispatchEvent(new CustomEvent(PORTAL_UI_OVERRIDES_EVENT, { detail: clean }));
    } catch {
      // ignore storage errors
    }
  }
  return clean;
}

export function getPortalButtonLabel(
  overrides: PortalUiOverrides | undefined,
  portal: AgentPortalRole,
  key: string,
  fallback: string,
): string {
  const custom = overrides?.[portal]?.buttonLabels?.[key];
  return custom && custom.trim() ? custom.trim() : fallback;
}

export function applyPortalUiEditAction(
  current: PortalUiOverrides,
  action: AgentActionPayload,
): { next: PortalUiOverrides; summary: string; ok: boolean } {
  const portal: AgentPortalRole = action.targetPortal || 'customer';
  const op = action.uiOperation;
  const next = normalizePortalUiOverrides(current);
  const cfg = next[portal];

  if (!op) {
    return { next, ok: false, summary: 'Missing UI edit operation' };
  }

  if (op === 'reset_portal') {
    next[portal] = { buttonLabels: {}, customButtons: [], bannerText: '' };
    return { next, ok: true, summary: `Reset ${portal} UI customizations to default` };
  }

  if (op === 'set_banner') {
    cfg.bannerText = (action.bannerText || '').trim().slice(0, 220);
    return {
      next,
      ok: true,
      summary: cfg.bannerText
        ? `Updated ${portal} banner: "${cfg.bannerText}"`
        : `Cleared ${portal} banner`,
    };
  }

  if (op === 'rename_button') {
    const key = (action.buttonKey || 'ai_help').trim();
    const label = (action.buttonLabel || '').trim();
    if (!label) return { next, ok: false, summary: 'Button label is required' };
    cfg.buttonLabels[key] = label;
    return { next, ok: true, summary: `Renamed ${portal} button "${key}" → "${label}"` };
  }

  if (op === 'add_button') {
    const label = (action.buttonLabel || '').trim();
    if (!label) return { next, ok: false, summary: 'New button label is required' };
    const id = (action.buttonKey || `btn_${Date.now()}`).trim();
    const existingIdx = cfg.customButtons.findIndex((b) => b.id === id);
    const btn: PortalCustomButton = {
      id,
      label,
      action: (action.buttonAction || `ai:${label}`).trim(),
      variant: 'accent',
    };
    if (existingIdx >= 0) {
      cfg.customButtons[existingIdx] = btn;
    } else {
      cfg.customButtons.push(btn);
    }
    return { next, ok: true, summary: `Added button "${label}" to ${portal} portal` };
  }

  if (op === 'update_button') {
    const key = (action.buttonKey || '').trim().toLowerCase();
    const idx = cfg.customButtons.findIndex(
      (b) => b.id.toLowerCase() === key || b.label.toLowerCase() === key,
    );
    if (idx < 0) return { next, ok: false, summary: `Button "${action.buttonKey || ''}" not found on ${portal}` };
    if (action.buttonLabel?.trim()) cfg.customButtons[idx].label = action.buttonLabel.trim();
    if (action.buttonAction?.trim()) cfg.customButtons[idx].action = action.buttonAction.trim();
    return { next, ok: true, summary: `Updated button "${cfg.customButtons[idx].label}" on ${portal}` };
  }

  if (op === 'delete_button') {
    const key = (action.buttonKey || action.buttonLabel || '').trim().toLowerCase();
    const before = cfg.customButtons.length;
    cfg.customButtons = cfg.customButtons.filter(
      (b) => b.id.toLowerCase() !== key && b.label.toLowerCase() !== key,
    );
    if (cfg.customButtons.length < before) {
      return { next, ok: true, summary: `Deleted button "${key}" from ${portal}` };
    }
    if (cfg.buttonLabels[action.buttonKey || '']) {
      delete cfg.buttonLabels[action.buttonKey || ''];
      return { next, ok: true, summary: `Restored default label for "${action.buttonKey}" on ${portal}` };
    }
    return { next, ok: false, summary: `Button "${key}" not found on ${portal}` };
  }

  if (op === 'move_button_up' || op === 'move_button_down') {
    const key = (action.buttonKey || action.buttonLabel || '').trim().toLowerCase();
    const idx = cfg.customButtons.findIndex(
      (b) => b.id.toLowerCase() === key || b.label.toLowerCase() === key,
    );
    if (idx < 0) {
      return { next, ok: false, summary: `Button "${key}" not found on ${portal}` };
    }
    const targetIdx = op === 'move_button_up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= cfg.customButtons.length) {
      return { next, ok: true, summary: `Button "${cfg.customButtons[idx].label}" is already at the edge` };
    }
    const [moved] = cfg.customButtons.splice(idx, 1);
    cfg.customButtons.splice(targetIdx, 0, moved);
    return {
      next,
      ok: true,
      summary: `Moved "${moved.label}" ${op === 'move_button_up' ? 'up' : 'down'} on ${portal}`,
    };
  }

  return { next, ok: false, summary: `Unsupported UI edit operation: ${op}` };
}

// ============================================================================
// 24/7 RUNTIME ERROR WATCHDOG STORE (FOR ADMIN AUTO-DIAGNOSIS & SELF-HEALING)
// ============================================================================

export const RUNTIME_ERRORS_STORAGE_KEY = 'dera_runtime_watchdog_errors_v1';

export interface RuntimeErrorRecord {
  id: string;
  portal: string;
  source: 'window_error' | 'unhandled_rejection' | 'api_error' | 'manual_check';
  message: string;
  detail?: string;
  timestamp: string;
  resolved?: boolean;
  aiDiagnosis?: string;
}

export function loadRuntimeErrors(): RuntimeErrorRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(RUNTIME_ERRORS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 40) : [];
  } catch {
    return [];
  }
}

export function recordRuntimeError(
  entry: Omit<RuntimeErrorRecord, 'id' | 'timestamp'>,
): RuntimeErrorRecord {
  const rec: RuntimeErrorRecord = {
    id: `err_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    portal: entry.portal || 'app',
    source: entry.source,
    message: String(entry.message || 'Unknown error').slice(0, 300),
    detail: entry.detail ? String(entry.detail).slice(0, 600) : undefined,
    timestamp: new Date().toISOString(),
    resolved: false,
  };
  if (typeof window !== 'undefined') {
    try {
      const existing = loadRuntimeErrors();
      const next = [rec, ...existing].slice(0, 40);
      window.localStorage.setItem(RUNTIME_ERRORS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  }
  return rec;
}

export function clearRuntimeErrors(): void {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(RUNTIME_ERRORS_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
}

let watchdogInstalled = false;

export function installGlobalRuntimeWatchdog(portalName: string): void {
  if (typeof window === 'undefined' || watchdogInstalled) return;
  watchdogInstalled = true;
  window.addEventListener('error', (event) => {
    const msg = event.message || event.error?.message || '';
    if (!msg || /ResizeObserver|WebSocket|HMR/i.test(msg)) return;
    if (/^script error\.?$/i.test(msg.trim()) && !event.filename && !event.error?.stack) return;
    recordRuntimeError({
      portal: portalName,
      source: 'window_error',
      message: msg,
      detail: event.filename ? `${event.filename}:${event.lineno || 0}` : undefined,
    });
  });
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const msg = reason instanceof Error ? reason.message : String(reason || '');
    if (!msg || /ResizeObserver|WebSocket|AbortError/i.test(msg)) return;
    recordRuntimeError({
      portal: portalName,
      source: 'unhandled_rejection',
      message: msg,
    });
  });
}

// ============================================================================
// DETERMINISTIC LOCAL FALLBACK PARSER (URDU / ROMAN URDU / ENGLISH)
// Runs cleanly on client when /api/ai/portal-chat is restarting or unreachable
// ============================================================================

const URDU_NUMBER_WORDS: Array<[RegExp, number]> = [
  [/\b(?:ten|das)\b|دس|ٹین/i, 10],
  [/\b(?:eleven|gyarah)\b|گیارہ/i, 11],
  [/\b(?:twelve|barah)\b|بارہ/i, 12],
  [/\b(?:one|ek|aik)\b|ایک|ون/i, 1],
  [/\b(?:two|do)\b|دو|ٹو/i, 2],
  [/\b(?:three|teen)\b|تین|تھری/i, 3],
  [/\b(?:four|char|chaar)\b|چار|فور/i, 4],
  [/\b(?:five|paanch|panch)\b|پانچ|فائو|فائیو/i, 5],
  [/\b(?:six|chay|chhe)\b|چھ|سکس/i, 6],
  [/\b(?:seven|saat)\b|سات|سیون/i, 7],
  [/\b(?:eight|aath)\b|آٹھ|ایٹ/i, 8],
  [/\b(?:nine|nau)\b|نو|نائن/i, 9],
];

function extractSpokenNumberNearKeyword(text: string, keywordRegex: RegExp): string | undefined {
  const m = text.match(keywordRegex);
  if (!m) return undefined;
  const tail = m[1] || '';
  const digitMatch = tail.match(/\d{1,3}/);
  if (digitMatch) return digitMatch[0];
  for (const [re, val] of URDU_NUMBER_WORDS) {
    if (re.test(tail)) return String(val);
  }
  return undefined;
}

function extractLocalQuantity(text: string): number {
  const clean = text
    .replace(/(?:table|ٹیبل)\s*(?:number|no\.?|نمبر)?\s*(?:\d{1,3}|[a-zA-Z\u0600-\u06FF]+)/gi, ' ')
    .replace(/\b(?:350|250|450|500|150|200|300|400|600|700|800|900|1000|1200|1500)\b/g, ' ');
  const digitMatch = clean.match(/\b([1-9]|1[0-9]|20)\s*(?:x|pcs|piece|plate|عدد)?\b/i);
  if (digitMatch) return Math.min(20, Math.max(1, Number(digitMatch[1])));
  if (/ایک|\b(?:ek|aik|one|a)\b/i.test(clean)) return 1;
  if (/\b(?:do|two)\b|(?:\s|^)دو(?:\s|$)/i.test(clean)) return 2;
  if (/\b(?:teen|three)\b|تین/i.test(clean)) return 3;
  if (/\b(?:char|four)\b|چار/i.test(clean)) return 4;
  return 1;
}

function extractHintPricePkr(text: string): number | undefined {
  if (/ساڑھے\s*تین\s*سو|saarh?e\s*teen\s*so|sadhe\s*teen\s*sau/i.test(text)) return 350;
  if (/ساڑھے\s*دو\s*سو|saarh?e\s*do\s*so/i.test(text)) return 250;
  if (/ساڑھے\s*چار\s*سو|saarh?e\s*char\s*so/i.test(text)) return 450;
  if (/پانچ\s*سو|panch\s*sau/i.test(text)) return 500;
  if (/تین\s*سو|teen\s*sau/i.test(text)) return 300;
  if (/دو\s*سو|do\s*sau/i.test(text)) return 200;
  const priceMatch = text.match(/\b([1-9]\d{2,3})\s*(?:wala|wali|rs|pkr|rupee|والا|والی|روپے)?\b/i);
  if (priceMatch) return Number(priceMatch[1]);
  return undefined;
}

export function buildLocalFallbackPortalReply(
  portal: AgentPortalRole,
  message: string,
  context: Record<string, unknown> | undefined,
  languageHint = 'en',
): { reply: string; actions: AgentActionPayload[] } | null {
  const text = String(message || '').trim();
  if (!text) return null;
  const isUr = languageHint === 'ur' || /[\u0600-\u06FF]/.test(text);
  const q = text.toLowerCase();

  if (portal === 'counter' || portal === 'waiter' || portal === 'customer') {
    const rawCatalog = Array.isArray(context?.menuCatalog)
      ? (context?.menuCatalog as Array<{ name?: string; cat?: string; pkr?: number }>)
      : [];

    if (/clear cart|empty cart|کارٹ خالی|سب ہٹا/i.test(q)) {
      return {
        reply: isUr ? 'کارٹ خالی کر دیا گیا ہے۔' : 'Cart has been cleared.',
        actions: [{ type: 'clear_cart' }],
      };
    }

    if (
      (portal === 'counter' || portal === 'waiter') &&
      /(kitchen\s*(print|slip)|print\s*(kitchen|kot|slip)|\bkot\b|پرنٹ|کچن پرنٹ)/i.test(q) &&
      !/(table|ٹیبل)/i.test(q)
    ) {
      return {
        reply: isUr
          ? 'آخری آرڈر کا کچن پرنٹ بھیجا جا رہا ہے۔'
          : 'Printing kitchen KOT for the latest order.',
        actions: [{ type: 'kitchen_print', orderRef: 'latest', slipType: 'kitchen' }],
      };
    }

    if (portal === 'counter' && /\bready\b|ریڈی/i.test(q) && !/(burger|karahi|pizza|برگر|کڑاہی|پیزا)/i.test(q)) {
      return {
        reply: isUr ? 'آخری آرڈر ریڈی مارک کیا جا رہا ہے۔' : 'Marking the latest order as Ready.',
        actions: [{ type: 'update_order_status', orderRef: 'latest', status: 'ready' }],
      };
    }

    const tableNum = extractSpokenNumberNearKeyword(
      text,
      /(?:table|ٹیبل)\s*(?:number|no\.?|نمبر)?\s*([^\s,،]{1,18})/i,
    );

    const catalogItems = rawCatalog
      .filter((m) => Boolean(m?.name))
      .map((m, idx) => ({
        id: `local_${idx}`,
        name: String(m.name || ''),
        categoryId: String(m.cat || ''),
        pricePkr: Number(m.pkr || 0),
        available: true,
      })) as unknown as MenuItem[];

    const priceHint = extractHintPricePkr(text);
    const norm = normalizeFoodQuery(text);
    const candidateMatches = catalogItems.filter((item) => {
      const itemNorm = normalizeFoodQuery(`${item.name} ${item.categoryId || ''}`);
      if (/zinger|زنگر/i.test(norm) && /zinger/i.test(itemNorm)) return true;
      if (/burger|برگر/i.test(norm) && /burger/i.test(itemNorm)) return true;
      if (/karahi|کڑاہی/i.test(norm) && /karahi/i.test(itemNorm)) return true;
      if (/pizza|پیزا/i.test(norm) && /pizza/i.test(itemNorm)) return true;
      if (/biryani|بریانی/i.test(norm) && /biryani/i.test(itemNorm)) return true;
      if (/shawarma|شوارما/i.test(norm) && /shawarma/i.test(itemNorm)) return true;
      if (/tikka|تکہ/i.test(norm) && /tikka/i.test(itemNorm)) return true;
      if (/kabab|کباب/i.test(norm) && /kabab|kebab/i.test(itemNorm)) return true;
      if (/naan|roti|نان|روٹی/i.test(norm) && /naan|roti/i.test(itemNorm)) return true;
      return false;
    });

    let matchedItem: MenuItem | null = null;
    if (candidateMatches.length > 0) {
      if (priceHint !== undefined) {
        matchedItem = candidateMatches.reduce((best, cur) =>
          Math.abs((cur.pricePkr || 0) - priceHint) < Math.abs((best.pricePkr || 0) - priceHint)
            ? cur
            : best,
        );
      } else {
        matchedItem = candidateMatches[0];
      }
    } else if (catalogItems.length > 0) {
      matchedItem = findBestMenuItemMatch(text, catalogItems);
    }

    const wantsOccupyOrPlace =
      /اکوپائی|اکیوپائی|occup|place|confirm|send|lagao|laga\s*do|bhejo|لگاؤ|لگا دو|آرڈر|بھیجو/i.test(
        text,
      );

    const actions: AgentActionPayload[] = [];
    if (tableNum) {
      actions.push({
        type: 'set_order_details',
        orderType: 'dine_in',
        tableNumber: tableNum,
      });
    }
    if (matchedItem) {
      const qty = extractLocalQuantity(text);
      actions.push({
        type: 'add_to_cart',
        itemName: matchedItem.name,
        quantity: qty,
      });
      if (wantsOccupyOrPlace && (portal === 'counter' || portal === 'waiter')) {
        actions.push({
          type: 'place_order',
          slipType: 'kitchen',
        });
      }
      const reply = isUr
        ? `لوکل موڈ میں کمانڈ پروسیس کر دی گئی: ${tableNum ? `ٹیبل ${tableNum}، ` : ''}${qty}× ${matchedItem.name}${matchedItem.pricePkr ? ` (Rs. ${matchedItem.pricePkr})` : ''}${wantsOccupyOrPlace && tableNum ? ' لگا کر اکوپائی کیا جا رہا ہے۔' : ' کارٹ میں شامل کر دیا گیا۔'}`
        : `Executed locally: ${tableNum ? `Table ${tableNum}, ` : ''}${qty}× ${matchedItem.name}${matchedItem.pricePkr ? ` (Rs. ${matchedItem.pricePkr})` : ''}${wantsOccupyOrPlace && tableNum ? ' — placing order & occupying table.' : ' added to cart.'}`;
      return { reply, actions: filterAllowedAgentActions(portal, actions) };
    }

    if (tableNum && (portal === 'counter' || portal === 'waiter')) {
      return {
        reply: isUr
          ? `ٹیبل ${tableNum} منتخب کر دیا گیا ہے۔ ڈش کا نام بتائیں تاکہ آرڈر لگایا جا سکے۔`
          : `Selected Table ${tableNum}. Tell me which dish to add.`,
        actions: filterAllowedAgentActions(portal, actions),
      };
    }

    if (/tables?|ٹیبلز?/i.test(q) && (portal === 'counter' || portal === 'waiter')) {
      return {
        reply: isUr ? 'ٹیبلز ویو کھولا جا رہا ہے۔' : 'Opening Tables view.',
        actions: [{ type: 'navigate', target: 'tables' }],
      };
    }
    if (/orders?|آرڈرز?/i.test(q) && portal === 'counter') {
      return {
        reply: isUr ? 'لائیو آرڈرز کھولے جا رہے ہیں۔' : 'Opening Live Orders.',
        actions: [{ type: 'navigate', target: 'orders' }],
      };
    }
  }

  return null;
}
