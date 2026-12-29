import type {InventoryItem, MenuItem, OrderRecord, StockMovement} from '../types';

export type RecipeUnit = 'g' | 'kg' | 'ml' | 'ltr' | 'pcs' | 'pack';

export interface RecipeIngredientLine {
  inventoryItemId: string;
  ingredientName: string;
  qtyPerUnit: number;
  unit: RecipeUnit;
}

export interface MenuRecipe {
  menuItemId: string;
  menuItemName: string;
  ingredients: RecipeIngredientLine[];
  updatedAt: string;
  updatedBy?: string;
  source?: 'admin_ai' | 'manual';
  version?: number;
}

export interface MenuRecipesMapDoc {
  recipes: Record<string, MenuRecipe>;
  updatedAt: string;
  updatedBy?: string;
}

export interface OrderRecipeDeductionLine {
  inventoryItemId: string;
  ingredientName: string;
  deltaInStockUnit: number;
  stockUnit: string;
  rawSummary: string;
}

export interface DailyStockItemSummary {
  inventoryItemId: string;
  name: string;
  category: string;
  unit: string;
  morningIn: number;
  autoConsumed: number;
  manualConsumed: number;
  wastage: number;
  closingStock: number;
  minThreshold: number;
  isLow: boolean;
}

export interface DailyStockConsumptionReport {
  dateKey: string;
  generatedAt: string;
  totalOrdersProcessed: number;
  totalMorningInCount: number;
  lowStockCount: number;
  items: DailyStockItemSummary[];
  itemSalesQty: ItemSalesQtyRow[];
}

/** Strict RBAC-safe item sales count — NEVER includes price, total, PKR, revenue, or cost. */
export interface ItemSalesQtyRow {
  menuItemId: string;
  name: string;
  qty: number;
  channel: 'waiter' | 'counter' | 'online' | 'all';
}

const VALID_UNITS: ReadonlySet<string> = new Set(['g', 'kg', 'ml', 'ltr', 'pcs', 'pack']);

const KNOWN_UNIT_WORDS: ReadonlySet<string> = new Set([
  'g', 'kg', 'ml', 'ltr', 'pcs', 'pack', 'gram', 'grams', 'kilogram', 'kilograms',
  'kgs', 'milliliter', 'milliliters', 'l', 'liter', 'liters', 'litre', 'pc',
  'piece', 'pieces', 'pkt', 'packet', 'packs',
]);

/** Unknown stock unit (maslan dozen) ko gram samajhna andaza hai, mana hai. */
export function isKnownRecipeUnit(raw: unknown): boolean {
  return KNOWN_UNIT_WORDS.has(String(raw || '').trim().toLowerCase());
}

export function normalizeRecipeUnit(raw: unknown): RecipeUnit {
  const lower = String(raw || '').trim().toLowerCase();
  if (VALID_UNITS.has(lower)) return lower as RecipeUnit;
  if (lower === 'gram' || lower === 'grams') return 'g';
  if (lower === 'kilogram' || lower === 'kilograms' || lower === 'kgs') return 'kg';
  if (lower === 'milliliter' || lower === 'milliliters') return 'ml';
  if (lower === 'l' || lower === 'liter' || lower === 'liters' || lower === 'litre') return 'ltr';
  if (lower === 'pc' || lower === 'piece' || lower === 'pieces') return 'pcs';
  if (lower === 'pkt' || lower === 'packet' || lower === 'packs') return 'pack';
  return 'g';
}

/** Convert quantity from a recipe unit into the inventory stock item's unit. */
export function convertRecipeQtyToStockUnit(
  qty: number,
  recipeUnit: RecipeUnit,
  stockUnitRaw: string,
): number {
  const safeQty = Number.isFinite(qty) ? qty : 0;
  if (safeQty <= 0) return 0;
  if (!isKnownRecipeUnit(stockUnitRaw) || !VALID_UNITS.has(recipeUnit)) return 0;
  const stockUnit = normalizeRecipeUnit(stockUnitRaw);
  if (recipeUnit === stockUnit) return Number(safeQty.toFixed(4));
  if (recipeUnit === 'g' && stockUnit === 'kg') return Number((safeQty / 1000).toFixed(4));
  if (recipeUnit === 'kg' && stockUnit === 'g') return Number((safeQty * 1000).toFixed(4));
  if (recipeUnit === 'ml' && stockUnit === 'ltr') return Number((safeQty / 1000).toFixed(4));
  if (recipeUnit === 'ltr' && stockUnit === 'ml') return Number((safeQty * 1000).toFixed(4));
  // Unit family mismatch (gram vs piece, ml vs kg, pack vs piece): quantity
  // ka andaza kabhi nahi. 0 wapas karo taake caller rok kar pooche.
  return 0;
}

export function getKarachiDayKeyFromIso(iso?: string): string {
  const date = iso ? new Date(iso) : new Date();
  if (Number.isNaN(date.getTime())) {
    return new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Karachi'}).format(new Date());
  }
  return new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Karachi'}).format(date);
}

/** Idempotency marker stored in stockMovement.notes so an order is never deducted twice. */
export function buildOrderDeductionMarker(orderId: string): string {
  return `[AUTO_RECIPE:${orderId}]`;
}

export function isOrderAlreadyDeducted(orderId: string, movements: StockMovement[]): boolean {
  if (!orderId) return true;
  const marker = buildOrderDeductionMarker(orderId);
  return movements.some((m) => (m.notes || '').includes(marker));
}

/** Match a recipe to an order line item by menuItemId or normalized name. */
export function findRecipeForOrderItem(
  item: {menuItemId?: string; name?: string},
  recipes: Record<string, MenuRecipe>,
): MenuRecipe | null {
  if (item.menuItemId && recipes[item.menuItemId]) {
    return recipes[item.menuItemId];
  }
  const targetName = String(item.name || '').trim().toLowerCase();
  if (!targetName) return null;
  for (const r of Object.values(recipes)) {
    if (r.menuItemName.trim().toLowerCase() === targetName) return r;
  }
  return null;
}

export function computeOrderRecipeDeductions(
  order: Pick<OrderRecord, 'id' | 'orderNumber' | 'status' | 'items'>,
  recipes: Record<string, MenuRecipe>,
  inventoryItems: InventoryItem[],
): OrderRecipeDeductionLine[] {
  const statusStr = String(order?.status || '').toLowerCase();
  if (!order || statusStr === 'cancelled' || statusStr === 'rejected') return [];
  // Zahid hukum: minus sirf tayyar/complete par. new/preparing par khana
  // bana hi nahi, cancel ho jaye to stock jhoota minus ho jayega.
  if (!RECIPE_DEDUCTION_STATUSES.has(statusStr)) return [];
  const invById = new Map(inventoryItems.map((i) => [i.id, i]));
  const aggregated = new Map<string, {name: string; stockUnit: string; delta: number; parts: string[]}>();

  for (const line of order.items || []) {
    const qtyOrdered = Math.max(0, Number(line.quantity) || 0);
    if (qtyOrdered <= 0) continue;
    const recipe = findRecipeForOrderItem({menuItemId: line.itemId, name: line.name}, recipes);
    if (!recipe) continue;

    for (const ing of recipe.ingredients) {
      const inv = invById.get(ing.inventoryItemId);
      if (!inv) continue;
      const neededInStockUnit = convertRecipeQtyToStockUnit(
        ing.qtyPerUnit * qtyOrdered,
        ing.unit,
        inv.unit,
      );
      if (neededInStockUnit <= 0) continue;
      const cur = aggregated.get(inv.id) || {
        name: inv.name,
        stockUnit: inv.unit,
        delta: 0,
        parts: [],
      };
      cur.delta = Number((cur.delta + neededInStockUnit).toFixed(4));
      cur.parts.push(`${qtyOrdered}x ${line.name}`);
      aggregated.set(inv.id, cur);
    }
  }

  const out: OrderRecipeDeductionLine[] = [];
  for (const [inventoryItemId, agg] of aggregated.entries()) {
    out.push({
      inventoryItemId,
      ingredientName: agg.name,
      deltaInStockUnit: -Math.abs(agg.delta),
      stockUnit: agg.stockUnit,
      rawSummary: agg.parts.slice(0, 3).join(', '),
    });
  }
  return out;
}

/**
 * Strict RBAC item-sales count summary.
 * Returns ONLY item ID, item name, quantity sold, and channel — NEVER money/PKR/totals/cost.
 */
export function computeItemSalesQtyByChannel(
  orders: OrderRecord[],
  dateKey: string,
  channelFilter: 'waiter' | 'counter' | 'online' | 'all' = 'all',
): ItemSalesQtyRow[] {
  const bucket = new Map<string, {menuItemId: string; name: string; qty: number}>();

  for (const ord of orders) {
    const statusStr = String(ord.status || '').toLowerCase();
    if (statusStr === 'cancelled' || statusStr === 'rejected') continue;
    const ordDateKey = getKarachiDayKeyFromIso(ord.createdAt);
    if (ordDateKey !== dateKey) continue;

    const chan = String(ord.channel || '').toLowerCase();
    const isWaiter = chan === 'waiter' || chan === 'waiter_app';
    const isCounter = chan === 'counter' || chan === 'counter_app' || chan === 'pos' || chan === 'walk_in';
    const orderChannel: 'waiter' | 'counter' | 'online' = isWaiter
      ? 'waiter'
      : isCounter
        ? 'counter'
        : 'online';

    if (channelFilter !== 'all' && orderChannel !== channelFilter) continue;

    for (const line of ord.items || []) {
      const qty = Math.max(0, Number(line.quantity) || 0);
      if (qty <= 0) continue;
      const key = line.itemId || line.name.trim().toLowerCase();
      const prev = bucket.get(key) || {
        menuItemId: line.itemId || key,
        name: line.name,
        qty: 0,
      };
      prev.qty += qty;
      bucket.set(key, prev);
    }
  }

  return Array.from(bucket.values())
    .map((r) => ({menuItemId: r.menuItemId, name: r.name, qty: r.qty, channel: channelFilter}))
    .sort((a, b) => b.qty - a.qty);
}

export function buildDailyStockConsumptionReport(input: {
  dateKey: string;
  inventoryItems: InventoryItem[];
  stockMovements: StockMovement[];
  orders: OrderRecord[];
}): DailyStockConsumptionReport {
  const {dateKey, inventoryItems, stockMovements, orders} = input;
  const dayMovements = stockMovements.filter(
    (m) => getKarachiDayKeyFromIso(m.createdAt) === dateKey,
  );
  const dayOrders = orders.filter((o) => {
    const st = String(o.status || '').toLowerCase();
    return st !== 'cancelled' && st !== 'rejected' && getKarachiDayKeyFromIso(o.createdAt) === dateKey;
  });

  let totalMorningInCount = 0;
  const items: DailyStockItemSummary[] = inventoryItems.map((inv) => {
    const ownMoves = dayMovements.filter((m) => m.inventoryItemId === inv.id);
    let morningIn = 0;
    let autoConsumed = 0;
    let manualConsumed = 0;
    let wastage = 0;
    for (const m of ownMoves) {
      const d = Number(m.quantityDelta) || 0;
      const notes = m.notes || '';
      if (m.type === 'opening' || m.type === 'purchase' || (m.type === 'adjustment' && d > 0)) {
        morningIn += Math.max(0, d);
        if (m.type === 'purchase' || m.type === 'opening') totalMorningInCount += 1;
      } else if (m.type === 'wastage') {
        wastage += Math.abs(d);
      } else if (m.type === 'consumption' && notes.includes('[AUTO_RECIPE:')) {
        autoConsumed += Math.abs(d);
      } else if (d < 0) {
        manualConsumed += Math.abs(d);
      }
    }
    return {
      inventoryItemId: inv.id,
      name: inv.name,
      category: inv.category,
      unit: inv.unit,
      morningIn: Number(morningIn.toFixed(3)),
      autoConsumed: Number(autoConsumed.toFixed(3)),
      manualConsumed: Number(manualConsumed.toFixed(3)),
      wastage: Number(wastage.toFixed(3)),
      closingStock: Number((Number(inv.currentStock) || 0).toFixed(3)),
      minThreshold: Number(inv.minThreshold) || 0,
      isLow: Number.isFinite(Number(inv.currentStock)) && Number.isFinite(Number(inv.minThreshold)) && inv.currentStock <= inv.minThreshold && (inv.minThreshold > 0 || inv.currentStock < 0),
    };
  });

  return {
    dateKey,
    generatedAt: new Date().toISOString(),
    totalOrdersProcessed: dayOrders.length,
    totalMorningInCount,
    lowStockCount: items.filter((i) => i.isLow).length,
    items,
    itemSalesQty: computeItemSalesQtyByChannel(orders, dateKey, 'all'),
  };
}

function escapeHtml(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildDailyStockPdfHtml(
  report: DailyStockConsumptionReport,
  restaurantName = 'Dera Shanwari Restaurant',
): string {
  const rowsHtml = report.items
    .map(
      (i) => `
      <tr>
        <td>${escapeHtml(i.name)} ${i.isLow ? '<span class="low">LOW</span>' : ''}</td>
        <td>${escapeHtml(i.category)}</td>
        <td class="num">${i.morningIn} ${escapeHtml(i.unit)}</td>
        <td class="num">${i.autoConsumed} ${escapeHtml(i.unit)}</td>
        <td class="num">${i.manualConsumed} ${escapeHtml(i.unit)}</td>
        <td class="num">${i.wastage} ${escapeHtml(i.unit)}</td>
        <td class="num strong">${i.closingStock} ${escapeHtml(i.unit)}</td>
      </tr>`,
    )
    .join('');

  const salesHtml = report.itemSalesQty
    .map(
      (s) => `
      <tr>
        <td>${escapeHtml(s.name)}</td>
        <td class="num strong">${s.qty}</td>
      </tr>`,
    )
    .join('');

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>Daily Stock &amp; Consumption Report - ${escapeHtml(report.dateKey)}</title>
<style>
  body { font-family: Arial, sans-serif; color: #111827; padding: 24px; }
  h1 { margin: 0 0 4px; font-size: 20px; }
  .meta { color: #4B5563; font-size: 12px; margin-bottom: 18px; }
  .kpis { display: flex; gap: 16px; margin-bottom: 18px; }
  .kpi { border: 1px solid #D1D5DB; border-radius: 8px; padding: 10px 14px; font-size: 12px; }
  .kpi strong { display: block; font-size: 18px; margin-top: 2px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 22px; font-size: 12px; }
  th, td { border: 1px solid #E5E7EB; padding: 7px 10px; text-align: left; }
  th { background: #F3F4F6; font-weight: 700; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .strong { font-weight: 700; }
  .low { background: #FEE2E2; color: #B91C1C; padding: 1px 5px; border-radius: 4px; font-size: 10px; font-weight: 700; }
  h2 { font-size: 14px; margin: 16px 0 8px; }
  @media print { button.print-btn { display: none; } }
</style>
</head>
<body>
  <button class="print-btn" onclick="window.print()" style="margin-bottom:14px;padding:8px 14px;cursor:pointer;">Save as PDF / Print</button>
  <h1>${escapeHtml(restaurantName)} — Daily Stock &amp; Consumption Report</h1>
  <div class="meta">Date: ${escapeHtml(report.dateKey)} (Asia/Karachi) · Generated: ${escapeHtml(new Date(report.generatedAt).toLocaleString('en-PK', {timeZone: 'Asia/Karachi'}))}</div>
  <div class="kpis">
    <div class="kpi">Orders Processed<strong>${report.totalOrdersProcessed}</strong></div>
    <div class="kpi">Morning Stock-In Entries<strong>${report.totalMorningInCount}</strong></div>
    <div class="kpi">Low Stock Items<strong>${report.lowStockCount}</strong></div>
    <div class="kpi">Tracked Ingredients<strong>${report.items.length}</strong></div>
  </div>
  <h2>Ingredient Stock &amp; Usage Summary</h2>
  <table>
    <thead>
      <tr>
        <th>Ingredient</th>
        <th>Category</th>
        <th class="num">Morning In (+)</th>
        <th class="num">Auto-Used (-)</th>
        <th class="num">Manual Used (-)</th>
        <th class="num">Wastage (-)</th>
        <th class="num">Closing Stock</th>
      </tr>
    </thead>
    <tbody>${rowsHtml || '<tr><td colspan="7">No ingredients tracked.</td></tr>'}</tbody>
  </table>
  <h2>Items Sold Today (Quantity Only)</h2>
  <table>
    <thead>
      <tr><th>Menu Item</th><th class="num">Qty Sold</th></tr>
    </thead>
    <tbody>${salesHtml || '<tr><td colspan="2">No orders recorded today.</td></tr>'}</tbody>
  </table>
</body>
</html>`;
}

export function buildMenuItemRecipeOptions(menuItems: MenuItem[]): {id: string; name: string}[] {
  return menuItems
    .filter((m) => m.name && m.id)
    .map((m) => ({id: m.id, name: m.name}))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// ============================================================================
// Admin AI recipe training + inventory (27 Dec 2026, Zahid hukum)
// Roman Urdu bole ya likhe: samajh kar confirmation, phir save. Quantity ya
// unit adhoora/galat ho to rok kar poochho, andaza kabhi nahi. Minus sirf
// tayyar/complete par, unique order ID se aik dafa. Cancel par wapas aik
// dafa. Inventory/sale record sirf Admin, Counter/Waiter ko nahi.
// ============================================================================

/** Order tayyar/complete ho tab hi recipe minus hoga. */
export const RECIPE_DEDUCTION_STATUSES: ReadonlySet<string> = new Set([
  'ready',
  'dispatched',
  'delivered',
  'completed',
  'served',
]);

/** Inventory aur recipe record sirf Admin (owner/admin/super_admin). */
export function canAccessInventoryRecords(role: string, isOwner = false): boolean {
  const r = String(role || '').toLowerCase().trim().replace(/[\s-]+/g, '_');
  if (r === 'owner' || r === 'admin' || r === 'super_admin' || r === 'superadmin') return true;
  // isOwner akela kaafi nahi: Counter/Waiter role ke saath owner flag aa jaye
  // to bhi inventory record band rahega, adminDaily gate jaisa hi usool.
  void isOwner;
  return false;
}

export type RecipeUnitFamily = 'mass' | 'volume' | 'count' | 'pack';

export function recipeUnitFamily(unit: RecipeUnit): RecipeUnitFamily {
  if (unit === 'g' || unit === 'kg') return 'mass';
  if (unit === 'ml' || unit === 'ltr') return 'volume';
  if (unit === 'pack') return 'pack';
  return 'count';
}

export function areRecipeUnitsCompatible(a: RecipeUnit, b: string): boolean {
  if (!VALID_UNITS.has(a) || !isKnownRecipeUnit(b)) return false;
  return recipeUnitFamily(a) === recipeUnitFamily(normalizeRecipeUnit(b));
}

const QTY_CAPS: Record<RecipeUnit, number> = {
  g: 100000,
  kg: 1000,
  ml: 100000,
  ltr: 1000,
  pcs: 10000,
  pack: 10000,
};

export function validateRecipeQty(qty: number, unit: RecipeUnit): string | null {
  if (!Number.isFinite(qty) || qty <= 0) return 'quantity 0 se zyada honi chahiye';
  if (qty > QTY_CAPS[unit]) return `quantity bohat zyada lagti hai (${qty} ${unit}), dobara check karke batao`;
  return null;
}

function fnvHash(raw: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < raw.length; i += 1) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

export function normalizeNameForMatch(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const INGREDIENT_ALIASES: Record<string, string[]> = {
  ketchup: ['ketchup', 'tomato ketchup', 'catchup'],
  cheese: ['cheese', 'mozzarella', 'cheez'],
  chicken: ['chicken', 'murghi', 'murgi'],
  maida: ['maida', 'flour'],
  aata: ['aata', 'atta', 'flour'],
  oil: ['oil', 'tail', 'cooking oil'],
  namak: ['namak', 'salt'],
  mirch: ['mirch', 'chilli', 'chili'],
  aalu: ['aalu', 'aloo', 'potato', 'potatoes'],
  pyaaz: ['pyaaz', 'pyaz', 'onion'],
  tamatar: ['tamatar', 'tomato'],
  doodh: ['doodh', 'milk'],
  anda: ['anda', 'anday', 'egg', 'eggs'],
  cheeni: ['cheeni', 'chini', 'sugar'],
  dahi: ['dahi', 'yogurt'],
  makhan: ['makhan', 'butter'],
  lehsun: ['lehsun', 'garlic'],
  adrak: ['adrak', 'ginger'],
  gosht: ['gosht', 'meat', 'beef'],
  chawal: ['chawal', 'rice'],
  daal: ['daal', 'dal', 'lentil'],
};

function nameMatchScore(candidate: string, targetName: string): number {
  const cand = normalizeNameForMatch(candidate);
  const target = normalizeNameForMatch(targetName);
  if (!cand || !target) return 0;
  if (cand === target) return 100;
  if (target.includes(cand) || cand.includes(target)) return 80;
  const candTokens = new Set(cand.split(' '));
  const targetTokens = target.split(' ');
  let hits = 0;
  for (const t of targetTokens) if (candTokens.has(t)) hits += 1;
  if (hits > 0) return 40 + Math.round((hits / targetTokens.length) * 30);
  // Roman Urdu alias: ketchup/cheese/maida jaisay lafz asal naam se milao
  for (const [key, aliases] of Object.entries(INGREDIENT_ALIASES)) {
    const candHas = candTokens.has(key) || aliases.some((a) => cand.includes(a));
    const targetHas = target.includes(key) || aliases.some((a) => target.includes(a));
    if (candHas && targetHas) return 65;
  }
  return 0;
}

export interface NameMatch<T> {
  item: T | null;
  ambiguous: T[];
  score: number;
}

export function matchByName<T extends {name: string}>(candidate: string, items: T[]): NameMatch<T> {
  let best: T | null = null;
  let bestScore = 0;
  let secondScore = 0;
  const scored = items
    .map((item) => ({item, score: nameMatchScore(candidate, item.name)}))
    .filter((x) => x.score >= 40)
    .sort((a, b) => b.score - a.score);
  if (scored.length > 0) {
    best = scored[0].item;
    bestScore = scored[0].score;
    secondScore = scored[1]?.score ?? 0;
  }
  const ambiguous =
    best && secondScore >= bestScore - 5 && secondScore >= 60
      ? scored.filter((x) => x.score >= bestScore - 5).map((x) => x.item)
      : [];
  return {item: ambiguous.length > 1 ? null : best, ambiguous, score: bestScore};
}

const URDU_WORD_QTY: Record<string, number> = {
  aik: 1, ek: 1, do: 2, teen: 3, chaar: 4, char: 4, paanch: 5, panch: 5,
  chay: 6, chhay: 6, saat: 7, aath: 8, nau: 9, das: 10, gyarah: 11, barah: 12,
  aadha: 0.5, adhha: 0.5, dhai: 2.5,
};

const UNIT_WORDS: Record<string, RecipeUnit> = {
  gram: 'g', grams: 'g', gm: 'g', g: 'g',
  kilo: 'kg', kilogram: 'kg', kilograms: 'kg', kg: 'kg', kgs: 'kg',
  ml: 'ml', milliliter: 'ml', milliliters: 'ml', millilitre: 'ml',
  liter: 'ltr', litre: 'ltr', liters: 'ltr', litres: 'ltr', ltr: 'ltr',
  piece: 'pcs', pieces: 'pcs', pcs: 'pcs', pc: 'pcs', adad: 'pcs',
  packet: 'pack', packets: 'pack', pack: 'pack', packs: 'pack', pkt: 'pack',
};

const SEGMENT_STOPWORDS = new Set([
  'mein', 'me', 'lagti', 'lagta', 'lagte', 'hai', 'hain', 'aur', 'and', 'ka', 'ki', 'ke',
  'ko', 'par', 'per', 'pe', 'recipe', 'train', 'karo', 'kar', 'do', 'save', 'yaad',
  'rakho', 'sikhao', 'brain', 'add', 'inventory', 'stock', 'godam', 'aaya', 'aya',
  'aayi', 'laya', 'mangwaya', 'dalo', 'daal', 'dal', 'aaj', 'aj', 'daily', 'roz',
  'kitni', 'kitna', 'chahiye', 'use', 'hoti', 'hota', 'wala', 'wali', 'bhi', 'sirf',
  'the', 'of', 'for', 'to', 'please', 'zara', 'batao', 'likho', 'note',
]);

function cleanIngredientCandidate(raw: string): string {
  return normalizeNameForMatch(raw)
    .split(' ')
    .filter((t) => t && !SEGMENT_STOPWORDS.has(t) && !(t in UNIT_WORDS) && !(t in URDU_WORD_QTY))
    .join(' ')
    .trim();
}

interface QtySegment {
  qty: number;
  unit: RecipeUnit | null;
  nameCandidate: string;
  raw: string;
}

function parseQtySegments(text: string): QtySegment[] {
  const lower = ` ${String(text || '').toLowerCase().replace(/[۰-۹]/g, (ch) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(ch)))} `;
  const qtyPattern =
    /(\d+(?:\.\d+)?(?:\s*\/\s*\d+)?|aadha|adhha|dhai|aik|ek|do|teen|chaar|char|paanch|panch|chay|chhay|saat|aath|nau|das)\s*(gram|grams|gm|kilo|kilogram|kilograms|kg|kgs|ml|milliliter|milliliters|liter|litre|liters|litres|ltr|piece|pieces|pcs|pc|adad|packet|packets|pack|packs|pkt|g)?(?![a-z])/g;
  const hits: Array<{qty: number; unit: RecipeUnit | null; start: number; end: number; raw: string}> = [];
  let m: RegExpExecArray | null;
  while ((m = qtyPattern.exec(lower)) !== null) {
    const qtyRaw = m[1].replace(/\s+/g, '');
    let qty: number;
    if (qtyRaw.includes('/')) {
      const [a, b] = qtyRaw.split('/').map(Number);
      qty = b ? a / b : NaN;
    } else if (qtyRaw in URDU_WORD_QTY) {
      qty = URDU_WORD_QTY[qtyRaw];
    } else {
      qty = Number(qtyRaw);
    }
    if (!Number.isFinite(qty)) continue;
    // Sirf number, na unit na aas paas ingredient: table/order number ho sakta
    // hai, segment tabhi banao jab unit ho ya naam saath mile (neeche check).
    hits.push({
      qty,
      unit: m[2] ? UNIT_WORDS[m[2]] : null,
      start: m.index,
      end: m.index + m[0].length,
      raw: m[0].trim(),
    });
  }
  const segments: QtySegment[] = [];
  for (let i = 0; i < hits.length; i += 1) {
    const hit = hits[i];
    const afterEnd = i + 1 < hits.length ? hits[i + 1].start : lower.length;
    const beforeStart = i > 0 ? hits[i - 1].end : 0;
    let nameCandidate = cleanIngredientCandidate(lower.slice(hit.end, afterEnd).split(/[,;]/)[0]);
    if (!nameCandidate || nameCandidate.split(' ').length > 4) {
      const beforeParts = lower.slice(beforeStart, hit.start).split(/[,;]/);
      nameCandidate = cleanIngredientCandidate(beforeParts[beforeParts.length - 1]);
    }
    if (!hit.unit && !nameCandidate) continue;
    segments.push({qty: hit.qty, unit: hit.unit, nameCandidate, raw: hit.raw});
  }
  return segments;
}

export interface RecipeTrainingParse {
  status: 'needs_confirmation' | 'needs_clarification';
  dish: {id: string; name: string} | null;
  lines: RecipeIngredientLine[];
  confirmationText: string;
  questions: string[];
}

export function formatRecipeConfirmation(dishName: string, lines: RecipeIngredientLine[]): string {
  const parts = lines.map((l) => `${l.ingredientName} ${l.qtyPerUnit} ${l.unit}`).join(', ');
  return `Recipe samajh gaya: 1 ${dishName} mein ${parts} lagega. Save karoon? Haan kaho to brain mein add ho jayega, galat hai to sahi quantity batao.`;
}

/**
 * Roman Urdu recipe training parse. Dish ya ingredient ya quantity/unit
 * adhoora ho to needs_clarification, save ka raasta band, andaza nahi.
 */
export function parseRomanUrduRecipeTraining(
  text: string,
  menuItems: Array<{id: string; name: string}>,
  inventoryItems: InventoryItem[],
): RecipeTrainingParse {
  const questions: string[] = [];
  const lower = normalizeNameForMatch(text);
  // Dish: menu naam poora mile to woh, warna "pizza mein" jaisa lafz
  let dish: {id: string; name: string} | null = null;
  const sortedMenu = [...menuItems].sort((a, b) => b.name.length - a.name.length);
  for (const item of sortedMenu) {
    const n = normalizeNameForMatch(item.name);
    if (n && lower.includes(n)) { dish = {id: item.id, name: item.name}; break; }
  }
  if (!dish) {
    const dishWord = lower.match(/\b([a-z]{3,}(?: [a-z]{3,})?)\s+(?:mein|me|ki recipe|ka recipe|recipe)\b/);
    const candidate = dishWord ? cleanIngredientCandidate(dishWord[1]) : '';
    if (candidate) {
      const match = matchByName(candidate, menuItems);
      if (match.ambiguous.length > 1) {
        questions.push(
          `Kaun si dish? ${match.ambiguous.map((x) => x.name).join(' ya ')}? Poora naam batao, andaza nahi lagaunga.`,
        );
      } else if (match.item) {
        dish = {id: match.item.id, name: match.item.name};
      } else {
        questions.push(`"${candidate}" menu mein nahi mili. Dish ka poora menu wala naam batao.`);
      }
    } else {
      questions.push('Kaun si dish ki recipe hai? Dish ka naam batao, maslan Chicken Pizza.');
    }
  }

  const segments = parseQtySegments(text);
  const lines: RecipeIngredientLine[] = [];
  const seen = new Map<string, RecipeIngredientLine>();
  for (const seg of segments) {
    if (!seg.nameCandidate) {
      questions.push(`"${seg.raw}" kis cheez ki quantity hai? Ingredient ka naam batao.`);
      continue;
    }
    // Dish ka naam ingredient segment mein aa jaye to chhoro
    if (dish && normalizeNameForMatch(seg.nameCandidate) === normalizeNameForMatch(dish.name)) continue;
    const match = matchByName(seg.nameCandidate, inventoryItems);
    if (match.ambiguous.length > 1) {
      questions.push(
        `"${seg.nameCandidate}" se kaun si cheez? ${match.ambiguous.map((x) => x.name).join(' ya ')}?`,
      );
      continue;
    }
    if (!match.item) {
      questions.push(
        `"${seg.nameCandidate}" inventory mein nahi hai. Pehle inventory mein ye item add karo ya sahi naam batao, main farzi item nahi banaunga.`,
      );
      continue;
    }
    if (!seg.unit) {
      questions.push(`${match.item.name} kitni? ${seg.qty} gram, kilo, ml ya piece? Unit batao, andaza nahi lagaunga.`);
      continue;
    }
    const qtyError = validateRecipeQty(seg.qty, seg.unit);
    if (qtyError) {
      questions.push(`${match.item.name} ki ${qtyError}.`);
      continue;
    }
    if (!areRecipeUnitsCompatible(seg.unit, match.item.unit)) {
      questions.push(
        `${match.item.name} inventory mein ${match.item.unit} mein hai, tum ne ${seg.unit} kaha. Sahi unit mein quantity batao.`,
      );
      continue;
    }
    const line: RecipeIngredientLine = {
      inventoryItemId: match.item.id,
      ingredientName: match.item.name,
      qtyPerUnit: seg.qty,
      unit: seg.unit,
    };
    const prev = seen.get(match.item.id);
    if (prev && (prev.qtyPerUnit !== line.qtyPerUnit || prev.unit !== line.unit)) {
      questions.push(
        `${match.item.name} do dafa alag quantity mein aayi (${prev.qtyPerUnit} ${prev.unit} aur ${line.qtyPerUnit} ${line.unit}). Kaun si sahi hai?`,
      );
      continue;
    }
    if (!prev) { seen.set(match.item.id, line); lines.push(line); }
  }

  // Ingredient naam aaya lekin quantity nahi: rok kar poochho
  if (segments.length === 0) {
    const mentioned = inventoryItems.filter((inv) => nameMatchScore(lower, inv.name) >= 65);
    if (mentioned.length > 0) {
      for (const inv of mentioned.slice(0, 5)) {
        questions.push(`${inv.name} kitni lagti hai? Quantity aur unit batao, maslan 200 gram.`);
      }
    } else {
      questions.push('Recipe ki quantity samajh nahi aayi. Maslan bolo: pizza mein 200 gram cheese, 50 ml ketchup lagti hai.');
    }
  }

  if (!dish || questions.length > 0 || lines.length === 0) {
    return {
      status: 'needs_clarification',
      dish,
      lines,
      confirmationText: questions.join(' '),
      questions,
    };
  }
  return {
    status: 'needs_confirmation',
    dish,
    lines,
    confirmationText: formatRecipeConfirmation(dish.name, lines),
    questions: [],
  };
}

/** Nayi training purani recipe mein merge: wahi ingredient badle, baqi rahe. */
export function mergeRecipeTraining(
  existing: MenuRecipe | null | undefined,
  dish: {id: string; name: string},
  newLines: RecipeIngredientLine[],
  actor: string,
  nowIso: string,
): MenuRecipe {
  const byId = new Map<string, RecipeIngredientLine>();
  for (const l of existing?.ingredients || []) byId.set(l.inventoryItemId, l);
  for (const l of newLines) byId.set(l.inventoryItemId, l);
  return {
    menuItemId: dish.id,
    menuItemName: dish.name,
    ingredients: Array.from(byId.values()),
    updatedAt: nowIso,
    updatedBy: actor,
    source: 'admin_ai',
    version: (existing?.version || 0) + 1,
  };
}

export interface InventoryAddLine {
  inventoryItemId: string;
  itemName: string;
  qty: number;
  unit: RecipeUnit;
  deltaInStockUnit: number;
  stockUnit: string;
  stockBefore: number;
  stockAfter: number;
}

export interface InventoryAddParse {
  status: 'needs_confirmation' | 'needs_clarification';
  lines: InventoryAddLine[];
  confirmationText: string;
  questions: string[];
}

export function formatInventoryAddConfirmation(lines: InventoryAddLine[], dateKey: string): string {
  const parts = lines
    .map((l) => `${l.itemName} +${l.qty} ${l.unit} (stock ${l.stockBefore} se ${l.stockAfter} ${l.stockUnit})`)
    .join(', ');
  return `Inventory add samajh gaya, tareekh ${dateKey}: ${parts}. Save karoon? Haan kaho to record ban jayega.`;
}

export function parseRomanUrduInventoryAdd(
  text: string,
  inventoryItems: InventoryItem[],
  dateKey = getKarachiDayKeyFromIso(),
): InventoryAddParse {
  const questions: string[] = [];
  const segments = parseQtySegments(text);
  const lines: InventoryAddLine[] = [];
  if (segments.length === 0) {
    questions.push('Inventory mein kya aur kitna add karna hai? Maslan bolo: inventory mein 5 kilo cheese add karo.');
  }
  for (const seg of segments) {
    if (!seg.nameCandidate) {
      questions.push(`"${seg.raw}" kis item ki quantity hai? Item ka naam batao.`);
      continue;
    }
    const match = matchByName(seg.nameCandidate, inventoryItems);
    if (match.ambiguous.length > 1) {
      questions.push(`"${seg.nameCandidate}" se kaun sa item? ${match.ambiguous.map((x) => x.name).join(' ya ')}?`);
      continue;
    }
    if (!match.item) {
      questions.push(
        `"${seg.nameCandidate}" inventory mein nahi hai. Naya item hai to pehle Inventory screen se category, unit aur kam stock had ke saath add karo, main andaza nahi lagaunga.`,
      );
      continue;
    }
    if (!seg.unit) {
      questions.push(`${match.item.name} kitni add karoon? ${seg.qty} gram, kilo, ml ya piece? Unit batao.`);
      continue;
    }
    const qtyError = validateRecipeQty(seg.qty, seg.unit);
    if (qtyError) { questions.push(`${match.item.name} ki ${qtyError}.`); continue; }
    if (!areRecipeUnitsCompatible(seg.unit, match.item.unit)) {
      questions.push(
        `${match.item.name} inventory mein ${match.item.unit} mein hai, tum ne ${seg.unit} kaha. Sahi unit mein quantity batao.`,
      );
      continue;
    }
    const delta = convertRecipeQtyToStockUnit(seg.qty, seg.unit, match.item.unit);
    const before = Number(match.item.currentStock) || 0;
    lines.push({
      inventoryItemId: match.item.id,
      itemName: match.item.name,
      qty: seg.qty,
      unit: seg.unit,
      deltaInStockUnit: delta,
      stockUnit: match.item.unit,
      stockBefore: Number(before.toFixed(3)),
      stockAfter: Number((before + delta).toFixed(3)),
    });
  }
  if (questions.length > 0 || lines.length === 0) {
    return {status: 'needs_clarification', lines, confirmationText: questions.join(' '), questions};
  }
  // Wahi item do dafa aaye (5 kilo cheese aur 3 kilo cheese) to aik line
  // mein jodo, warna aik hi movement ID aur alag stockAfter se save bigarta hai.
  const aggregated = new Map<string, InventoryAddLine>();
  for (const line of lines) {
    const prev = aggregated.get(line.inventoryItemId);
    if (!prev) { aggregated.set(line.inventoryItemId, line); continue; }
    const delta = Number((prev.deltaInStockUnit + line.deltaInStockUnit).toFixed(4));
    aggregated.set(line.inventoryItemId, {
      ...prev,
      qty: delta,
      unit: normalizeRecipeUnit(prev.stockUnit),
      deltaInStockUnit: delta,
      stockAfter: Number((prev.stockBefore + delta).toFixed(3)),
    });
  }
  const finalLines = Array.from(aggregated.values());
  return {
    status: 'needs_confirmation',
    lines: finalLines,
    confirmationText: formatInventoryAddConfirmation(finalLines, dateKey),
    questions: [],
  };
}

/** AI inventory add ka pakka record: item, quantity, unit, date, kis ne add kiya. */
export function buildAiInventoryAddMovements(input: {
  lines: InventoryAddLine[];
  actorEmail: string;
  nowIso: string;
  idempotencyKey: string;
  inventoryItems: InventoryItem[];
}): {movements: StockMovement[]; updatedInventory: InventoryItem[]} {
  const invById = new Map(input.inventoryItems.map((i) => [i.id, i]));
  const perItem = new Map<string, InventoryAddLine>();
  for (const l of input.lines) {
    const prev = perItem.get(l.inventoryItemId);
    if (!prev) { perItem.set(l.inventoryItemId, l); continue; }
    const delta = Number((prev.deltaInStockUnit + l.deltaInStockUnit).toFixed(4));
    perItem.set(l.inventoryItemId, {
      ...prev, qty: delta, unit: normalizeRecipeUnit(prev.stockUnit),
      deltaInStockUnit: delta, stockAfter: Number((prev.stockBefore + delta).toFixed(3)),
    });
  }
  const finalLines = Array.from(perItem.values());
  const movements: StockMovement[] = finalLines.map((l) => ({
    id: `mov_ai_add_${fnvHash(`${input.idempotencyKey}:${l.inventoryItemId}`)}`,
    inventoryItemId: l.inventoryItemId,
    itemName: l.itemName,
    type: 'purchase',
    quantityDelta: l.deltaInStockUnit,
    unitCostPkr: invById.get(l.inventoryItemId)?.costPerUnitPkr || 0,
    notes: `[AI_INVENTORY_ADD] ${l.qty} ${l.unit} add, tareekh ${getKarachiDayKeyFromIso(input.nowIso)}, kis ne add kiya: ${input.actorEmail}`,
    actorEmail: input.actorEmail,
    createdAt: input.nowIso,
  }));
  const updatedInventory = finalLines
    .filter((l) => invById.has(l.inventoryItemId))
    .map((l) => {
      const inv = invById.get(l.inventoryItemId) as InventoryItem;
      const before = Number(inv.currentStock) || 0;
      return {...inv, currentStock: Number((before + l.deltaInStockUnit).toFixed(3)), updatedAt: input.nowIso};
    });
  return {movements, updatedInventory};
}

export function buildOrderReversalMarker(orderId: string): string {
  return `[AUTO_RECIPE_REVERSAL:${orderId}]`;
}

export function isOrderAlreadyReversed(orderId: string, movements: StockMovement[]): boolean {
  if (!orderId) return true;
  const marker = buildOrderReversalMarker(orderId);
  return movements.some((m) => (m.notes || '').includes(marker));
}

export interface RecipeDeductionPlan {
  status:
    | 'deducted'
    | 'duplicate_blocked'
    | 'not_ready'
    | 'cancelled_no_deduction'
    | 'blocked_incomplete'
    | 'no_recipe';
  orderId: string;
  movements: StockMovement[];
  updatedInventory: InventoryItem[];
  lines: Array<OrderRecipeDeductionLine & {stockBefore: number; stockAfter: number}>;
  warnings: string[];
  summaryText: string;
}

/**
 * Tayyar/complete order ka recipe minus plan. Unique order ID marker aur
 * deterministic movement ID se duplicate minus bilkul nahi. Ye pure hisaab
 * hai, save karna caller ka kaam hai (Admin side).
 */
export function planOrderRecipeDeduction(input: {
  order: Pick<OrderRecord, 'id' | 'orderNumber' | 'status' | 'items'>;
  recipes: Record<string, MenuRecipe>;
  inventoryItems: InventoryItem[];
  stockMovements: StockMovement[];
  actorEmail: string;
  nowIso: string;
}): RecipeDeductionPlan {
  const {order, recipes, inventoryItems, stockMovements, actorEmail, nowIso} = input;
  const base: RecipeDeductionPlan = {
    status: 'no_recipe',
    orderId: order.id,
    movements: [],
    updatedInventory: [],
    lines: [],
    warnings: [],
    summaryText: '',
  };
  const statusStr = String(order.status || '').toLowerCase();
  if (statusStr === 'cancelled' || statusStr === 'rejected') {
    return {...base, status: 'cancelled_no_deduction', summaryText: `Order ${order.orderNumber || order.id} cancel hai, recipe minus nahi hoga.`};
  }
  if (!RECIPE_DEDUCTION_STATUSES.has(statusStr)) {
    return {...base, status: 'not_ready', summaryText: `Order ${order.orderNumber || order.id} abhi tayyar nahi (${statusStr}), minus tayyar/complete par hoga.`};
  }
  if (isOrderAlreadyDeducted(order.id, stockMovements)) {
    return {...base, status: 'duplicate_blocked', summaryText: `Order ${order.orderNumber || order.id} ka recipe minus pehle ho chuka hai, dobara minus nahi hoga.`};
  }
  const deltas = computeOrderRecipeDeductions(order, recipes, inventoryItems);
  const missingRecipe = (order.items || [])
    .filter((l) => !findRecipeForOrderItem({menuItemId: l.itemId, name: l.name}, recipes))
    .map((l) => l.name);
  const warnings: string[] = [];
  if (missingRecipe.length > 0) {
    warnings.push(`Recipe nahi mili: ${Array.from(new Set(missingRecipe)).join(', ')}. Admin recipe train kare.`);
  }
  // Partial minus band: koi ingredient inventory mein na ho, unit family
  // mismatch ho ya quantity galat ho to poora minus rukega. Warna marker
  // lag jata aur baad mein theek karke bhi baqi minus kabhi na hota.
  const invCheck = new Map(inventoryItems.map((i) => [i.id, i]));
  const skipped: string[] = [];
  for (const line of order.items || []) {
    const recipe = findRecipeForOrderItem({menuItemId: line.itemId, name: line.name}, recipes);
    if (!recipe) continue;
    const qtyOrdered = Number(line.quantity) || 0;
    if (qtyOrdered <= 0) { skipped.push(`${line.name} quantity galat`); continue; }
    for (const ing of recipe.ingredients) {
      const inv = invCheck.get(ing.inventoryItemId);
      if (!inv) { skipped.push(`${ing.ingredientName} inventory mein nahi`); continue; }
      if (convertRecipeQtyToStockUnit(ing.qtyPerUnit * qtyOrdered, ing.unit, inv.unit) <= 0) {
        skipped.push(`${ing.ingredientName} unit/quantity galat (${ing.qtyPerUnit} ${ing.unit}, stock ${inv.unit})`);
      }
    }
  }
  if (skipped.length > 0) warnings.push(`Minus roka gaya: ${Array.from(new Set(skipped)).join(', ')}.`);
  // Dish ki recipe hi na ho (maslan bottled drink track nahi karna) to woh
  // warning hai, trained dish ka minus nahi rukega. Lekin trained recipe ke
  // andar ingredient ghayab/unit galat ho to partial minus pakka rukega.
  if (skipped.length > 0) {
    return {
      ...base,
      status: 'blocked_incomplete',
      warnings,
      summaryText: `Order ${order.orderNumber || order.id} ka recipe minus adhoora hai, is liye minus nahi hua. ${warnings.join(' ')}`,
    };
  }
  if (deltas.length === 0) {
    return {...base, status: 'no_recipe', warnings, summaryText: `Order ${order.orderNumber || order.id} ki koi recipe nahi mili, minus nahi hua.`};
  }
  const invById = new Map(inventoryItems.map((i) => [i.id, i]));
  const lines = deltas.map((d) => {
    const inv = invById.get(d.inventoryItemId) as InventoryItem;
    const before = Number(inv.currentStock) || 0;
    const after = Number((before + d.deltaInStockUnit).toFixed(3));
    if (after < 0) {
      warnings.push(`${d.ingredientName} stock kam hai: ${before} ${d.stockUnit} tha, minus ke baad ${after} ${d.stockUnit}. Daily lani list mein add karo.`);
    }
    return {...d, stockBefore: Number(before.toFixed(3)), stockAfter: after};
  });
  const movements: StockMovement[] = lines.map((l) => ({
    id: `mov_rec_${fnvHash(`${order.id}:${l.inventoryItemId}`)}`,
    inventoryItemId: l.inventoryItemId,
    itemName: l.ingredientName,
    type: 'consumption',
    quantityDelta: l.deltaInStockUnit,
    unitCostPkr: invById.get(l.inventoryItemId)?.costPerUnitPkr || 0,
    orderId: order.id,
    notes: `${buildOrderDeductionMarker(order.id)} Order #${order.orderNumber || order.id} (${l.rawSummary})`,
    actorEmail,
    createdAt: nowIso,
  }));
  const updatedInventory = lines.map((l) => {
    const inv = invById.get(l.inventoryItemId) as InventoryItem;
    return {...inv, currentStock: l.stockAfter, updatedAt: nowIso};
  });
  const summaryText = lines
    .map((l) => `${l.ingredientName} ${l.deltaInStockUnit} ${l.stockUnit} (stock ${l.stockBefore} se ${l.stockAfter})`)
    .join(', ');
  return {status: 'deducted', orderId: order.id, movements, updatedInventory, lines, warnings, summaryText};
}

export interface RecipeReversalPlan {
  status: 'reversed' | 'duplicate_blocked' | 'nothing_to_return' | 'not_cancelled';
  orderId: string;
  movements: StockMovement[];
  updatedInventory: InventoryItem[];
  summaryText: string;
}

/**
 * Cancel rule saaf: minus tayyar par hua tha to cancel par wahi quantity
 * aik dafa wapas add. Tayyar se pehle cancel ho to minus hua hi nahi, wapas
 * bhi kuch nahi. Dobara cancel/retry par doosra wapas bilkul nahi.
 */
export function planCancelledOrderRecipeReversal(input: {
  order: Pick<OrderRecord, 'id' | 'orderNumber' | 'status'>;
  inventoryItems: InventoryItem[];
  stockMovements: StockMovement[];
  actorEmail: string;
  nowIso: string;
}): RecipeReversalPlan {
  const {order, inventoryItems, stockMovements, actorEmail, nowIso} = input;
  const base: RecipeReversalPlan = {
    status: 'nothing_to_return',
    orderId: order.id,
    movements: [],
    updatedInventory: [],
    summaryText: '',
  };
  const statusStr = String(order.status || '').toLowerCase();
  if (statusStr !== 'cancelled' && statusStr !== 'rejected') {
    return {...base, status: 'not_cancelled', summaryText: `Order ${order.orderNumber || order.id} cancel nahi hai, wapas add nahi hoga.`};
  }
  if (isOrderAlreadyReversed(order.id, stockMovements)) {
    return {...base, status: 'duplicate_blocked', summaryText: `Order ${order.orderNumber || order.id} ka stock pehle wapas ho chuka hai, dobara wapas nahi hoga.`};
  }
  const marker = buildOrderDeductionMarker(order.id);
  const deductions = stockMovements.filter(
    (m) => (m.notes || '').includes(marker) && Number(m.quantityDelta) < 0,
  );
  if (deductions.length === 0) {
    return {...base, summaryText: `Order ${order.orderNumber || order.id} ka minus hua hi nahi tha, wapas add kuch nahi.`};
  }
  const invById = new Map(inventoryItems.map((i) => [i.id, i]));
  const perItem = new Map<string, number>();
  for (const m of deductions) {
    perItem.set(m.inventoryItemId, Number(((perItem.get(m.inventoryItemId) || 0) + Math.abs(Number(m.quantityDelta) || 0)).toFixed(4)));
  }
  const movements: StockMovement[] = [];
  const updatedInventory: InventoryItem[] = [];
  const parts: string[] = [];
  for (const [inventoryItemId, qtyBack] of perItem.entries()) {
    const inv = invById.get(inventoryItemId);
    const name = inv?.name || deductions.find((m) => m.inventoryItemId === inventoryItemId)?.itemName || inventoryItemId;
    movements.push({
      id: `mov_rec_rev_${fnvHash(`${order.id}:${inventoryItemId}`)}`,
      inventoryItemId,
      itemName: name,
      type: 'return',
      quantityDelta: qtyBack,
      unitCostPkr: inv?.costPerUnitPkr || 0,
      orderId: order.id,
      notes: `${buildOrderReversalMarker(order.id)} Order #${order.orderNumber || order.id} cancel, recipe stock wapas`,
      actorEmail,
      createdAt: nowIso,
    });
    if (inv) {
      const before = Number(inv.currentStock) || 0;
      const after = Number((before + qtyBack).toFixed(3));
      updatedInventory.push({...inv, currentStock: after, updatedAt: nowIso});
      parts.push(`${name} +${qtyBack} ${inv.unit} (stock ${before} se ${after})`);
    } else {
      parts.push(`${name} +${qtyBack}`);
    }
  }
  return {
    status: 'reversed',
    orderId: order.id,
    movements,
    updatedInventory,
    summaryText: `Cancel par stock wapas: ${parts.join(', ')}.`,
  };
}

export interface DailyShoppingListRow {
  inventoryItemId: string;
  name: string;
  unit: string;
  currentStock: number;
  minThreshold: number;
  deficit: number;
  suggestedQty: number;
}

/** Kam stock daily lani list: threshold hisaab, deficit pakka number. */
export function buildDailyShoppingList(inventoryItems: InventoryItem[]): DailyShoppingListRow[] {
  return inventoryItems
    .filter((i) => {
      const current = Number(i.currentStock);
      const threshold = Number(i.minThreshold);
      if (!Number.isFinite(current) || !Number.isFinite(threshold)) return false;
      // Threshold set hi na ho (0) aur stock 0 ho to farzi lana nahi banta.
      // Stock minus mein ho to threshold 0 par bhi lana pakka hai.
      return current <= threshold && (threshold > 0 || current < 0);
    })
    .map((i) => {
      const current = Number(i.currentStock) || 0;
      const threshold = Number(i.minThreshold) || 0;
      const deficit = Number((threshold - current).toFixed(3));
      const suggestedQty = deficit > 0 ? Math.ceil(deficit) : 0;
      return {
        inventoryItemId: i.id,
        name: i.name,
        unit: i.unit,
        currentStock: Number(current.toFixed(3)),
        minThreshold: threshold,
        deficit,
        suggestedQty,
      };
    })
    .sort((a, b) => b.deficit - a.deficit);
}

export function formatDailyShoppingListRomanUrdu(rows: DailyShoppingListRow[], dateKey: string): string {
  if (rows.length === 0) {
    return `Aaj ${dateKey} koi cheez kam nahi hai, daily lani list khali hai.`;
  }
  const parts = rows.map((r) =>
    r.suggestedQty > 0
      ? `${r.name}: stock ${r.currentStock} ${r.unit}, kam had ${r.minThreshold} ${r.unit}, kam az kam ${r.suggestedQty} ${r.unit} lana hai`
      : `${r.name}: stock ${r.currentStock} ${r.unit}, bilkul kam had ${r.minThreshold} ${r.unit} par hai, aaj la lo, kitna lana hai data se tay nahi`,
  );
  return `Daily lani list ${dateKey}, kul ${rows.length} cheez kam hai. ${parts.join('. ')}.`;
}
