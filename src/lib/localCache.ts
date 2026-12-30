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
  scopeUid?: string;
  scopePortal?: string;
  schemaVersion?: number;
  expiresAtMs?: number;
}

export interface WorkspaceCacheScope {
  uid?: string | null;
  portal?: 'admin' | 'counter' | 'waiter' | 'kitchen';
}

const SESSION_KEY = 'dera_shanwari_admin_session_v1';
const WAITER_SESSION_KEY = 'dera_shanwari_waiter_session_v1';
const LEGACY_SNAPSHOT_KEY = 'dera_shanwari_workspace_snapshot_v1';
const SCOPED_SNAPSHOT_PREFIX = 'dera_shanwari_workspace_snapshot_v2_';
const SHIFT_START_KEY = 'dera_shanwari_shift_started_v1';
const WORKSPACE_SCHEMA_VERSION = 2;
const WORKSPACE_TTL_MS = 12 * 60 * 60 * 1000;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SNAPSHOT_SENSITIVE_RE =
  /(id_?token|access_?token|refresh_?token|auth_?token|token|secret|api_?key|service_?role|authorization|password|private_?key|credential|card_?number|cvv)/i;

function stripSnapshotSecrets<T>(input: T): T {
  if (Array.isArray(input)) return input.map((v) => stripSnapshotSecrets(v)) as unknown as T;
  if (input && typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (SNAPSHOT_SENSITIVE_RE.test(k)) continue;
      out[k] = stripSnapshotSecrets(v);
    }
    return out as T;
  }
  return input;
}

function resolveScopedSnapshotKey(scope?: WorkspaceCacheScope): string | null {
  const uid = String(scope?.uid || '').trim().toLowerCase().replace(/[^a-z0-9_.-]/g, '_');
  const portal = String(scope?.portal || 'admin').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');
  if (!uid) return null;
  return `${SCOPED_SNAPSHOT_PREFIX}${portal}_${uid}`;
}

export function clearLegacyUnscopedWorkspaceSnapshot(): void {
  try {
    localStorage.removeItem(LEGACY_SNAPSHOT_KEY);
  } catch {
    // ignore storage errors
  }
}

function resolveSessionCacheTarget(baseKey: string): {storage: Storage | null; key: string} {
  if (typeof window === 'undefined') return {storage: null, key: baseKey};
  try {
    const params = new URLSearchParams(window.location.search);
    const rawSlot = (params.get('session') || params.get('account') || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '')
      .slice(0, 24);
    const modeParam = (params.get('mode') || params.get('app') || '').toLowerCase();
    const path = window.location.pathname.replace(/\/+$/, '').toLowerCase();
    const portal =
      modeParam === 'counter' || path.endsWith('/counter')
        ? 'counter'
        : modeParam === 'waiter' || modeParam === 'table' || path.endsWith('/waiter') || path.endsWith('/table')
          ? 'waiter'
          : modeParam === 'rider' || path.endsWith('/rider') || path.endsWith('/delivery')
            ? 'rider'
            : modeParam === 'kitchen' || path.endsWith('/kitchen')
              ? 'kitchen'
              : modeParam === 'admin' || path.endsWith('/admin')
                ? 'admin'
                : 'customer';
    if (rawSlot && rawSlot !== 'default' && rawSlot !== 'none') {
      return {
        storage: typeof sessionStorage !== 'undefined' ? sessionStorage : localStorage,
        key: `${baseKey}__${portal}__slot_${rawSlot}`,
      };
    }
    return {
      storage: typeof localStorage !== 'undefined' ? localStorage : null,
      key: portal === 'admin' ? baseKey : `${baseKey}__${portal}`,
    };
  } catch {
    return {storage: typeof localStorage !== 'undefined' ? localStorage : null, key: baseKey};
  }
}

export function readCachedAdminSession(): CachedAdminSession | null {
  try {
    const {storage, key} = resolveSessionCacheTarget(SESSION_KEY);
    if (!storage) return null;
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedAdminSession;
    if (!parsed || !parsed.uid || !parsed.active) return null;
    const cachedMs = Date.parse(parsed.cachedAt || '');
    if (Number.isFinite(cachedMs) && Date.now() - cachedMs > SESSION_TTL_MS) {
      storage.removeItem(key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function writeCachedAdminSession(session: CachedAdminSession | null): void {
  try {
    const {storage, key} = resolveSessionCacheTarget(SESSION_KEY);
    if (!storage) return;
    if (!session) {
      storage.removeItem(key);
      return;
    }
    storage.setItem(key, JSON.stringify(session));
  } catch {
    // ignore storage quota / private mode
  }
}

export function readCachedWaiterSession(): CachedWaiterSession | null {
  try {
    const {storage, key} = resolveSessionCacheTarget(WAITER_SESSION_KEY);
    if (!storage) return null;
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedWaiterSession;
    if (!parsed || !parsed.uid || parsed.status !== 'approved') return null;
    const cachedMs = Date.parse(parsed.cachedAt || '');
    if (Number.isFinite(cachedMs) && Date.now() - cachedMs > SESSION_TTL_MS) {
      storage.removeItem(key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function writeCachedWaiterSession(session: CachedWaiterSession | null): void {
  try {
    const {storage, key} = resolveSessionCacheTarget(WAITER_SESSION_KEY);
    if (!storage) return;
    if (!session) {
      storage.removeItem(key);
      return;
    }
    storage.setItem(key, JSON.stringify(session));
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

export function readWorkspaceSnapshot(scope?: WorkspaceCacheScope): CachedWorkspaceSnapshot | null {
  try {
    // Always retire legacy unscoped snapshot so old cross-account data cannot leak
    clearLegacyUnscopedWorkspaceSnapshot();
    const scopedKey = resolveScopedSnapshotKey(scope);
    if (!scopedKey) return null;
    const raw = localStorage.getItem(scopedKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedWorkspaceSnapshot;
    if (!parsed || parsed.schemaVersion !== WORKSPACE_SCHEMA_VERSION) {
      localStorage.removeItem(scopedKey);
      return null;
    }
    if (parsed.expiresAtMs && Date.now() >= parsed.expiresAtMs) {
      localStorage.removeItem(scopedKey);
      return null;
    }
    if (scope?.uid && parsed.scopeUid && parsed.scopeUid !== String(scope.uid).trim().toLowerCase()) {
      return null;
    }
    if (scope?.portal && parsed.scopePortal && parsed.scopePortal !== scope.portal) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearWorkspaceSnapshot(scope?: WorkspaceCacheScope): void {
  try {
    clearLegacyUnscopedWorkspaceSnapshot();
    if (scope?.uid) {
      const scopedKey = resolveScopedSnapshotKey(scope);
      if (scopedKey) localStorage.removeItem(scopedKey);
      return;
    }
    for (let i = localStorage.length - 1; i >= 0; i -= 1) {
      const key = localStorage.key(i);
      if (key && key.startsWith(SCOPED_SNAPSHOT_PREFIX)) {
        localStorage.removeItem(key);
      }
    }
  } catch {
    // ignore storage errors
  }
}

export function writeWorkspaceSnapshot(
  snapshot: CachedWorkspaceSnapshot,
  scope?: WorkspaceCacheScope,
): void {
  try {
    clearLegacyUnscopedWorkspaceSnapshot();
    const scopedKey = resolveScopedSnapshotKey(scope);
    // Refuse to persist private workspace data without an explicit UID + portal scope
    if (!scopedKey || !scope?.uid) return;
    const nowMs = Date.now();
    const sanitized = stripSnapshotSecrets(snapshot);
    const compact: CachedWorkspaceSnapshot = {
      ...sanitized,
      orders: sanitized.orders?.slice(0, 220),
      printJobs: sanitized.printJobs?.slice(0, 60),
      customers: sanitized.customers?.slice(0, 200),
      khataTransactions: sanitized.khataTransactions?.slice(0, 200),
      stockMovements: sanitized.stockMovements?.slice(0, 120),
      expenses: sanitized.expenses?.slice(0, 150),
      attendance: sanitized.attendance?.slice(0, 220),
      notifications: sanitized.notifications?.slice(0, 60),
      scopeUid: String(scope.uid).trim().toLowerCase(),
      scopePortal: scope.portal || 'admin',
      schemaVersion: WORKSPACE_SCHEMA_VERSION,
      expiresAtMs: nowMs + WORKSPACE_TTL_MS,
      savedAt: new Date(nowMs).toISOString(),
    };
    localStorage.setItem(scopedKey, JSON.stringify(compact));
  } catch {
    // If quota is tight, save core POS/dashboard collections only
    try {
      const scopedKey = resolveScopedSnapshotKey(scope);
      if (!scopedKey || !scope?.uid) return;
      const nowMs = Date.now();
      const sanitized = stripSnapshotSecrets(snapshot);
      const minimal: CachedWorkspaceSnapshot = {
        settings: sanitized.settings,
        categories: sanitized.categories,
        menuItems: sanitized.menuItems,
        floors: sanitized.floors,
        tables: sanitized.tables,
        heldSales: sanitized.heldSales,
        orders: sanitized.orders?.slice(0, 120),
        customers: sanitized.customers?.slice(0, 120),
        riders: sanitized.riders,
        cashSessions: sanitized.cashSessions?.slice(0, 20),
        customSales: sanitized.customSales?.slice(0, 100),
        lastSyncedAt: sanitized.lastSyncedAt,
        scopeUid: String(scope.uid).trim().toLowerCase(),
        scopePortal: scope.portal || 'admin',
        schemaVersion: WORKSPACE_SCHEMA_VERSION,
        expiresAtMs: nowMs + WORKSPACE_TTL_MS,
        savedAt: new Date(nowMs).toISOString(),
      };
      localStorage.setItem(scopedKey, JSON.stringify(minimal));
    } catch {
      // ignore
    }
  }
}
