/**
 * Dera Shanwari — Isolated Connected Demo Simulation Engine.
 *
 * Pure state + local browser persistence (strictly isolated from Firebase,
 * production localStorage keys, notifications, WhatsApp, and RawBT).
 *
 * All four internal Demo apps (Admin, Counter, Waiter, Rider) share this
 * isolated state in real time via custom events + localStorage + BroadcastChannel
 * so actions in one demo portal immediately reflect across all other demo portals
 * on the same browser/device without ever touching production records.
 */

export type DemoOrderStatus =
  | 'new'
  | 'preparing'
  | 'ready'
  | 'dispatched'
  | 'delivered'
  | 'completed'
  | 'cancelled';

export type DemoOrderType = 'dine_in' | 'takeaway' | 'delivery';
export type DemoOrderChannel = 'waiter_app' | 'counter_app' | 'customer_web' | 'whatsapp';
export type DemoPaymentMethod = 'Cash' | 'EasyPaisa' | 'JazzCash';
export type DemoCodStatus =
  | 'not_applicable'
  | 'pending_collection'
  | 'collected_by_rider'
  | 'handed_to_counter'
  | 'disputed';

export interface DemoMenuItem {
  id: string;
  name: string;
  category: 'Pakistani Food' | 'BBQ' | 'Tandoor' | 'Fast Food' | 'Bar Food';
  pricePkr: number;
  description: string;
  available: boolean;
}

export interface DemoOrderItem {
  itemId: string;
  name: string;
  category: DemoMenuItem['category'];
  unitPricePkr: number;
  quantity: number;
  note?: string;
}

export interface DemoTable {
  id: string;
  number: string;
  label: string;
  floor: 'Main Hall' | 'Family Lounge';
  shape?: 'round' | 'square';
  seats: number;
  status: 'free' | 'occupied' | 'reserved';
  guestCount?: number;
  activeOrderId?: string;
  waiterName?: string;
  posX?: number;
  posY?: number;
  rotationDeg?: number;
}

export interface DemoRider {
  id: string;
  name: string;
  phone: string;
  vehicle: string;
  isOnline: boolean;
  deliveriesCompletedToday: number;
}

export interface DemoStaffAccount {
  id: string;
  name: string;
  email: string;
  role: 'owner' | 'counter' | 'waiter' | 'rider';
  status: 'active' | 'suspended';
  permissions: {
    acceptOrders: boolean;
    collectPayments: boolean;
    releaseTables: boolean;
    assignRiders: boolean;
    viewReports: boolean;
  };
}

export interface DemoPaymentRecord {
  id: string;
  orderId: string;
  orderNumber: string;
  method: DemoPaymentMethod;
  amountPkr: number;
  recordedBy: string;
  note?: string;
  createdAt: string;
}

export interface DemoOrder {
  id: string;
  orderNumber: string;
  isDemo: true;
  channel: DemoOrderChannel;
  orderType: DemoOrderType;
  status: DemoOrderStatus;
  tableId?: string;
  tableLabel?: string;
  guestCount?: number;
  waiterName?: string;
  customerName: string;
  customerPhone: string;
  deliveryAddress?: string;
  deliveryInstructions?: string;
  items: DemoOrderItem[];
  subtotalPkr: number;
  deliveryFeePkr: number;
  discountPkr: number;
  totalPkr: number;
  paidPkr: number;
  paymentMethod: DemoPaymentMethod;
  paymentStatus: 'unpaid' | 'partial' | 'paid';
  riderId?: string;
  riderName?: string;
  riderAccepted?: boolean;
  codStatus: DemoCodStatus;
  codCollectedPkr?: number;
  codHandedOverPkr?: number;
  codDiscrepancyPkr?: number;
  isServed?: boolean;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DemoQueuedOfflineOrder {
  id: string;
  tableId: string;
  tableLabel: string;
  guestCount: number;
  waiterName: string;
  items: DemoOrderItem[];
  notes?: string;
  queuedAt: string;
}

export interface DemoActivityEvent {
  id: string;
  portal: 'admin' | 'counter' | 'waiter' | 'rider';
  summary: string;
  createdAt: string;
}

export interface DemoState {
  version: 1;
  nextOrderSeq: number;
  activeRiderId: string;
  waiterSimulatedOffline: boolean;
  menu: DemoMenuItem[];
  tables: DemoTable[];
  riders: DemoRider[];
  staff: DemoStaffAccount[];
  orders: DemoOrder[];
  payments: DemoPaymentRecord[];
  offlineWaiterQueue: DemoQueuedOfflineOrder[];
  activityLog: DemoActivityEvent[];
  lastUpdatedAt: string;
}

export const DEMO_STORAGE_KEY = 'dera_shanwari_isolated_demo_v1';
export const DEMO_BROADCAST_CHANNEL = 'dera_shanwari_isolated_demo_sync_v1';
export const DEMO_STATE_EVENT = 'dera-shanwari-demo-state-updated';

function minutesAgoIso(minutes: number): string {
  return new Date(Date.now() - minutes * 60_000).toISOString();
}

export function createInitialDemoState(): DemoState {
  const now = new Date().toISOString();

  const menu: DemoMenuItem[] = [
    {
      id: 'demo-item-1',
      name: 'Mutton Shanwari Karahi (1 kg)',
      category: 'Pakistani Food',
      pricePkr: 3400,
      description: 'Signature wok-seared mutton with tomatoes, ginger, and black pepper.',
      available: true,
    },
    {
      id: 'demo-item-2',
      name: 'Chicken Shanwari Karahi (Half)',
      category: 'Pakistani Food',
      pricePkr: 1350,
      description: 'Fresh bone-in chicken karahi prepared to order.',
      available: true,
    },
    {
      id: 'demo-item-3',
      name: 'Chicken Makhani Handi',
      category: 'Pakistani Food',
      pricePkr: 1650,
      description: 'Boneless butter chicken handi cooked with cream and herbs.',
      available: true,
    },
    {
      id: 'demo-item-4',
      name: 'Chicken Tikka Chest Piece',
      category: 'BBQ',
      pricePkr: 480,
      description: 'Charcoal-grilled spiced tikka piece served with chutney.',
      available: true,
    },
    {
      id: 'demo-item-5',
      name: 'Beef Seekh Kabab (4 pcs)',
      category: 'BBQ',
      pricePkr: 720,
      description: 'Skewered minced beef kababs grilled over live coals.',
      available: true,
    },
    {
      id: 'demo-item-6',
      name: 'Chicken Malai Boti Plate',
      category: 'BBQ',
      pricePkr: 850,
      description: 'Tender cream-marinated boneless chicken cubes.',
      available: true,
    },
    {
      id: 'demo-item-7',
      name: 'Roghni Naan',
      category: 'Tandoor',
      pricePkr: 70,
      description: 'Fresh clay-oven naan brushed with butter and sesame.',
      available: true,
    },
    {
      id: 'demo-item-8',
      name: 'Garlic Naan',
      category: 'Tandoor',
      pricePkr: 110,
      description: 'Crisp tandoori naan topped with roasted garlic and coriander.',
      available: true,
    },
    {
      id: 'demo-item-9',
      name: 'Crispy Zinger Burger',
      category: 'Fast Food',
      pricePkr: 550,
      description: 'Golden fried chicken fillet with house sauce and lettuce.',
      available: true,
    },
    {
      id: 'demo-item-10',
      name: 'Club Sandwich & Fries',
      category: 'Fast Food',
      pricePkr: 620,
      description: 'Triple-decker grilled chicken club served with salted fries.',
      available: true,
    },
    {
      id: 'demo-item-11',
      name: 'Mint Margarita',
      category: 'Bar Food',
      pricePkr: 240,
      description: 'Chilled crushed mint and fresh lime cooler.',
      available: true,
    },
    {
      id: 'demo-item-12',
      name: 'Fresh Raita & Salad',
      category: 'Bar Food',
      pricePkr: 180,
      description: 'Cumin yogurt raita paired with seasonal sliced salad.',
      available: true,
    },
  ];

  const riders: DemoRider[] = [
    {
      id: 'demo-rider-1',
      name: 'Bilal Ahmad (Demo)',
      phone: '0300-0000801',
      vehicle: 'Honda CD-70 · DEMO-701',
      isOnline: true,
      deliveriesCompletedToday: 7,
    },
    {
      id: 'demo-rider-2',
      name: 'Usman Tariq (Demo)',
      phone: '0300-0000802',
      vehicle: 'Honda CG-125 · DEMO-125',
      isOnline: true,
      deliveriesCompletedToday: 5,
    },
    {
      id: 'demo-rider-3',
      name: 'Kamran Ali (Demo)',
      phone: '0300-0000803',
      vehicle: 'Suzuki GD-110 · DEMO-110',
      isOnline: false,
      deliveriesCompletedToday: 2,
    },
  ];

  const staff: DemoStaffAccount[] = [
    {
      id: 'demo-staff-1',
      name: 'Owner Account (Demo)',
      email: 'owner.demo@example.test',
      role: 'owner',
      status: 'active',
      permissions: {
        acceptOrders: true,
        collectPayments: true,
        releaseTables: true,
        assignRiders: true,
        viewReports: true,
      },
    },
    {
      id: 'demo-staff-2',
      name: 'Farhan Counter Lead (Demo)',
      email: 'counter1.demo@example.test',
      role: 'counter',
      status: 'active',
      permissions: {
        acceptOrders: true,
        collectPayments: true,
        releaseTables: true,
        assignRiders: true,
        viewReports: true,
      },
    },
    {
      id: 'demo-staff-3',
      name: 'Sajid Floor Waiter (Demo)',
      email: 'waiter1.demo@example.test',
      role: 'waiter',
      status: 'active',
      permissions: {
        acceptOrders: false,
        collectPayments: false,
        releaseTables: false,
        assignRiders: false,
        viewReports: false,
      },
    },
    {
      id: 'demo-staff-4',
      name: 'Adeel Waiter (Demo)',
      email: 'waiter2.demo@example.test',
      role: 'waiter',
      status: 'active',
      permissions: {
        acceptOrders: false,
        collectPayments: false,
        releaseTables: false,
        assignRiders: false,
        viewReports: false,
      },
    },
    {
      id: 'demo-staff-5',
      name: 'Bilal Ahmad (Demo)',
      email: 'rider1.demo@example.test',
      role: 'rider',
      status: 'active',
      permissions: {
        acceptOrders: false,
        collectPayments: true,
        releaseTables: false,
        assignRiders: false,
        viewReports: false,
      },
    },
  ];

  const orders: DemoOrder[] = [
    {
      id: 'demo-ord-1001',
      orderNumber: 'DEMO-1001',
      isDemo: true,
      channel: 'customer_web',
      orderType: 'delivery',
      status: 'new',
      customerName: 'Tariq Mahmood (Demo)',
      customerPhone: '0300-0000101',
      deliveryAddress: 'House 14, Street 3, Model Town (Demo)',
      deliveryInstructions: 'Call at main gate upon arrival',
      items: [
        {itemId: 'demo-item-2', name: 'Chicken Shanwari Karahi (Half)', category: 'Pakistani Food', unitPricePkr: 1350, quantity: 1},
        {itemId: 'demo-item-7', name: 'Roghni Naan', category: 'Tandoor', unitPricePkr: 70, quantity: 4},
        {itemId: 'demo-item-11', name: 'Mint Margarita', category: 'Bar Food', unitPricePkr: 240, quantity: 2},
      ],
      subtotalPkr: 2110,
      deliveryFeePkr: 150,
      discountPkr: 0,
      totalPkr: 2260,
      paidPkr: 0,
      paymentMethod: 'Cash',
      paymentStatus: 'unpaid',
      codStatus: 'pending_collection',
      notes: 'Medium spice please',
      createdAt: minutesAgoIso(4),
      updatedAt: minutesAgoIso(4),
    },
    {
      id: 'demo-ord-1002',
      orderNumber: 'DEMO-1002',
      isDemo: true,
      channel: 'waiter_app',
      orderType: 'dine_in',
      status: 'preparing',
      tableId: 'demo-tbl-2',
      tableLabel: 'Table T2',
      guestCount: 4,
      waiterName: 'Sajid Floor Waiter (Demo)',
      customerName: 'Walk-In Family (Demo)',
      customerPhone: '0300-0000102',
      items: [
        {itemId: 'demo-item-1', name: 'Mutton Shanwari Karahi (1 kg)', category: 'Pakistani Food', unitPricePkr: 3400, quantity: 1},
        {itemId: 'demo-item-5', name: 'Beef Seekh Kabab (4 pcs)', category: 'BBQ', unitPricePkr: 720, quantity: 1},
        {itemId: 'demo-item-8', name: 'Garlic Naan', category: 'Tandoor', unitPricePkr: 110, quantity: 5},
        {itemId: 'demo-item-12', name: 'Fresh Raita & Salad', category: 'Bar Food', unitPricePkr: 180, quantity: 1},
      ],
      subtotalPkr: 4850,
      deliveryFeePkr: 0,
      discountPkr: 0,
      totalPkr: 4850,
      paidPkr: 2000,
      paymentMethod: 'Cash',
      paymentStatus: 'partial',
      codStatus: 'not_applicable',
      isServed: false,
      notes: 'Serve kabab as starter first',
      createdAt: minutesAgoIso(18),
      updatedAt: minutesAgoIso(12),
    },
    {
      id: 'demo-ord-1003',
      orderNumber: 'DEMO-1003',
      isDemo: true,
      channel: 'whatsapp',
      orderType: 'delivery',
      status: 'ready',
      customerName: 'Sadia Nawaz (Demo)',
      customerPhone: '0300-0000103',
      deliveryAddress: 'Plot 9-B, Commercial Avenue (Demo)',
      deliveryInstructions: 'Leave with reception desk',
      items: [
        {itemId: 'demo-item-9', name: 'Crispy Zinger Burger', category: 'Fast Food', unitPricePkr: 550, quantity: 2},
        {itemId: 'demo-item-10', name: 'Club Sandwich & Fries', category: 'Fast Food', unitPricePkr: 620, quantity: 1},
      ],
      subtotalPkr: 1720,
      deliveryFeePkr: 150,
      discountPkr: 0,
      totalPkr: 1870,
      paidPkr: 0,
      paymentMethod: 'Cash',
      paymentStatus: 'unpaid',
      codStatus: 'pending_collection',
      createdAt: minutesAgoIso(24),
      updatedAt: minutesAgoIso(7),
    },
    {
      id: 'demo-ord-1004',
      orderNumber: 'DEMO-1004',
      isDemo: true,
      channel: 'customer_web',
      orderType: 'delivery',
      status: 'dispatched',
      customerName: 'Hamza Raza (Demo)',
      customerPhone: '0300-0000104',
      deliveryAddress: 'House 27, Garden Block (Demo)',
      deliveryInstructions: 'Ring bell twice',
      items: [
        {itemId: 'demo-item-3', name: 'Chicken Makhani Handi', category: 'Pakistani Food', unitPricePkr: 1650, quantity: 1},
        {itemId: 'demo-item-6', name: 'Chicken Malai Boti Plate', category: 'BBQ', unitPricePkr: 850, quantity: 1},
        {itemId: 'demo-item-7', name: 'Roghni Naan', category: 'Tandoor', unitPricePkr: 70, quantity: 4},
      ],
      subtotalPkr: 2780,
      deliveryFeePkr: 150,
      discountPkr: 0,
      totalPkr: 2930,
      paidPkr: 0,
      paymentMethod: 'Cash',
      paymentStatus: 'unpaid',
      riderId: 'demo-rider-1',
      riderName: 'Bilal Ahmad (Demo)',
      riderAccepted: true,
      codStatus: 'pending_collection',
      createdAt: minutesAgoIso(35),
      updatedAt: minutesAgoIso(9),
    },
    {
      id: 'demo-ord-1005',
      orderNumber: 'DEMO-1005',
      isDemo: true,
      channel: 'customer_web',
      orderType: 'delivery',
      status: 'delivered',
      customerName: 'Nadia Karim (Demo)',
      customerPhone: '0300-0000105',
      deliveryAddress: 'Flat 4, Civic Center Plaza (Demo)',
      items: [
        {itemId: 'demo-item-4', name: 'Chicken Tikka Chest Piece', category: 'BBQ', unitPricePkr: 480, quantity: 3},
        {itemId: 'demo-item-7', name: 'Roghni Naan', category: 'Tandoor', unitPricePkr: 70, quantity: 3},
      ],
      subtotalPkr: 1650,
      deliveryFeePkr: 150,
      discountPkr: 0,
      totalPkr: 1800,
      paidPkr: 0,
      paymentMethod: 'Cash',
      paymentStatus: 'unpaid',
      riderId: 'demo-rider-1',
      riderName: 'Bilal Ahmad (Demo)',
      riderAccepted: true,
      codStatus: 'collected_by_rider',
      codCollectedPkr: 1800,
      createdAt: minutesAgoIso(52),
      updatedAt: minutesAgoIso(14),
    },
    {
      id: 'demo-ord-1006',
      orderNumber: 'DEMO-1006',
      isDemo: true,
      channel: 'counter_app',
      orderType: 'takeaway',
      status: 'completed',
      customerName: 'Imran Qureshi (Demo)',
      customerPhone: '0300-0000106',
      items: [
        {itemId: 'demo-item-1', name: 'Mutton Shanwari Karahi (1 kg)', category: 'Pakistani Food', unitPricePkr: 3400, quantity: 1},
        {itemId: 'demo-item-7', name: 'Roghni Naan', category: 'Tandoor', unitPricePkr: 70, quantity: 6},
      ],
      subtotalPkr: 3820,
      deliveryFeePkr: 0,
      discountPkr: 0,
      totalPkr: 3820,
      paidPkr: 3820,
      paymentMethod: 'EasyPaisa',
      paymentStatus: 'paid',
      codStatus: 'not_applicable',
      createdAt: minutesAgoIso(85),
      updatedAt: minutesAgoIso(62),
    },
    {
      id: 'demo-ord-1007',
      orderNumber: 'DEMO-1007',
      isDemo: true,
      channel: 'waiter_app',
      orderType: 'dine_in',
      status: 'ready',
      tableId: 'demo-tbl-5',
      tableLabel: 'Table T5',
      guestCount: 2,
      waiterName: 'Adeel Waiter (Demo)',
      customerName: 'Dine-In Guest T5 (Demo)',
      customerPhone: '0300-0000107',
      items: [
        {itemId: 'demo-item-4', name: 'Chicken Tikka Chest Piece', category: 'BBQ', unitPricePkr: 480, quantity: 2},
        {itemId: 'demo-item-8', name: 'Garlic Naan', category: 'Tandoor', unitPricePkr: 110, quantity: 2},
        {itemId: 'demo-item-11', name: 'Mint Margarita', category: 'Bar Food', unitPricePkr: 240, quantity: 2},
      ],
      subtotalPkr: 1660,
      deliveryFeePkr: 0,
      discountPkr: 0,
      totalPkr: 1660,
      paidPkr: 0,
      paymentMethod: 'Cash',
      paymentStatus: 'unpaid',
      codStatus: 'not_applicable',
      isServed: true,
      createdAt: minutesAgoIso(22),
      updatedAt: minutesAgoIso(5),
    },
  ];

  const tables: DemoTable[] = [
    {id: 'demo-tbl-1', number: '1', label: 'Table T1', floor: 'Main Hall', shape: 'round', seats: 4, status: 'free'},
    {
      id: 'demo-tbl-2',
      number: '2',
      label: 'Table T2',
      floor: 'Main Hall',
      shape: 'square',
      seats: 6,
      status: 'occupied',
      guestCount: 4,
      activeOrderId: 'demo-ord-1002',
      waiterName: 'Sajid Floor Waiter (Demo)',
    },
    {id: 'demo-tbl-3', number: '3', label: 'Table T3', floor: 'Main Hall', shape: 'round', seats: 3, status: 'free'},
    {id: 'demo-tbl-4', number: '4', label: 'Table T4', floor: 'Main Hall', shape: 'square', seats: 4, status: 'reserved', guestCount: 4},
    {
      id: 'demo-tbl-5',
      number: '5',
      label: 'Table T5',
      floor: 'Main Hall',
      shape: 'round',
      seats: 2,
      status: 'occupied',
      guestCount: 2,
      activeOrderId: 'demo-ord-1007',
      waiterName: 'Adeel Waiter (Demo)',
    },
    {id: 'demo-tbl-6', number: '6', label: 'Table T6', floor: 'Main Hall', shape: 'round', seats: 5, status: 'free'},
    {id: 'demo-tbl-7', number: '7', label: 'Table F1', floor: 'Family Lounge', shape: 'round', seats: 6, status: 'free'},
    {id: 'demo-tbl-8', number: '8', label: 'Table F2', floor: 'Family Lounge', shape: 'square', seats: 8, status: 'free'},
    {id: 'demo-tbl-9', number: '9', label: 'Table F3', floor: 'Family Lounge', shape: 'round', seats: 8, status: 'reserved', guestCount: 6},
    {id: 'demo-tbl-10', number: '10', label: 'Table F4', floor: 'Family Lounge', shape: 'square', seats: 10, status: 'free'},
  ];

  const payments: DemoPaymentRecord[] = [
    {
      id: 'demo-pay-1',
      orderId: 'demo-ord-1006',
      orderNumber: 'DEMO-1006',
      method: 'EasyPaisa',
      amountPkr: 3820,
      recordedBy: 'Farhan Counter Lead (Demo)',
      note: 'Full digital settlement',
      createdAt: minutesAgoIso(62),
    },
    {
      id: 'demo-pay-2',
      orderId: 'demo-ord-1002',
      orderNumber: 'DEMO-1002',
      method: 'Cash',
      amountPkr: 2000,
      recordedBy: 'Farhan Counter Lead (Demo)',
      note: 'Partial table advance payment',
      createdAt: minutesAgoIso(12),
    },
  ];

  const activityLog: DemoActivityEvent[] = [
    {
      id: 'demo-evt-1',
      portal: 'counter',
      summary: 'DEMO-1001 arrived in Counter queue (Delivery · Rs 2,260)',
      createdAt: minutesAgoIso(4),
    },
    {
      id: 'demo-evt-2',
      portal: 'waiter',
      summary: 'Table T2 order DEMO-1002 submitted by Sajid Floor Waiter (Demo)',
      createdAt: minutesAgoIso(18),
    },
    {
      id: 'demo-evt-3',
      portal: 'rider',
      summary: 'Bilal Ahmad (Demo) collected Rs 1,800 COD on DEMO-1005 (awaiting handover)',
      createdAt: minutesAgoIso(14),
    },
  ];

  return {
    version: 1,
    nextOrderSeq: 1008,
    activeRiderId: 'demo-rider-1',
    waiterSimulatedOffline: false,
    menu,
    tables,
    riders,
    staff,
    orders,
    payments,
    offlineWaiterQueue: [],
    activityLog,
    lastUpdatedAt: now,
  };
}

function appendActivity(
  state: DemoState,
  portal: DemoActivityEvent['portal'],
  summary: string,
): DemoActivityEvent[] {
  const evt: DemoActivityEvent = {
    id: `demo-evt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    portal,
    summary,
    createdAt: new Date().toISOString(),
  };
  return [evt, ...state.activityLog].slice(0, 30);
}

export function computeDemoOrderTotals(
  items: DemoOrderItem[],
  orderType: DemoOrderType,
  discountPkr = 0,
): {subtotalPkr: number; deliveryFeePkr: number; discountPkr: number; totalPkr: number} {
  const subtotalPkr = items.reduce(
    (sum, item) => sum + Math.max(0, Math.round(item.unitPricePkr)) * Math.max(1, Math.round(item.quantity)),
    0,
  );
  const deliveryFeePkr = orderType === 'delivery' && subtotalPkr > 0 ? 150 : 0;
  const safeDiscount = Math.min(subtotalPkr, Math.max(0, Math.round(discountPkr)));
  const totalPkr = Math.max(0, subtotalPkr + deliveryFeePkr - safeDiscount);
  return {subtotalPkr, deliveryFeePkr, discountPkr: safeDiscount, totalPkr};
}

/**
 * Pure reducer actions — unit-tested directly via node:test.
 */

export function demoCreateOrder(
  state: DemoState,
  input: {
    portal: 'counter' | 'waiter' | 'admin';
    channel: DemoOrderChannel;
    orderType: DemoOrderType;
    tableId?: string;
    guestCount?: number;
    waiterName?: string;
    customerName?: string;
    customerPhone?: string;
    deliveryAddress?: string;
    deliveryInstructions?: string;
    items: DemoOrderItem[];
    paymentMethod?: DemoPaymentMethod;
    paidPkr?: number;
    discountPkr?: number;
    notes?: string;
  },
): {state: DemoState; createdOrder: DemoOrder | null; queuedOffline: boolean} {
  const validItems = input.items.filter((i) => i.quantity > 0);
  if (validItems.length === 0) {
    return {state, createdOrder: null, queuedOffline: false};
  }

  const now = new Date().toISOString();
  const table = input.tableId ? state.tables.find((t) => t.id === input.tableId) : undefined;

  // Simulated offline Waiter submission queues locally until synced
  if (input.portal === 'waiter' && state.waiterSimulatedOffline && table) {
    const queued: DemoQueuedOfflineOrder = {
      id: `demo-offline-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      tableId: table.id,
      tableLabel: table.label,
      guestCount: input.guestCount || 2,
      waiterName: input.waiterName || 'Sajid Floor Waiter (Demo)',
      items: validItems,
      notes: input.notes,
      queuedAt: now,
    };
    const nextState: DemoState = {
      ...state,
      offlineWaiterQueue: [queued, ...state.offlineWaiterQueue],
      activityLog: appendActivity(
        state,
        'waiter',
        `Offline Waiter order queued for ${table.label} (${validItems.length} items) — awaiting sync`,
      ),
      lastUpdatedAt: now,
    };
    return {state: nextState, createdOrder: null, queuedOffline: true};
  }

  const orderSeq = state.nextOrderSeq;
  const orderNumber = `DEMO-${orderSeq}`;
  const orderId = `demo-ord-${orderSeq}`;
  const totals = computeDemoOrderTotals(validItems, input.orderType, input.discountPkr || 0);
  const paymentMethod: DemoPaymentMethod = input.paymentMethod || 'Cash';
  const paidPkr = Math.min(totals.totalPkr, Math.max(0, Math.round(input.paidPkr || 0)));
  const paymentStatus: DemoOrder['paymentStatus'] =
    paidPkr >= totals.totalPkr && totals.totalPkr > 0
      ? 'paid'
      : paidPkr > 0
        ? 'partial'
        : 'unpaid';

  const createdOrder: DemoOrder = {
    id: orderId,
    orderNumber,
    isDemo: true,
    channel: input.channel,
    orderType: input.orderType,
    status: 'new',
    tableId: table?.id,
    tableLabel: table?.label,
    guestCount: input.orderType === 'dine_in' ? input.guestCount || 2 : undefined,
    waiterName: input.waiterName,
    customerName:
      (input.customerName || '').trim() ||
      (table ? `Dine-In Guest ${table.number} (Demo)` : 'Walk-In Customer (Demo)'),
    customerPhone: (input.customerPhone || '').trim() || '0300-0000199',
    deliveryAddress:
      input.orderType === 'delivery'
        ? (input.deliveryAddress || '').trim() || 'House 10, Sample Street (Demo)'
        : undefined,
    deliveryInstructions: input.deliveryInstructions,
    items: validItems,
    subtotalPkr: totals.subtotalPkr,
    deliveryFeePkr: totals.deliveryFeePkr,
    discountPkr: totals.discountPkr,
    totalPkr: totals.totalPkr,
    paidPkr,
    paymentMethod,
    paymentStatus,
    codStatus:
      input.orderType === 'delivery' && paymentMethod === 'Cash' && paymentStatus !== 'paid'
        ? 'pending_collection'
        : 'not_applicable',
    notes: input.notes?.trim() || undefined,
    createdAt: now,
    updatedAt: now,
  };

  const nextTables = table
    ? state.tables.map((t) =>
        t.id === table.id
          ? {
              ...t,
              status: 'occupied' as const,
              guestCount: input.guestCount || t.guestCount || 2,
              activeOrderId: orderId,
              waiterName: input.waiterName || t.waiterName || 'Counter Staff (Demo)',
            }
          : t,
      )
    : state.tables;

  const nextPayments: DemoPaymentRecord[] =
    paidPkr > 0
      ? [
          {
            id: `demo-pay-${Date.now()}`,
            orderId,
            orderNumber,
            method: paymentMethod,
            amountPkr: paidPkr,
            recordedBy: input.portal === 'counter' ? 'Counter Operator (Demo)' : 'Admin (Demo)',
            note: 'Payment received at order creation',
            createdAt: now,
          },
          ...state.payments,
        ]
      : state.payments;

  const nextState: DemoState = {
    ...state,
    nextOrderSeq: orderSeq + 1,
    tables: nextTables,
    orders: [createdOrder, ...state.orders],
    payments: nextPayments,
    activityLog: appendActivity(
      state,
      input.portal,
      `${orderNumber} created via ${input.portal.toUpperCase()} (${table ? table.label : input.orderType.replace('_', ' ')} · Rs ${totals.totalPkr.toLocaleString()})`,
    ),
    lastUpdatedAt: now,
  };

  return {state: nextState, createdOrder, queuedOffline: false};
}

export function demoSyncOfflineWaiterQueue(state: DemoState): {state: DemoState; syncedCount: number} {
  if (state.offlineWaiterQueue.length === 0) {
    return {state: {...state, waiterSimulatedOffline: false}, syncedCount: 0};
  }
  let working: DemoState = {...state, waiterSimulatedOffline: false};
  const pending = [...state.offlineWaiterQueue].reverse();
  working = {...working, offlineWaiterQueue: []};
  let syncedCount = 0;

  for (const queued of pending) {
    const res = demoCreateOrder(working, {
      portal: 'waiter',
      channel: 'waiter_app',
      orderType: 'dine_in',
      tableId: queued.tableId,
      guestCount: queued.guestCount,
      waiterName: queued.waiterName,
      items: queued.items,
      notes: queued.notes,
    });
    working = res.state;
    if (res.createdOrder) syncedCount += 1;
  }

  return {
    state: {
      ...working,
      activityLog: appendActivity(
        working,
        'waiter',
        `Synced ${syncedCount} offline Waiter order(s) to Counter & Admin queue`,
      ),
    },
    syncedCount,
  };
}

export function demoUpdateOrderStatus(
  state: DemoState,
  orderId: string,
  nextStatus: DemoOrderStatus,
  actorPortal: DemoActivityEvent['portal'],
): DemoState {
  const target = state.orders.find((o) => o.id === orderId);
  if (!target) return state;

  const now = new Date().toISOString();
  const nextOrders = state.orders.map((o) => {
    if (o.id !== orderId) return o;
    const updated: DemoOrder = {
      ...o,
      status: nextStatus,
      updatedAt: now,
    };
    if (nextStatus === 'dispatched' && o.riderId) {
      updated.riderAccepted = true;
    }
    if (nextStatus === 'completed' && o.paymentStatus !== 'paid') {
      updated.paidPkr = o.totalPkr;
      updated.paymentStatus = 'paid';
      if (o.codStatus === 'collected_by_rider' || o.codStatus === 'pending_collection') {
        updated.codStatus = 'handed_to_counter';
        updated.codHandedOverPkr = o.totalPkr;
      }
    }
    return updated;
  });

  // Free table when Counter/Admin completes or cancels a dine-in order (never by Waiter)
  const shouldReleaseTable =
    target.tableId &&
    (nextStatus === 'completed' || nextStatus === 'cancelled') &&
    actorPortal !== 'waiter';

  const nextTables = shouldReleaseTable
    ? state.tables.map((t) =>
        t.id === target.tableId && t.activeOrderId === orderId
          ? {...t, status: 'free' as const, activeOrderId: undefined, guestCount: undefined, waiterName: undefined}
          : t,
      )
    : state.tables;

  const nextRiders =
    nextStatus === 'delivered' && target.riderId
      ? state.riders.map((r) =>
          r.id === target.riderId
            ? {...r, deliveriesCompletedToday: r.deliveriesCompletedToday + 1}
            : r,
        )
      : state.riders;

  return {
    ...state,
    orders: nextOrders,
    tables: nextTables,
    riders: nextRiders,
    activityLog: appendActivity(
      state,
      actorPortal,
      `${target.orderNumber} marked ${nextStatus.toUpperCase()} by ${actorPortal.toUpperCase()}`,
    ),
    lastUpdatedAt: now,
  };
}

export function demoAssignRider(
  state: DemoState,
  orderId: string,
  riderId: string,
  actorPortal: 'admin' | 'counter',
): DemoState {
  const order = state.orders.find((o) => o.id === orderId);
  const rider = state.riders.find((r) => r.id === riderId);
  if (!order || !rider) return state;

  const now = new Date().toISOString();
  const nextOrders = state.orders.map((o) => {
    if (o.id !== orderId) return o;
    return {
      ...o,
      riderId: rider.id,
      riderName: rider.name,
      riderAccepted: false,
      status: o.status === 'new' || o.status === 'preparing' ? ('ready' as const) : o.status,
      codStatus:
        o.paymentMethod === 'Cash' && o.paymentStatus !== 'paid'
          ? ('pending_collection' as const)
          : o.codStatus,
      updatedAt: now,
    };
  });

  return {
    ...state,
    orders: nextOrders,
    activityLog: appendActivity(
      state,
      actorPortal,
      `${order.orderNumber} assigned to ${rider.name}`,
    ),
    lastUpdatedAt: now,
  };
}

export function demoCollectPayment(
  state: DemoState,
  input: {
    orderId: string;
    amountPkr: number;
    method: DemoPaymentMethod;
    actorPortal: 'admin' | 'counter';
    note?: string;
  },
): DemoState {
  const order = state.orders.find((o) => o.id === input.orderId);
  const amount = Math.max(0, Math.round(input.amountPkr));
  if (!order || amount <= 0) return state;

  const now = new Date().toISOString();
  const nextPaid = Math.min(order.totalPkr, order.paidPkr + amount);
  const nextPaymentStatus: DemoOrder['paymentStatus'] =
    nextPaid >= order.totalPkr ? 'paid' : nextPaid > 0 ? 'partial' : 'unpaid';

  const nextOrders = state.orders.map((o) =>
    o.id === order.id
      ? {
          ...o,
          paidPkr: nextPaid,
          paymentMethod: input.method,
          paymentStatus: nextPaymentStatus,
          codStatus:
            nextPaymentStatus === 'paid' && o.codStatus !== 'not_applicable'
              ? ('handed_to_counter' as const)
              : o.codStatus,
          updatedAt: now,
        }
      : o,
  );

  const payment: DemoPaymentRecord = {
    id: `demo-pay-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    orderId: order.id,
    orderNumber: order.orderNumber,
    method: input.method,
    amountPkr: amount,
    recordedBy: input.actorPortal === 'counter' ? 'Counter Operator (Demo)' : 'Admin (Demo)',
    note: input.note?.trim() || `${input.method} settlement`,
    createdAt: now,
  };

  return {
    ...state,
    orders: nextOrders,
    payments: [payment, ...state.payments],
    activityLog: appendActivity(
      state,
      input.actorPortal,
      `Collected Rs ${amount.toLocaleString()} (${input.method}) on ${order.orderNumber}`,
    ),
    lastUpdatedAt: now,
  };
}

export function demoRiderCollectCod(
  state: DemoState,
  orderId: string,
  collectedPkr: number,
): DemoState {
  const order = state.orders.find((o) => o.id === orderId);
  if (!order) return state;

  const amount = Math.max(0, Math.round(collectedPkr));
  const now = new Date().toISOString();

  const nextOrders = state.orders.map((o) =>
    o.id === orderId
      ? {
          ...o,
          status: (o.status === 'completed' ? 'completed' : 'delivered') as DemoOrderStatus,
          codStatus: 'collected_by_rider' as const,
          codCollectedPkr: amount,
          updatedAt: now,
        }
      : o,
  );

  return {
    ...state,
    orders: nextOrders,
    activityLog: appendActivity(
      state,
      'rider',
      `${order.riderName || 'Rider'} recorded Rs ${amount.toLocaleString()} COD on ${order.orderNumber}`,
    ),
    lastUpdatedAt: now,
  };
}

export function demoConfirmRiderCodHandover(
  state: DemoState,
  orderId: string,
  receivedPkr: number,
): DemoState {
  const order = state.orders.find((o) => o.id === orderId);
  if (!order) return state;

  const expected = order.totalPkr - order.paidPkr;
  const received = Math.max(0, Math.round(receivedPkr));
  const discrepancy = Math.max(0, expected - received);
  const now = new Date().toISOString();

  const nextOrders = state.orders.map((o) =>
    o.id === orderId
      ? {
          ...o,
          paidPkr: Math.min(o.totalPkr, o.paidPkr + received),
          paymentStatus: discrepancy === 0 ? ('paid' as const) : ('partial' as const),
          status: discrepancy === 0 ? ('completed' as const) : o.status,
          codStatus: discrepancy === 0 ? ('handed_to_counter' as const) : ('disputed' as const),
          codHandedOverPkr: received,
          codDiscrepancyPkr: discrepancy,
          updatedAt: now,
        }
      : o,
  );

  const payment: DemoPaymentRecord = {
    id: `demo-pay-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    orderId: order.id,
    orderNumber: order.orderNumber,
    method: 'Cash',
    amountPkr: received,
    recordedBy: 'Counter COD Handover (Demo)',
    note:
      discrepancy > 0
        ? `COD discrepancy alert: Rs ${discrepancy.toLocaleString()} short`
        : 'Rider COD handover settled in full',
    createdAt: now,
  };

  return {
    ...state,
    orders: nextOrders,
    payments: [payment, ...state.payments],
    activityLog: appendActivity(
      state,
      'counter',
      discrepancy > 0
        ? `COD Discrepancy on ${order.orderNumber}: Received Rs ${received.toLocaleString()} / Expected Rs ${expected.toLocaleString()}`
        : `COD Handover settled on ${order.orderNumber} (Rs ${received.toLocaleString()})`,
    ),
    lastUpdatedAt: now,
  };
}

export function demoSettleAndReleaseTable(
  state: DemoState,
  tableId: string,
  method: DemoPaymentMethod,
  actorPortal: 'admin' | 'counter',
): DemoState {
  const table = state.tables.find((t) => t.id === tableId);
  if (!table) return state;

  let working = state;
  if (table.activeOrderId) {
    const order = working.orders.find((o) => o.id === table.activeOrderId);
    if (order) {
      const due = Math.max(0, order.totalPkr - order.paidPkr);
      if (due > 0) {
        working = demoCollectPayment(working, {
          orderId: order.id,
          amountPkr: due,
          method,
          actorPortal,
          note: `Table ${table.number} settlement`,
        });
      }
      working = demoUpdateOrderStatus(working, order.id, 'completed', actorPortal);
    }
  }

  const now = new Date().toISOString();
  return {
    ...working,
    tables: working.tables.map((t) =>
      t.id === tableId
        ? {...t, status: 'free' as const, activeOrderId: undefined, guestCount: undefined, waiterName: undefined}
        : t,
    ),
    lastUpdatedAt: now,
  };
}

export function demoToggleRiderOnline(state: DemoState, riderId: string): DemoState {
  const now = new Date().toISOString();
  return {
    ...state,
    riders: state.riders.map((r) => (r.id === riderId ? {...r, isOnline: !r.isOnline} : r)),
    lastUpdatedAt: now,
  };
}

export function demoToggleStaffStatus(state: DemoState, staffId: string): DemoState {
  const target = state.staff.find((s) => s.id === staffId);
  if (!target || target.role === 'owner') return state;
  const nextStatus: 'active' | 'suspended' = target.status === 'active' ? 'suspended' : 'active';
  const now = new Date().toISOString();
  return {
    ...state,
    staff: state.staff.map((s) => (s.id === staffId ? {...s, status: nextStatus} : s)),
    activityLog: appendActivity(
      state,
      'admin',
      `${target.name} status updated to ${nextStatus.toUpperCase()}`,
    ),
    lastUpdatedAt: now,
  };
}

export function demoToggleStaffPermission(
  state: DemoState,
  staffId: string,
  permKey: keyof DemoStaffAccount['permissions'],
): DemoState {
  const target = state.staff.find((s) => s.id === staffId);
  if (!target || target.role === 'owner') return state;
  const now = new Date().toISOString();
  return {
    ...state,
    staff: state.staff.map((s) =>
      s.id === staffId
        ? {...s, permissions: {...s.permissions, [permKey]: !s.permissions[permKey]}}
        : s,
    ),
    lastUpdatedAt: now,
  };
}

export function demoLogSimulatedContact(
  state: DemoState,
  orderNumber: string,
  channel: 'call' | 'whatsapp',
): DemoState {
  return {
    ...state,
    activityLog: appendActivity(
      state,
      'rider',
      `Simulated ${channel === 'call' ? 'phone call' : 'WhatsApp message'} for ${orderNumber} (no external message sent)`,
    ),
    lastUpdatedAt: new Date().toISOString(),
  };
}

export function buildDemoReceiptPreviewText(
  order: DemoOrder,
  mode: 'kitchen' | 'customer',
): string {
  const divider = '--------------------------------';
  const header =
    mode === 'kitchen'
      ? `*** KITCHEN TICKET (DEMO) ***\nDERA SHANWARI RESTAURANT`
      : `DERA SHANWARI RESTAURANT (DEMO)\nSeeray, Mandi Bahauddin\nSAMPLE RECEIPT — NOT A REAL BILL`;

  const lines: string[] = [
    header,
    divider,
    `Order: ${order.orderNumber}`,
    `Type:  ${order.orderType.replace('_', ' ').toUpperCase()}${order.tableLabel ? ` · ${order.tableLabel}` : ''}`,
    `Guest: ${order.customerName}`,
    `Phone: ${order.customerPhone}`,
  ];
  if (order.deliveryAddress) {
    lines.push(`Addr:  ${order.deliveryAddress}`);
  }
  lines.push(divider);
  for (const item of order.items) {
    const lineTotal = item.unitPricePkr * item.quantity;
    lines.push(
      mode === 'kitchen'
        ? `${item.quantity}x ${item.name}${item.note ? ` (${item.note})` : ''}`
        : `${item.quantity}x ${item.name}\n   Rs ${lineTotal.toLocaleString()}`,
    );
  }
  if (order.notes) {
    lines.push(divider);
    lines.push(`Note: ${order.notes}`);
  }
  if (mode === 'customer') {
    lines.push(divider);
    lines.push(`Subtotal:     Rs ${order.subtotalPkr.toLocaleString()}`);
    if (order.deliveryFeePkr > 0) {
      lines.push(`Delivery Fee: Rs ${order.deliveryFeePkr.toLocaleString()}`);
    }
    if (order.discountPkr > 0) {
      lines.push(`Discount:    -Rs ${order.discountPkr.toLocaleString()}`);
    }
    lines.push(`TOTAL:        Rs ${order.totalPkr.toLocaleString()}`);
    lines.push(`Paid (${order.paymentMethod}): Rs ${order.paidPkr.toLocaleString()}`);
    lines.push(`Balance Due:  Rs ${Math.max(0, order.totalPkr - order.paidPkr).toLocaleString()}`);
    lines.push(divider);
    lines.push('DEMO PREVIEW ONLY — NO PRINTER SENT');
  } else {
    lines.push(divider);
    lines.push('DEMO KITCHEN PREVIEW — NO RAWBT');
  }

  return lines.join('\n');
}

/**
 * Isolated browser storage read/write helpers.
 */
export function loadDemoState(): DemoState {
  if (typeof window === 'undefined') return createInitialDemoState();
  try {
    const raw = window.localStorage.getItem(DEMO_STORAGE_KEY);
    if (!raw) {
      const initial = createInitialDemoState();
      window.localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(initial));
      return initial;
    }
    const parsed = JSON.parse(raw) as DemoState;
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.orders) || !Array.isArray(parsed.menu)) {
      const initial = createInitialDemoState();
      window.localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(initial));
      return initial;
    }
    return parsed;
  } catch {
    return createInitialDemoState();
  }
}

export function saveDemoState(next: DemoState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent<DemoState>(DEMO_STATE_EVENT, {detail: next}));
    if (typeof BroadcastChannel !== 'undefined') {
      const bc = new BroadcastChannel(DEMO_BROADCAST_CHANNEL);
      bc.postMessage({type: 'demo_state_update', state: next});
      bc.close();
    }
  } catch {
    // ignore localStorage quota errors
  }
}

export function resetDemoStorage(): DemoState {
  const fresh = createInitialDemoState();
  saveDemoState(fresh);
  return fresh;
}
