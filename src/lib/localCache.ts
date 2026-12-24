import sourceCatalog from '../data/sourceCatalog.json';
import type {
  AdminUser,
  AttendanceRecord,
  BackupLog,
  CashSession,
  CustomSaleRecord,
  CustomerRecord,
  DiningTable,
  ExpenseRecord,
  Floor,
  HeldSale,
  InventoryItem,
  KhataTransaction,
  MenuCategory,
  MenuItem,
  MenuModifierOption,
  NotificationLog,
  OrderRecord,
  PrintJob,
  RestaurantSettings,
  RiderAssignment,
  RiderRecord,
  RiderSOS,
  StaffMember,
  StockMovement,
  SupplierRecord,
  WaiterRecord,
} from '../types';

export interface CachedAdminSession {
  uid: string;
  email: string;
  name: string;
  role: AdminUser['role'];
  roles?: AdminUser['roles'];
  canManageOffers?: boolean;
  canReleaseTables?: boolean;
  active: boolean;
  cachedAt: string;
}

export interface CachedWaiterSession {
  uid: string;
  email: string;
  name: string;
  phone?: string;
  photoUrl?: string;
  status: 'approved';
  cachedAt: string;
}

export interface CachedWorkspaceSnapshot {
  settings?: RestaurantSettings;
  admins?: AdminUser[];
  categories?: MenuCategory[];
  menuItems?: MenuItem[];
  floors?: Floor[];
  tables?: DiningTable[];
  heldSales?: HeldSale[];
  orders?: OrderRecord[];
  printJobs?: PrintJob[];
  customers?: CustomerRecord[];
  khataTransactions?: KhataTransaction[];
  waiters?: WaiterRecord[];
  riders?: RiderRecord[];
  riderAssignments?: RiderAssignment[];
  riderSOS?: RiderSOS[];
  inventoryItems?: InventoryItem[];
  stockMovements?: StockMovement[];
  suppliers?: SupplierRecord[];
  expenses?: ExpenseRecord[];
  cashSessions?: CashSession[];
  customSales?: CustomSaleRecord[];
  staff?: StaffMember[];
  attendance?: AttendanceRecord[];
  notifications?: NotificationLog[];
  backupLogs?: BackupLog[];
  lastSyncedAt?: string | null;
  shiftStartedAt?: string | null;
  savedAt: string;
}

const SESSION_KEY = 'dera_shanwari_admin_session_v1';
const WAITER_SESSION_KEY = 'dera_shanwari_waiter_session_v1';
const SNAPSHOT_KEY = 'dera_shanwari_workspace_snapshot_v1';
const SHIFT_START_KEY = 'dera_shanwari_shift_started_v1';

export function readCachedAdminSession(): CachedAdminSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedAdminSession;
    if (!parsed || !parsed.uid || !parsed.active) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeCachedAdminSession(session: CachedAdminSession | null): void {
  try {
    if (!session) {
      localStorage.removeItem(SESSION_KEY);
      return;
    }
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // ignore storage quota / private mode
  }
}

export function readCachedWaiterSession(): CachedWaiterSession | null {
  try {
    const raw = localStorage.getItem(WAITER_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedWaiterSession;
    if (!parsed || !parsed.uid || parsed.status !== 'approved') return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeCachedWaiterSession(session: CachedWaiterSession | null): void {
  try {
    if (!session) {
      localStorage.removeItem(WAITER_SESSION_KEY);
      return;
    }
    localStorage.setItem(WAITER_SESSION_KEY, JSON.stringify(session));
  } catch {
    // ignore storage quota / private mode
  }
}

export function readShiftStartedAt(): string {
  try {
    const existing = localStorage.getItem(SHIFT_START_KEY);
    if (existing) return existing;
    const now = new Date().toISOString();
    localStorage.setItem(SHIFT_START_KEY, now);
    return now;
  } catch {
    return new Date().toISOString();
  }
}

export function writeShiftStartedAt(iso: string): void {
  try {
    localStorage.setItem(SHIFT_START_KEY, iso);
  } catch {
    // ignore
  }
}

interface SourceCatalogItemRaw {
  id: string;
  slug: string;
  categoryId: string;
  categoryName: string;
  name: string;
  description?: string;
  pricePkr: number;
  imageUrl: string;
  sortOrder: number;
  variants?: MenuModifierOption[];
}

const DEFAULT_CATALOG_BY_ID = new Map<string, SourceCatalogItemRaw>();
for (const raw of sourceCatalog.items as SourceCatalogItemRaw[]) {
  DEFAULT_CATALOG_BY_ID.set(raw.id, raw);
  DEFAULT_CATALOG_BY_ID.set(raw.id.replace(/[^a-zA-Z0-9_-]/g, '_'), raw);
}

export function applyDefaultCatalogVariants(item: MenuItem): MenuItem {
  const fallback = DEFAULT_CATALOG_BY_ID.get(item.id) || DEFAULT_CATALOG_BY_ID.get(item.sourceId || '');
  const needsDescription = !item.description || item.description === 'Small Water=60';
  const nextDescription =
    needsDescription && fallback?.description ? fallback.description : item.description;
  const nextVariants =
    item.variants === undefined && fallback?.variants?.length ? fallback.variants : item.variants;
  const nextName = item.name === 'Drinks' && fallback?.name ? fallback.name : item.name;
  const nextImage = !item.imageUrl && fallback?.imageUrl ? fallback.imageUrl : item.imageUrl;

  if (
    nextDescription === item.description &&
    nextVariants === item.variants &&
    nextName === item.name &&
    nextImage === item.imageUrl
  ) {
    return item;
  }
  return {
    ...item,
    name: nextName,
    description: nextDescription,
    variants: nextVariants,
    imageUrl: nextImage,
  };
}

export function getDefaultOfflineCatalog(): {
  categories: MenuCategory[];
  menuItems: MenuItem[];
} {
  const categories: MenuCategory[] = sourceCatalog.categories.map((c) => ({
    id: c.id.replace(/[^a-zA-Z0-9_-]/g, '_'),
    name: c.name,
    sortOrder: c.sortOrder,
    active: true,
    sourceId: c.id,
  }));
  const menuItems: MenuItem[] = (sourceCatalog.items as SourceCatalogItemRaw[]).map((item) => ({
    id: item.id.replace(/[^a-zA-Z0-9_-]/g, '_'),
    slug: item.slug,
    categoryId: item.categoryId.replace(/[^a-zA-Z0-9_-]/g, '_'),
    categoryName: item.categoryName,
    name: item.name,
    description: item.description || '',
    pricePkr: item.pricePkr,
    variants: item.variants,
    imageUrl: item.imageUrl,
    available: true,
    sortOrder: item.sortOrder,
    sourceId: item.id,
  }));
  return {categories, menuItems};
}

export function getDefaultOfflineTablesAndFloors(): {
  floors: Floor[];
  tables: DiningTable[];
} {
  const floors: Floor[] = [
    {id: 'hall', name: 'Hall', sortOrder: 1, active: true},
    {id: 'second_floor', name: '2nd Floor', sortOrder: 2, active: true},
  ];
  const tables: DiningTable[] = [
    {id: 'table_1', floorId: 'hall', floorName: 'Hall', number: '1', shape: 'round', seats: 4, status: 'free'},
    {id: 'table_2', floorId: 'hall', floorName: 'Hall', number: '2', shape: 'round', seats: 4, status: 'free'},
    {id: 'table_3', floorId: 'hall', floorName: 'Hall', number: '3', shape: 'square', seats: 4, status: 'free'},
    {id: 'table_4', floorId: 'hall', floorName: 'Hall', number: '4', shape: 'square', seats: 4, status: 'free'},
    {id: 'table_5', floorId: 'hall', floorName: 'Hall', number: '5', shape: 'square', seats: 6, status: 'free'},
    {id: 'table_6', floorId: 'hall', floorName: 'Hall', number: '6', shape: 'square', seats: 6, status: 'free'},
    {id: 'table_7', floorId: 'second_floor', floorName: '2nd Floor', number: '7', shape: 'square', seats: 4, status: 'free'},
    {id: 'table_8', floorId: 'second_floor', floorName: '2nd Floor', number: '8', shape: 'square', seats: 4, status: 'free'},
    {id: 'table_9', floorId: 'second_floor', floorName: '2nd Floor', number: '9', shape: 'square', seats: 4, status: 'free'},
    {id: 'table_10', floorId: 'second_floor', floorName: '2nd Floor', number: '10', shape: 'square', seats: 4, status: 'free'},
  ];
  return {floors, tables};
}

export function readWorkspaceSnapshot(): CachedWorkspaceSnapshot | null {
  try {
    const raw = localStorage.getItem(SNAPSHOT_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as CachedWorkspaceSnapshot;
  } catch {
    return null;
  }
}

export function clearWorkspaceSnapshot(): void {
  try {
    localStorage.removeItem(SNAPSHOT_KEY);
  } catch {
    // ignore storage errors
  }
}

export function writeWorkspaceSnapshot(snapshot: CachedWorkspaceSnapshot): void {
  try {
    const compact: CachedWorkspaceSnapshot = {
      ...snapshot,
      orders: snapshot.orders?.slice(0, 220),
      printJobs: snapshot.printJobs?.slice(0, 60),
      customers: snapshot.customers?.slice(0, 200),
      khataTransactions: snapshot.khataTransactions?.slice(0, 200),
      stockMovements: snapshot.stockMovements?.slice(0, 120),
      expenses: snapshot.expenses?.slice(0, 150),
      attendance: snapshot.attendance?.slice(0, 220),
      notifications: snapshot.notifications?.slice(0, 60),
      savedAt: new Date().toISOString(),
    };
    localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(compact));
  } catch {
    // If quota is tight, save core POS/dashboard collections only
    try {
      const minimal: CachedWorkspaceSnapshot = {
        settings: snapshot.settings,
        categories: snapshot.categories,
        menuItems: snapshot.menuItems,
        floors: snapshot.floors,
        tables: snapshot.tables,
        heldSales: snapshot.heldSales,
        orders: snapshot.orders?.slice(0, 120),
        customers: snapshot.customers?.slice(0, 120),
        riders: snapshot.riders,
        cashSessions: snapshot.cashSessions?.slice(0, 20),
        customSales: snapshot.customSales?.slice(0, 100),
        lastSyncedAt: snapshot.lastSyncedAt,
        savedAt: new Date().toISOString(),
      };
      localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(minimal));
    } catch {
      // ignore
    }
  }
}
