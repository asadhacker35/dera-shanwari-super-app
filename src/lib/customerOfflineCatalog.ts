import type {DailyOffer, MenuCategory, MenuItem, RestaurantSettings} from '../types';

export interface CustomerCatalogSnapshot {
  key: 'primary';
  categories: MenuCategory[];
  menuItems: MenuItem[];
  dailyOffers: DailyOffer[];
  settings?: Partial<RestaurantSettings> | null;
  updatedAt: string;
  schemaVersion?: number;
  expiresAtMs?: number;
}

const DB_NAME = 'dera_customer_catalog_v1';
const STORE_NAME = 'catalog_snapshots';
const LS_FALLBACK_KEY = 'dera_customer_catalog_snapshot_v1';
export const MEDIA_CACHE_NAME = 'dera-media-cache-v6';
const CATALOG_SCHEMA_VERSION = 2;
const CATALOG_MAX_AGE_MS = 24 * 60 * 60 * 1000;

let memoryCatalogSnapshot: CustomerCatalogSnapshot | null = null;

function isCatalogSnapshotUsable(snap: CustomerCatalogSnapshot | null | undefined): snap is CustomerCatalogSnapshot {
  if (!snap || !Array.isArray(snap.menuItems) || snap.menuItems.length === 0) return false;
  if (typeof snap.expiresAtMs === 'number' && Date.now() >= snap.expiresAtMs) return false;
  return true;
}

function openCatalogDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, {keyPath: 'key'});
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function readLsFallback(): CustomerCatalogSnapshot | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(LS_FALLBACK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CustomerCatalogSnapshot;
    if (!isCatalogSnapshotUsable(parsed)) return null;
    memoryCatalogSnapshot = parsed;
    return parsed;
  } catch {
    return null;
  }
}

function writeLsFallback(snapshot: CustomerCatalogSnapshot): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(snapshot));
  } catch {
    // ignore quota limits (IndexedDB holds full payload)
  }
}

export async function loadCustomerCatalogFromIdb(): Promise<CustomerCatalogSnapshot | null> {
  if (isCatalogSnapshotUsable(memoryCatalogSnapshot)) {
    return memoryCatalogSnapshot;
  }
  const db = await openCatalogDb();
  if (!db) return readLsFallback();

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get('primary');
      req.onsuccess = () => {
        const res = req.result as CustomerCatalogSnapshot | undefined;
        if (isCatalogSnapshotUsable(res)) {
          memoryCatalogSnapshot = res;
          resolve(res);
          return;
        }
        resolve(readLsFallback());
      };
      req.onerror = () => resolve(readLsFallback());
    } catch {
      resolve(readLsFallback());
    }
  });
}

export async function saveCustomerCatalogToIdb(input: {
  categories: MenuCategory[];
  menuItems: MenuItem[];
  dailyOffers: DailyOffer[];
  settings?: Partial<RestaurantSettings> | null;
}): Promise<CustomerCatalogSnapshot | null> {
  // Never overwrite a valid saved catalog with an empty list
  if (!Array.isArray(input.menuItems) || input.menuItems.length === 0) {
    return null;
  }

  const nowMs = Date.now();
  const snapshot: CustomerCatalogSnapshot = {
    key: 'primary',
    categories: input.categories,
    menuItems: input.menuItems,
    dailyOffers: input.dailyOffers,
    settings: input.settings ?? null,
    updatedAt: new Date(nowMs).toISOString(),
    schemaVersion: CATALOG_SCHEMA_VERSION,
    expiresAtMs: nowMs + CATALOG_MAX_AGE_MS,
  };

  memoryCatalogSnapshot = snapshot;
  writeLsFallback(snapshot);

  const db = await openCatalogDb();
  if (!db) return snapshot;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(snapshot);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });

  return snapshot;
}

/**
 * Pure policy selector: never deletes a previously cached usable catalog if a refresh fails
 * or returns empty.
 */
export function selectCatalogAfterRefresh(params: {
  cached: CustomerCatalogSnapshot | null;
  fresh: Omit<CustomerCatalogSnapshot, 'key' | 'updatedAt'> | null;
  refreshFailed: boolean;
}): {
  catalog: CustomerCatalogSnapshot | null;
  updated: boolean;
  usedFallback: boolean;
} {
  if (!params.refreshFailed && params.fresh && params.fresh.menuItems.length > 0) {
    return {
      catalog: {
        key: 'primary',
        categories: params.fresh.categories,
        menuItems: params.fresh.menuItems,
        dailyOffers: params.fresh.dailyOffers,
        settings: params.fresh.settings ?? null,
        updatedAt: new Date().toISOString(),
      },
      updated: true,
      usedFallback: false,
    };
  }
  return {
    catalog: params.cached,
    updated: false,
    usedFallback: Boolean(params.cached),
  };
}

/**
 * Prewarms menu product images into the Cache API (`dera-media-cache-v5`) in small batches
 * so dish photos render cleanly when offline.
 */
export async function prewarmMenuImagesCache(items: MenuItem[], maxImages = 45): Promise<number> {
  if (typeof window === 'undefined' || typeof caches === 'undefined') return 0;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 0;

  const urls = Array.from(
    new Set(
      items
        .map((m) => (m.imageUrl || '').trim())
        .filter((u) => /^https?:\/\//i.test(u) || u.startsWith('/') || u.startsWith('./')),
    ),
  ).slice(0, maxImages);

  if (urls.length === 0) return 0;

  try {
    const cache = await caches.open(MEDIA_CACHE_NAME);
    let cachedCount = 0;
    const batchSize = 6;
    for (let i = 0; i < urls.length; i += batchSize) {
      const slice = urls.slice(i, i + batchSize);
      await Promise.all(
        slice.map(async (url) => {
          try {
            const existing = await cache.match(url);
            if (existing) {
              cachedCount += 1;
              return;
            }
            const isCrossOrigin = /^https?:\/\//i.test(url) && !url.startsWith(window.location.origin);
            const resp = await fetch(url, isCrossOrigin ? {mode: 'no-cors'} : {cache: 'force-cache'});
            if (resp && (resp.ok || resp.type === 'opaque')) {
              await cache.put(url, resp.clone());
              cachedCount += 1;
            }
          } catch {
            // Skip unreachable image without blocking menu usage
          }
        }),
      );
    }
    return cachedCount;
  } catch {
    return 0;
  }
}
