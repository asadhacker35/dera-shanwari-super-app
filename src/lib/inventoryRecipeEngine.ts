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
  const stockUnit = normalizeRecipeUnit(stockUnitRaw);
  if (recipeUnit === stockUnit) return Number(safeQty.toFixed(4));
  if (recipeUnit === 'g' && stockUnit === 'kg') return Number((safeQty / 1000).toFixed(4));
  if (recipeUnit === 'kg' && stockUnit === 'g') return Number((safeQty * 1000).toFixed(4));
  if (recipeUnit === 'ml' && stockUnit === 'ltr') return Number((safeQty / 1000).toFixed(4));
  if (recipeUnit === 'ltr' && stockUnit === 'ml') return Number((safeQty * 1000).toFixed(4));
  return Number(safeQty.toFixed(4));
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
      isLow: inv.currentStock <= inv.minThreshold,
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
