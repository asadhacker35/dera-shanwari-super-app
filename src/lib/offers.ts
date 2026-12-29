import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  setDoc,
  where,
} from 'firebase/firestore';
import {getDownloadURL, ref, uploadBytes} from 'firebase/storage';
import {db, storage} from '../firebase';
import type {DailyOffer} from '../types';
import {toSafeIsoString} from './format';

const OFFERS_IDB_NAME = 'dera_shanwari_offers_cache_v1';
const OFFERS_IDB_STORE = 'offers';
const OFFERS_LS_FALLBACK_KEY = 'dera_shanwari_daily_offers_cache_v1';

function openOffersDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(OFFERS_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const database = req.result;
        if (!database.objectStoreNames.contains(OFFERS_IDB_STORE)) {
          database.createObjectStore(OFFERS_IDB_STORE, {keyPath: 'id'});
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function readCachedDailyOffers(): Promise<DailyOffer[]> {
  const idb = await openOffersDb();
  if (idb) {
    try {
      const items = await new Promise<DailyOffer[]>((resolve) => {
        const tx = idb.transaction(OFFERS_IDB_STORE, 'readonly');
        const store = tx.objectStore(OFFERS_IDB_STORE);
        const getAll = store.getAll();
        getAll.onsuccess = () => resolve((getAll.result as DailyOffer[]) || []);
        getAll.onerror = () => resolve([]);
      });
      idb.close();
      if (items.length > 0) return items;
    } catch {
      try {
        idb.close();
      } catch {
        // ignore
      }
    }
  }
  try {
    const raw = localStorage.getItem(OFFERS_LS_FALLBACK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as DailyOffer[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function writeCachedDailyOffers(offers: DailyOffer[]): Promise<void> {
  try {
    localStorage.setItem(OFFERS_LS_FALLBACK_KEY, JSON.stringify(offers));
  } catch {
    // ignore quota errors
  }
  const idb = await openOffersDb();
  if (!idb) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = idb.transaction(OFFERS_IDB_STORE, 'readwrite');
      const store = tx.objectStore(OFFERS_IDB_STORE);
      store.clear();
      for (const offer of offers) {
        store.put(offer);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  } finally {
    try {
      idb.close();
    } catch {
      // ignore
    }
  }
}

export function computeDiscountPercent(regularPricePkr: number, discountedPricePkr: number): number {
  const reg = Number(regularPricePkr);
  const disc = Number(discountedPricePkr);
  if (!Number.isFinite(reg) || reg <= 0 || !Number.isFinite(disc) || disc < 0 || disc >= reg) {
    return 0;
  }
  return Math.round(((reg - disc) / reg) * 100);
}

/**
 * Validates whether a DailyOffer is published, available, priced sensibly,
 * and within its active startAt..expiresAt window.
 */
export function isOfferCurrentlyValid(offer: DailyOffer, nowMs: number = Date.now()): boolean {
  if (!offer || !offer.published || !offer.available) return false;
  if (
    !Number.isFinite(offer.regularPricePkr) ||
    !Number.isFinite(offer.discountedPricePkr) ||
    offer.regularPricePkr <= 0 ||
    offer.discountedPricePkr < 0 ||
    offer.discountedPricePkr > offer.regularPricePkr
  ) {
    return false;
  }
  const startMs = Date.parse(offer.startAt);
  const endMs = Date.parse(offer.expiresAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return false;
  }
  return nowMs >= startMs && nowMs <= endMs;
}

export function getOfferStatusLabel(
  offer: DailyOffer,
  nowMs: number = Date.now(),
): 'active' | 'scheduled' | 'expired' | 'draft' | 'unavailable' {
  if (!offer.published) return 'draft';
  if (!offer.available) return 'unavailable';
  const startMs = Date.parse(offer.startAt);
  const endMs = Date.parse(offer.expiresAt);
  if (Number.isFinite(startMs) && nowMs < startMs) return 'scheduled';
  if (Number.isFinite(endMs) && nowMs > endMs) return 'expired';
  return 'active';
}

/**
 * Returns the validated promotional price for an offer. Throws if expired, unpublished,
 * unavailable, or tampered so expired discounts and unauthorized price changes are blocked.
 */
export function resolveValidatedOfferPrice(offer: DailyOffer, nowMs: number = Date.now()): number {
  if (!isOfferCurrentlyValid(offer, nowMs)) {
    throw new Error(`Offer "${offer.title}" is no longer valid or has expired.`);
  }
  return Math.round(offer.discountedPricePkr);
}

export function validateOfferDraft(input: {
  title: string;
  description: string;
  regularPricePkr: number;
  discountedPricePkr: number;
  startAt: string;
  expiresAt: string;
}): string | null {
  if (!input.title.trim()) return 'Offer title is required.';
  if (!input.description.trim()) return 'Offer description is required.';
  if (!Number.isFinite(input.regularPricePkr) || input.regularPricePkr <= 0) {
    return 'Regular price must be greater than 0 PKR.';
  }
  if (
    !Number.isFinite(input.discountedPricePkr) ||
    input.discountedPricePkr < 0 ||
    input.discountedPricePkr >= input.regularPricePkr
  ) {
    return 'Discounted price must be at least 0 and less than the regular price.';
  }
  const startMs = Date.parse(input.startAt);
  const endMs = Date.parse(input.expiresAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    return 'Valid start date and expiry date are required.';
  }
  if (endMs <= startMs) {
    return 'Expiry date must be after the start date.';
  }
  return null;
}

export async function uploadOfferImageToStorage(
  file: File,
  offerId: string,
): Promise<{imageUrl: string; storagePath: string}> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    throw new Error('Only image files (JPG, PNG, WebP) are supported for offers.');
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error('Offer image must be smaller than 5 MB.');
  }
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 64);
  const storagePath = `dailyOffers/${offerId}/${Date.now()}_${safeName}`;
  const storageRef = ref(storage, storagePath);
  await uploadBytes(storageRef, file, {contentType: file.type});
  const imageUrl = await getDownloadURL(storageRef);
  return {imageUrl, storagePath};
}

export async function saveDailyOfferToFirestore(offer: DailyOffer): Promise<void> {
  const err = validateOfferDraft(offer);
  if (err) throw new Error(err);
  const cleanOffer: DailyOffer = {
    ...offer,
    title: offer.title.trim().slice(0, 120),
    description: offer.description.trim().slice(0, 600),
    regularPricePkr: Math.round(offer.regularPricePkr),
    discountedPricePkr: Math.round(offer.discountedPricePkr),
    discountPercent: computeDiscountPercent(offer.regularPricePkr, offer.discountedPricePkr),
    terms: (offer.terms || '').trim().slice(0, 600) || undefined,
    updatedAt: new Date().toISOString(),
  };
  await setDoc(doc(db, 'dailyOffers', cleanOffer.id), cleanOffer, {merge: true});
}

export async function deleteDailyOfferFromFirestore(offerId: string): Promise<void> {
  await deleteDoc(doc(db, 'dailyOffers', offerId));
}

/**
 * Real-time subscription for public Customer App:
 * queries ONLY `published == true` (matching Firestore rules-not-filters)
 * and filters client-side by `isOfferCurrentlyValid`.
 * Seeds from IndexedDB immediately so offline customers still see cached offers.
 */
export function subscribePublicDailyOffers(
  onUpdate: (offers: DailyOffer[], meta: {fromCache: boolean; stale: boolean}) => void,
): () => void {
  let cancelled = false;

  void readCachedDailyOffers().then((cached) => {
    if (cancelled || cached.length === 0) return;
    const valid = cached.filter((o) => isOfferCurrentlyValid(o));
    onUpdate(valid, {fromCache: true, stale: !navigator.onLine});
  });

  const q = query(collection(db, 'dailyOffers'), where('published', '==', true));
  const unsub = onSnapshot(
    q,
    (snap) => {
      if (cancelled) return;
      const allPublished = snap.docs.map((d) => {
        const raw = d.data() as Omit<DailyOffer, 'id'> & {
          startAt?: unknown;
          expiresAt?: unknown;
          createdAt?: unknown;
          updatedAt?: unknown;
        };
        return {
          ...raw,
          id: d.id,
          startAt: toSafeIsoString(raw.startAt),
          expiresAt: toSafeIsoString(raw.expiresAt),
          createdAt: toSafeIsoString(raw.createdAt),
          updatedAt: toSafeIsoString(raw.updatedAt),
        };
      });
      void writeCachedDailyOffers(allPublished);
      const valid = allPublished
        .filter((o) => isOfferCurrentlyValid(o))
        .sort((a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt));
      onUpdate(valid, {fromCache: false, stale: false});
    },
    () => {
      // Keep cached offers on offline/permission error
    },
  );

  return () => {
    cancelled = true;
    unsub();
  };
}

/**
 * Real-time subscription for Admin and Counter portals (all offers, including drafts & expired).
 */
export function subscribeAllDailyOffers(
  onUpdate: (offers: DailyOffer[]) => void,
): () => void {
  let cancelled = false;
  void readCachedDailyOffers().then((cached) => {
    if (!cancelled && cached.length > 0) {
      onUpdate(cached);
    }
  });

  const unsub = onSnapshot(
    collection(db, 'dailyOffers'),
    (snap) => {
      if (cancelled) return;
      const list = snap.docs
        .map((d) => {
          const raw = d.data() as Omit<DailyOffer, 'id'> & {
            startAt?: unknown;
            expiresAt?: unknown;
            createdAt?: unknown;
            updatedAt?: unknown;
          };
          return {
            ...raw,
            id: d.id,
            startAt: toSafeIsoString(raw.startAt),
            expiresAt: toSafeIsoString(raw.expiresAt),
            createdAt: toSafeIsoString(raw.createdAt),
            updatedAt: toSafeIsoString(raw.updatedAt),
          };
        })
        .sort((a, b) => Date.parse(b.updatedAt || b.createdAt) - Date.parse(a.updatedAt || a.createdAt));
      void writeCachedDailyOffers(list);
      onUpdate(list);
    },
    () => {
      // Keep cached offers on offline/transient error
    },
  );

  return () => {
    cancelled = true;
    unsub();
  };
}
