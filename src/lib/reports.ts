import {
  FOOD_DEPARTMENTS,
  MENU_PRIMARY_CATEGORIES,
  resolveFoodDepartment,
  resolveMenuClassification,
  type AttendanceRecord,
  type CustomerRecord,
  type DailyReportRecord,
  type DiningTable,
  type ExpenseRecord,
  type FoodDepartment,
  type InventoryItem,
  type KhataTransaction,
  type MenuItem,
  type MenuPrimaryCategory,
  type OrderRecord,
  type RestaurantSettings,
  type StockMovement,
} from '../types';
import {compareDateDesc, formatKarachiTime, formatPkr, getKarachiDateKey} from './format';

export interface DepartmentItemSale {
  name: string;
  qty: number;
  revPkr: number;
}

export interface DepartmentSalesSummary {
  department: FoodDepartment;
  urduLabel: string;
  totalSalesPkr: number;
  totalQty: number;
  ordersCount: number;
  sharePercent: number;
  items: DepartmentItemSale[];
}

export const DEPARTMENT_URDU_LABELS: Record<FoodDepartment, string> = {
  'Pakistani Food': 'پاکستانی فوڈ',
  'Fast Food': 'فاسٹ فوڈ',
  Tandoor: 'تندور',
  'Bar Food': 'بار فوڈ',
};

export interface CategorySalesSummary {
  category: MenuPrimaryCategory;
  totalSalesPkr: number;
  totalQty: number;
  ordersCount: number;
  sharePercent: number;
  items: DepartmentItemSale[];
}

export interface CategorySalesReport {
  categories: CategorySalesSummary[];
  karahiBreakdown: {
    totalSalesPkr: number;
    totalQty: number;
    ordersCount: number;
    shareOfPakistaniPercent: number;
    items: DepartmentItemSale[];
  };
  grandTotalPkr: number;
  grandTotalQty: number;
}

export function computeCategorySalesReport(
  orders: OrderRecord[],
  menuItems: MenuItem[] = [],
): CategorySalesReport {
  const validOrders = orders.filter((o) => o.status !== 'cancelled');
  const menuById = new Map(menuItems.map((m) => [m.id, m]));
  const menuByName = new Map(menuItems.map((m) => [m.name.trim().toLowerCase(), m]));

  const catState = new Map<
    MenuPrimaryCategory,
    {
      totalSalesPkr: number;
      totalQty: number;
      orderIds: Set<string>;
      items: Map<string, DepartmentItemSale>;
    }
  >();

  for (const cat of MENU_PRIMARY_CATEGORIES) {
    catState.set(cat, {
      totalSalesPkr: 0,
      totalQty: 0,
      orderIds: new Set<string>(),
      items: new Map<string, DepartmentItemSale>(),
    });
  }

  let karahiSalesPkr = 0;
  let karahiQty = 0;
  const karahiOrderIds = new Set<string>();
  const karahiItems = new Map<string, DepartmentItemSale>();

  let grandTotalPkr = 0;
  let grandTotalQty = 0;

  for (const ord of validOrders) {
    for (const li of ord.items || []) {
      const baseName = li.name.replace(/\s*\([^)]*\)\s*$/, '').trim().toLowerCase();
      const matchedMenu =
        (li.itemId ? menuById.get(li.itemId) : undefined) ||
        menuByName.get(li.name.trim().toLowerCase()) ||
        menuByName.get(baseName);

      const cls = resolveMenuClassification({
        name: li.name,
        categoryName: matchedMenu?.categoryName,
        primaryCategory: matchedMenu?.primaryCategory,
        subcategory: matchedMenu?.subcategory,
        department: matchedMenu?.department || li.department,
      });

      const bucket = catState.get(cls.primaryCategory)!;
      const qty = Number(li.quantity) || 1;
      const rev = Number(li.lineTotalPkr) || (Number(li.unitPricePkr) || 0) * qty;
      bucket.totalQty += qty;
      bucket.totalSalesPkr += rev;
      bucket.orderIds.add(ord.id);
      grandTotalPkr += rev;
      grandTotalQty += qty;

      const prevItem = bucket.items.get(li.name) || {name: li.name, qty: 0, revPkr: 0};
      prevItem.qty += qty;
      prevItem.revPkr += rev;
      bucket.items.set(li.name, prevItem);

      if (cls.primaryCategory === 'Pakistani Food' && cls.subcategory === 'Karahi') {
        karahiSalesPkr += rev;
        karahiQty += qty;
        karahiOrderIds.add(ord.id);
        const kPrev = karahiItems.get(li.name) || {name: li.name, qty: 0, revPkr: 0};
        kPrev.qty += qty;
        kPrev.revPkr += rev;
        karahiItems.set(li.name, kPrev);
      }
    }
  }

  const categories = MENU_PRIMARY_CATEGORIES.map((category) => {
    const b = catState.get(category)!;
    return {
      category,
      totalSalesPkr: b.totalSalesPkr,
      totalQty: b.totalQty,
      ordersCount: b.orderIds.size,
      sharePercent: grandTotalPkr > 0 ? Math.round((b.totalSalesPkr / grandTotalPkr) * 100) : 0,
      items: Array.from(b.items.values()).sort((a, bItem) => bItem.revPkr - a.revPkr || bItem.qty - a.qty),
    };
  });

  const pakTotal = catState.get('Pakistani Food')?.totalSalesPkr || 0;

  return {
    categories,
    karahiBreakdown: {
      totalSalesPkr: karahiSalesPkr,
      totalQty: karahiQty,
      ordersCount: karahiOrderIds.size,
      shareOfPakistaniPercent: pakTotal > 0 ? Math.round((karahiSalesPkr / pakTotal) * 100) : 0,
      items: Array.from(karahiItems.values()).sort((a, b) => b.revPkr - a.revPkr || b.qty - a.qty),
    },
    grandTotalPkr,
    grandTotalQty,
  };
}

export function computeDepartmentSalesBreakdown(
  orders: OrderRecord[],
  menuItems: MenuItem[] = [],
): DepartmentSalesSummary[] {
  const validOrders = orders.filter((o) => o.status !== 'cancelled');
  const menuById = new Map(menuItems.map((m) => [m.id, m]));
  const menuByName = new Map(menuItems.map((m) => [m.name.trim().toLowerCase(), m]));

  const deptState = new Map<
    FoodDepartment,
    {
      totalSalesPkr: number;
      totalQty: number;
      orderIds: Set<string>;
      items: Map<string, DepartmentItemSale>;
    }
  >();

  for (const dept of FOOD_DEPARTMENTS) {
    deptState.set(dept, {
      totalSalesPkr: 0,
      totalQty: 0,
      orderIds: new Set<string>(),
      items: new Map<string, DepartmentItemSale>(),
    });
  }

  let grandTotalPkr = 0;

  for (const ord of validOrders) {
    for (const li of ord.items || []) {
      const baseName = li.name.replace(/\s*\([^)]*\)\s*$/, '').trim().toLowerCase();
      const matchedMenu =
        (li.itemId ? menuById.get(li.itemId) : undefined) ||
        menuByName.get(li.name.trim().toLowerCase()) ||
        menuByName.get(baseName);

      const dept = resolveFoodDepartment({
        name: li.name,
        categoryName: matchedMenu?.categoryName,
        department: matchedMenu?.department,
      });

      const bucket = deptState.get(dept)!;
      const qty = Number(li.quantity) || 1;
      const rev = Number(li.lineTotalPkr) || (Number(li.unitPricePkr) || 0) * qty;
      bucket.totalQty += qty;
      bucket.totalSalesPkr += rev;
      bucket.orderIds.add(ord.id);
      grandTotalPkr += rev;

      const prevItem = bucket.items.get(li.name) || {name: li.name, qty: 0, revPkr: 0};
      prevItem.qty += qty;
      prevItem.revPkr += rev;
      bucket.items.set(li.name, prevItem);
    }
  }

  return FOOD_DEPARTMENTS.map((dept) => {
    const b = deptState.get(dept)!;
    return {
      department: dept,
      urduLabel: DEPARTMENT_URDU_LABELS[dept],
      totalSalesPkr: b.totalSalesPkr,
      totalQty: b.totalQty,
      ordersCount: b.orderIds.size,
      sharePercent: grandTotalPkr > 0 ? Math.round((b.totalSalesPkr / grandTotalPkr) * 100) : 0,
      items: Array.from(b.items.values()).sort((a, bItem) => bItem.revPkr - a.revPkr || bItem.qty - a.qty),
    };
  });
}

export interface StationOrderTicket {
  orderId: string;
  orderNumber: string;
  source: string;
  orderType: OrderRecord['orderType'];
  tableLabel?: string;
  customerName?: string;
  status: OrderRecord['status'];
  createdAt: string;
  items: {name: string; quantity: number; unitPricePkr: number; lineTotalPkr: number}[];
  totalPieces: number;
  totalPkr: number;
}

export interface TandoorOperationalMetrics {
  totalPieces: number;
  rotiCount: number;
  naanCount: number;
  parathaCount: number;
  otherCount: number;
  totalSalesPkr: number;
  avgRatePkr: number;
  gramsPerPiece: number;
  estimatedFlourGrams: number;
  estimatedFlourKg: number;
  estimated20KgBags: number;
  activeQueue: StationOrderTicket[];
  items: DepartmentItemSale[];
}

export function formatOrderSourceLabel(channel?: string): string {
  switch (channel) {
    case 'customer_web':
      return 'Customer Website';
    case 'counter_app':
    case 'pos_walkin':
      return 'Counter POS';
    case 'waiter_app':
      return 'Waiter App';
    case 'whatsapp':
      return 'WhatsApp';
    case 'phone_call':
      return 'Phone Call';
    default:
      return 'POS / Direct';
  }
}

export function computeStationLiveQueues(
  orders: OrderRecord[],
  menuItems: MenuItem[] = [],
): Record<FoodDepartment, StationOrderTicket[]> {
  const menuById = new Map(menuItems.map((m) => [m.id, m]));
  const menuByName = new Map(menuItems.map((m) => [m.name.trim().toLowerCase(), m]));

  const queues: Record<FoodDepartment, StationOrderTicket[]> = {
    'Pakistani Food': [],
    'Fast Food': [],
    'Bar Food': [],
    Tandoor: [],
  };

  const activeStatuses = new Set<OrderRecord['status']>([
    'pending',
    'accepted',
    'preparing',
    'ready',
    'dispatched',
  ]);

  const sortedActive = orders
    .filter((o) => activeStatuses.has(o.status))
    .sort((a, b) => compareDateDesc(a.createdAt, b.createdAt));

  for (const ord of sortedActive) {
    const grouped = new Map<
      FoodDepartment,
      {name: string; quantity: number; unitPricePkr: number; lineTotalPkr: number}[]
    >();

    for (const li of ord.items || []) {
      const baseName = li.name.replace(/\s*\([^)]*\)\s*$/, '').trim().toLowerCase();
      const matchedMenu =
        (li.itemId ? menuById.get(li.itemId) : undefined) ||
        menuByName.get(li.name.trim().toLowerCase()) ||
        menuByName.get(baseName);

      const dept = resolveFoodDepartment({
        name: li.name,
        categoryName: matchedMenu?.categoryName,
        department: matchedMenu?.department || li.department,
      });

      const qty = Number(li.quantity) || 1;
      const unitPricePkr = Number(li.unitPricePkr) || 0;
      const lineTotalPkr = Number(li.lineTotalPkr) || unitPricePkr * qty;
      const list = grouped.get(dept) || [];
      list.push({name: li.name, quantity: qty, unitPricePkr, lineTotalPkr});
      grouped.set(dept, list);
    }

    for (const [dept, stationItems] of grouped.entries()) {
      queues[dept].push({
        orderId: ord.id,
        orderNumber: ord.orderNumber || ord.id.slice(0, 8),
        source: formatOrderSourceLabel(ord.channel),
        orderType: ord.orderType,
        tableLabel: ord.tableLabel,
        customerName: ord.customerName,
        status: ord.status,
        createdAt: ord.createdAt,
        items: stationItems,
        totalPieces: stationItems.reduce((s, i) => s + i.quantity, 0),
        totalPkr: stationItems.reduce((s, i) => s + i.lineTotalPkr, 0),
      });
    }
  }

  return queues;
}

export function computeTandoorMetrics(
  orders: OrderRecord[],
  menuItems: MenuItem[] = [],
  gramsPerPiece = 110,
): TandoorOperationalMetrics {
  const validOrders = orders.filter((o) => o.status !== 'cancelled');
  const menuById = new Map(menuItems.map((m) => [m.id, m]));
  const menuByName = new Map(menuItems.map((m) => [m.name.trim().toLowerCase(), m]));

  let totalPieces = 0;
  let rotiCount = 0;
  let naanCount = 0;
  let parathaCount = 0;
  let otherCount = 0;
  let totalSalesPkr = 0;
  const itemMap = new Map<string, DepartmentItemSale>();

  for (const ord of validOrders) {
    for (const li of ord.items || []) {
      const baseName = li.name.replace(/\s*\([^)]*\)\s*$/, '').trim().toLowerCase();
      const matchedMenu =
        (li.itemId ? menuById.get(li.itemId) : undefined) ||
        menuByName.get(li.name.trim().toLowerCase()) ||
        menuByName.get(baseName);

      const dept = resolveFoodDepartment({
        name: li.name,
        categoryName: matchedMenu?.categoryName,
        department: matchedMenu?.department || li.department,
      });

      if (dept !== 'Tandoor') continue;

      const qty = Number(li.quantity) || 1;
      const rev = Number(li.lineTotalPkr) || (Number(li.unitPricePkr) || 0) * qty;
      totalPieces += qty;
      totalSalesPkr += rev;

      const lower = li.name.toLowerCase();
      if (/\b(naan|nan|kulcha|sheermal|taftan|roghni|rogni)\b/i.test(lower)) {
        naanCount += qty;
      } else if (/\bparatha\b/i.test(lower)) {
        parathaCount += qty;
      } else if (/\b(roti|chapati|khamiri)\b/i.test(lower)) {
        rotiCount += qty;
      } else {
        otherCount += qty;
      }

      const prev = itemMap.get(li.name) || {name: li.name, qty: 0, revPkr: 0};
      prev.qty += qty;
      prev.revPkr += rev;
      itemMap.set(li.name, prev);
    }
  }

  const safeGrams = Math.max(50, Math.min(300, Math.round(Number(gramsPerPiece) || 110)));
  const estimatedFlourGrams = totalPieces * safeGrams;
  const estimatedFlourKg = Math.round((estimatedFlourGrams / 1000) * 100) / 100;
  const estimated20KgBags = Math.round((estimatedFlourKg / 20) * 100) / 100;
  const avgRatePkr = totalPieces > 0 ? Math.round(totalSalesPkr / totalPieces) : 0;
  const activeQueue = computeStationLiveQueues(orders, menuItems).Tandoor;

  return {
    totalPieces,
    rotiCount,
    naanCount,
    parathaCount,
    otherCount,
    totalSalesPkr,
    avgRatePkr,
    gramsPerPiece: safeGrams,
    estimatedFlourGrams,
    estimatedFlourKg,
    estimated20KgBags,
    activeQueue,
    items: Array.from(itemMap.values()).sort((a, b) => b.qty - a.qty || b.revPkr - a.revPkr),
  };
}

export interface TablePeriodStat {
  tableId: string;
  tableNumber: string;
  tableLabel: string;
  floorName: string;
  seats: number;
  status: DiningTable['status'];
  ordersCount: number;
  guestsCount: number;
  salesPkr: number;
  lastOrderAt?: string;
  orders: OrderRecord[];
}

export function computeTablePeriodStats(
  tables: DiningTable[],
  orders: OrderRecord[],
  startKey: string,
  endKey: string,
): TablePeriodStat[] {
  const statsMap = new Map<string, TablePeriodStat>();

  for (const tb of tables) {
    statsMap.set(tb.id, {
      tableId: tb.id,
      tableNumber: tb.number,
      tableLabel: `Table ${tb.number}`,
      floorName: tb.floorName || 'Hall',
      seats: tb.seats || 4,
      status: tb.status,
      ordersCount: 0,
      guestsCount: 0,
      salesPkr: 0,
      orders: [],
    });
  }

  for (const o of orders) {
    if (o.status === 'cancelled') continue;
    const dk = getKarachiDateKey(o.createdAt ?? '');
    if (!dk || dk < startKey || dk > endKey) continue;

    let targetStat = o.tableId ? statsMap.get(o.tableId) : undefined;
    if (!targetStat && o.tableLabel) {
      const normalized = o.tableLabel.toLowerCase().replace(/[^a-z0-9]/g, '');
      for (const s of statsMap.values()) {
        if (`table${s.tableNumber.toLowerCase()}` === normalized) {
          targetStat = s;
          break;
        }
      }
    }

    if (!targetStat && o.orderType === 'dine_in' && (o.tableId || o.tableLabel)) {
      const id = o.tableId || o.tableLabel || 'unknown_table';
      targetStat = {
        tableId: id,
        tableNumber: (o.tableLabel || id).replace(/^table\s*/i, ''),
        tableLabel: o.tableLabel || id,
        floorName: 'Hall',
        seats: 4,
        status: 'free',
        ordersCount: 0,
        guestsCount: 0,
        salesPkr: 0,
        orders: [],
      };
      statsMap.set(id, targetStat);
    }

    if (targetStat) {
      targetStat.ordersCount += 1;
      targetStat.guestsCount += o.guestCount && o.guestCount > 0 ? o.guestCount : 1;
      targetStat.salesPkr += o.totalPkr || 0;
      targetStat.orders.push(o);
      if (!targetStat.lastOrderAt || (o.createdAt || '') > targetStat.lastOrderAt) {
        targetStat.lastOrderAt = o.createdAt;
      }
    }
  }

  return Array.from(statsMap.values()).sort((a, b) =>
    a.tableNumber.localeCompare(b.tableNumber, undefined, {numeric: true}),
  );
}

export function exportCsvFile(filename: string, headers: string[], rows: (string | number)[][]) {
  const escape = (val: string | number) => {
    const s = String(val ?? '');
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const csv = [headers.map(escape).join(','), ...rows.map((r) => r.map(escape).join(','))].join('\n');
  const blob = new Blob([csv], {type: 'text/csv;charset=utf-8;'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function generateOperationsPdfReport(params: {
  title: string;
  periodLabel: string;
  settings: RestaurantSettings;
  orders: OrderRecord[];
  expenses: ExpenseRecord[];
  attendance: AttendanceRecord[];
  inventory: InventoryItem[];
  movements: StockMovement[];
  estimatedCogsPkr: number | null;
  menuItems?: MenuItem[];
  tableStats?: TablePeriodStat[];
  cashDrawer?: {
    openingCashPkr: number;
    cashSalesPkr: number;
    digitalSalesPkr: number;
    cashOutExpensesPkr: number;
    expectedCashInDrawerPkr: number;
  };
  fileName?: string;
}) {
  void (async () => {
  const {jsPDF} = await import('jspdf');
  const {
    title,
    periodLabel,
    settings,
    orders,
    expenses,
    attendance,
    inventory,
    movements,
    estimatedCogsPkr,
    menuItems,
    tableStats,
    cashDrawer,
    fileName,
  } = params;
  const doc = new jsPDF();
  let y = 16;

  const line = (text: string, size = 10, bold = false) => {
    if (y > 276) {
      doc.addPage();
      y = 16;
    }
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    doc.text(text, 14, y);
    y += size * 0.55 + 2;
  };

  line(`${settings.name} — ${title}`, 15, true);
  line(`Period: ${periodLabel} · Timezone: Asia/Karachi · Generated: ${formatKarachiTime(new Date().toISOString())}`, 9);
  y += 3;

  const validOrders = orders.filter((o) => o.status !== 'cancelled');
  const grossSales = validOrders.reduce((s, o) => s + o.subtotalPkr, 0);
  const discounts = validOrders.reduce((s, o) => s + o.discountPkr, 0);
  const deliveryFees = validOrders.reduce((s, o) => s + o.deliveryFeePkr, 0);
  const netSales = validOrders.reduce((s, o) => s + o.totalPkr, 0);
  const totalExpenses = expenses.reduce((s, e) => s + e.amountPkr, 0);
  const totalGuests = validOrders
    .filter((o) => o.orderType === 'dine_in')
    .reduce((s, o) => s + (o.guestCount && o.guestCount > 0 ? o.guestCount : 1), 0);

  line('1. Sales, Guests & Financial Summary (Cancelled Excluded)', 12, true);
  line(`Valid Orders: ${validOrders.length} (Cancelled Auto-Excluded: ${orders.length - validOrders.length}) | Dine-In Guests: ${totalGuests}`);
  line(`Gross Item Sales: ${formatPkr(grossSales)} | Discounts: ${formatPkr(discounts)} | Delivery Fees: ${formatPkr(deliveryFees)}`);
  line(`Net Collected/Billed Sales: ${formatPkr(netSales)}`);
  line(`Total Recorded Expenses: ${formatPkr(totalExpenses)}`);
  if (estimatedCogsPkr !== null) {
    const netProfit = netSales - totalExpenses - estimatedCogsPkr;
    line(`Known Menu Cost (COGS): ${formatPkr(estimatedCogsPkr)} | Est. Net Profit: ${formatPkr(netProfit)}`);
  } else {
    line('Profit Note: Cost price is missing on one or more menu items; sales are not labeled as profit.');
  }

  if (cashDrawer) {
    y += 3;
    line('2. Cash Drawer (Daraj) & Payment Breakdown', 12, true);
    line(`Opening Cash in Drawer (Float): ${formatPkr(cashDrawer.openingCashPkr)}`);
    line(`Cash Sales (+): ${formatPkr(cashDrawer.cashSalesPkr)} | Online/Digital Sales (EasyPaisa/JazzCash/Card): ${formatPkr(cashDrawer.digitalSalesPkr)}`);
    line(`Cash Out / Drawer Expenses (-): ${formatPkr(cashDrawer.cashOutExpensesPkr)}`);
    line(`TOTAL CASH IN DRAWER (DARAJ): ${formatPkr(cashDrawer.expectedCashInDrawerPkr)}`, 11, true);
  }

  y += 3;
  line(`${cashDrawer ? '3' : '2'}. Channel & Order Type Breakdown`, 12, true);
  const channels = ['pos_walkin', 'whatsapp', 'customer_web', 'phone_call'] as const;
  for (const ch of channels) {
    const chOrders = validOrders.filter((o) => o.channel === ch);
    const sum = chOrders.reduce((s, o) => s + o.totalPkr, 0);
    line(`- ${ch}: ${chOrders.length} orders · ${formatPkr(sum)}`);
  }
  const orderTypes = ['dine_in', 'takeaway', 'delivery'] as const;
  for (const ot of orderTypes) {
    const otOrders = validOrders.filter((o) => o.orderType === ot);
    line(`- ${ot.toUpperCase()}: ${otOrders.length} orders · ${formatPkr(otOrders.reduce((s, o) => s + o.totalPkr, 0))}`);
  }

  if (tableStats && tableStats.length > 0) {
    y += 3;
    line(`${cashDrawer ? '4' : '3'}. Table-Wise Guests, Orders & Sales History`, 12, true);
    for (const tb of tableStats) {
      line(
        `- ${tb.tableLabel} (${tb.floorName}): ${tb.guestsCount} guests · ${tb.ordersCount} order(s) · ${formatPkr(tb.salesPkr)}`,
      );
    }
  }

  y += 3;
  line('4-Department Separate Sales Breakdown (Pakistani · Fast Food · Tandoor · Bar Food)', 12, true);
  const deptBreakdown = computeDepartmentSalesBreakdown(validOrders, menuItems || []);
  for (const dept of deptBreakdown) {
    line(
      `${dept.department.toUpperCase()}: ${dept.totalQty} items sold · ${dept.ordersCount} order(s) · ${formatPkr(dept.totalSalesPkr)} (${dept.sharePercent}%)`,
      10,
      true,
    );
    if (dept.items.length === 0) {
      line('   - No sales in this section.', 9);
    } else {
      for (const item of dept.items.slice(0, 20)) {
        line(`   - ${item.name}: ${item.qty} pcs · ${formatPkr(item.revPkr)}`, 9);
      }
    }
  }

  y += 3;
  line('5-Category Sales Report (Fast Food · Tandoor · Bar Food · BBQ · Pakistani Food / Karahi)', 12, true);
  const catReport = computeCategorySalesReport(validOrders, menuItems || []);
  for (const cat of catReport.categories) {
    line(
      `- ${cat.category}: ${cat.totalQty} pcs · ${cat.ordersCount} order(s) · ${formatPkr(cat.totalSalesPkr)} (${cat.sharePercent}%)`,
      10,
      cat.category === 'Pakistani Food' || cat.category === 'BBQ',
    );
    if (cat.category === 'Pakistani Food') {
      line(
        `   > Karahi Subcategory: ${catReport.karahiBreakdown.totalQty} pcs · ${catReport.karahiBreakdown.ordersCount} order(s) · ${formatPkr(catReport.karahiBreakdown.totalSalesPkr)} (${catReport.karahiBreakdown.shareOfPakistaniPercent}% of Pakistani Food)`,
        9,
        true,
      );
    }
  }

  y += 3;
  line(`${cashDrawer ? '5' : '4'}. Top Dishes Sold in Period`, 12, true);
  const dishTotals = new Map<string, {name: string; qty: number; rev: number}>();
  for (const o of validOrders) {
    for (const li of o.items) {
      const prev = dishTotals.get(li.name) || {name: li.name, qty: 0, rev: 0};
      prev.qty += li.quantity;
      prev.rev += li.lineTotalPkr;
      dishTotals.set(li.name, prev);
    }
  }
  const topDishes = Array.from(dishTotals.values())
    .sort((a, b) => b.qty - a.qty)
    .slice(0, 12);
  if (topDishes.length === 0) {
    line('- No dish sales recorded in this period.');
  } else {
    for (const d of topDishes) {
      line(`- ${d.name}: ${d.qty} sold · ${formatPkr(d.rev)}`);
    }
  }

  y += 3;
  line(`${cashDrawer ? '6' : '5'}. Staff Attendance Summary`, 12, true);
  const present = attendance.filter((a) => a.status === 'present').length;
  const halfDay = attendance.filter((a) => a.status === 'half_day').length;
  const late = attendance.filter((a) => a.status === 'late').length;
  const absent = attendance.filter((a) => a.status === 'absent').length;
  line(`Records: ${attendance.length} (Present: ${present}, Late: ${late}, Half-day: ${halfDay}, Absent: ${absent})`);

  y += 3;
  line(`${cashDrawer ? '7' : '6'}. Inventory & Daily Stock Updates`, 12, true);
  const lowStock = inventory.filter((i) => i.currentStock <= i.minThreshold);
  line(`Tracked Ingredients: ${inventory.length} | Low Stock Alerts: ${lowStock.length} | Stock Movements in Period: ${movements.length}`);
  for (const low of lowStock.slice(0, 12)) {
    line(`  * LOW: ${low.name} (${low.currentStock} ${low.unit}, min ${low.minThreshold})`);
  }

  doc.save(
    fileName || `dera-shanwari-report-${periodLabel.replace(/[^a-zA-Z0-9_-]+/g, '_')}.pdf`,
  );
  })();
}

export function downloadDailyReportArchivePdf(report: DailyReportRecord, settings: RestaurantSettings) {
  void (async () => {
  const {jsPDF} = await import('jspdf');
  const doc = new jsPDF();
  let y = 16;

  const line = (text: string, size = 10, bold = false) => {
    if (y > 276) {
      doc.addPage();
      y = 16;
    }
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    doc.text(text, 14, y);
    y += size * 0.55 + 2;
  };

  line(`${settings.name} — DAILY CLOSING REPORT`, 15, true);
  line(`Business Cycle: ${report.businessDateLabel} (Closing: ${report.closingTimeLabel})`, 9);
  line(`Saved At: ${formatKarachiTime(report.createdAt)} · Mode: ${report.triggerMode === 'auto_closing' ? 'Automatic Closing' : 'Manual Close'}`, 9);
  y += 3;

  line('1. Daily Sales & Orders Summary (Cancelled Excluded)', 12, true);
  line(`Total Completed/Valid Orders: ${report.totalOrders} | Excluded Cancelled Orders: ${report.cancelledOrdersCount}`);
  line(`Dine-In Guests Served: ${report.dineInGuests}`);
  line(`Gross Item Sales: ${formatPkr(report.grossSalesPkr)} | Discounts: ${formatPkr(report.discountsPkr)} | Delivery Fees: ${formatPkr(report.deliveryFeesPkr)}`);
  line(`Total Net Sales: ${formatPkr(report.netSalesPkr)}`, 11, true);

  y += 3;
  line('2. Cash Drawer (Daraj) Balance', 12, true);
  line(`Opening Cash Float: ${formatPkr(report.openingCashPkr)}`);
  line(`Cash Sales (+): ${formatPkr(report.cashSalesPkr)} | Online/Digital Sales: ${formatPkr(report.digitalSalesPkr)}`);
  line(`Cash Out / Drawer Expenses (-): ${formatPkr(report.cashOutExpensesPkr)} (Total Expenses: ${formatPkr(report.totalExpensesPkr)})`);
  line(`Total Cash in Drawer (Daraj): ${formatPkr(report.expectedCashInDrawerPkr)}`, 11, true);

  if (report.tableBreakdown.length > 0) {
    y += 3;
    line('3. Table-Wise Activity', 12, true);
    for (const tb of report.tableBreakdown) {
      line(`- ${tb.tableLabel} (${tb.floorName}): ${tb.guestsCount} guests · ${tb.ordersCount} orders · ${formatPkr(tb.salesPkr)}`);
    }
  }

  y += 3;
  line('4. Department & 5-Category Accounting (Fast Food · Tandoor · Bar Food · BBQ · Pakistani Food/Karahi)', 12, true);
  const eveningDepts = computeDepartmentSalesBreakdown(report.ordersSnapshot || []);
  for (const dept of eveningDepts) {
    line(
      `${dept.department.toUpperCase()}: ${dept.totalQty} pcs · ${dept.ordersCount} orders · ${formatPkr(dept.totalSalesPkr)} (${dept.sharePercent}%)`,
      10,
      true,
    );
    if (dept.items.length === 0) {
      line('   - No items sold.', 9);
    } else {
      for (const item of dept.items.slice(0, 25)) {
        line(`   - ${item.name}: ${item.qty} pcs · ${formatPkr(item.revPkr)}`, 9);
      }
    }
  }
  const eveningCats = computeCategorySalesReport(report.ordersSnapshot || []);
  line(
    `BBQ Category: ${eveningCats.categories.find((c) => c.category === 'BBQ')?.totalQty || 0} pcs · ${formatPkr(eveningCats.categories.find((c) => c.category === 'BBQ')?.totalSalesPkr || 0)}`,
    9,
    true,
  );
  line(
    `Pakistani Food > Karahi Subcategory: ${eveningCats.karahiBreakdown.totalQty} pcs · ${formatPkr(eveningCats.karahiBreakdown.totalSalesPkr)}`,
    9,
    true,
  );

  if (report.topDishes.length > 0) {
    y += 3;
    line('5. Top Dishes Sold', 12, true);
    for (const dish of report.topDishes) {
      line(`- ${dish.name}: ${dish.qty} sold · ${formatPkr(dish.revPkr)}`);
    }
  }

  if (report.ordersSnapshot.length > 0) {
    y += 3;
    line('5. Orders Included in This Daily Report', 12, true);
    for (const ord of report.ordersSnapshot.slice(0, 60)) {
      line(
        `- ${ord.orderNumber} | ${ord.orderType.toUpperCase()} | ${ord.customerName || ord.tableLabel || 'Walk-in'} | ${ord.paymentMethod} | ${formatPkr(ord.totalPkr)}`,
        9,
      );
    }
  }

  doc.save(`dera-shanwari-daily-${report.cycleKey.replace(/[^a-zA-Z0-9_-]+/g, '_')}.pdf`);
  })();
}

export function generateReceiptPdf(receiptText: string, orderNumber: string) {
  void (async () => {
  const {jsPDF} = await import('jspdf');
  const doc = new jsPDF({unit: 'mm', format: [80, 180]});
  doc.setFont('courier', 'normal');
  doc.setFontSize(8);
  const lines = receiptText.split('\n');
  let y = 8;
  for (const l of lines) {
    if (y > 172) {
      doc.addPage([80, 180]);
      y = 8;
    }
    doc.text(l, 4, y);
    y += 4;
  }
  doc.save(`receipt-${orderNumber}.pdf`);
  })();
}

export function downloadCustomerKhataStatementPdf(params: {
  customer: Pick<
    CustomerRecord,
    'name' | 'phone' | 'khataBalancePkr' | 'creditLimitPkr' | 'totalCreditGivenPkr' | 'totalRepaidPkr' | 'creditStatus'
  >;
  transactions: KhataTransaction[];
  settings: RestaurantSettings;
  filterLabel?: string;
}) {
  void (async () => {
  const {jsPDF} = await import('jspdf');
  const {customer, transactions, settings, filterLabel = 'All Time'} = params;
  const doc = new jsPDF();
  let y = 16;

  const line = (text: string, size = 10, bold = false) => {
    if (y > 276) {
      doc.addPage();
      y = 16;
    }
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    doc.text(text, 14, y);
    y += size * 0.55 + 2;
  };

  line(`${settings.name || 'Dera Shanwari'} — CUSTOMER KHATA STATEMENT`, 14, true);
  line(`Period: ${filterLabel} · Generated: ${formatKarachiTime(new Date().toISOString())}`, 9);
  y += 2;
  line(`Customer: ${customer.name} (${customer.phone})`, 11, true);
  line(
    `Credit Limit: ${formatPkr(customer.creditLimitPkr || 0)} | Current Due: ${formatPkr(customer.khataBalancePkr || 0)} | Status: ${(customer.creditStatus || 'good').toUpperCase()}`,
    10,
  );
  line(
    `Total Credit Given: ${formatPkr(customer.totalCreditGivenPkr || 0)} | Total Repaid: ${formatPkr(customer.totalRepaidPkr || 0)}`,
    10,
  );
  y += 3;
  line(`Ledger Entries (${transactions.length})`, 11, true);

  if (transactions.length === 0) {
    line('- No Khata transactions recorded in selected period.', 9);
  } else {
    for (const tx of transactions) {
      const sign = tx.signedDeltaPkr > 0 ? '+' : '-';
      const orderRef = tx.orderNumber ? ` | #${tx.orderNumber}` : '';
      const note = tx.referenceNote ? ` | ${tx.referenceNote}` : '';
      line(
        `${formatKarachiTime(tx.createdAt)} | ${tx.type.toUpperCase()} | ${sign}${formatPkr(tx.amountPkr)} | Bal: ${formatPkr(tx.balanceAfterPkr)}${orderRef}${note}`,
        8.5,
      );
    }
  }

  const safeName = (customer.name || 'customer').replace(/[^a-zA-Z0-9_-]+/g, '_');
  doc.save(`khata-statement-${safeName}-${getKarachiDateKey()}.pdf`);
  })();
}
