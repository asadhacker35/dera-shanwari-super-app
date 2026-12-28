import {applyDefaultCatalogVariants, getDefaultOfflineCatalog} from './localCache';
import type {MenuCategory, MenuItem, OrderRecord, OrderReview, OrderType, RestaurantSettings} from '../types';

export interface SavedCustomerAddress {
  name: string;
  phone: string;
  address: string;
  label: 'Home' | 'Office' | 'Other';
  instructions: string;
  lat?: number;
  lng?: number;
  mapUrl?: string;
  locationAccuracyMeters?: number;
  locationCapturedAt?: string;
  loggedIn?: boolean;
  liveLocationEnabled?: boolean;
  updatedAt: string;
}

export interface LocalCustomerOrderSummary {
  id: string;
  orderNumber: string;
  orderType: OrderType;
  tableLabel?: string;
  paymentMethod: string;
  transactionId?: string;
  totalPkr: number;
  status: OrderRecord['status'] | 'served';
  isServed?: boolean;
  items: OrderRecord['items'];
  deliveryAddress?: string;
  riderId?: string;
  riderName?: string;
  riderPhone?: string;
  orderRevision?: number;
  lastAddOnId?: string;
  createdAt: string;
  pendingSync?: boolean;
}

const ADDRESS_KEY = 'dera_customer_saved_address_v1';
const FAVORITES_KEY = 'dera_customer_favorites_v1';
const MY_ORDERS_KEY = 'dera_customer_orders_v1';
const OFFLINE_CUSTOMER_QUEUE_KEY = 'dera_customer_offline_queue_v1';
const PUBLIC_CATALOG_CACHE_KEY = 'dera_customer_catalog_cache_v1';
const PUBLIC_REVIEWS_CACHE_KEY = 'dera_customer_reviews_cache_v1';
const MY_SUBMITTED_REVIEWS_KEY = 'dera_customer_my_reviews_v1';

export function readSavedCustomerAddress(): SavedCustomerAddress | null {
  try {
    const raw = localStorage.getItem(ADDRESS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedCustomerAddress;
    if (!parsed || (!parsed.address && !parsed.phone && !parsed.name)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeSavedCustomerAddress(addr: SavedCustomerAddress | null): void {
  try {
    if (!addr) {
      localStorage.removeItem(ADDRESS_KEY);
      return;
    }
    localStorage.setItem(ADDRESS_KEY, JSON.stringify(addr));
  } catch {
    // ignore storage errors
  }
}

export function readCustomerFavorites(): string[] {
  try {
    const raw = localStorage.getItem(FAVORITES_KEY);
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

export function writeCustomerFavorites(ids: string[]): void {
  try {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(ids.slice(0, 100)));
  } catch {
    // ignore
  }
}

export function readCustomerOrderHistory(): LocalCustomerOrderSummary[] {
  try {
    const raw = localStorage.getItem(MY_ORDERS_KEY);
    return raw ? (JSON.parse(raw) as LocalCustomerOrderSummary[]) : [];
  } catch {
    return [];
  }
}

export function saveCustomerOrderToHistory(order: LocalCustomerOrderSummary): LocalCustomerOrderSummary[] {
  const existing = readCustomerOrderHistory().filter((o) => o.id !== order.id);
  const next = [order, ...existing].slice(0, 25);
  try {
    localStorage.setItem(MY_ORDERS_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function updateLocalOrderStatus(
  orderId: string,
  status: OrderRecord['status'] | 'served',
  extra?: {riderId?: string; riderName?: string; riderPhone?: string; isServed?: boolean},
): LocalCustomerOrderSummary[] {
  const existing = readCustomerOrderHistory();
  const next = existing.map((o) =>
    o.id === orderId
      ? {
          ...o,
          status,
          pendingSync: false,
          ...(extra?.isServed !== undefined ? {isServed: extra.isServed} : {}),
          ...(extra?.riderId ? {riderId: extra.riderId} : {}),
          ...(extra?.riderName ? {riderName: extra.riderName} : {}),
          ...(extra?.riderPhone ? {riderPhone: extra.riderPhone} : {}),
        }
      : o,
  );
  try {
    localStorage.setItem(MY_ORDERS_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export interface QueuedCustomerOrder {
  orderDoc: Record<string, unknown>;
  trackingDoc: Record<string, unknown>;
  serverPayload?: Record<string, unknown>;
}

export function readQueuedCustomerOrders(): QueuedCustomerOrder[] {
  try {
    const raw = localStorage.getItem(OFFLINE_CUSTOMER_QUEUE_KEY);
    return raw ? (JSON.parse(raw) as QueuedCustomerOrder[]) : [];
  } catch {
    return [];
  }
}

export function enqueueCustomerOrder(entry: QueuedCustomerOrder): void {
  try {
    const prev = readQueuedCustomerOrders();
    localStorage.setItem(OFFLINE_CUSTOMER_QUEUE_KEY, JSON.stringify([...prev, entry].slice(-20)));
  } catch {
    // ignore
  }
}

export function clearQueuedCustomerOrders(remaining: QueuedCustomerOrder[]): void {
  try {
    if (remaining.length === 0) {
      localStorage.removeItem(OFFLINE_CUSTOMER_QUEUE_KEY);
    } else {
      localStorage.setItem(OFFLINE_CUSTOMER_QUEUE_KEY, JSON.stringify(remaining));
    }
  } catch {
    // ignore
  }
}

export interface CachedPublicCatalog {
  categories: MenuCategory[];
  menuItems: MenuItem[];
  settings?: Partial<RestaurantSettings>;
  cachedAt: string;
}

export function readPublicCatalogCache(): CachedPublicCatalog {
  try {
    const raw = localStorage.getItem(PUBLIC_CATALOG_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as CachedPublicCatalog;
      if (parsed.menuItems?.length && parsed.categories?.length) {
        return {
          ...parsed,
          menuItems: parsed.menuItems.map(applyDefaultCatalogVariants),
        };
      }
    }
  } catch {
    // fallback below
  }
  const bundled = getDefaultOfflineCatalog();
  return {
    categories: bundled.categories,
    menuItems: bundled.menuItems,
    cachedAt: new Date().toISOString(),
  };
}

export function writePublicCatalogCache(data: CachedPublicCatalog): void {
  try {
    localStorage.setItem(PUBLIC_CATALOG_CACHE_KEY, JSON.stringify(data));
  } catch {
    // ignore
  }
}

export async function reverseGeocodeCoordinates(
  lat: number,
  lng: number,
): Promise<string> {
  const fallback = `Pinned Location (${lat.toFixed(5)}, ${lng.toFixed(5)})`;
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return fallback;
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5500);
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&zoom=18&addressdetails=1`,
      {
        signal: controller.signal,
        headers: {Accept: 'application/json'},
      },
    );
    clearTimeout(timer);
    if (!res.ok) return fallback;
    const data = (await res.json()) as {
      display_name?: string;
      address?: {
        house_number?: string;
        road?: string;
        neighbourhood?: string;
        suburb?: string;
        city?: string;
        town?: string;
        village?: string;
      };
    };
    if (data.address) {
      const parts = [
        data.address.house_number,
        data.address.road,
        data.address.neighbourhood || data.address.suburb,
        data.address.city || data.address.town || data.address.village,
      ].filter(Boolean);
      if (parts.length >= 2) {
        return parts.join(', ');
      }
    }
    return data.display_name ? data.display_name.slice(0, 220) : fallback;
  } catch {
    return fallback;
  }
}

export function compressPaymentProofImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read selected image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Selected file is not a valid image.'));
      img.onload = () => {
        const maxDim = 960;
        let width = img.width;
        let height = img.height;
        if (width > maxDim || height > maxDim) {
          if (width >= height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const compressed = canvas.toDataURL('image/jpeg', 0.72);
        resolve(compressed);
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export function readPublicReviewsCache(): OrderReview[] {
  try {
    const raw = localStorage.getItem(PUBLIC_REVIEWS_CACHE_KEY);
    return raw ? (JSON.parse(raw) as OrderReview[]) : [];
  } catch {
    return [];
  }
}

export function writePublicReviewsCache(reviews: OrderReview[]): void {
  try {
    localStorage.setItem(PUBLIC_REVIEWS_CACHE_KEY, JSON.stringify(reviews.slice(0, 150)));
  } catch {
    // ignore
  }
}

export function readMySubmittedReviews(): Record<string, OrderReview> {
  try {
    const raw = localStorage.getItem(MY_SUBMITTED_REVIEWS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, OrderReview>) : {};
  } catch {
    return {};
  }
}

export function saveMySubmittedReview(review: OrderReview): Record<string, OrderReview> {
  const prev = readMySubmittedReviews();
  const next = {...prev, [review.orderId || review.id]: review};
  try {
    localStorage.setItem(MY_SUBMITTED_REVIEWS_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function clearAllCustomerLocalData(): void {
  try {
    localStorage.removeItem(ADDRESS_KEY);
    localStorage.removeItem(FAVORITES_KEY);
    localStorage.removeItem(MY_ORDERS_KEY);
    localStorage.removeItem(OFFLINE_CUSTOMER_QUEUE_KEY);
    localStorage.removeItem(MY_SUBMITTED_REVIEWS_KEY);
  } catch {
    // ignore storage errors
  }
}


