import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronRight,
  ClipboardPaste,
  Clock,
  Copy,
  Crosshair,
  Edit3,
  Flame,
  Heart,
  Home,
  ImagePlus,
  Loader2,
  Lock,
  MapPin,
  MessageCircle,
  Minus,
  Phone,
  Plus,
  QrCode,
  RotateCcw,
  Search,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Star,
  Tag,
  Trash2,
  Truck,
  Upload,
  User,
  Users,
  UtensilsCrossed,
  Wallet,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
} from 'firebase/firestore';
import {onAuthStateChanged, signInAnonymously} from 'firebase/auth';
import {auth, authPersistenceReady, db} from '../firebase';
import {useOnlineStatus} from '../hooks/usePWA';
import {ThemeToggleButton} from '../lib/theme';
import {LiveDeliveryMap} from './LiveDeliveryMap';
import {LocationShareControls} from './LocationShareControls';
import {ReceiptScannerModal} from './ReceiptScannerModal';
import {
  CustomerSettingsPanel,
  readCustomerExtendedProfile,
  type CustomerPaymentPreference,
} from './CustomerSettingsPanel';
import {
  clearAllCustomerLocalData,
  clearQueuedCustomerOrders,
  compressPaymentProofImage,
  enqueueCustomerOrder,
  readCustomerFavorites,
  readCustomerOrderHistory,
  readMySubmittedReviews,
  readPublicCatalogCache,
  readPublicReviewsCache,
  readQueuedCustomerOrders,
  readSavedCustomerAddress,
  reverseGeocodeCoordinates,
  saveCustomerOrderToHistory,
  saveMySubmittedReview,
  updateLocalOrderStatus,
  writeCustomerFavorites,
  writePublicCatalogCache,
  writePublicReviewsCache,
  writeSavedCustomerAddress,
  type LocalCustomerOrderSummary,
  type SavedCustomerAddress,
} from '../lib/customerStore';
import {resolveDishDisplayImage, resolveDishFallbackImage} from '../lib/dishAssets';
import {
  compareDateDesc,
  formatKarachiTime,
  formatPkr,
  normalizePkPhone,
  safeExternalUrl,
  sanitizeId,
  toSafeIsoString,
  toWhatsAppNumber,
} from '../lib/format';
import {applyDefaultCatalogVariants} from '../lib/localCache';
import {
  loadCustomerCatalogFromIdb,
  prewarmMenuImagesCache,
  saveCustomerCatalogToIdb,
  selectCatalogAfterRefresh,
} from '../lib/customerOfflineCatalog';
import {
  checkServerConnectivity,
  patchSyncHistoryEntry,
  recordSyncHistoryEntry,
} from '../lib/offlineSyncEngine';
import {
  buildGoogleMapsUrl,
  canViewRiderLocationForOrder,
  isValidLatLng,
  requestCurrentLocation,
} from '../lib/locationSharing';
import {
  isOfferCurrentlyValid,
  resolveValidatedOfferPrice,
  subscribePublicDailyOffers,
} from '../lib/offers';
import {canCustomerCancelOrder, getLocationFreshness} from '../lib/orderStateMachine';
import {
  getItemStartingPricePkr,
  getSelectableDishOptions,
  resolveVariantPricePkr,
  type DailyOffer,
  type DiningTable,
  type MenuCategory,
  type MenuItem,
  type MenuModifierOption,
  type OrderLineItem,
  type OrderRecord,
  type OrderReview,
  type OrderType,
  type PortalKey,
  type PublicOrderTracking,
  type RestaurantSettings,
} from '../types';
import {getOperationalBackendConfigError, isSupabaseActive} from '../lib/backendMode';
import {recordOpsError} from '../lib/opsErrorLog';
import {
  addCustomerOrderItemsSupabase,
  cancelCustomerOrderSupabase,
  createOrderAtomicSupabase,
  fetchCustomerOrdersViaServerProxy,
  fetchPublicReviewsSupabase,
  fetchPublicTableSupabase,
  fetchSupabaseOrderTracking,
  fetchSupabasePublicCatalog,
  resubmitPaymentProofSupabase,
  submitReviewSupabase,
  trackCustomerOrdersBatchViaProxy,
  upsertCustomerProfileSupabase,
} from '../lib/supabaseDb';
import {subscribePortalRealtime} from '../lib/supabaseRealtime';
import {formatSupabaseFriendlyError} from '../lib/supabaseAuth';
import {triggerNewOrderPushNotification} from '../lib/pushNotifications';

const PENDING_TRACKING_QUEUE_KEY = 'dera_pending_tracking_v1';

function readPendingTrackingDocs(): Record<string, unknown>[] {
  try {
    const raw = localStorage.getItem(PENDING_TRACKING_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writePendingTrackingDocs(docs: Record<string, unknown>[]): void {
  try {
    if (docs.length === 0) {
      localStorage.removeItem(PENDING_TRACKING_QUEUE_KEY);
    } else {
      localStorage.setItem(PENDING_TRACKING_QUEUE_KEY, JSON.stringify(docs.slice(-30)));
    }
  } catch {
    // ignore storage quota errors
  }
}

function enqueuePendingTrackingDoc(trackingDoc: Record<string, unknown>): void {
  const id = String(trackingDoc.id || '');
  if (!id) return;
  const current = readPendingTrackingDocs().filter((d) => String(d.id || '') !== id);
  current.push(trackingDoc);
  writePendingTrackingDocs(current);
}

type CustomerPageView = 'home' | 'cart' | 'offers' | 'settings' | 'favorites' | 'track';
type PaymentChoice = CustomerPaymentPreference;

interface CustomerAppProps {
  onOpenAdminPortal?: () => void;
  onOpenPortal?: (portal: PortalKey) => void;
}

const DEFAULT_PUBLIC_SETTINGS: Partial<RestaurantSettings> = {
  name: 'Dera Shanwari',
  urduName: 'دیره شنوار',
  descriptor: 'Restaurant & Fast Food',
  defaultDeliveryFeePkr: 150,
  taxPercent: 0,
  prepTargetMinutes: 20,
  openingHours: '12:00 PM – 2:00 AM',
  easypaisaTitle: 'Dera Shanwari Restaurant',
  jazzcashTitle: 'Dera Shanwari Restaurant',
};

const STATUS_STEPS: {key: OrderRecord['status']; label: string}[] = [
  {key: 'pending', label: 'NEW'},
  {key: 'preparing', label: 'PREPARING'},
  {key: 'ready', label: 'READY'},
  {key: 'dispatched', label: 'DISPATCH'},
  {key: 'delivered', label: 'COMPLETE'},
];

interface ParsedQrTableParam {
  tableId: string | null;
  tableNumber: string | null;
}

function parseQrTableFromLocation(): ParsedQrTableParam | null {
  if (typeof window === 'undefined') return null;
  try {
    const cleanNum = (raw: string | null): string | null => {
      if (!raw) return null;
      const decoded = decodeURIComponent(raw).trim();
      const stripped = decoded.replace(/^table[\s_-]*/i, '').trim();
      return stripped ? stripped.slice(0, 32) : null;
    };
    const cleanId = (raw: string | null): string | null => {
      if (!raw) return null;
      const decoded = decodeURIComponent(raw).trim();
      return /^[a-zA-Z0-9_-]{1,128}$/.test(decoded) ? decoded : null;
    };

    const searchParams = new URLSearchParams(window.location.search);
    const paramTableId = cleanId(searchParams.get('tableId') || searchParams.get('tid'));
    const paramTableNum = cleanNum(
      searchParams.get('table') ||
        searchParams.get('t') ||
        searchParams.get('tbl') ||
        searchParams.get('tableNumber'),
    );
    if (paramTableId || paramTableNum) {
      return {
        tableId: paramTableId || (paramTableNum ? sanitizeId(`table_${paramTableNum}`) : null),
        tableNumber: paramTableNum || (paramTableId ? cleanNum(paramTableId) : null),
      };
    }

    const hash = window.location.hash || '';
    if (hash) {
      const hashQueryIdx = hash.indexOf('?');
      const hashQueryStr = hashQueryIdx >= 0 ? hash.slice(hashQueryIdx + 1) : hash.replace(/^#/, '');
      if (hashQueryStr.includes('=')) {
        const hashParams = new URLSearchParams(hashQueryStr);
        const hId = cleanId(hashParams.get('tableId') || hashParams.get('tid'));
        const hNum = cleanNum(
          hashParams.get('table') ||
            hashParams.get('t') ||
            hashParams.get('tbl') ||
            hashParams.get('tableNumber'),
        );
        if (hId || hNum) {
          return {
            tableId: hId || (hNum ? sanitizeId(`table_${hNum}`) : null),
            tableNumber: hNum || (hId ? cleanNum(hId) : null),
          };
        }
      }
      const match = hash.match(/^#table[-_:]?([a-zA-Z0-9_-]+)/i);
      if (match?.[1]) {
        const n = cleanNum(match[1]);
        if (n) return {tableId: sanitizeId(`table_${n}`), tableNumber: n};
      }
    }

    const pathMatch = (window.location.pathname || '').match(/\/(?:table|t)\/([a-zA-Z0-9_-]+)\/?$/i);
    if (pathMatch?.[1]) {
      const n = cleanNum(pathMatch[1]);
      if (n) return {tableId: sanitizeId(`table_${n}`), tableNumber: n};
    }
  } catch {
    // ignore URL parsing errors
  }
  return null;
}

function formatTableBadgeLabel(rawTable: string): string {
  const clean = rawTable.trim();
  if (!clean) return 'Table 1';
  return /^table\b/i.test(clean) ? clean : `Table ${clean}`;
}

export const CustomerApp: React.FC<CustomerAppProps> = ({onOpenAdminPortal, onOpenPortal}) => {
  const isOnline = useOnlineStatus();
  const initialCatalog = useMemo(() => readPublicCatalogCache(), []);
  const initialQrParam = useMemo(() => parseQrTableFromLocation(), []);

  const [settings, setSettings] = useState<Partial<RestaurantSettings>>(() => ({
    ...DEFAULT_PUBLIC_SETTINGS,
    ...(initialCatalog.settings || {}),
  }));
  const [categories, setCategories] = useState<MenuCategory[]>(() => initialCatalog.categories);
  const [menuItems, setMenuItems] = useState<MenuItem[]>(() => initialCatalog.menuItems);

  // Real-time Daily Offers state (backed by IndexedDB cache when offline)
  const [liveOffers, setLiveOffers] = useState<DailyOffer[]>([]);
  const [offersMeta, setOffersMeta] = useState<{fromCache: boolean; stale: boolean}>({
    fromCache: false,
    stale: false,
  });
  const [offerSnapshots, setOfferSnapshots] = useState<Record<string, DailyOffer>>({});

  const [view, setView] = useState<CustomerPageView>('home');
  const [orderType, setOrderType] = useState<OrderType>(() =>
    initialQrParam ? 'dine_in' : 'delivery',
  );
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [favorites, setFavorites] = useState<string[]>(() => readCustomerFavorites());

  // Bag / Cart State
  const [cart, setCart] = useState<Record<string, number>>({});
  const [cartModifiers, setCartModifiers] = useState<
    Record<string, {name: string; priceDeltaPkr: number}[]>
  >({});
  const [spiceLevel, setSpiceLevel] = useState<'Normal' | 'Medium' | 'Spicy'>('Medium');
  const [orderNote, setOrderNote] = useState('');
  const [dineInTable, setDineInTable] = useState<string>(() => initialQrParam?.tableNumber || '1');
  const [dineInGuests, setDineInGuests] = useState<number>(2);
  const [qrDetectedTable, setQrDetectedTable] = useState<string | null>(
    () => initialQrParam?.tableNumber || initialQrParam?.tableId || null,
  );
  const [qrRequestedTableId, setQrRequestedTableId] = useState<string | null>(
    () => initialQrParam?.tableId || null,
  );
  const [verifiedQrTable, setVerifiedQrTable] = useState<DiningTable | null>(null);
  const [qrTableLookupState, setQrTableLookupState] = useState<'idle' | 'loading' | 'valid' | 'invalid'>(() =>
    initialQrParam ? 'loading' : 'idle',
  );
  const [qrTableError, setQrTableError] = useState<string | null>(null);
  const [mobileBagOpen, setMobileBagOpen] = useState(false);

  // Payment proof resubmission state (when Admin rejects proof)
  const [resubmitTid, setResubmitTid] = useState('');
  const [resubmitProofUrl, setResubmitProofUrl] = useState('');
  const [resubmittingProof, setResubmittingProof] = useState(false);
  const [cancellingOrder, setCancellingOrder] = useState(false);
  const [customerUid, setCustomerUid] = useState<string>(() => (isSupabaseActive() ? '' : auth.currentUser?.uid || ''));
  const submitLockRef = useRef(false);

  useEffect(() => {
    if (isSupabaseActive()) return;
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      setCustomerUid(fbUser?.uid || '');
    });
    return unsub;
  }, []);

  const ensureCustomerAuthUid = useCallback(async (): Promise<{uid: string; actorEmail: string}> => {
    await authPersistenceReady;
    if (typeof auth.authStateReady === 'function') {
      await auth.authStateReady();
    }
    let currentUser = auth.currentUser;
    if (!currentUser) {
      try {
        const cred = await signInAnonymously(auth);
        currentUser = cred.user;
      } catch (authErr: unknown) {
        const code =
          typeof authErr === 'object' && authErr !== null && 'code' in authErr
            ? String((authErr as {code?: unknown}).code || '')
            : '';
        if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') {
          throw new Error(
            'Guest checkout sign-in is disabled in Firebase Authentication. Enable Anonymous sign-in in Firebase Console (Authentication → Sign-in method → Anonymous) or sign in with Google.',
          );
        }
        throw authErr;
      }
    }
    const uid = currentUser.uid;
    setCustomerUid(uid);
    const actorEmail =
      currentUser.emailVerified && currentUser.email
        ? currentUser.email.toLowerCase()
        : `customer:${uid}`;
    return {uid, actorEmail};
  }, []);

  const isOfflineLikeCheckoutError = useCallback((err: unknown): boolean => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as {code?: unknown}).code || '').toLowerCase()
        : '';
    if (
      code.includes('permission-denied') ||
      code.includes('unauthenticated') ||
      code.includes('operation-not-allowed') ||
      code.includes('admin-restricted-operation') ||
      code.includes('invalid-argument') ||
      code.includes('failed-precondition')
    ) {
      return false;
    }
    const msg = err instanceof Error ? err.message.toLowerCase() : String(err || '').toLowerCase();
    if (
      msg.includes('permission') ||
      msg.includes('guest checkout sign-in is disabled') ||
      msg.includes('anonymous sign-in') ||
      msg.includes('unauthenticated')
    ) {
      return false;
    }
    return (
      code.includes('unavailable') ||
      code.includes('network-request-failed') ||
      msg.includes('offline') ||
      msg.includes('failed to fetch') ||
      msg.includes('network') ||
      msg.includes('unavailable')
    );
  }, []);

  // Dish Details & Variant / Size / Extras Selector Modal State
  const [selectedDishModal, setSelectedDishModal] = useState<MenuItem | null>(null);
  const [modalVariantKey, setModalVariantKey] = useState<string>('');
  const [modalVariantSearch, setModalVariantSearch] = useState<string>('');
  const [modalSelectedExtras, setModalSelectedExtras] = useState<string[]>([]);
  const [modalQty, setModalQty] = useState<number>(1);

  // Saved First-Time Address State (locked once saved, editable on demand)
  const [savedAddress, setSavedAddress] = useState<SavedCustomerAddress | null>(() => readSavedCustomerAddress());
  const [isEditingAddress, setIsEditingAddress] = useState<boolean>(() => !readSavedCustomerAddress());
  const [addrForm, setAddrForm] = useState<SavedCustomerAddress>(() => {
    const existing = readSavedCustomerAddress();
    return (
      existing || {
        name: '',
        phone: '',
        address: '',
        label: 'Home',
        instructions: '',
        updatedAt: new Date().toISOString(),
      }
    );
  });
  const [locatingGps, setLocatingGps] = useState(false);
  const [gpsStatusMsg, setGpsStatusMsg] = useState<{type: 'ok' | 'err'; text: string} | null>(null);

  // Payment State (COD / EasyPaisa / JazzCash / Bank Transfer + Copy + TID + Screenshot)
  const [paymentMethod, setPaymentMethod] = useState<PaymentChoice>(() => {
    const pref = readCustomerExtendedProfile(readSavedCustomerAddress()).preferredPayment;
    return pref || 'Cash on Delivery';
  });
  const [copiedWallet, setCopiedWallet] = useState<string | null>(null);
  const [transactionId, setTransactionId] = useState('');
  const [paymentProofDataUrl, setPaymentProofDataUrl] = useState('');
  const [proofFileName, setProofFileName] = useState('');
  const [proofUploading, setProofUploading] = useState(false);

  // Checkout & Live Order Tracker State
  const [submitting, setSubmitting] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [orderHistory, setOrderHistory] = useState<LocalCustomerOrderSummary[]>(() => readCustomerOrderHistory());
  const [activeTrackOrderId, setActiveTrackOrderId] = useState<string | null>(
    () => readCustomerOrderHistory()[0]?.id || null,
  );
  const [liveTracking, setLiveTracking] = useState<PublicOrderTracking | null>(null);
  const [queuedCount, setQueuedCount] = useState<number>(() => readQueuedCustomerOrders().length);

  // Customer Login Modal & Live Location Sync State
  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [loginSubmitting, setLoginSubmitting] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [confirmDeleteProfile, setConfirmDeleteProfile] = useState(false);
  const [deletingProfile, setDeletingProfile] = useState(false);
  const [scanReceiptModalOpen, setScanReceiptModalOpen] = useState(false);

  // Reviews State (Item + Rider + WhatsApp)
  const [publicReviews, setPublicReviews] = useState<OrderReview[]>(() => readPublicReviewsCache());
  const [mySubmittedReviews, setMySubmittedReviews] = useState<Record<string, OrderReview>>(() =>
    readMySubmittedReviews(),
  );
  const [reviewItemRating, setReviewItemRating] = useState<number>(5);
  const [reviewItemComment, setReviewItemComment] = useState<string>('');
  const [reviewRiderRating, setReviewRiderRating] = useState<number>(5);
  const [reviewRiderTags, setReviewRiderTags] = useState<string[]>([]);
  const [reviewRiderComment, setReviewRiderComment] = useState<string>('');
  const [submittingReview, setSubmittingReview] = useState<boolean>(false);
  const [editingReviewOrderId, setEditingReviewOrderId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const checkoutSectionRef = useRef<HTMLDivElement | null>(null);
  const lastLiveLocPushRef = useRef<number>(0);
  const catalogStateRef = useRef({categories, menuItems, settings});
  catalogStateRef.current = {categories, menuItems, settings};

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((curr) => (curr === msg ? null : curr));
    }, 3500);
  }, []);

  const [catalogSyncedAt, setCatalogSyncedAt] = useState<string | null>(
    () => readPublicCatalogCache()?.cachedAt || null,
  );

  // Hydrate durable IndexedDB offline catalog immediately on startup (survives browser/device restart)
  useEffect(() => {
    let cancelled = false;
    void loadCustomerCatalogFromIdb().then((idbSnap) => {
      if (cancelled || !idbSnap) return;
      if (idbSnap.categories.length > 0 && idbSnap.menuItems.length > 0) {
        setCategories(idbSnap.categories);
        setMenuItems(idbSnap.menuItems);
        if (idbSnap.settings) {
          setSettings((prev) => ({...prev, ...idbSnap.settings}));
        }
        if (idbSnap.dailyOffers && idbSnap.dailyOffers.length > 0) {
          setLiveOffers((prev) => (prev.length > 0 ? prev : idbSnap.dailyOffers));
        }
        if (idbSnap.updatedAt) {
          setCatalogSyncedAt((prev) => prev || idbSnap.updatedAt);
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Subscribe to real-time published Daily Offers & Supabase Public Catalog when Supabase is active
  useEffect(() => {
    if (isSupabaseActive()) {
      let cancelled = false;
      let debounceTimer: number | null = null;
      const loadSupaCatalog = async () => {
        try {
          const [catalog, reviews] = await Promise.all([
            fetchSupabasePublicCatalog(),
            fetchPublicReviewsSupabase(150).catch(() => null),
          ]);
          if (cancelled) return;
          const nowIso = new Date().toISOString();
          const currentSnap = {
            key: 'primary' as const,
            categories: catalogStateRef.current.categories,
            menuItems: catalogStateRef.current.menuItems,
            dailyOffers: [],
            settings: catalogStateRef.current.settings,
            updatedAt: nowIso,
          };
          const incomingFresh =
            catalog.categories.length > 0 && catalog.menuItems.length > 0
              ? {
                  categories: catalog.categories,
                  menuItems: catalog.menuItems,
                  dailyOffers: catalog.dailyOffers,
                  settings: catalog.settings
                    ? {...catalogStateRef.current.settings, ...catalog.settings}
                    : catalogStateRef.current.settings,
                }
              : null;
          const selection = selectCatalogAfterRefresh({
            cached: currentSnap,
            fresh: incomingFresh,
            refreshFailed: !incomingFresh,
          });
          const resolvedCatalog = selection.catalog;
          if (catalog.settings) {
            setSettings((prev) => ({...prev, ...catalog.settings}));
          }
          if (resolvedCatalog && resolvedCatalog.categories.length > 0) {
            setCategories(resolvedCatalog.categories);
          }
          if (resolvedCatalog && resolvedCatalog.menuItems.length > 0) {
            setMenuItems(resolvedCatalog.menuItems);
          }
          if (catalog.dailyOffers.length > 0 || selection.updated) {
            setLiveOffers(catalog.dailyOffers);
            setOfferSnapshots((prev) => {
              const next = {...prev};
              for (const o of catalog.dailyOffers) next[o.id] = o;
              return next;
            });
          }
          if (selection.updated && resolvedCatalog) {
            setCatalogSyncedAt(nowIso);
            writePublicCatalogCache({
              categories: resolvedCatalog.categories,
              menuItems: resolvedCatalog.menuItems,
              settings: (resolvedCatalog.settings || catalogStateRef.current.settings) as RestaurantSettings,
              cachedAt: nowIso,
            });
            void saveCustomerCatalogToIdb({
              categories: resolvedCatalog.categories,
              menuItems: resolvedCatalog.menuItems,
              dailyOffers: catalog.dailyOffers,
              settings: resolvedCatalog.settings || catalogStateRef.current.settings,
            });
            void prewarmMenuImagesCache(resolvedCatalog.menuItems);
          }
          if (reviews) {
            setPublicReviews(reviews);
            writePublicReviewsCache(reviews);
          }
        } catch {
          // Never delete or wipe usable cached menu when refresh fails
        }
      };
      void loadSupaCatalog();
      const unsubRt = subscribePortalRealtime({
        channelName: 'dera_customer_public',
        tables: ['menu_items', 'menu_categories', 'daily_offers', 'restaurant_settings'],
        onTableChange: () => {
          if (cancelled || typeof window === 'undefined') return;
          if (debounceTimer !== null) window.clearTimeout(debounceTimer);
          debounceTimer = window.setTimeout(() => {
            debounceTimer = null;
            void loadSupaCatalog();
          }, 300);
        },
      });
      return () => {
        cancelled = true;
        if (debounceTimer !== null && typeof window !== 'undefined') {
          window.clearTimeout(debounceTimer);
        }
        unsubRt();
      };
    }

    const unsub = subscribePublicDailyOffers((offers, meta) => {
      setLiveOffers(offers);
      setOffersMeta(meta);
      setOfferSnapshots((prev) => {
        const next = {...prev};
        for (const o of offers) {
          next[o.id] = o;
        }
        return next;
      });
    });
    return unsub;
  }, []);

  // Re-detect table QR params on navigation/hash change & notify diner cleanly
  useEffect(() => {
    if (initialQrParam) {
      const labelSeed = initialQrParam.tableNumber || initialQrParam.tableId || '1';
      showToast(`${formatTableBadgeLabel(labelSeed)} selected via QR — Menu ready to order!`);
    }
    const syncQrFromUrl = () => {
      const detected = parseQrTableFromLocation();
      if (detected) {
        const labelSeed = detected.tableNumber || detected.tableId || '1';
        setQrDetectedTable(labelSeed);
        setQrRequestedTableId(detected.tableId);
        setDineInTable(detected.tableNumber || '1');
        setOrderType('dine_in');
        setView('home');
        showToast(`${formatTableBadgeLabel(labelSeed)} detected — ready to order at your table.`);
      }
    };
    window.addEventListener('hashchange', syncQrFromUrl);
    window.addEventListener('popstate', syncQrFromUrl);
    return () => {
      window.removeEventListener('hashchange', syncQrFromUrl);
      window.removeEventListener('popstate', syncQrFromUrl);
    };
  }, [initialQrParam, showToast]);

  const tableOptions = useMemo(() => {
    const base = Array.from({length: 20}, (_, idx) => String(idx + 1));
    const extras = [qrDetectedTable, dineInTable].filter((v): v is string => Boolean(v && v.trim()));
    const set = new Set<string>([...extras, ...base]);
    return Array.from(set);
  }, [qrDetectedTable, dineInTable]);

  // Load live menu & public settings from Firebase Firestore (hybrid menu source of truth)
  // and cache to localStorage for offline / instant open.
  useEffect(() => {
    if (!isOnline) return;
    let cancelled = false;

    const unsubSettings = onSnapshot(
      doc(db, 'publicSettings', 'default'),
      (snap) => {
        if (!snap.exists() || cancelled) return;
        const d = snap.data() as Partial<RestaurantSettings>;
        setSettings((prev) => {
          const merged = {...prev, ...d};
          writePublicCatalogCache({
            categories: catalogStateRef.current.categories,
            menuItems: catalogStateRef.current.menuItems,
            settings: merged,
            cachedAt: new Date().toISOString(),
          });
          return merged;
        });
      },
      () => {},
    );

    const loadPublicCatalog = async () => {
      try {
        const [catSnap, itemSnap] = await Promise.all([
          getDocs(query(collection(db, 'menuCategories'), limit(100))),
          getDocs(query(collection(db, 'menuItems'), limit(300))),
        ]);
        if (cancelled) return;
        const cats = catSnap.docs
          .map((d) => ({id: d.id, ...(d.data() as Omit<MenuCategory, 'id'>)}))
          .filter((c) => c.active !== false)
          .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
        const items = itemSnap.docs
          .map((d) => applyDefaultCatalogVariants({id: d.id, ...(d.data() as Omit<MenuItem, 'id'>)}))
          .filter((m) => m.available !== false);

        if (cats.length > 0 && items.length > 0) {
          const nowIso = new Date().toISOString();
          setCategories(cats);
          setMenuItems(items);
          setCatalogSyncedAt(nowIso);
          writePublicCatalogCache({
            categories: cats,
            menuItems: items,
            settings: catalogStateRef.current.settings,
            cachedAt: nowIso,
          });
          void saveCustomerCatalogToIdb({
            categories: cats,
            menuItems: items,
            dailyOffers: [],
            settings: catalogStateRef.current.settings,
          });
          void prewarmMenuImagesCache(items);
        }
      } catch {
        // Keep instant cached/bundled catalog silently if offline or restricted
      }
    };

    void loadPublicCatalog();

    return () => {
      cancelled = true;
      unsubSettings();
    };
  }, [isOnline]);

  // Sync Customer Profile + Live Location to active backend `customers` collection/table
  const syncCustomerProfileToFirestore = useCallback(
    async (
      profile: SavedCustomerAddress,
      options?: {loggedIn?: boolean; lastOrderAt?: string; clearGps?: boolean},
    ) => {
      if (!isOnline) return;
      const cleanName = profile.name.trim();
      const normalizedPhone = normalizePkPhone(profile.phone.trim());
      if (!cleanName || normalizedPhone.length < 7 || profile.phone.startsWith('Table-')) return;

      const nowIso = new Date().toISOString();
      const validCoords =
        !options?.clearGps && typeof profile.lat === 'number' && typeof profile.lng === 'number';
      const resolvedMapUrl = validCoords
        ? isValidLatLng(profile.lat, profile.lng)
          ? buildGoogleMapsUrl(profile.lat as number, profile.lng as number)
          : profile.mapUrl
        : undefined;

      if (!isSupabaseActive()) {
        const cfgErr = getOperationalBackendConfigError();
        if (cfgErr) recordOpsError('sync_customer_profile', new Error(cfgErr));
        return;
      }

      try {
        await upsertCustomerProfileSupabase({
          externalId: `cust_${sanitizeId(normalizedPhone)}`,
          phone: normalizedPhone.slice(0, 32),
          name: cleanName.slice(0, 120),
          address: profile.address.trim() ? profile.address.trim().slice(0, 400) : undefined,
          deliveryInstructions: profile.instructions.trim()
            ? profile.instructions.trim().slice(0, 300)
            : undefined,
          addressLabel: profile.label,
          lastLat: validCoords ? profile.lat : undefined,
          lastLng: validCoords ? profile.lng : undefined,
          locationMapUrl: resolvedMapUrl,
          locationUpdatedAt: validCoords ? nowIso : undefined,
          websiteLoggedIn: Boolean(options?.loggedIn || profile.loggedIn),
          loggedInAt: options?.loggedIn || profile.loggedIn ? nowIso : undefined,
          lastOrderAt: options?.lastOrderAt,
          clearGps: Boolean(options?.clearGps),
        });
      } catch (err) {
        recordOpsError('sync_customer_profile', err);
      }
    },
    [isOnline],
  );

  // One-tap Turn Off Live Location & Clear Saved GPS Coordinates (keeps manual address intact)
  const handleClearGpsLocation = useCallback(async () => {
    const base = savedAddress ? {...savedAddress, ...addrForm} : {...addrForm};
    const isAutoPinnedAddr = /^Pinned Location\s*\(/i.test((base.address || '').trim());
    const cleaned: SavedCustomerAddress = {
      name: base.name,
      phone: base.phone,
      address: isAutoPinnedAddr ? '' : base.address,
      label: base.label || 'Home',
      instructions: base.instructions || '',
      loggedIn: base.loggedIn,
      liveLocationEnabled: false,
      updatedAt: new Date().toISOString(),
    };
    setAddrForm(cleaned);
    if (savedAddress) {
      setSavedAddress(cleaned);
      writeSavedCustomerAddress(cleaned);
    }
    setGpsStatusMsg({
      type: 'ok',
      text: 'GPS location turned off and cleared. Manual address will be used.',
    });
    await syncCustomerProfileToFirestore(cleaned, {clearGps: true});
    showToast('GPS location turned off & cleared.');
  }, [addrForm, savedAddress, showToast, syncCustomerProfileToFirestore]);

  // Live Location Sharing Watcher (only when customer explicitly enabled Live Location Share while logged in)
  useEffect(() => {
    if (!isOnline || !savedAddress?.loggedIn || !savedAddress?.liveLocationEnabled) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) return;

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const now = Date.now();
        if (now - lastLiveLocPushRef.current < 60_000) return;
        lastLiveLocPushRef.current = now;
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        if (!isValidLatLng(lat, lng)) return;
        const mapUrl = buildGoogleMapsUrl(lat, lng);
        const nowIso = new Date().toISOString();
        const accuracy =
          typeof pos.coords.accuracy === 'number' && Number.isFinite(pos.coords.accuracy)
            ? Math.round(pos.coords.accuracy)
            : undefined;
        const updated: SavedCustomerAddress = {
          ...savedAddress,
          lat,
          lng,
          mapUrl,
          locationAccuracyMeters: accuracy,
          locationCapturedAt: nowIso,
          updatedAt: nowIso,
        };
        setSavedAddress(updated);
        setAddrForm((prev) => ({
          ...prev,
          lat,
          lng,
          mapUrl,
          locationAccuracyMeters: accuracy,
          locationCapturedAt: nowIso,
          updatedAt: nowIso,
        }));
        writeSavedCustomerAddress(updated);
        void syncCustomerProfileToFirestore(updated, {loggedIn: true});
      },
      () => {},
      {enableHighAccuracy: true, maximumAge: 30_000, timeout: 15_000},
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [
    isOnline,
    savedAddress,
    syncCustomerProfileToFirestore,
  ]);

  // Flush queued customer offline orders automatically when reconnected
  useEffect(() => {
    if (!isOnline) return;
    const queued = readQueuedCustomerOrders();
    if (queued.length === 0) return;

    let cancelled = false;
    const flush = async () => {
      if (!isSupabaseActive()) {
        const cfgErr = getOperationalBackendConfigError();
        if (cfgErr) recordOpsError('flush_customer_orders', new Error(cfgErr));
        return;
      }

      // Verify real server reachability before flushing queued customer orders
      const conn = await checkServerConnectivity();
      if (!conn.online || cancelled) return;

      const remaining = [...queued];
      let syncedCount = 0;
      while (remaining.length > 0 && !cancelled) {
        const next = remaining[0];
        const orderDoc = next.orderDoc as unknown as Partial<OrderRecord> & {items?: OrderLineItem[]};
        const orderId = String(orderDoc.id || '');
        if (!orderId) {
          remaining.shift();
          continue;
        }
        try {
          const res = await createOrderAtomicSupabase({
            ...orderDoc,
            idempotencyKey: orderDoc.idempotencyKey || orderId,
            items: Array.isArray(orderDoc.items) ? orderDoc.items : [],
          });
          setOrderHistory(updateLocalOrderStatus(res.orderId || orderId, 'pending'));
          void patchSyncHistoryEntry(orderId, {
            serverRecordId: res.orderId || orderId,
            syncStatus: 'synced_to_admin',
            failureReason: undefined,
          });
          void triggerNewOrderPushNotification({
            orderId: res.orderId || orderId,
            orderNumber: res.orderNumber || String(orderDoc.orderNumber || orderId),
            orderSource: 'customer_web',
            orderType: String(orderDoc.orderType || 'delivery'),
            customerName: String(orderDoc.customerName || ''),
          });
          remaining.shift();
          syncedCount += 1;
        } catch (err) {
          recordOpsError('flush_customer_orders', err);
          void patchSyncHistoryEntry(orderId, {
            syncStatus: isOfflineLikeCheckoutError(err) ? 'waiting_for_internet' : 'sync_failed',
            failureReason: err instanceof Error ? err.message : 'Sync failed',
          });
          if (!isOfflineLikeCheckoutError(err)) {
            showToast(`Could not sync queued order: ${formatSupabaseFriendlyError(err)}`);
          }
          break;
        }
      }
      clearQueuedCustomerOrders(remaining);
      setQueuedCount(remaining.length);
      if (syncedCount > 0) {
        showToast('Saved offline order confirmed with Dera Shanwari kitchen!');
      }
    };
    void flush();
    return () => {
      cancelled = true;
    };
  }, [isOnline, showToast, isOfflineLikeCheckoutError]);

  // Subscribe to active tracked order non-PII status updates
  useEffect(() => {
    if (!activeTrackOrderId || !isOnline) {
      setLiveTracking(null);
      return;
    }

    if (!isSupabaseActive()) {
      setLiveTracking(null);
      const cfgErr = getOperationalBackendConfigError();
      if (cfgErr) recordOpsError('order_tracking_subscribe', new Error(cfgErr));
      return;
    }

    let cancelled = false;
    const loadSupaTracking = async () => {
      try {
        const data = await fetchSupabaseOrderTracking(activeTrackOrderId);
        if (cancelled || !data) return;
        setLiveTracking(data);
        setOrderHistory(
          updateLocalOrderStatus(activeTrackOrderId, data.status, {
            riderId: data.riderId,
            riderName: data.riderName,
          }),
        );
      } catch (err) {
        recordOpsError('order_tracking_fetch', err);
      }
    };
    void loadSupaTracking();
    const unsubRt = subscribePortalRealtime({
      channelName: `dera_track_${sanitizeId(activeTrackOrderId).slice(0, 24)}`,
      tables: ['public_order_tracking', 'orders'],
      onTableChange: () => {
        void loadSupaTracking();
      },
      onReconnect: () => {
        void loadSupaTracking();
      },
    });
    return () => {
      cancelled = true;
      unsubRt();
    };
  }, [activeTrackOrderId, isOnline]);

  // Hydrate & live-sync Customer Order History from Supabase (authenticated account + device refs)
  useEffect(() => {
    if (!isOnline || !isSupabaseActive()) return;
    let cancelled = false;

    const syncHistoryFromServer = async () => {
      try {
        // 1. If signed in with Firebase, fetch account's persisted orders strictly scoped to that customer
        if (auth.currentUser) {
          const idToken = await auth.currentUser.getIdToken().catch(() => '');
          if (idToken) {
            const remoteOrders = await fetchCustomerOrdersViaServerProxy(idToken, 50);
            if (!cancelled && remoteOrders.length > 0) {
              setOrderHistory((prev) => {
                const byKey = new Map<string, LocalCustomerOrderSummary>();
                for (const item of prev) byKey.set(item.orderNumber || item.id, item);
                for (const r of remoteOrders) {
                  const key = r.orderNumber || r.id;
                  const existing = byKey.get(key);
                  const merged: LocalCustomerOrderSummary = {
                    ...(existing || {
                      id: r.id,
                      orderNumber: r.orderNumber,
                      orderType: (r.orderType || 'delivery') as OrderRecord['orderType'],
                      paymentMethod: r.paymentMethod || 'Cash',
                      totalPkr: r.totalPkr || 0,
                      status: r.status || 'pending',
                      items: Array.isArray(r.items) ? r.items : [],
                      createdAt: r.createdAt || new Date().toISOString(),
                    }),
                    id: r.id || existing?.id || key,
                    orderNumber: r.orderNumber || existing?.orderNumber || key,
                    status: r.status || existing?.status || 'pending',
                    totalPkr: r.totalPkr || existing?.totalPkr || 0,
                    riderId: r.riderId || existing?.riderId,
                    riderName: r.riderName || existing?.riderName,
                    items: Array.isArray(r.items) && r.items.length > 0 ? r.items : existing?.items || [],
                  };
                  byKey.set(key, merged);
                }
                const nextList = Array.from(byKey.values()).sort(
                  (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
                );
                // Keep localStorage fallback cache aligned with latest server state
                for (const entry of nextList.slice().reverse()) {
                  saveCustomerOrderToHistory(entry);
                }
                return nextList;
              });
            }
          }
        }

        // 2. Refresh status & rider details for all device-tracked orders (supports guest checkout too)
        const currentRefs = readCustomerOrderHistory()
          .flatMap((o) => [o.id, o.orderNumber])
          .filter(Boolean);
        if (currentRefs.length > 0) {
          const updates = await trackCustomerOrdersBatchViaProxy(currentRefs);
          if (!cancelled && updates.length > 0) {
            setOrderHistory((prev) => {
              let changed = false;
              const next = prev.map((o) => {
                const match = updates.find((u) => u.id === o.id || u.orderNumber === o.orderNumber);
                if (!match) return o;
                const nextStatus = (match.status || o.status) as OrderRecord['status'];
                if (
                  nextStatus !== o.status ||
                  (match.riderName && match.riderName !== o.riderName) ||
                  (match.riderId && match.riderId !== o.riderId)
                ) {
                  changed = true;
                  const updated = {
                    ...o,
                    status: nextStatus,
                    riderId: match.riderId || o.riderId,
                    riderName: match.riderName || o.riderName,
                  };
                  updateLocalOrderStatus(o.id, nextStatus, {
                    riderId: updated.riderId,
                    riderName: updated.riderName,
                  });
                  return updated;
                }
                return o;
              });
              return changed ? next : prev;
            });
          }
        }
      } catch {
        // Keep existing local history fallback silently if proxy is unavailable
      }
    };

    void syncHistoryFromServer();
    const unsubHistRt = subscribePortalRealtime({
      channelName: 'dera_customer_history_sync',
      tables: ['orders', 'public_order_tracking'],
      onTableChange: () => {
        void syncHistoryFromServer();
      },
      onReconnect: () => {
        void syncHistoryFromServer();
      },
    });
    const onOnline = () => void syncHistoryFromServer();
    const onVis = () => {
      if (document.visibilityState === 'visible') void syncHistoryFromServer();
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelled = true;
      unsubHistRt();
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [isOnline]);

  const toggleFavorite = (itemId: string) => {
    setFavorites((prev) => {
      const next = prev.includes(itemId) ? prev.filter((id) => id !== itemId) : [...prev, itemId];
      writeCustomerFavorites(next);
      return next;
    });
  };

  const openDishModal = useCallback((item: MenuItem) => {
    const options = getSelectableDishOptions(item);
    const firstOpt = options[0] || null;
    setSelectedDishModal(item);
    setModalVariantKey(firstOpt ? firstOpt.key : '');
    setModalVariantSearch('');
    setModalSelectedExtras([]);
    setModalQty(1);
  }, []);

  const getDishTotalQtyInCart = useCallback(
    (itemId: string): number => {
      let total = 0;
      for (const [key, q] of Object.entries(cart)) {
        if (key === itemId || key.startsWith(`${itemId}::`)) {
          total += q || 0;
        }
      }
      return total;
    },
    [cart],
  );

  const adjustCart = (cartKey: string, delta: number) => {
    setCart((prev) => {
      const curr = prev[cartKey] || 0;
      const nextQty = Math.max(0, curr + delta);
      if (nextQty === 0) {
        const copy = {...prev};
        delete copy[cartKey];
        return copy;
      }
      return {...prev, [cartKey]: nextQty};
    });
  };

  const addDishSelectionToCart = (
    item: MenuItem,
    variant: MenuModifierOption | null,
    qty: number,
    extras: MenuModifierOption[] = [],
  ) => {
    if (qty <= 0) return;
    const vKey = variant ? (variant.id || variant.name) : '';
    const sortedExtras = [...extras].sort((a, b) => a.name.localeCompare(b.name));
    const extrasKey =
      sortedExtras.length > 0
        ? `|ext:${sortedExtras.map((e) => e.id || e.name).join(',')}`
        : '';
    const cartKey = `${item.id}${vKey ? `::${vKey}` : ''}${extrasKey}`;
    if (sortedExtras.length > 0) {
      setCartModifiers((prev) => ({
        ...prev,
        [cartKey]: sortedExtras.map((e) => ({
          name: e.name,
          priceDeltaPkr: Math.max(0, Math.round(Number(e.pricePkr ?? e.priceDeltaPkr) || 0)),
        })),
      }));
    }
    adjustCart(cartKey, qty);
    showToast(
      variant
        ? `Added ${qty}x ${item.name} (${variant.name}) to cart`
        : `Added ${qty}x ${item.name} to cart`,
    );
  };

  const handleAddOfferToCart = useCallback(
    (offer: DailyOffer, qty = 1) => {
      try {
        resolveValidatedOfferPrice(offer);
        setOfferSnapshots((prev) => ({...prev, [offer.id]: offer}));
        adjustCart(`offer::${offer.id}`, qty);
        showToast(`Added offer "${offer.title}" to cart!`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'This offer is no longer valid.');
      }
    },
    [showToast],
  );

  const activeValidOffers = useMemo(
    () => liveOffers.filter((o) => isOfferCurrentlyValid(o)),
    [liveOffers],
  );

  const validateCartOffers = useCallback((): {
    ok: boolean;
    message?: string;
    expiredKeys: string[];
  } => {
    const expiredKeys: string[] = [];
    const expiredTitles: string[] = [];
    for (const [cartKey, qty] of Object.entries(cart)) {
      if (!cartKey.startsWith('offer::') || qty <= 0) continue;
      const offerId = cartKey.slice('offer::'.length);
      const latest = liveOffers.find((o) => o.id === offerId) || offerSnapshots[offerId];
      if (!latest) {
        expiredKeys.push(cartKey);
        expiredTitles.push('Selected offer');
        continue;
      }
      try {
        resolveValidatedOfferPrice(latest);
      } catch {
        expiredKeys.push(cartKey);
        expiredTitles.push(latest.title);
      }
    }
    if (expiredKeys.length > 0) {
      return {
        ok: false,
        message: `Offer expired or unavailable: ${expiredTitles.join(', ')}. Please remove expired offers before checkout.`,
        expiredKeys,
      };
    }
    return {ok: true, expiredKeys: []};
  }, [cart, liveOffers, offerSnapshots]);

  const cartLines = useMemo<OrderLineItem[]>(() => {
    return Object.entries(cart)
      .map(([cartKey, quantity]) => {
        if (quantity <= 0) return null;
        if (cartKey.startsWith('offer::')) {
          const offerId = cartKey.slice('offer::'.length);
          const offer = liveOffers.find((o) => o.id === offerId) || offerSnapshots[offerId];
          if (!offer) return null;
          const valid = isOfferCurrentlyValid(offer);
          const unitPricePkr = valid
            ? Math.round(offer.discountedPricePkr)
            : Math.round(offer.regularPricePkr);
          return {
            lineId: cartKey,
            itemId: `offer_${offer.id}`,
            name: valid ? `Offer: ${offer.title}` : `Offer (Expired): ${offer.title}`,
            unitPricePkr,
            quantity,
            lineTotalPkr: unitPricePkr * quantity,
          } as OrderLineItem;
        }
        const [basePart] = cartKey.split('|ext:');
        const sepIdx = basePart.indexOf('::');
        const itemId = sepIdx >= 0 ? basePart.slice(0, sepIdx) : basePart;
        const variantKey = sepIdx >= 0 ? basePart.slice(sepIdx + 2) : '';
        const item = menuItems.find((m) => m.id === itemId);
        if (!item) return null;
        const selectableOptions = getSelectableDishOptions(item);
        const matchedOption = variantKey
          ? selectableOptions.find(
              (o) =>
                o.key === variantKey ||
                o.label === variantKey ||
                o.variant?.id === variantKey ||
                o.variant?.name === variantKey,
            )
          : undefined;
        const matchedVariant = !matchedOption && variantKey
          ? (item.variants || []).find((v) => v.id === variantKey || v.name === variantKey)
          : undefined;
        const baseUnitPrice = matchedOption
          ? matchedOption.pricePkr
          : matchedVariant
            ? resolveVariantPricePkr(item.pricePkr, matchedVariant)
            : item.pricePkr;
        const extras = cartModifiers[cartKey] || [];
        const extrasDelta = extras.reduce((s, m) => s + (m.priceDeltaPkr || 0), 0);
        const unitPricePkr = baseUnitPrice + extrasDelta;
        const variantLabel = matchedOption ? matchedOption.label : matchedVariant?.name;
        const displayName = variantLabel ? `${item.name} (${variantLabel})` : item.name;
        return {
          lineId: cartKey,
          itemId: item.id,
          name: displayName,
          unitPricePkr,
          quantity,
          ...(extras.length > 0 ? {modifiers: extras} : {}),
          lineTotalPkr: unitPricePkr * quantity,
        } as OrderLineItem;
      })
      .filter((x): x is OrderLineItem => x !== null);
  }, [cart, cartModifiers, liveOffers, menuItems, offerSnapshots]);

  const offerDiscountPkr = useMemo(() => {
    let saved = 0;
    for (const [cartKey, qty] of Object.entries(cart)) {
      if (!cartKey.startsWith('offer::') || qty <= 0) continue;
      const offerId = cartKey.slice('offer::'.length);
      const offer = liveOffers.find((o) => o.id === offerId) || offerSnapshots[offerId];
      if (!offer || !isOfferCurrentlyValid(offer)) continue;
      saved += Math.max(0, Math.round(offer.regularPricePkr - offer.discountedPricePkr)) * qty;
    }
    return saved;
  }, [cart, liveOffers, offerSnapshots]);

  const totalQty = useMemo(() => cartLines.reduce((s, i) => s + i.quantity, 0), [cartLines]);
  const subtotalPkr = useMemo(() => cartLines.reduce((s, i) => s + i.lineTotalPkr, 0), [cartLines]);
  const deliveryFeePkr =
    orderType === 'delivery' && cartLines.length > 0 ? Number(settings.defaultDeliveryFeePkr ?? 150) : 0;
  const taxPkr =
    settings.taxPercent && settings.taxPercent > 0
      ? Math.round((subtotalPkr * settings.taxPercent) / 100)
      : 0;
  const grandTotalPkr = subtotalPkr + deliveryFeePkr + taxPkr;

  const filteredMenu = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return menuItems.filter((item) => {
      if (item.available === false) return false;
      if (view === 'favorites' && !favorites.includes(item.id)) return false;
      if (view === 'home' && selectedCategory !== 'all' && item.categoryId !== selectedCategory) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        (item.categoryName || '').toLowerCase().includes(q) ||
        (item.description || '').toLowerCase().includes(q)
      );
    });
  }, [menuItems, view, favorites, selectedCategory, searchQuery]);

  const featuredDish = useMemo(
    () =>
      menuItems.find((m) => /karahi|tikka|bbq|platter/i.test(m.name) && safeExternalUrl(m.imageUrl)) ||
      menuItems.find((m) => safeExternalUrl(m.imageUrl)) ||
      null,
    [menuItems],
  );

  const popularDishes = useMemo(() => {
    const available = menuItems.filter((m) => m.available !== false);
    return [...available]
      .sort((a, b) => {
        const scoreA = (a.orderCount || 0) + (/karahi|tikka|biryani|zinger|kabab/i.test(a.name) ? 5 : 0);
        const scoreB = (b.orderCount || 0) + (/karahi|tikka|biryani|zinger|kabab/i.test(b.name) ? 5 : 0);
        return scoreB - scoreA;
      })
      .slice(0, 4);
  }, [menuItems]);

  const activeOrderForPill = useMemo(
    () =>
      orderHistory.find(
        (o) => !['completed', 'cancelled', 'delivered'].includes(o.status),
      ) || null,
    [orderHistory],
  );

  // GPS Share Location Handler — requests browser permission, captures lat/lng/accuracy/timestamp & Google Maps link
  const handleUseCurrentLocation = async () => {
    setLocatingGps(true);
    setGpsStatusMsg(null);

    const res = await requestCurrentLocation({
      enableHighAccuracy: true,
      timeout: 14000,
      maximumAge: 0,
      mode: 'single_snapshot',
    });

    if (!res.ok) {
      setLocatingGps(false);
      setGpsStatusMsg({type: 'err', text: res.message});
      return;
    }

    const {lat, lng, accuracy, timestamp, mapUrl} = res.location;
    const baseAddr = isEditingAddress ? addrForm : savedAddress || addrForm;
    const existingManual = (baseAddr.address || '').trim();
    const shouldAutoFillAddr = !existingManual || /^Pinned Location\s*\(/i.test(existingManual);
    const resolvedAddress = shouldAutoFillAddr
      ? await reverseGeocodeCoordinates(lat, lng)
      : existingManual;

    const nextAddr: SavedCustomerAddress = {
      ...baseAddr,
      address: resolvedAddress,
      lat,
      lng,
      mapUrl,
      locationAccuracyMeters: accuracy,
      locationCapturedAt: timestamp,
      updatedAt: timestamp,
    };
    setAddrForm(nextAddr);
    if (savedAddress) {
      writeSavedCustomerAddress(nextAddr);
      setSavedAddress(nextAddr);
      void syncCustomerProfileToFirestore(nextAddr);
    }
    setLocatingGps(false);
    setGpsStatusMsg({
      type: 'ok',
      text: `GPS location captured (${lat.toFixed(5)}, ${lng.toFixed(5)}${
        typeof accuracy === 'number' ? `, ±${accuracy}m` : ''
      }) and linked to Google Maps.`,
    });
    showToast('Location captured & ready to share with your order!');
  };

  const handleSaveAddressForm = () => {
    if (!addrForm.name.trim()) {
      setCheckoutError('Please enter your name.');
      return;
    }
    if (!addrForm.phone.trim()) {
      setCheckoutError('Please enter your mobile number.');
      return;
    }
    if (orderType === 'delivery' && !addrForm.address.trim()) {
      setCheckoutError('Please enter your address or tap "Share Location (Optional GPS Pin)".');
      return;
    }
    setCheckoutError(null);
    const cleaned: SavedCustomerAddress = {
      ...addrForm,
      name: addrForm.name.trim(),
      phone: addrForm.phone.trim(),
      address: addrForm.address.trim(),
      instructions: addrForm.instructions.trim(),
      loggedIn: true,
      updatedAt: new Date().toISOString(),
    };
    writeSavedCustomerAddress(cleaned);
    setSavedAddress(cleaned);
    setIsEditingAddress(false);
    void syncCustomerProfileToFirestore(cleaned, {loggedIn: true});
    showToast('Address saved! You won’t need to enter it again.');
  };

  const activeWallet = useMemo(() => {
    const fallbackNum = settings.officialWhatsApp || settings.phone || '';
    if (paymentMethod === 'EasyPaisa') {
      return {
        provider: 'EasyPaisa',
        number: settings.easypaisaNumber || fallbackNum,
        title: settings.easypaisaTitle || settings.name || 'Dera Shanwari',
      };
    }
    if (paymentMethod === 'JazzCash') {
      return {
        provider: 'JazzCash',
        number: settings.jazzcashNumber || fallbackNum,
        title: settings.jazzcashTitle || settings.name || 'Dera Shanwari',
      };
    }
    return null;
  }, [paymentMethod, settings]);

  const handleCopyWalletNumber = async (num: string, provider: string) => {
    if (!num) return;
    try {
      await navigator.clipboard.writeText(num);
      setCopiedWallet(provider);
      showToast(`${provider} number copied: ${num}`);
      setTimeout(() => setCopiedWallet(null), 2500);
    } catch {
      showToast(`Copy this number: ${num}`);
    }
  };

  const handlePasteTid = async () => {
    try {
      const txt = await navigator.clipboard.readText();
      if (txt.trim()) {
        setTransactionId(txt.trim().slice(0, 80));
        showToast('Transaction ID pasted.');
      } else {
        showToast('Clipboard is empty — type or paste your Transaction ID.');
      }
    } catch {
      showToast('Tap the box and use Paste from your keyboard.');
    }
  };

  const handleSelectProofFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setProofUploading(true);
    setCheckoutError(null);
    try {
      const compressed = await compressPaymentProofImage(file);
      setPaymentProofDataUrl(compressed);
      setProofFileName(file.name);
      showToast('Payment screenshot attached.');
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : 'Unable to attach image.');
    } finally {
      setProofUploading(false);
      e.target.value = '';
    }
  };

  // Validate QR Table against live Firestore `tables` collection & watch active bill state
  useEffect(() => {
    if (!qrRequestedTableId && !qrDetectedTable) {
      setQrTableLookupState('idle');
      setQrTableError(null);
      setVerifiedQrTable(null);
      return;
    }

    const candidates: string[] = [];
    if (qrRequestedTableId) candidates.push(qrRequestedTableId);
    if (qrDetectedTable) {
      const cleanNum = qrDetectedTable.replace(/^table[\s_-]*/i, '').trim();
      const base = sanitizeId(`table_${cleanNum}`);
      if (!candidates.includes(base)) candidates.push(base);
      const hallId = sanitizeId(`table_hall_${cleanNum}`);
      if (!candidates.includes(hallId)) candidates.push(hallId);
      const secondId = sanitizeId(`table_second_floor_${cleanNum}`);
      if (!candidates.includes(secondId)) candidates.push(secondId);
    }

    if (!isOnline) {
      setQrTableLookupState('valid');
      setQrTableError(null);
      return;
    }

    let cancelled = false;
    let unsubTable: (() => void) | null = null;
    setQrTableLookupState('loading');
    setQrTableError(null);

    const resolveTable = async () => {
      if (!isSupabaseActive()) {
        const cfgErr = getOperationalBackendConfigError();
        if (cfgErr) recordOpsError('qr_table_lookup', new Error(cfgErr));
        if (!cancelled) setQrTableLookupState('valid');
        return;
      }

      try {
        const resolved = await fetchPublicTableSupabase(candidates);
        if (cancelled) return;
        if (!resolved) {
          setQrTableLookupState('invalid');
          setVerifiedQrTable(null);
          setQrTableError(
            `Invalid or unknown QR table (${qrRequestedTableId || qrDetectedTable}). Please scan an official table QR code or ask a waiter.`,
          );
          return;
        }
        setVerifiedQrTable(resolved);
        setDineInTable(resolved.number || dineInTable);
        if (typeof resolved.guestCount === 'number' && resolved.guestCount >= 1) {
          setDineInGuests(resolved.guestCount);
        }
        setOrderType('dine_in');
        setQrTableLookupState('valid');
        setQrTableError(null);
        unsubTable = subscribePortalRealtime({
          channelName: `dera_qr_table_${sanitizeId(resolved.id).slice(0, 20)}`,
          tables: ['restaurant_tables', 'dining_tables'],
          onTableChange: () => {
            void fetchPublicTableSupabase([resolved.id])
              .then((next) => {
                if (!cancelled && next) setVerifiedQrTable(next);
              })
              .catch(() => {});
          },
        });
      } catch (err) {
        recordOpsError('qr_table_lookup', err);
        if (!cancelled) setQrTableLookupState('valid');
      }
    };

    void resolveTable();
    return () => {
      cancelled = true;
      if (unsubTable) unsubTable();
    };
  }, [qrRequestedTableId, qrDetectedTable, isOnline]);

  const handlePlaceOrder = async () => {
    if (submitLockRef.current || submitting) return;
    setCheckoutError(null);
    if (cartLines.length === 0) {
      setCheckoutError('Please add at least one dish or offer to your cart.');
      return;
    }
    const offerCheck = validateCartOffers();
    if (!offerCheck.ok) {
      setCheckoutError(offerCheck.message || 'One or more offers in your cart have expired.');
      return;
    }
    if (orderType === 'dine_in' && qrDetectedTable && qrTableLookupState === 'invalid') {
      setCheckoutError(
        qrTableError || 'This QR table code is invalid. Please scan a valid table QR code before ordering.',
      );
      return;
    }

    const activeAddr = isEditingAddress ? addrForm : savedAddress || addrForm;
    const trimmedName = activeAddr.name.trim();
    const trimmedPhone = activeAddr.phone.trim();

    if (orderType !== 'dine_in') {
      if (!trimmedName) {
        setIsEditingAddress(true);
        setCheckoutError('Please enter your name.');
        return;
      }
      if (!trimmedPhone) {
        setIsEditingAddress(true);
        setCheckoutError('Please enter your mobile number.');
        return;
      }
      if (orderType === 'delivery' && !activeAddr.address.trim()) {
        setIsEditingAddress(true);
        setCheckoutError('Please enter your delivery address or tap "Use Current Location".');
        return;
      }
    }
    if (
      (paymentMethod === 'EasyPaisa' ||
        paymentMethod === 'JazzCash' ||
        paymentMethod === 'Bank Transfer') &&
      !transactionId.trim() &&
      !paymentProofDataUrl
    ) {
      setCheckoutError(
        `After sending ${formatPkr(grandTotalPkr)} via ${paymentMethod}, please paste the Transaction ID (TID) or attach your payment screenshot.`,
      );
      return;
    }

    const resolvedTableNumber = String(verifiedQrTable?.number || dineInTable || '');
    const resolvedTableId =
      orderType === 'dine_in'
        ? verifiedQrTable?.id || sanitizeId(`table_${resolvedTableNumber.replace(/^table[\s_-]*/i, '').trim() || '1'}`)
        : undefined;
    const safeGuests = Math.max(1, Math.min(40, Math.round(Number(dineInGuests) || 2)));
    const tableBadge = formatTableBadgeLabel(resolvedTableNumber);
    const effectiveName = trimmedName || (orderType === 'dine_in' ? `${tableBadge} Guest` : '');
    const effectivePhone =
      trimmedPhone ||
      (orderType === 'dine_in'
        ? `Table-${resolvedTableNumber.trim().replace(/[^a-zA-Z0-9_-]+/g, '') || '1'}`.slice(0, 32)
        : '');

    // Save customer contact/address only when user provided real details
    const savedProfile: SavedCustomerAddress = {
      ...activeAddr,
      name: effectiveName,
      phone: effectivePhone,
      address: activeAddr.address.trim(),
      instructions: activeAddr.instructions.trim(),
      loggedIn: Boolean(trimmedName && trimmedPhone) || activeAddr.loggedIn,
      updatedAt: new Date().toISOString(),
    };
    if (trimmedName && trimmedPhone) {
      writeSavedCustomerAddress(savedProfile);
      setSavedAddress(savedProfile);
      setAddrForm(savedProfile);
      setIsEditingAddress(false);
    }

    submitLockRef.current = true;
    setSubmitting(true);
    const nowIso = new Date().toISOString();
    if (trimmedName && trimmedPhone) {
      void syncCustomerProfileToFirestore(savedProfile, {loggedIn: true, lastOrderAt: nowIso});
    }
    const randSuffix = Math.random().toString(36).slice(2, 8);
    const orderId = sanitizeId(`web_${Date.now()}_${randSuffix}`);
    const orderNumber = `DS-${String(Date.now()).slice(-4)}-${Math.floor(100 + Math.random() * 899)}`;

    const paymentMethodLabel =
      paymentMethod === 'Cash on Delivery' && orderType !== 'delivery' ? 'Cash' : paymentMethod;
    const isDigitalMethod =
      paymentMethod === 'EasyPaisa' ||
      paymentMethod === 'JazzCash' ||
      paymentMethod === 'Bank Transfer';
    const isDigitalProofProvided = isDigitalMethod && Boolean(transactionId.trim() || paymentProofDataUrl);
    const paymentVerificationStatus = isDigitalMethod ? 'pending_verification' : 'not_required';
    const codCollectionStatus =
      orderType === 'delivery' && paymentMethodLabel === 'Cash on Delivery' ? 'pending' : 'not_applicable';

    const combinedNote = [
      qrDetectedTable && orderType === 'dine_in' ? `QR Table: ${tableBadge}` : '',
      orderType === 'dine_in' ? `Guests: ${safeGuests}` : '',
      `Spice: ${spiceLevel}`,
      offerDiscountPkr > 0 ? `Offer Savings: Rs ${offerDiscountPkr}` : '',
      orderNote.trim() ? orderNote.trim() : '',
    ]
      .filter(Boolean)
      .join(' · ');

    const taggedItems: OrderLineItem[] = cartLines.map((li) => ({
      ...li,
      addedAt: nowIso,
      source: 'customer_qr',
    }));

    const cleanOrderDoc: Record<string, unknown> = {
      id: orderId,
      orderNumber,
      idempotencyKey: orderId,
      channel: 'customer_web',
      orderType,
      status: 'pending',
      customerName: effectiveName.slice(0, 120),
      customerPhone: effectivePhone.slice(0, 32),
      items: taggedItems,
      subtotalPkr: subtotalPkr + offerDiscountPkr,
      discountPkr: offerDiscountPkr,
      taxPkr,
      deliveryFeePkr,
      extraChargesPkr: 0,
      totalPkr: grandTotalPkr,
      paidPkr: 0,
      paymentMethod: paymentMethodLabel,
      paymentStatus: isDigitalProofProvided ? 'partial' : 'unpaid',
      paymentVerificationStatus,
      codCollectionStatus,
      notes: combinedNote.slice(0, 300),
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    if (orderType === 'dine_in') {
      cleanOrderDoc.tableLabel = tableBadge.slice(0, 40);
      cleanOrderDoc.guestCount = safeGuests;
      if (resolvedTableId) cleanOrderDoc.tableId = resolvedTableId;
      if (verifiedQrTable) cleanOrderDoc.qrVerifiedTable = true;
    }
    if (orderType === 'delivery') {
      cleanOrderDoc.deliveryAddress = savedProfile.address.slice(0, 400);
      cleanOrderDoc.deliveryAddressLabel = savedProfile.label;
      if (savedProfile.instructions) {
        cleanOrderDoc.deliveryInstructions = savedProfile.instructions.slice(0, 300);
      }
      if (isValidLatLng(savedProfile.lat, savedProfile.lng)) {
        cleanOrderDoc.deliveryLat = savedProfile.lat;
        cleanOrderDoc.deliveryLng = savedProfile.lng;
        cleanOrderDoc.locationMapUrl = buildGoogleMapsUrl(
          savedProfile.lat as number,
          savedProfile.lng as number,
        );
      }
    }
    if (transactionId.trim()) {
      cleanOrderDoc.transactionId = transactionId.trim().slice(0, 80);
    }
    if (paymentProofDataUrl) {
      cleanOrderDoc.paymentProofDataUrl = paymentProofDataUrl.slice(0, 440000);
    }

    const trackingDoc: Record<string, unknown> = {
      id: orderId,
      orderNumber,
      orderType,
      status: 'pending',
      paymentMethod: paymentMethodLabel,
      paymentStatus: isDigitalProofProvided ? 'partial' : 'unpaid',
      paymentVerificationStatus,
      paidPkr: 0,
      totalPkr: grandTotalPkr,
      ...(orderType === 'dine_in'
        ? {tableId: resolvedTableId, tableLabel: tableBadge.slice(0, 40), guestCount: safeGuests}
        : {}),
      ...(orderType === 'delivery' &&
      typeof savedProfile.lat === 'number' &&
      typeof savedProfile.lng === 'number'
        ? {deliveryLat: savedProfile.lat, deliveryLng: savedProfile.lng}
        : {}),
      updatedAt: nowIso,
    };

    let finalOrderId = orderId;
    let finalOrderNumber = orderNumber;
    let finalTotalPkr = grandTotalPkr;
    let finalItems = taggedItems;
    let mergedIntoExistingBill = false;
    let savedOffline = !isOnline;

    if (isOnline) {
      if (isSupabaseActive()) {
        try {
          const ownActiveTableOrder =
            orderType === 'dine_in' &&
            verifiedQrTable?.status === 'occupied' &&
            verifiedQrTable.activeOrderId
              ? orderHistory.find(
                  (o) =>
                    o.id === verifiedQrTable.activeOrderId &&
                    !['completed', 'cancelled'].includes(o.status),
                )
              : undefined;

          if (ownActiveTableOrder) {
            const addRes = await addCustomerOrderItemsSupabase({
              orderIdOrExternalId: ownActiveTableOrder.id,
              items: taggedItems,
              guestCount: safeGuests,
              note: combinedNote,
            });
            mergedIntoExistingBill = true;
            finalOrderId = addRes.orderId || ownActiveTableOrder.id;
            finalOrderNumber = addRes.orderNumber || ownActiveTableOrder.orderNumber;
            finalTotalPkr = addRes.totalPkr || ownActiveTableOrder.totalPkr + grandTotalPkr;
            finalItems = [...ownActiveTableOrder.items, ...taggedItems];
          } else {
            const res = await createOrderAtomicSupabase({
              ...(cleanOrderDoc as unknown as Partial<OrderRecord>),
              items: taggedItems,
            });
            finalOrderId = res.orderId || orderId;
            finalOrderNumber = res.orderNumber || orderNumber;
            finalTotalPkr = res.totalPkr || grandTotalPkr;
            void triggerNewOrderPushNotification({
              orderId: finalOrderId,
              orderNumber: finalOrderNumber,
              orderSource: 'customer_web',
              orderType,
              customerName: savedProfile.name,
            });
          }
          savedOffline = false;
        } catch (supaErr) {
          if (isOfflineLikeCheckoutError(supaErr)) {
            savedOffline = true;
          } else {
            submitLockRef.current = false;
            setSubmitting(false);
            setCheckoutError(formatSupabaseFriendlyError(supaErr));
            return;
          }
        }
      } else {
        const cfgErr =
          getOperationalBackendConfigError() ||
          'Ordering backend (Supabase) is not configured yet. Please contact the restaurant or use WhatsApp Order below.';
        recordOpsError('customer_place_order', new Error(cfgErr));
        submitLockRef.current = false;
        setSubmitting(false);
        setCheckoutError(cfgErr);
        return;
      }
    }

    const localSummary: LocalCustomerOrderSummary = {
      id: finalOrderId,
      orderNumber: finalOrderNumber,
      orderType,
      tableLabel: orderType === 'dine_in' ? `${tableBadge} (${safeGuests} guests)` : undefined,
      paymentMethod: paymentMethodLabel,
      transactionId: transactionId.trim() || undefined,
      totalPkr: finalTotalPkr,
      status: 'pending',
      items: finalItems,
      deliveryAddress: orderType === 'delivery' ? savedProfile.address : undefined,
      createdAt: nowIso,
      pendingSync: savedOffline,
    };

    if (savedOffline) {
      enqueueCustomerOrder({orderDoc: cleanOrderDoc, trackingDoc});
      setQueuedCount(readQueuedCustomerOrders().length);
      localSummary.pendingSync = true;
    }

    void recordSyncHistoryEntry({
      eventId: finalOrderId,
      localRecordId: finalOrderId,
      serverRecordId: savedOffline ? undefined : finalOrderId,
      orderNumber: finalOrderNumber,
      portal: 'customer',
      operationType: 'create_order',
      source: `customer_web_${orderType}`,
      tableLabel: orderType === 'dine_in' ? tableBadge : undefined,
      deviceId: 'customer-web',
      syncStatus: savedOffline ? 'waiting_for_internet' : 'synced_to_admin',
      printStatus: 'not_applicable',
      bumpSyncStatus: 'none',
      retryCount: 0,
      createdAt: nowIso,
    });

    const updatedHist = saveCustomerOrderToHistory(localSummary);
    setOrderHistory(updatedHist);
    setActiveTrackOrderId(finalOrderId);
    setCart({});
    setTransactionId('');
    setPaymentProofDataUrl('');
    setProofFileName('');
    setOrderNote('');
    setMobileBagOpen(false);
    setSubmitting(false);
    submitLockRef.current = false;
    setView('track');
    showToast(
      savedOffline
        ? `Order ${finalOrderNumber} saved locally — waiting for internet to confirm with restaurant.`
        : mergedIntoExistingBill
          ? `Added to ${tableBadge} live bill (#${finalOrderNumber}) — kitchen add-on ticket sent!`
          : orderType === 'dine_in'
            ? `Order ${finalOrderNumber} placed for ${tableBadge} (${safeGuests} guests)!`
            : `Order ${finalOrderNumber} sent to Dera Shanwari kitchen!`,
    );
  };

  const handleResubmitPaymentProof = async (orderId: string) => {
    if (!resubmitTid.trim() && !resubmitProofUrl) {
      showToast('Please paste your new Transaction ID (TID) or attach payment screenshot.');
      return;
    }
    setResubmittingProof(true);
    try {
      if (!isSupabaseActive()) {
        const cfgErr =
          getOperationalBackendConfigError() ||
          'Ordering backend (Supabase) is not configured yet.';
        recordOpsError('resubmit_payment_proof', new Error(cfgErr));
        showToast(cfgErr);
        return;
      }
      await resubmitPaymentProofSupabase(orderId, resubmitTid.trim(), resubmitProofUrl || undefined);
      setResubmitTid('');
      setResubmitProofUrl('');
      showToast('New payment proof submitted — awaiting Admin verification.');
    } catch (err) {
      recordOpsError('resubmit_payment_proof', err);
      showToast(formatSupabaseFriendlyError(err));
    } finally {
      setResubmittingProof(false);
    }
  };

  const handleCustomerCancelOrder = async (orderId: string) => {
    if (!isSupabaseActive()) return;
    setCancellingOrder(true);
    try {
      await cancelCustomerOrderSupabase(orderId, 'Cancelled by customer within 5-minute window');
      setOrderHistory(updateLocalOrderStatus(orderId, 'cancelled'));
      setLiveTracking((prev) => (prev ? {...prev, status: 'cancelled'} : prev));
      showToast('Order cancelled within 5-minute window.');
    } catch (err) {
      showToast(formatSupabaseFriendlyError(err));
    } finally {
      setCancellingOrder(false);
    }
  };

  const handleReorder = (summary: LocalCustomerOrderSummary) => {
    const nextCart: Record<string, number> = {};
    const nextMods: Record<string, {name: string; priceDeltaPkr: number}[]> = {};
    let skippedExpiredOffer = 0;
    for (const li of summary.items) {
      if (li.lineId?.startsWith('offer::')) {
        const offerId = li.lineId.slice('offer::'.length);
        const latest = liveOffers.find((o) => o.id === offerId);
        if (latest && isOfferCurrentlyValid(latest)) {
          nextCart[li.lineId] = (nextCart[li.lineId] || 0) + li.quantity;
        } else {
          skippedExpiredOffer += 1;
        }
        continue;
      }
      const key = li.lineId && li.lineId.includes('::') ? li.lineId : li.itemId;
      if (key) {
        nextCart[key] = (nextCart[key] || 0) + li.quantity;
        if (li.modifiers && li.modifiers.length > 0) {
          nextMods[key] = li.modifiers;
        }
      }
    }
    setCart(nextCart);
    if (Object.keys(nextMods).length > 0) {
      setCartModifiers((prev) => ({...prev, ...nextMods}));
    }
    setOrderType(summary.orderType);
    setView('cart');
    showToast(
      skippedExpiredOffer > 0
        ? `Loaded items from #${summary.orderNumber} into Cart (${skippedExpiredOffer} expired offer skipped).`
        : `Loaded items from #${summary.orderNumber} into your Cart.`,
    );
  };

  const buildWhatsAppOrderMessage = (params: {
    orderNumber: string;
    orderType: OrderType;
    tableLabel?: string;
    customerName?: string;
    customerPhone?: string;
    deliveryAddress?: string;
    landmark?: string;
    mapUrl?: string;
    items: OrderLineItem[];
    subtotalPkr: number;
    offerDiscountPkr?: number;
    deliveryFeePkr: number;
    taxPkr?: number;
    totalPkr: number;
    paymentMethod: string;
    transactionId?: string;
    note?: string;
    isOfflineDraft?: boolean;
  }) => {
    const itemsText = params.items
      .map(
        (i) =>
          `- ${i.quantity}x ${i.name}${
            i.modifiers && i.modifiers.length > 0
              ? ` [${i.modifiers.map((m) => m.name).join(', ')}]`
              : ''
          } @ Rs ${Math.round(i.unitPricePkr)} = Rs ${Math.round(i.lineTotalPkr)}`,
      )
      .join('\n');
    const lines = [
      params.isOfflineDraft
        ? `*UNCONFIRMED — OFFLINE WHATSAPP DRAFT (Restaurant confirmation required)*`
        : `*DERA SHANWARI — NEW ORDER*`,
      params.isOfflineDraft ? `*DERA SHANWARI — DRAFT ORDER*` : '',
      `Order #: ${params.orderNumber}`,
      `Type: ${params.orderType.toUpperCase()}`,
      params.orderType === 'dine_in' && params.tableLabel ? `Table: ${params.tableLabel}` : '',
      params.customerName ? `Name: ${params.customerName}` : '',
      params.customerPhone ? `Phone: ${params.customerPhone}` : '',
      params.deliveryAddress ? `Address: ${params.deliveryAddress}` : '',
      params.landmark ? `Landmark: ${params.landmark}` : '',
      params.mapUrl ? `GPS Pin: ${params.mapUrl}` : '',
      ``,
      `*Items:*`,
      itemsText,
      ``,
      `Subtotal: Rs ${Math.round(params.subtotalPkr + (params.offerDiscountPkr || 0))}`,
      params.offerDiscountPkr && params.offerDiscountPkr > 0
        ? `Offer Discount: -Rs ${Math.round(params.offerDiscountPkr)}`
        : '',
      params.orderType === 'delivery' ? `Delivery Fee: Rs ${Math.round(params.deliveryFeePkr)}` : '',
      params.taxPkr && params.taxPkr > 0 ? `Tax: Rs ${Math.round(params.taxPkr)}` : '',
      `*Total: Rs ${Math.round(params.totalPkr)}*`,
      `Payment: ${params.paymentMethod}${params.transactionId ? ` (TID: ${params.transactionId})` : ''}`,
      params.note ? `Note: ${params.note}` : '',
      params.isOfflineDraft
        ? `_Note: Prepared offline from cached menu. Restaurant confirmation required for live availability & pricing._`
        : '',
    ].filter((line, idx, arr) => {
      if (line !== '') return true;
      return idx > 0 && arr[idx - 1] !== '';
    });
    return lines.join('\n');
  };

  const launchWhatsAppUrl = (target: string, message: string) => {
    const url = `https://wa.me/${target}?text=${encodeURIComponent(message)}`;
    const link = document.createElement('a');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.click();
  };

  const handleCheckoutWhatsAppOrder = () => {
    setCheckoutError(null);
    if (cartLines.length === 0) {
      setCheckoutError('Please add at least one dish or offer to your cart.');
      return;
    }
    const offerCheck = validateCartOffers();
    if (!offerCheck.ok) {
      setCheckoutError(offerCheck.message || 'One or more offers in your cart have expired.');
      return;
    }

    const activeAddr = isEditingAddress ? addrForm : savedAddress || addrForm;
    const trimmedName = activeAddr.name.trim();
    const trimmedPhone = activeAddr.phone.trim();

    if (orderType !== 'dine_in') {
      if (!trimmedName) {
        setIsEditingAddress(true);
        setCheckoutError('Please enter your name.');
        return;
      }
      if (!trimmedPhone) {
        setIsEditingAddress(true);
        setCheckoutError('Please enter your mobile number.');
        return;
      }
      if (orderType === 'delivery' && !activeAddr.address.trim()) {
        setIsEditingAddress(true);
        setCheckoutError('Please enter your delivery address or tap "Use Current Location".');
        return;
      }
    }

    const target = toWhatsAppNumber(settings.officialWhatsApp || settings.phone || '');
    if (!target) {
      setCheckoutError('Restaurant WhatsApp number is not configured yet.');
      showToast('Restaurant WhatsApp number is not configured yet.');
      return;
    }

    const tableBadge = formatTableBadgeLabel(dineInTable);
    const effectiveName = trimmedName || (orderType === 'dine_in' ? `${tableBadge} Guest` : '');
    const effectivePhone =
      trimmedPhone ||
      (orderType === 'dine_in'
        ? `Table-${String(dineInTable || '').trim().replace(/[^a-zA-Z0-9_-]+/g, '') || '1'}`.slice(0, 32)
        : '');

    const savedProfile: SavedCustomerAddress = {
      ...activeAddr,
      name: effectiveName,
      phone: effectivePhone,
      address: activeAddr.address.trim(),
      instructions: activeAddr.instructions.trim(),
      loggedIn: Boolean(trimmedName && trimmedPhone) || activeAddr.loggedIn,
      updatedAt: new Date().toISOString(),
    };
    if (trimmedName && trimmedPhone) {
      writeSavedCustomerAddress(savedProfile);
      setSavedAddress(savedProfile);
      setAddrForm(savedProfile);
      setIsEditingAddress(false);
      void syncCustomerProfileToFirestore(savedProfile, {loggedIn: true});
    }

    const orderNumber = `WA-${String(Date.now()).slice(-4)}-${Math.floor(100 + Math.random() * 899)}`;
    const paymentMethodLabel =
      paymentMethod === 'Cash on Delivery' && orderType !== 'delivery' ? 'Cash' : paymentMethod;
    const mapUrl = isValidLatLng(savedProfile.lat, savedProfile.lng)
      ? buildGoogleMapsUrl(savedProfile.lat as number, savedProfile.lng as number)
      : savedProfile.mapUrl || undefined;
    const combinedNote = [
      qrDetectedTable && orderType === 'dine_in' ? `QR Table: ${tableBadge}` : '',
      `Spice: ${spiceLevel}`,
      orderNote.trim() ? orderNote.trim() : '',
    ]
      .filter(Boolean)
      .join(' · ');

    const msg = buildWhatsAppOrderMessage({
      orderNumber,
      orderType,
      tableLabel: orderType === 'dine_in' ? tableBadge : undefined,
      customerName: effectiveName,
      customerPhone: effectivePhone,
      deliveryAddress: orderType === 'delivery' ? savedProfile.address : undefined,
      landmark: orderType === 'delivery' ? savedProfile.instructions : undefined,
      mapUrl: orderType === 'delivery' ? mapUrl : undefined,
      items: cartLines,
      subtotalPkr,
      offerDiscountPkr,
      deliveryFeePkr,
      taxPkr,
      totalPkr: grandTotalPkr,
      paymentMethod: paymentMethodLabel,
      transactionId: transactionId.trim() || undefined,
      note: combinedNote,
      isOfflineDraft: !isOnline,
    });

    launchWhatsAppUrl(target, msg);
    showToast(
      !isOnline
        ? 'Offline WhatsApp draft prepared — restaurant confirmation required once sent.'
        : 'WhatsApp opened with your complete order details — just tap Send!',
    );
  };

  const openWhatsAppWithOrder = (summary: LocalCustomerOrderSummary) => {
    const target = toWhatsAppNumber(settings.officialWhatsApp || settings.phone || '');
    if (!target) {
      showToast('Restaurant WhatsApp number is not configured yet.');
      return;
    }
    const itemsSubtotal = summary.items.reduce((s, i) => s + (i.lineTotalPkr || 0), 0);
    const deliveryFee =
      summary.orderType === 'delivery' ? Math.max(0, summary.totalPkr - itemsSubtotal) : 0;
    const msg = buildWhatsAppOrderMessage({
      orderNumber: summary.orderNumber,
      orderType: summary.orderType,
      tableLabel: summary.tableLabel,
      customerName: savedAddress?.name || '',
      customerPhone: savedAddress?.phone || '',
      deliveryAddress: summary.deliveryAddress,
      landmark: savedAddress?.instructions,
      mapUrl: savedAddress?.mapUrl,
      items: summary.items,
      subtotalPkr: itemsSubtotal,
      deliveryFeePkr: deliveryFee,
      totalPkr: summary.totalPkr,
      paymentMethod: summary.paymentMethod,
      transactionId: summary.transactionId,
      isOfflineDraft: !isOnline || Boolean(summary.pendingSync),
    });
    launchWhatsAppUrl(target, msg);
  };

  const activeOrderSummary = useMemo(
    () => orderHistory.find((o) => o.id === activeTrackOrderId) || orderHistory[0] || null,
    [orderHistory, activeTrackOrderId],
  );

  const trackedStatus: OrderRecord['status'] = liveTracking?.status || activeOrderSummary?.status || 'pending';
  const trackedStepIdx = useMemo(() => {
    if (trackedStatus === 'accepted') return 0;
    if (trackedStatus === 'completed') return 4;
    const idx = STATUS_STEPS.findIndex((s) => s.key === trackedStatus);
    return idx >= 0 ? idx : 0;
  }, [trackedStatus]);

  // Combine public + locally submitted reviews & compute dish ratings
  const allReviews = useMemo(() => {
    const map = new Map<string, OrderReview>();
    for (const r of publicReviews) map.set(r.orderId || r.id, r);
    for (const r of Object.values(mySubmittedReviews)) map.set(r.orderId || r.id, r);
    return Array.from(map.values()).sort((a, b) => compareDateDesc(a.createdAt, b.createdAt));
  }, [publicReviews, mySubmittedReviews]);

  const itemRatingsMap = useMemo(() => {
    const map: Record<
      string,
      {avg: number; count: number; comments: {customerName: string; rating: number; comment: string; createdAt: string}[]}
    > = {};
    for (const rev of allReviews) {
      for (const itemId of rev.itemIds || []) {
        if (!map[itemId]) {
          map[itemId] = {avg: 0, count: 0, comments: []};
        }
        map[itemId].count += 1;
        map[itemId].avg += rev.itemRating;
        if (rev.itemComment?.trim()) {
          map[itemId].comments.push({
            customerName: rev.customerName || 'Customer',
            rating: rev.itemRating,
            comment: rev.itemComment.trim(),
            createdAt: toSafeIsoString(rev.createdAt),
          });
        }
      }
    }
    for (const entry of Object.values(map)) {
      entry.avg = entry.count > 0 ? Math.round((entry.avg / entry.count) * 10) / 10 : 0;
    }
    return map;
  }, [allReviews]);

  const activeOrderReview = useMemo(() => {
    if (!activeOrderSummary) return null;
    return (
      mySubmittedReviews[activeOrderSummary.id] ||
      publicReviews.find((r) => r.orderId === activeOrderSummary.id) ||
      null
    );
  }, [activeOrderSummary, mySubmittedReviews, publicReviews]);

  const handleOpenReviewEditor = (order: LocalCustomerOrderSummary, existingRev?: OrderReview | null) => {
    setActiveTrackOrderId(order.id);
    setReviewItemRating(existingRev?.itemRating || 5);
    setReviewItemComment(existingRev?.itemComment || '');
    setReviewRiderRating(existingRev?.riderRating || 5);
    setReviewRiderTags(existingRev?.riderTags || []);
    setReviewRiderComment(existingRev?.riderComment || '');
    setEditingReviewOrderId(order.id);
  };

  const buildOrderReviewPayload = (
    order: LocalCustomerOrderSummary,
    viaWhatsApp = false,
  ): OrderReview => {
    const nowIso = new Date().toISOString();
    const existing = activeOrderReview?.orderId === order.id ? activeOrderReview : null;
    const rawName = (savedAddress?.name || 'Customer').trim().split(/\s+/)[0] || 'Customer';
    const itemIds = Array.from(new Set(order.items.map((i) => i.itemId || i.lineId).filter(Boolean))).slice(0, 60);
    const itemNames = Array.from(new Set(order.items.map((i) => i.name).filter(Boolean))).slice(0, 60);
    const riderId = liveTracking?.riderId || order.riderId;
    const riderName = liveTracking?.riderName || order.riderName;

    const rev: OrderReview = {
      id: existing?.id || `rev_${sanitizeId(order.id)}`,
      orderId: order.id,
      orderNumber: order.orderNumber,
      customerName: rawName.slice(0, 80),
      itemRating: Math.min(5, Math.max(1, Math.round(reviewItemRating))),
      itemIds: itemIds.length > 0 ? itemIds : [order.id],
      itemNames: itemNames.length > 0 ? itemNames : ['Order Items'],
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso,
    };
    if (reviewItemComment.trim()) rev.itemComment = reviewItemComment.trim().slice(0, 500);
    if (riderId) rev.riderId = riderId;
    if (riderName) rev.riderName = riderName;
    if (order.orderType === 'delivery' || riderName || reviewRiderComment.trim() || reviewRiderTags.length > 0) {
      rev.riderRating = Math.min(5, Math.max(1, Math.round(reviewRiderRating)));
      if (reviewRiderTags.length > 0) rev.riderTags = reviewRiderTags.slice(0, 10);
      if (reviewRiderComment.trim()) rev.riderComment = reviewRiderComment.trim().slice(0, 500);
    }
    if (viaWhatsApp || existing?.viaWhatsApp) rev.viaWhatsApp = true;
    return rev;
  };

  const handleSubmitOrderReview = async (order: LocalCustomerOrderSummary, alsoSendWhatsApp = false) => {
    setSubmittingReview(true);
    const payload = buildOrderReviewPayload(order, alsoSendWhatsApp);
    const savedLocal = saveMySubmittedReview(payload);
    setMySubmittedReviews(savedLocal);

    if (isOnline) {
      if (isSupabaseActive()) {
        try {
          await submitReviewSupabase(payload);
        } catch (err) {
          recordOpsError('submit_review', err);
        }
      } else {
        const cfgErr = getOperationalBackendConfigError();
        if (cfgErr) recordOpsError('submit_review', new Error(cfgErr));
      }
    }

    setSubmittingReview(false);
    setEditingReviewOrderId(null);
    showToast(
      alsoSendWhatsApp
        ? 'Review saved! Opening WhatsApp to share your feedback...'
        : 'Thank you! Your dish & rider review has been saved.',
    );

    if (alsoSendWhatsApp) {
      const target = toWhatsAppNumber(settings.officialWhatsApp || settings.phone || '');
      if (!target) {
        showToast('Restaurant WhatsApp number is not configured yet.');
        return;
      }
      const stars = (n: number) => '★'.repeat(n) + '☆'.repeat(Math.max(0, 5 - n));
      const lines = [
        `*Dera Shanwari Review — Order #${order.orderNumber}*`,
        `Customer: ${savedAddress?.name || payload.customerName}${savedAddress?.phone ? ` (${savedAddress.phone})` : ''}`,
        `Items: ${payload.itemNames.join(', ')}`,
        `*Food Rating:* ${stars(payload.itemRating)} (${payload.itemRating}/5)`,
        payload.itemComment ? `Food Review: ${payload.itemComment}` : '',
        payload.riderRating
          ? `*Rider${payload.riderName ? ` (${payload.riderName})` : ''}:* ${stars(payload.riderRating)} (${payload.riderRating}/5)`
          : '',
        payload.riderTags?.length ? `Rider Tags: ${payload.riderTags.join(', ')}` : '',
        payload.riderComment ? `Rider Review: ${payload.riderComment}` : '',
      ].filter(Boolean);
      const link = document.createElement('a');
      link.href = `https://wa.me/${target}?text=${encodeURIComponent(lines.join('\n'))}`;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.click();
    }
  };

  const handleCustomerAccountLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    if (!addrForm.name.trim()) {
      setLoginError('Please enter your name.');
      return;
    }
    const normalizedPhone = normalizePkPhone(addrForm.phone.trim());
    if (normalizedPhone.length < 7) {
      setLoginError('Please enter a valid mobile number (e.g. 03XXXXXXXXX).');
      return;
    }
    setLoginSubmitting(true);
    const cleaned: SavedCustomerAddress = {
      ...addrForm,
      name: addrForm.name.trim(),
      phone: normalizedPhone,
      address: addrForm.address.trim(),
      instructions: addrForm.instructions.trim(),
      loggedIn: true,
      updatedAt: new Date().toISOString(),
    };
    writeSavedCustomerAddress(cleaned);
    setSavedAddress(cleaned);
    setAddrForm(cleaned);
    setIsEditingAddress(false);
    await syncCustomerProfileToFirestore(cleaned, {loggedIn: true});
    setLoginSubmitting(false);
    setLoginModalOpen(false);
    showToast(`Welcome ${cleaned.name}! Your account & location are connected.`);
  };

  const handleDeleteCustomerProfile = async () => {
    setDeletingProfile(true);
    try {
      clearAllCustomerLocalData();
      setSavedAddress(null);
      setFavorites([]);
      setOrderHistory([]);
      setMySubmittedReviews({});
      setCart({});
      setActiveTrackOrderId(null);
      setLiveTracking(null);
      setQueuedCount(0);
      setGpsStatusMsg(null);
      setAddrForm({
        name: '',
        phone: '',
        address: '',
        instructions: '',
        label: 'Home',
        liveLocationEnabled: false,
        loggedIn: false,
        updatedAt: new Date().toISOString(),
      });
      setIsEditingAddress(true);
      setConfirmDeleteProfile(false);
      setLoginModalOpen(false);
      showToast('Your customer account and saved data have been permanently deleted.');
    } catch {
      clearAllCustomerLocalData();
      setSavedAddress(null);
      setFavorites([]);
      setOrderHistory([]);
      setCart({});
      setConfirmDeleteProfile(false);
      setLoginModalOpen(false);
      showToast('Account cleared locally.');
    } finally {
      setDeletingProfile(false);
    }
  };

  const logoSrc = safeExternalUrl(settings.logoUrl || '') || './branding/customer/customer-logo-original.png';

  // Shared Bag + Address + Payment Checkout Content (Used in sticky desktop panel & mobile drawer)
  const renderCheckoutModule = () => (
    <div className="space-y-4">
      {/* Bag Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-bold text-stone-900 font-display">Your Order Bag</h2>
          <p className="text-xs text-stone-500">
            {totalQty > 0 ? `${totalQty} item(s) · Ready for checkout` : 'Tap + on dishes to start ordering'}
          </p>
        </div>
        {totalQty > 0 && (
          <button
            type="button"
            onClick={() => setCart({})}
            className="text-xs font-semibold text-stone-500 hover:text-rose-600 cursor-pointer"
          >
            Clear
          </button>
        )}
      </div>

      {/* Cart Line Items */}
      {cartLines.length === 0 ? (
        <div className="rounded-2xl bg-gradient-to-br from-orange-50/70 to-amber-50/50 border border-orange-100 p-5 text-center space-y-1.5">
          <ShoppingBag className="w-7 h-7 text-orange-400 mx-auto" />
          <div className="text-sm font-semibold text-stone-800">Your cart is empty</div>
          <p className="text-xs text-stone-500">Add Karahi, BBQ, Biryani, Fast Food, or Daily Offers to start ordering.</p>
        </div>
      ) : (
        <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
          {cartLines.map((line) => {
            const isOfferLine = line.lineId.startsWith('offer::');
            return (
              <div
                key={line.lineId}
                className={`rounded-2xl border p-3 flex items-center justify-between gap-2 ${
                  isOfferLine
                    ? 'bg-amber-50/80 border-amber-300/80'
                    : 'bg-stone-50/90 border-stone-200/70'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-stone-900 truncate flex items-center gap-1.5">
                    {isOfferLine && (
                      <span className="px-1.5 py-0.5 rounded-md bg-amber-500 text-stone-950 text-[10px] font-black uppercase shrink-0">
                        Offer
                      </span>
                    )}
                    <span className="truncate">{line.name}</span>
                  </div>
                  {line.modifiers && line.modifiers.length > 0 && (
                    <div className="text-[11px] text-amber-800 truncate">
                      + {line.modifiers.map((m) => m.name).join(', ')}
                    </div>
                  )}
                  <div className="text-xs text-stone-500 tabular-nums">{formatPkr(line.lineTotalPkr)}</div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => adjustCart(line.lineId, -1)}
                    className="w-8 h-8 rounded-full bg-white border border-stone-200 flex items-center justify-center text-stone-700 hover:bg-stone-100 cursor-pointer"
                    aria-label={`Remove one ${line.name}`}
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <span className="w-6 text-center text-xs font-bold text-stone-900 tabular-nums">
                    {line.quantity}
                  </span>
                  <button
                    type="button"
                    onClick={() => adjustCart(line.lineId, 1)}
                    className="w-8 h-8 rounded-full bg-stone-900 text-white flex items-center justify-center hover:bg-stone-800 cursor-pointer"
                    aria-label={`Add one ${line.name}`}
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Spice & Cooking Note */}
      {cartLines.length > 0 && (
        <div className="rounded-2xl bg-stone-50/80 border border-stone-200/70 p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-stone-600">Spice Preference</span>
            <div className="flex gap-1">
              {(['Normal', 'Medium', 'Spicy'] as const).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setSpiceLevel(lvl)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition cursor-pointer ${
                    spiceLevel === lvl
                      ? 'bg-stone-900 text-white'
                      : 'bg-white border border-stone-200 text-stone-600 hover:text-stone-900'
                  }`}
                >
                  {lvl}
                </button>
              ))}
            </div>
          </div>
          <input
            type="text"
            value={orderNote}
            onChange={(e) => setOrderNote(e.target.value)}
            placeholder="Special cooking note (e.g. Less oil, extra raita)..."
            className="w-full px-3 py-2 rounded-xl bg-white border border-stone-200 text-xs text-stone-800 placeholder:text-stone-400 focus:outline-none focus:border-orange-400"
          />
        </div>
      )}

      {/* SAVED ADDRESS + DINE-IN TABLE SELECTOR + USE CURRENT LOCATION */}
      <div className="rounded-3xl bg-gradient-to-br from-[#FFF8F2] to-[#F3FBF7] border border-stone-200/90 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {orderType === 'dine_in' ? (
              <QrCode className="w-4 h-4 text-orange-600 shrink-0" />
            ) : (
              <MapPin className="w-4 h-4 text-orange-600 shrink-0" />
            )}
            <h3 className="text-sm font-bold text-stone-900">
              {orderType === 'delivery'
                ? 'Delivery Address'
                : orderType === 'takeaway'
                  ? 'Pickup Contact'
                  : 'Dine-In Table & Diner'}
            </h3>
          </div>
          {savedAddress && !isEditingAddress && (
            <button
              type="button"
              onClick={() => {
                setAddrForm(savedAddress);
                setIsEditingAddress(true);
              }}
              className="px-3 py-1.5 rounded-full bg-white border border-stone-200 hover:border-orange-300 text-xs font-bold text-stone-800 inline-flex items-center gap-1 shadow-xs cursor-pointer"
            >
              <Edit3 className="w-3.5 h-3.5 text-orange-600" />
              <span>Edit</span>
            </button>
          )}
        </div>

        {/* Dine-In Table & Guest Count Selector (Locked when scanned via QR; Guest Count always required & synced to Admin) */}
        {orderType === 'dine_in' && (
          <div className="space-y-2.5">
            {qrDetectedTable && qrTableLookupState === 'invalid' ? (
              <div className="rounded-2xl bg-rose-50 border border-rose-300 p-3 text-xs text-rose-700 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold">Invalid Table QR Code</div>
                  <p className="mt-0.5">{qrTableError}</p>
                </div>
              </div>
            ) : (
              <div className="rounded-2xl bg-white border border-orange-200 p-3 flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-orange-600 text-white font-extrabold flex items-center justify-center shrink-0">
                    {qrDetectedTable ? <Lock className="w-4 h-4" /> : <QrCode className="w-4 h-4" />}
                  </div>
                  <div className="min-w-0">
                    <div className="font-extrabold text-stone-900 truncate">
                      Dine-in · {formatTableBadgeLabel(verifiedQrTable?.number || dineInTable)}
                      {verifiedQrTable?.floorName ? ` (${verifiedQrTable.floorName})` : ''}
                    </div>
                    <div className="text-[11px] text-emerald-700 font-semibold">
                      {qrDetectedTable
                        ? verifiedQrTable?.status === 'occupied' && verifiedQrTable?.activeOrderId
                          ? 'Active table bill · New items will be added to your current bill'
                          : 'Verified & locked via Table QR'
                        : 'Selected for Dine-In'}
                    </div>
                  </div>
                </div>
                {!qrDetectedTable && (
                  <select
                    value={dineInTable}
                    onChange={(e) => setDineInTable(e.target.value)}
                    aria-label="Select Dining Table"
                    className="min-h-[38px] px-2.5 rounded-xl bg-stone-50 border border-stone-200 text-stone-900 font-bold"
                  >
                    {tableOptions.map((num) => (
                      <option key={num} value={num}>
                        {formatTableBadgeLabel(num)}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}

            {/* Total Guests (آدمیوں کی تعداد) — Automatically synced to Admin Occupied Table */}
            <div className="rounded-2xl bg-white border border-stone-200 p-3 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-bold text-stone-900">
                  <Users className="w-4 h-4 text-orange-600 shrink-0" />
                  <span>Total Guests · کتنے آدمی ہیں؟</span>
                </div>
                <div className="inline-flex items-center gap-1.5 bg-stone-100 rounded-xl p-1">
                  <button
                    type="button"
                    onClick={() => setDineInGuests((g) => Math.max(1, g - 1))}
                    aria-label="Decrease guests"
                    className="w-7 h-7 rounded-lg bg-white border border-stone-200 flex items-center justify-center text-stone-800 font-bold cursor-pointer"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <span className="min-w-[28px] text-center font-extrabold text-sm text-stone-950 tabular-nums">
                    {dineInGuests}
                  </span>
                  <button
                    type="button"
                    onClick={() => setDineInGuests((g) => Math.min(40, g + 1))}
                    aria-label="Increase guests"
                    className="w-7 h-7 rounded-lg bg-stone-900 text-white flex items-center justify-center font-bold cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-5 sm:grid-cols-8 gap-1.5">
                {[1, 2, 3, 4, 5, 6, 8, 10].map((cnt) => (
                  <button
                    key={cnt}
                    type="button"
                    onClick={() => setDineInGuests(cnt)}
                    className={`min-h-[34px] rounded-xl border text-xs font-extrabold tabular-nums transition cursor-pointer ${
                      dineInGuests === cnt
                        ? 'bg-orange-600 text-white border-orange-600 shadow-xs'
                        : 'bg-stone-50 border-stone-200 text-stone-700 hover:border-orange-300'
                    }`}
                  >
                    {cnt}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Locked Saved View — customer doesn't need to change anything on repeat orders */}
        {savedAddress && !isEditingAddress ? (
          <div className="rounded-2xl bg-white/95 border border-emerald-200/80 p-3.5 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-stone-900 text-sm">
                {savedAddress.name} · {savedAddress.label}
              </span>
              <span className="text-emerald-700 font-semibold flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Saved</span>
              </span>
            </div>
            <div className="font-mono text-stone-600">{savedAddress.phone}</div>
            {orderType === 'delivery' && (
              <>
                <p className="text-stone-700 leading-relaxed">{savedAddress.address}</p>
                {savedAddress.instructions && (
                  <p className="text-stone-500">Landmark: {savedAddress.instructions}</p>
                )}
                {isValidLatLng(savedAddress.lat, savedAddress.lng) ? (
                  <div className="space-y-1.5 pt-1 border-t border-stone-100">
                    <LocationShareControls
                      lat={savedAddress.lat}
                      lng={savedAddress.lng}
                      mapUrl={savedAddress.mapUrl}
                      accuracyMeters={savedAddress.locationAccuracyMeters}
                      timestamp={savedAddress.locationCapturedAt || savedAddress.updatedAt}
                      label="Delivery GPS Pin (Optional)"
                      trackingStatus={savedAddress.liveLocationEnabled ? 'live_tracking' : 'single_snapshot'}
                      onFeedback={(msg) => showToast(msg)}
                      testIdPrefix="customer-saved-location"
                    />
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={handleUseCurrentLocation}
                        disabled={locatingGps}
                        data-testid="customer-share-location-btn"
                        className="text-[11px] font-bold text-emerald-700 hover:text-emerald-800 cursor-pointer disabled:opacity-60"
                      >
                        {locatingGps ? 'Refreshing GPS...' : 'Share Location Again'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleClearGpsLocation()}
                        className="text-[11px] font-bold text-rose-600 hover:text-rose-700 cursor-pointer"
                      >
                        Clear GPS
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="pt-1 border-t border-stone-100 space-y-1.5">
                    <button
                      type="button"
                      onClick={handleUseCurrentLocation}
                      disabled={locatingGps}
                      data-testid="customer-share-location-btn"
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-70"
                    >
                      {locatingGps ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Requesting GPS permission...</span>
                        </>
                      ) : (
                        <>
                          <Crosshair className="w-3.5 h-3.5" />
                          <span>Share Location (Optional GPS Pin)</span>
                        </>
                      )}
                    </button>
                    {gpsStatusMsg && (
                      <p
                        data-testid="customer-gps-status"
                        className={`text-[11px] px-1 font-medium ${
                          gpsStatusMsg.type === 'ok' ? 'text-emerald-700' : 'text-rose-600'
                        }`}
                      >
                        {gpsStatusMsg.text}
                      </p>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        ) : (
          <div className="space-y-2.5 text-xs">
            {/* Main GPS Share Location Button (Optional — manual address always works too) */}
            {orderType === 'delivery' && (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={handleUseCurrentLocation}
                  disabled={locatingGps}
                  data-testid="customer-share-location-btn"
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-sm transition cursor-pointer disabled:opacity-70"
                >
                  {locatingGps ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Getting your current GPS location...</span>
                    </>
                  ) : (
                    <>
                      <Crosshair className="w-4 h-4" />
                      <span>Share Location (Optional GPS Pin)</span>
                    </>
                  )}
                </button>
                {gpsStatusMsg && (
                  <p
                    data-testid="customer-gps-status"
                    className={`text-[11px] px-2 font-medium ${
                      gpsStatusMsg.type === 'ok' ? 'text-emerald-700' : 'text-rose-600'
                    }`}
                  >
                    {gpsStatusMsg.text}
                  </p>
                )}
                {isValidLatLng(addrForm.lat, addrForm.lng) && (
                  <div className="space-y-1.5">
                    <LocationShareControls
                      lat={addrForm.lat}
                      lng={addrForm.lng}
                      mapUrl={addrForm.mapUrl}
                      accuracyMeters={addrForm.locationAccuracyMeters}
                      timestamp={addrForm.locationCapturedAt || addrForm.updatedAt}
                      label="Captured Delivery Location"
                      trackingStatus={addrForm.liveLocationEnabled ? 'live_tracking' : 'single_snapshot'}
                      onFeedback={(msg) => showToast(msg)}
                      testIdPrefix="customer-checkout-location"
                    />
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => void handleClearGpsLocation()}
                        className="text-[11px] font-bold text-rose-600 hover:text-rose-700 cursor-pointer"
                      >
                        Remove GPS Pin
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                value={addrForm.name}
                onChange={(e) => setAddrForm({...addrForm, name: e.target.value})}
                placeholder={orderType === 'dine_in' ? 'Your Name (Optional)' : 'Your Full Name *'}
                className="w-full min-h-[42px] px-3 rounded-xl bg-white border border-stone-200 text-stone-900 placeholder:text-stone-400 focus:outline-none focus:border-orange-400"
              />
              <input
                type="tel"
                value={addrForm.phone}
                onChange={(e) => setAddrForm({...addrForm, phone: e.target.value})}
                placeholder={orderType === 'dine_in' ? 'Mobile (Optional)' : 'Mobile (03XXXXXXXXX) *'}
                className="w-full min-h-[42px] px-3 rounded-xl bg-white border border-stone-200 text-stone-900 font-mono placeholder:text-stone-400 focus:outline-none focus:border-orange-400"
              />
            </div>

            {orderType === 'delivery' && (
              <>
                <div className="flex items-center gap-1.5">
                  {(['Home', 'Office', 'Other'] as const).map((lbl) => (
                    <button
                      key={lbl}
                      type="button"
                      onClick={() => setAddrForm({...addrForm, label: lbl})}
                      className={`px-3 py-1.5 rounded-full text-[11px] font-semibold transition cursor-pointer ${
                        addrForm.label === lbl
                          ? 'bg-stone-900 text-white'
                          : 'bg-white border border-stone-200 text-stone-600'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                <textarea
                  rows={2}
                  value={addrForm.address}
                  onChange={(e) => setAddrForm({...addrForm, address: e.target.value})}
                  placeholder="House #, Street, Sector / Area (or tap Use Current Location) *"
                  className="w-full px-3 py-2 rounded-xl bg-white border border-stone-200 text-stone-900 placeholder:text-stone-400 focus:outline-none focus:border-orange-400"
                />
                <input
                  type="text"
                  value={addrForm.instructions}
                  onChange={(e) => setAddrForm({...addrForm, instructions: e.target.value})}
                  placeholder="Nearby landmark or delivery note (optional)"
                  className="w-full min-h-[40px] px-3 rounded-xl bg-white border border-stone-200 text-stone-900 placeholder:text-stone-400 focus:outline-none focus:border-orange-400"
                />
              </>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleSaveAddressForm}
                className="flex-1 min-h-[40px] rounded-xl bg-stone-900 hover:bg-stone-800 text-white font-bold cursor-pointer"
              >
                Save Address
              </button>
              {savedAddress && (
                <button
                  type="button"
                  onClick={() => setIsEditingAddress(false)}
                  className="px-4 min-h-[40px] rounded-xl bg-white border border-stone-200 text-stone-700 font-semibold cursor-pointer"
                >
                  Cancel
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* LARGE, CLEAR PAYMENT INFORMATION PANEL */}
      <div className="rounded-3xl bg-white border-2 border-stone-200 p-4 sm:p-5 space-y-3.5 shadow-sm">
        <div className="flex items-center justify-between gap-2 border-b border-stone-200 pb-3">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-orange-100 text-orange-700 flex items-center justify-center shrink-0">
              <Wallet className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-stone-950">Payment Information</h3>
              <p className="text-[11px] text-stone-500">Choose how you would like to pay</p>
            </div>
          </div>
          <div className="text-right">
            <div className="text-[10px] font-bold uppercase tracking-wider text-stone-500">Total Payable</div>
            <div className="text-lg sm:text-xl font-black text-orange-600 font-mono tabular-nums">
              {formatPkr(grandTotalPkr)}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
          {(
            [
              {
                id: 'Cash on Delivery' as PaymentChoice,
                title: orderType === 'delivery' ? 'Cash on Delivery' : 'Pay at Counter',
                sub: orderType === 'delivery' ? 'Pay Rider' : 'Cash / Table',
              },
              {id: 'EasyPaisa' as PaymentChoice, title: 'EasyPaisa', sub: 'Manual Verify'},
              {id: 'JazzCash' as PaymentChoice, title: 'JazzCash', sub: 'Manual Verify'},
              {id: 'Bank Transfer' as PaymentChoice, title: 'Bank Transfer', sub: 'Manual Verify'},
            ]
          ).map((pm) => {
            const active = paymentMethod === pm.id;
            return (
              <button
                key={pm.id}
                type="button"
                onClick={() => setPaymentMethod(pm.id)}
                className={`min-h-[54px] px-2 py-2 rounded-2xl border-2 font-bold text-center leading-tight transition cursor-pointer flex flex-col items-center justify-center gap-0.5 ${
                  active
                    ? pm.id === 'EasyPaisa'
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                      : pm.id === 'JazzCash'
                        ? 'bg-rose-600 text-white border-rose-600 shadow-sm'
                        : pm.id === 'Bank Transfer'
                          ? 'bg-amber-600 text-white border-amber-600 shadow-sm'
                          : 'bg-stone-900 text-white border-stone-900 shadow-sm'
                    : 'bg-stone-50 border-stone-200 text-stone-700 hover:border-stone-300'
                }`}
              >
                <span>{pm.title}</span>
                <span className={`text-[10px] font-semibold ${active ? 'opacity-90' : 'text-stone-500'}`}>
                  {pm.sub}
                </span>
              </button>
            );
          })}
        </div>

        {/* EasyPaisa / JazzCash / Bank Transfer Wallet Number + Copy + TID Paste + Attach Screenshot */}
        {activeWallet && (
          <div
            className={`rounded-2xl p-4 space-y-3 border-2 ${
              activeWallet.provider === 'EasyPaisa'
                ? 'bg-gradient-to-br from-emerald-50 to-teal-50/70 border-emerald-200'
                : activeWallet.provider === 'Bank Transfer'
                  ? 'bg-gradient-to-br from-amber-50 to-orange-50/70 border-amber-200'
                  : 'bg-gradient-to-br from-rose-50 to-orange-50/70 border-rose-200'
            }`}
          >
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-2.5 py-1.5">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span>Manual Verification: Order is marked Paid only after Admin verifies your TID / screenshot.</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-stone-600">
                  Send {formatPkr(grandTotalPkr)} to {activeWallet.provider}
                </div>
                <div className="text-xs font-bold text-stone-800 truncate">{activeWallet.title}</div>
                <div className="text-base font-bold font-mono text-stone-950 tracking-wide mt-0.5">
                  {activeWallet.number || 'Ask counter for wallet #'}
                </div>
              </div>
              {activeWallet.number && (
                <button
                  type="button"
                  onClick={() => handleCopyWalletNumber(activeWallet.number, activeWallet.provider)}
                  className="shrink-0 min-h-[40px] px-3.5 rounded-xl bg-white border border-stone-200 hover:border-stone-400 text-xs font-bold text-stone-900 inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
                >
                  {copiedWallet === activeWallet.provider ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                      <span className="text-emerald-700">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 text-stone-600" />
                      <span>Copy #</span>
                    </>
                  )}
                </button>
              )}
            </div>

            {/* Paste Transaction ID */}
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-stone-700 block">
                Transaction ID (TID) After Payment
              </label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={transactionId}
                  onChange={(e) => setTransactionId(e.target.value)}
                  placeholder="Paste TID e.g. 24891038492"
                  className="flex-1 min-w-0 min-h-[42px] px-3 rounded-xl bg-white border border-stone-200 text-xs font-mono text-stone-900 placeholder:text-stone-400 focus:outline-none focus:border-emerald-500"
                />
                <button
                  type="button"
                  onClick={handlePasteTid}
                  className="px-3 min-h-[42px] rounded-xl bg-white border border-stone-200 hover:border-stone-400 text-xs font-bold text-stone-800 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <ClipboardPaste className="w-3.5 h-3.5" />
                  <span>Paste</span>
                </button>
              </div>
            </div>

            {/* Attach Payment Screenshot Image */}
            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold text-stone-700 block">
                Attach Payment Screenshot
              </label>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleSelectProofFile}
                className="hidden"
              />
              {paymentProofDataUrl ? (
                <div className="rounded-2xl bg-white border border-stone-200 p-2.5 flex items-center gap-3">
                  <img
                    src={paymentProofDataUrl}
                    alt="Attached payment receipt"
                    className="w-16 h-16 rounded-xl object-cover border border-stone-200 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-emerald-700 truncate">
                      {proofFileName || 'Payment screenshot attached'}
                    </div>
                    <div className="flex gap-2 mt-1.5">
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="text-[11px] font-semibold text-stone-700 underline cursor-pointer"
                      >
                        Change Image
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPaymentProofDataUrl('');
                          setProofFileName('');
                        }}
                        className="text-[11px] font-semibold text-rose-600 underline cursor-pointer"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={proofUploading}
                  className="w-full min-h-[46px] px-3 py-2 rounded-2xl bg-white border border-dashed border-stone-300 hover:border-stone-500 text-xs font-semibold text-stone-700 flex items-center justify-center gap-2 cursor-pointer"
                >
                  {proofUploading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Attaching screenshot...</span>
                    </>
                  ) : (
                    <>
                      <ImagePlus className="w-4 h-4 text-emerald-600" />
                      <span>Attach Payment Screenshot Image</span>
                      <Upload className="w-3.5 h-3.5 text-stone-400" />
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Totals Breakdown */}
      <div className="rounded-2xl bg-stone-50/90 border border-stone-200/80 p-3.5 space-y-1.5 text-xs tabular-nums">
        <div className="flex justify-between text-stone-600">
          <span>Subtotal</span>
          <span>{formatPkr(subtotalPkr + offerDiscountPkr)}</span>
        </div>
        {offerDiscountPkr > 0 && (
          <div className="flex justify-between text-emerald-700 font-bold">
            <span>Offer Discount</span>
            <span>-{formatPkr(offerDiscountPkr)}</span>
          </div>
        )}
        {orderType === 'delivery' && (
          <div className="flex justify-between text-stone-600">
            <span>Delivery Fee</span>
            <span>{formatPkr(deliveryFeePkr)}</span>
          </div>
        )}
        {taxPkr > 0 && (
          <div className="flex justify-between text-stone-600">
            <span>Tax ({settings.taxPercent}%)</span>
            <span>{formatPkr(taxPkr)}</span>
          </div>
        )}
        <div className="flex justify-between text-base font-extrabold text-stone-950 pt-1.5 border-t border-stone-200">
          <span>Total</span>
          <span>{formatPkr(grandTotalPkr)}</span>
        </div>
      </div>

      {checkoutError && (
        <div className="rounded-2xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs font-medium text-rose-700">
          {checkoutError}
        </div>
      )}

      <div className="space-y-2.5">
        <button
          type="button"
          onClick={handlePlaceOrder}
          disabled={submitting || cartLines.length === 0}
          className="w-full min-h-[50px] px-5 py-3 rounded-2xl bg-gradient-to-r from-[#EA580C] to-[#DC2626] hover:from-[#DC4D07] hover:to-[#B91C1C] disabled:opacity-50 text-white font-bold text-sm flex items-center justify-center gap-2 shadow-lg shadow-orange-600/20 active:scale-[0.99] transition cursor-pointer"
        >
          {submitting ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Sending Order...</span>
            </>
          ) : (
            <>
              <ShoppingBag className="w-4 h-4" />
              <span>Place Order · {formatPkr(grandTotalPkr)}</span>
            </>
          )}
        </button>

        {!isOnline && (
          <div className="rounded-2xl bg-amber-50 border border-amber-300 px-3 py-2 text-[11px] font-bold text-amber-950 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span>UNCONFIRMED — Offline WhatsApp Draft (restaurant confirmation required)</span>
          </div>
        )}

        <button
          type="button"
          onClick={handleCheckoutWhatsAppOrder}
          disabled={submitting || cartLines.length === 0}
          className="w-full min-h-[46px] px-3.5 sm:px-5 py-2.5 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-50 text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-2 text-center leading-snug shadow-md shadow-emerald-600/15 active:scale-[0.99] transition cursor-pointer"
        >
          <MessageCircle className="w-4 h-4 shrink-0" />
          <span>
            {!isOnline
              ? 'UNCONFIRMED — Offline WhatsApp Draft (restaurant confirmation required)'
              : 'Order on WhatsApp (Auto-Filled · No Typing Needed)'}
          </span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="customer-surface min-h-screen bg-[radial-gradient(circle_at_top_left,#FFF0E5_0%,#FFFDFB_48%,#EEFBF5_100%)] text-stone-900 pb-28 lg:pb-12 overflow-x-clip transition-colors duration-200">
      {/* Premium Warm-Charcoal & Saffron-Gold Top Header */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-stone-200/70">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-5">
          {/* Zone 1: Brand Logo & Wordmark + Online/Offline Indicator */}
          <div className="min-w-0 flex-1 md:flex-initial flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setView('home')}
              className="min-w-0 flex items-center gap-2 text-left cursor-pointer"
            >
              <img
                src={logoSrc}
                alt={settings.name || 'Dera Shanwari'}
                referrerPolicy="no-referrer"
                onError={(e) => {
                  const target = e.currentTarget;
                  if (!target.dataset.fallbackUsed) {
                    target.dataset.fallbackUsed = '1';
                    target.src = './branding/customer/customer-logo-original.png';
                  }
                }}
                className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl object-cover border border-amber-500/40 bg-stone-950 shrink-0 shadow-xs"
              />
              <span className="text-[15px] sm:text-lg font-extrabold tracking-tight text-stone-950 truncate font-display">
                {settings.name || 'Dera Shanwari'}
              </span>
            </button>
            <span
              data-testid="customer-connectivity-badge"
              className={`hidden sm:inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold border shrink-0 ${
                isOnline
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  : 'bg-amber-50 border-amber-300 text-amber-800'
              }`}
              title={
                isOnline
                  ? `Online · Menu updated${catalogSyncedAt ? ` (${formatKarachiTime(catalogSyncedAt)})` : ''}`
                  : 'Offline · Using saved menu'
              }
            >
              {isOnline ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
              <span>{isOnline ? 'Online · Menu updated' : 'Offline · Using saved menu'}</span>
            </span>
          </div>

          {/* Zone 2: Desktop Navigation (Public Customer Tabs Only — No Staff Links) */}
          <nav className="hidden lg:flex items-center gap-6 text-sm font-semibold text-stone-600">
            <button
              type="button"
              onClick={() => setView('home')}
              className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition cursor-pointer ${
                view === 'home'
                  ? 'text-stone-950 border-amber-500'
                  : 'border-transparent hover:text-stone-950'
              }`}
            >
              Home
            </button>
            <button
              type="button"
              onClick={() => setView('offers')}
              className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition cursor-pointer inline-flex items-center gap-1.5 ${
                view === 'offers'
                  ? 'text-stone-950 border-amber-500'
                  : 'border-transparent hover:text-stone-950'
              }`}
            >
              <span>Offers</span>
              {activeValidOffers.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-orange-600 text-white text-[10px] font-black leading-none">
                  {activeValidOffers.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setView('favorites')}
              className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition cursor-pointer ${
                view === 'favorites'
                  ? 'text-stone-950 border-amber-500'
                  : 'border-transparent hover:text-stone-950'
              }`}
            >
              Favorites ({favorites.length})
            </button>
            <button
              type="button"
              onClick={() => setView('track')}
              className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition cursor-pointer ${
                view === 'track'
                  ? 'text-stone-950 border-amber-500'
                  : 'border-transparent hover:text-stone-950'
              }`}
            >
              Track Order
            </button>
            <button
              type="button"
              onClick={() => setView('settings')}
              className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition cursor-pointer ${
                view === 'settings'
                  ? 'text-stone-950 border-amber-500'
                  : 'border-transparent hover:text-stone-950'
              }`}
            >
              Settings
            </button>
          </nav>

          {/* Zone 3: Online Pill (mobile) + Theme Switch + Profile + Cart CTA */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <span
              className={`sm:hidden inline-flex items-center justify-center w-8 h-8 rounded-xl border ${
                isOnline
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  : 'bg-amber-50 border-amber-300 text-amber-800'
              }`}
              title={isOnline ? 'Online' : 'Offline'}
              aria-label={isOnline ? 'Online' : 'Offline'}
            >
              {isOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            </span>
            <ThemeToggleButton defaultMode="light" />
            <button
              type="button"
              onClick={() => setView('settings')}
              className={`px-2 sm:px-3 py-1.5 sm:py-2 rounded-2xl border text-[11px] sm:text-xs font-bold inline-flex items-center gap-1 sm:gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition ${
                view === 'settings'
                  ? 'bg-stone-950 border-stone-950 text-amber-400'
                  : savedAddress?.loggedIn || savedAddress?.phone
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                    : 'bg-white border-stone-200 text-stone-700 hover:border-amber-400'
              }`}
              title="Profile & Settings"
            >
              <User className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              <span className="max-w-[60px] sm:max-w-[96px] truncate">
                {savedAddress?.name ? savedAddress.name.split(/\s+/)[0] : 'Profile'}
              </span>
              {savedAddress?.liveLocationEnabled && (
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shrink-0" title="Live Location Active" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setView('cart')}
              className="px-2.5 sm:px-4 py-1.5 sm:py-2 rounded-2xl bg-gradient-to-r from-[#EA580C] to-[#DC2626] hover:from-[#DC4D07] hover:to-[#B91C1C] text-white text-[11px] sm:text-xs font-bold inline-flex items-center gap-1 sm:gap-2 whitespace-nowrap shrink-0 shadow-sm cursor-pointer tabular-nums"
            >
              <ShoppingBag className="w-3.5 h-3.5 shrink-0" />
              <span>
                Cart{totalQty > 0 ? ` (${totalQty})` : ''}
              </span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-3 sm:px-6 pt-3 sm:pt-6 space-y-4 sm:space-y-6">
        {/* Stale-Menu Offline Banner or Sync Queue Banner */}
        {(!isOnline || queuedCount > 0) && (
          <div
            role="status"
            data-testid="customer-offline-banner"
            className="rounded-2xl bg-amber-50 border border-amber-300 px-4 py-2.5 text-xs font-semibold text-amber-800 flex items-center justify-between gap-3 shadow-xs"
          >
            <span className="flex items-center gap-2">
              {isOnline ? (
                <Wifi className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <WifiOff className="w-4 h-4 text-amber-600 shrink-0" />
              )}
              <span>
                {!isOnline
                  ? `Offline · Using saved menu — browse & add items freely; orders save locally and wait for internet to confirm with restaurant.${catalogSyncedAt ? ` (Menu saved ${formatKarachiTime(catalogSyncedAt)})` : ''}`
                  : `Syncing ${queuedCount} locally saved order(s) to confirm with restaurant...`}
              </span>
            </span>
          </div>
        )}

        {/* QR Table Locked Banner (Shown when scanned from a Table QR Code — table is locked for accuracy) */}
        {qrDetectedTable && view !== 'track' && view !== 'settings' && (
          qrTableLookupState === 'invalid' ? (
            <div className="rounded-2xl sm:rounded-3xl bg-rose-50 border-2 border-rose-300 text-rose-800 px-4 py-3.5 shadow-sm flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-sm font-extrabold">Invalid Table QR Code</div>
                <p className="text-xs mt-0.5">{qrTableError}</p>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl sm:rounded-3xl bg-gradient-to-r from-stone-950 via-stone-900 to-orange-950 text-white px-4 py-3 sm:px-5 sm:py-3.5 shadow-lg flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-orange-500 text-white flex items-center justify-center shrink-0 shadow-sm">
                  <Lock className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-extrabold tracking-tight flex flex-wrap items-center gap-2">
                    <span>
                      Dine-in · {formatTableBadgeLabel(verifiedQrTable?.number || dineInTable)}
                      {verifiedQrTable?.floorName ? ` (${verifiedQrTable.floorName})` : ''}
                    </span>
                    <span className="text-[11px] font-bold text-emerald-300">
                      · {verifiedQrTable?.status === 'occupied' && verifiedQrTable?.activeOrderId
                        ? 'Active Bill Open (Add-on Mode)'
                        : 'Locked via Table QR'}
                    </span>
                  </div>
                  <p className="text-xs text-stone-300">
                    {verifiedQrTable?.status === 'occupied' && verifiedQrTable?.activeOrderId
                      ? 'New items you order will automatically append to your active table bill & send an Added Items ticket to the kitchen.'
                      : `Select your guest count (${dineInGuests} guests) and order straight to ${formatTableBadgeLabel(verifiedQrTable?.number || dineInTable)}.`}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/10 border border-white/20 text-xs font-bold">
                  <Users className="w-3.5 h-3.5 text-orange-300" />
                  <span>{dineInGuests} Guests</span>
                  <button
                    type="button"
                    onClick={() => setDineInGuests((g) => Math.max(1, g - 1))}
                    aria-label="Decrease guest count"
                    className="w-6 h-6 rounded-lg bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer"
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDineInGuests((g) => Math.min(40, g + 1))}
                    aria-label="Increase guest count"
                    className="w-6 h-6 rounded-lg bg-orange-500 hover:bg-orange-400 flex items-center justify-center cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                </div>
              </div>
            </div>
          )
        )}

        {/* DEDICATED CART & CHECKOUT TAB */}
        {view === 'cart' ? (
          <section className="max-w-3xl mx-auto">
            <div className="rounded-3xl bg-white/95 border border-stone-200/80 p-4 sm:p-6 shadow-[0_18px_42px_-20px_rgba(24,24,27,0.16)] space-y-4">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-stone-100">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setView('home')}
                    className="px-3 py-1.5 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-800 text-xs font-bold cursor-pointer"
                  >
                    ← Menu
                  </button>
                  <span className="text-xs font-semibold text-stone-500">
                    {String(orderType || 'delivery').replace(/_/g, ' ').toUpperCase()}
                  </span>
                </div>
                <div className="flex items-center gap-1 p-1 rounded-xl bg-stone-100">
                  {(
                    [
                      {id: 'delivery' as OrderType, label: 'Delivery'},
                      {id: 'takeaway' as OrderType, label: 'Takeaway'},
                      {id: 'dine_in' as OrderType, label: 'Dine-In'},
                    ]
                  ).map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => setOrderType(mode.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition ${
                        orderType === mode.id
                          ? 'bg-stone-950 text-amber-400 shadow-xs'
                          : 'text-stone-600 hover:text-stone-900'
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>
              </div>
              {renderCheckoutModule()}
            </div>
          </section>
        ) : view === 'offers' ? (
          /* LIVE DAILY OFFERS TAB */
          <section className="space-y-5">
            <div className="rounded-3xl bg-gradient-to-r from-stone-950 via-stone-900 to-amber-950 text-white p-5 sm:p-6 border border-amber-500/30 shadow-xl flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-400/20 border border-amber-400/40 text-[11px] font-bold text-amber-300 uppercase tracking-wider">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Live Daily Promotions</span>
                </div>
                <h1 className="text-2xl sm:text-3xl font-extrabold font-display tracking-tight">
                  Dera Shanwari Daily Offers
                </h1>
                <p className="text-xs sm:text-sm text-stone-300">
                  Exclusive limited-time deals updated live from our restaurant counter.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {(!isOnline || offersMeta.stale) && (
                  <span className="px-3 py-1.5 rounded-xl bg-amber-500/20 border border-amber-400/40 text-amber-200 text-xs font-bold inline-flex items-center gap-1.5">
                    <WifiOff className="w-3.5 h-3.5" />
                    <span>Cached (Offline)</span>
                  </span>
                )}
                <span className="px-3.5 py-1.5 rounded-xl bg-amber-500 text-stone-950 text-xs font-black">
                  {activeValidOffers.length} Active Deal{activeValidOffers.length === 1 ? '' : 's'}
                </span>
              </div>
            </div>

            {activeValidOffers.length === 0 ? (
              <div className="rounded-3xl bg-white/95 border border-stone-200 p-10 text-center space-y-3">
                <Tag className="w-10 h-10 text-amber-500/70 mx-auto" />
                <div className="text-base font-extrabold text-stone-900">
                  No active Daily Offers right now
                </div>
                <p className="text-xs text-stone-500 max-w-md mx-auto">
                  Check back soon for fresh Shanwari Karahi combos, BBQ platters, and family deals — or explore our full menu now.
                </p>
                <button
                  type="button"
                  onClick={() => setView('home')}
                  className="px-5 py-2.5 rounded-2xl bg-stone-950 text-amber-400 text-xs font-extrabold cursor-pointer"
                >
                  Browse Full Menu
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 sm:gap-5">
                {activeValidOffers.map((offer) => {
                  const offerCartKey = `offer::${offer.id}`;
                  const qtyInCart = cart[offerCartKey] || 0;
                  const imgSrc = safeExternalUrl(offer.imageUrl || '') || './branding/customer/customer-logo-original.png';
                  const expiryText = (() => {
                    try {
                      return new Date(offer.expiresAt).toLocaleString('en-PK', {
                        month: 'short',
                        day: 'numeric',
                        hour: 'numeric',
                        minute: '2-digit',
                      });
                    } catch {
                      return offer.expiresAt;
                    }
                  })();
                  return (
                    <article
                      key={offer.id}
                      className="rounded-3xl bg-white/95 border border-stone-200/80 overflow-hidden shadow-[0_14px_34px_-16px_rgba(24,24,27,0.16)] flex flex-col justify-between"
                    >
                      <div>
                        <div className="relative aspect-[16/9] bg-gradient-to-br from-stone-900 to-amber-950 overflow-hidden">
                          <img
                            src={imgSrc}
                            alt={offer.title}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                            onError={(e) => {
                              const t = e.currentTarget;
                              if (!t.dataset.fb) {
                                t.dataset.fb = '1';
                                t.src = './branding/customer/customer-logo-original.png';
                              }
                            }}
                          />
                          <div className="absolute top-3 start-3 px-2.5 py-1 rounded-full bg-gradient-to-r from-amber-500 to-orange-600 text-stone-950 text-xs font-black shadow-md">
                            {offer.discountPercent}% OFF
                          </div>
                          {offer.categoryLabel && (
                            <div className="absolute top-3 end-3 px-2.5 py-1 rounded-full bg-stone-950/80 backdrop-blur-xs text-amber-300 text-[10px] font-bold">
                              {offer.categoryLabel}
                            </div>
                          )}
                        </div>

                        <div className="p-4 sm:p-5 space-y-2.5">
                          <h2 className="text-lg font-extrabold text-stone-950 font-display leading-snug">
                            {offer.title}
                          </h2>
                          <p className="text-xs text-stone-600 leading-relaxed">
                            {offer.description}
                          </p>
                          <div className="flex items-baseline gap-2.5 pt-1 tabular-nums">
                            <span className="text-xl font-black text-orange-600">
                              {formatPkr(offer.discountedPricePkr)}
                            </span>
                            <span className="text-xs font-semibold text-stone-400 line-through">
                              {formatPkr(offer.regularPricePkr)}
                            </span>
                            <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
                              Save {formatPkr(offer.regularPricePkr - offer.discountedPricePkr)}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-stone-500">
                            <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                            <span>Valid until {expiryText}</span>
                          </div>
                          {offer.terms && (
                            <div className="rounded-xl bg-stone-50 border border-stone-200/70 px-3 py-2 text-[11px] text-stone-500 leading-relaxed">
                              <span className="font-bold text-stone-700">T&amp;C: </span>
                              {offer.terms}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="px-4 sm:px-5 pb-4 sm:pb-5 pt-1">
                        {qtyInCart > 0 ? (
                          <div className="flex items-center justify-between gap-2">
                            <div className="inline-flex items-center gap-2 rounded-2xl bg-stone-100 p-1">
                              <button
                                type="button"
                                onClick={() => adjustCart(offerCartKey, -1)}
                                className="w-9 h-9 rounded-xl bg-white text-stone-800 flex items-center justify-center shadow-xs cursor-pointer"
                                aria-label={`Decrease ${offer.title}`}
                              >
                                <Minus className="w-4 h-4" />
                              </button>
                              <span className="w-6 text-center text-sm font-extrabold text-stone-950 tabular-nums">
                                {qtyInCart}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleAddOfferToCart(offer, 1)}
                                className="w-9 h-9 rounded-xl bg-stone-950 text-amber-400 flex items-center justify-center cursor-pointer"
                                aria-label={`Increase ${offer.title}`}
                              >
                                <Plus className="w-4 h-4" />
                              </button>
                            </div>
                            <button
                              type="button"
                              onClick={() => setView('cart')}
                              className="flex-1 min-h-[42px] px-4 rounded-2xl bg-stone-950 hover:bg-stone-800 text-amber-400 text-xs font-extrabold cursor-pointer"
                            >
                              Go to Cart →
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleAddOfferToCart(offer, 1)}
                            className="w-full min-h-[46px] px-4 rounded-2xl bg-gradient-to-r from-[#EA580C] to-[#DC2626] hover:from-[#DC4D07] hover:to-[#B91C1C] text-white text-xs sm:text-sm font-extrabold shadow-md shadow-orange-600/20 flex items-center justify-center gap-2 cursor-pointer transition active:scale-[0.99]"
                          >
                            <ShoppingBag className="w-4 h-4" />
                            <span>Add Offer to Cart · {formatPkr(offer.discountedPricePkr)}</span>
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        ) : view === 'settings' ? (
          /* SETTINGS TAB */
          <CustomerSettingsPanel
            settings={settings}
            savedAddress={savedAddress}
            orderHistory={orderHistory}
            isOnline={isOnline}
            preferredPayment={paymentMethod}
            onChangePreferredPayment={(m) => setPaymentMethod(m)}
            onSyncAddressToCheckout={(addr) => {
              writeSavedCustomerAddress(addr);
              setSavedAddress(addr);
              setAddrForm(addr);
              setIsEditingAddress(false);
              void syncCustomerProfileToFirestore(addr, {loggedIn: Boolean(addr.name && addr.phone)});
            }}
            onOpenOrderTracking={(orderId) => {
              if (orderId) setActiveTrackOrderId(orderId);
              setView('track');
            }}
            onReorder={handleReorder}
            onClearLocalProfile={handleDeleteCustomerProfile}
            onOpenPortal={onOpenPortal}
            onOpenAdminPortal={onOpenAdminPortal}
            onShowToast={showToast}
          />
        ) : view === 'track' ? (
          /* TRACK ORDER & RECENT ORDERS VIEW */
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start">
            <div className="lg:col-span-7 rounded-2xl sm:rounded-3xl bg-white/95 border border-stone-200/80 p-4 sm:p-6 shadow-[0_14px_34px_-16px_rgba(24,24,27,0.12)] space-y-5 sm:space-y-6">
              {!isOnline && (
                <div className="rounded-2xl bg-amber-50 border border-amber-300 px-3.5 py-2.5 text-xs font-bold text-amber-950 flex items-center gap-2">
                  <WifiOff className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>Offline — showing last known status</span>
                </div>
              )}
              {activeOrderSummary ? (
                <>
                  <div className="flex flex-wrap items-start justify-between gap-3 sm:gap-4 border-b border-stone-100 pb-4">
                    <div className="min-w-0">
                      <div className="text-xs text-stone-500 flex flex-wrap items-center gap-1.5 sm:gap-2">
                        <span>Live Order Status</span>
                        <span aria-hidden="true">·</span>
                        <span className="capitalize">
                          {String(activeOrderSummary.orderType || 'delivery').replace(/_/g, ' ')}
                          {activeOrderSummary.tableLabel ? ` (${activeOrderSummary.tableLabel})` : ''}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{formatKarachiTime(activeOrderSummary.createdAt)}</span>
                      </div>
                      <h1 className="text-xl sm:text-2xl font-extrabold text-stone-950 font-mono mt-1">
                        #{activeOrderSummary.orderNumber}
                      </h1>
                      {activeOrderSummary.deliveryAddress && (
                        <div className="mt-1.5 text-xs text-stone-600 flex items-start gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-orange-600 shrink-0 mt-0.5" />
                          <span>{activeOrderSummary.deliveryAddress}</span>
                        </div>
                      )}
                    </div>
                    <div className="text-right">
                      <div className="text-lg sm:text-xl font-black text-stone-950 tabular-nums">
                        {formatPkr(liveTracking?.totalPkr ?? activeOrderSummary.totalPkr)}
                      </div>
                      <div className="text-xs text-stone-500">
                        {liveTracking?.paymentMethod || activeOrderSummary.paymentMethod}
                        {activeOrderSummary.transactionId ? ` · TID ${activeOrderSummary.transactionId}` : ''}
                      </div>
                    </div>
                  </div>

                  {/* Large Payment Status & Manual Verification Panel on Track View */}
                  {(() => {
                    const pStatus = liveTracking?.paymentStatus || 'unpaid';
                    const pVer = liveTracking?.paymentVerificationStatus;
                    const pMethod = liveTracking?.paymentMethod || activeOrderSummary.paymentMethod;
                    const isDigital = pMethod === 'EasyPaisa' || pMethod === 'JazzCash';
                    const badgeLabel =
                      pStatus === 'paid' || pVer === 'verified'
                        ? 'Verified / Paid'
                        : pVer === 'rejected'
                          ? 'Rejected — Resubmit Proof'
                          : isDigital && (pVer === 'pending_verification' || pStatus === 'partial')
                            ? 'Payment Proof Submitted · Awaiting Admin Verification'
                            : pMethod === 'Cash on Delivery'
                              ? 'Cash on Delivery (Pay Rider)'
                              : 'Unpaid (Pay at Counter)';
                    const badgeCls =
                      pStatus === 'paid' || pVer === 'verified'
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                        : pVer === 'rejected'
                          ? 'bg-rose-50 border-rose-300 text-rose-800'
                          : isDigital
                            ? 'bg-amber-50 border-amber-300 text-amber-900'
                            : 'bg-stone-50 border-stone-200 text-stone-800';
                    return (
                      <div className={`rounded-2xl border-2 p-4 space-y-3 ${badgeCls}`}>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 font-extrabold text-sm">
                            <Wallet className="w-4 h-4 shrink-0" />
                            <span>Payment Status</span>
                          </div>
                          <span className="px-3 py-1 rounded-xl bg-white/80 border border-current/20 text-xs font-extrabold">
                            {badgeLabel}
                          </span>
                        </div>
                        {pVer === 'rejected' && (
                          <div className="space-y-2.5 pt-2 border-t border-rose-200">
                            <div className="text-xs font-bold">
                              Rejection Reason: {liveTracking?.paymentRejectedReason || 'Payment proof could not be verified. Please resubmit.'}
                            </div>
                            <div className="flex flex-col sm:flex-row gap-2">
                              <input
                                type="text"
                                value={resubmitTid}
                                onChange={(e) => setResubmitTid(e.target.value)}
                                placeholder="Enter correct Transaction ID (TID)"
                                className="flex-1 min-h-[40px] px-3 rounded-xl bg-white border border-rose-300 text-xs font-mono text-stone-900"
                              />
                              <label className="px-3 min-h-[40px] rounded-xl bg-white border border-rose-300 text-xs font-bold text-stone-800 inline-flex items-center justify-center gap-1.5 cursor-pointer">
                                <Upload className="w-3.5 h-3.5" />
                                <span>{resubmitProofUrl ? 'Screenshot Ready' : 'Upload Proof'}</span>
                                <input
                                  type="file"
                                  accept="image/*"
                                  className="hidden"
                                  onChange={async (e) => {
                                    const f = e.target.files?.[0];
                                    if (!f) return;
                                    try {
                                      const dataUrl = await compressPaymentProofImage(f);
                                      setResubmitProofUrl(dataUrl);
                                    } catch {
                                      showToast('Could not read screenshot image.');
                                    }
                                    e.target.value = '';
                                  }}
                                />
                              </label>
                              <button
                                type="button"
                                disabled={resubmittingProof}
                                onClick={() => void handleResubmitPaymentProof(activeOrderSummary.id)}
                                className="px-4 min-h-[40px] rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-extrabold cursor-pointer disabled:opacity-60"
                              >
                                {resubmittingProof ? 'Sending...' : 'Resubmit Proof'}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Step Progress Bar */}
                  {trackedStatus === 'cancelled' ? (
                    <div className="rounded-2xl bg-rose-50 border border-rose-200 p-4 text-sm font-semibold text-rose-700">
                      This order was cancelled. Please contact {settings.phone || settings.officialWhatsApp || 'the restaurant'} for assistance.
                    </div>
                  ) : (
                    <div className="grid grid-cols-5 gap-1 sm:gap-2">
                      {STATUS_STEPS.map((st, idx) => {
                        const done = idx <= trackedStepIdx;
                        return (
                          <div key={st.key} className="space-y-1.5 sm:space-y-2 text-center min-w-0">
                            <div
                              className={`h-2 sm:h-2.5 rounded-full transition-colors ${
                                done
                                  ? 'bg-gradient-to-r from-emerald-500 to-teal-500'
                                  : 'bg-stone-200'
                              }`}
                            />
                            <div
                              className={`text-[10px] sm:text-[11px] font-bold leading-tight truncate ${
                                done ? 'text-stone-900' : 'text-stone-400'
                              }`}
                            >
                              {st.label}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {isSupabaseActive() && (() => {
                    const cancelCheck = canCustomerCancelOrder(trackedStatus, activeOrderSummary.createdAt);
                    if (!cancelCheck.allowed) return null;
                    const mins = Math.floor(cancelCheck.remainingSeconds / 60);
                    const secs = String(cancelCheck.remainingSeconds % 60).padStart(2, '0');
                    return (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-stone-200 bg-stone-50 px-4 py-3">
                        <span className="text-xs font-semibold text-stone-600">
                          Need to cancel? Self-cancel available for {mins}:{secs}
                        </span>
                        <button
                          type="button"
                          disabled={cancellingOrder}
                          onClick={() => void handleCustomerCancelOrder(activeOrderSummary.id)}
                          className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                        >
                          {cancellingOrder ? 'Cancelling...' : 'Cancel Order'}
                        </button>
                      </div>
                    );
                  })()}

                  {/* Assigned Rider Call + WhatsApp Card & Live Rider Tracking Map */}
                  {liveTracking?.riderName && (
                    <div className="space-y-3">
                      <div className="rounded-2xl bg-gradient-to-r from-emerald-50 to-teal-50 border border-emerald-200 p-4 flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0">
                            <Truck className="w-5 h-5" />
                          </div>
                          <div>
                            <div className="text-xs text-emerald-800 font-semibold">Assigned Delivery Rider</div>
                            <div className="text-sm font-bold text-stone-950">{liveTracking.riderName}</div>
                            {liveTracking.riderPhone && (
                              <div className="text-[11px] font-mono text-stone-600">{liveTracking.riderPhone}</div>
                            )}
                          </div>
                        </div>
                        {liveTracking.riderPhone && (
                          <div className="flex flex-wrap items-center gap-2">
                            <a
                              href={`tel:${normalizePkPhone(liveTracking.riderPhone)}`}
                              className="px-3.5 py-2 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5"
                            >
                              <Phone className="w-3.5 h-3.5" />
                              <span>Call Rider</span>
                            </a>
                            <a
                              href={`https://wa.me/${toWhatsAppNumber(liveTracking.riderPhone)}?text=${encodeURIComponent(
                                `Assalam-o-Alaikum ${liveTracking.riderName}, I am tracking my Dera Shanwari order #${activeOrderSummary.orderNumber}.`,
                              )}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-3.5 py-2 rounded-full bg-green-600 hover:bg-green-500 text-white text-xs font-bold inline-flex items-center gap-1.5"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                              <span>WhatsApp</span>
                            </a>
                          </div>
                        )}
                      </div>

                      {activeOrderSummary.orderType === 'delivery' && (() => {
                        const isFinished =
                          trackedStatus === 'delivered' ||
                          trackedStatus === 'completed' ||
                          trackedStatus === 'cancelled';
                        const canSeeRiderLoc = canViewRiderLocationForOrder({
                          viewerRole: 'customer',
                          orderId: activeOrderSummary.id,
                          orderStatus: trackedStatus,
                          trackingOrderId: liveTracking.id,
                        });
                        const riderHasCoords = isValidLatLng(liveTracking.riderLat, liveTracking.riderLng);
                        const riderFresh = getLocationFreshness(liveTracking.riderLocationUpdatedAt);
                        return (
                          <div className="space-y-2.5">
                            {isFinished ? (
                              <div className="rounded-2xl bg-stone-100 border border-stone-200 px-3.5 py-2.5 text-xs text-stone-700 font-medium">
                                Order completed — rider live location sharing has stopped.
                              </div>
                            ) : canSeeRiderLoc && riderHasCoords ? (
                              <LocationShareControls
                                lat={liveTracking.riderLat}
                                lng={liveTracking.riderLng}
                                timestamp={liveTracking.riderLocationUpdatedAt}
                                label={
                                  liveTracking.riderName
                                    ? `${liveTracking.riderName}'s Shared Delivery Location`
                                    : 'Rider Shared Delivery Location'
                                }
                                orderNumber={activeOrderSummary.orderNumber}
                                whatsappPhone={liveTracking.riderPhone}
                                trackingStatus={
                                  riderFresh.status === 'live' ? 'live_tracking' : 'single_snapshot'
                                }
                                onFeedback={(msg) => showToast(msg)}
                                testIdPrefix="track-rider-location"
                              />
                            ) : null}

                            {!isFinished && (
                              <LiveDeliveryMap
                                theme="light"
                                riderLat={canSeeRiderLoc ? liveTracking.riderLat : undefined}
                                riderLng={canSeeRiderLoc ? liveTracking.riderLng : undefined}
                                riderName={liveTracking.riderName}
                                riderLocationUpdatedAt={liveTracking.riderLocationUpdatedAt}
                                deliveryLat={liveTracking.deliveryLat ?? savedAddress?.lat}
                                deliveryLng={liveTracking.deliveryLng ?? savedAddress?.lng}
                                deliveryLabel={activeOrderSummary.deliveryAddress || 'Your Delivery Location'}
                                showNavigateButton={true}
                              />
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  )}

                  {activeOrderSummary.orderType === 'delivery' &&
                    isValidLatLng(
                      liveTracking?.deliveryLat ?? savedAddress?.lat,
                      liveTracking?.deliveryLng ?? savedAddress?.lng,
                    ) && (
                      <LocationShareControls
                        lat={liveTracking?.deliveryLat ?? savedAddress?.lat}
                        lng={liveTracking?.deliveryLng ?? savedAddress?.lng}
                        label="Order Delivery Pin"
                        orderNumber={activeOrderSummary.orderNumber}
                        onFeedback={(msg) => showToast(msg)}
                        testIdPrefix="track-customer-location"
                      />
                    )}

                  {/* Items Ordered */}
                  <div className="rounded-2xl bg-stone-50 p-4 space-y-2 text-sm">
                    {activeOrderSummary.items.map((li) => (
                      <div key={li.lineId} className="flex items-start justify-between gap-3 text-stone-800">
                        <span className="min-w-0">
                          {li.quantity}× {li.name}
                        </span>
                        <span className="font-semibold tabular-nums shrink-0">{formatPkr(li.lineTotalPkr)}</span>
                      </div>
                    ))}
                  </div>

                  {/* Delivered Order Review System (Item + Rider + WhatsApp Review) */}
                  {(trackedStatus === 'delivered' || trackedStatus === 'completed') && (
                    <div className="rounded-3xl bg-gradient-to-br from-amber-50 via-orange-50/70 to-emerald-50/70 border border-amber-200 p-5 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-extrabold uppercase tracking-wider text-orange-700">
                            Order Delivered · Share Your Feedback
                          </div>
                          <h3 className="text-base font-extrabold text-stone-950 font-display">
                            Rate Food Items &amp; Delivery Rider
                          </h3>
                        </div>
                        {activeOrderReview && editingReviewOrderId !== activeOrderSummary.id && (
                          <button
                            type="button"
                            onClick={() => handleOpenReviewEditor(activeOrderSummary, activeOrderReview)}
                            className="px-3 py-1.5 rounded-full bg-white border border-stone-200 text-xs font-bold text-stone-800 cursor-pointer"
                          >
                            Edit Review
                          </button>
                        )}
                      </div>

                      {activeOrderReview && editingReviewOrderId !== activeOrderSummary.id ? (
                        <div className="rounded-2xl bg-white/95 border border-emerald-200 p-4 space-y-2.5 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-bold text-stone-900">
                              Food Rating: {'★'.repeat(activeOrderReview.itemRating)} ({activeOrderReview.itemRating}/5)
                            </span>
                            {activeOrderReview.riderRating && (
                              <span className="font-bold text-emerald-700">
                                Rider{activeOrderReview.riderName ? ` (${activeOrderReview.riderName})` : ''}:{' '}
                                {'★'.repeat(activeOrderReview.riderRating)} ({activeOrderReview.riderRating}/5)
                              </span>
                            )}
                          </div>
                          {activeOrderReview.itemComment && (
                            <p className="text-stone-700">“{activeOrderReview.itemComment}”</p>
                          )}
                          {activeOrderReview.riderTags && activeOrderReview.riderTags.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {activeOrderReview.riderTags.map((tag) => (
                                <span
                                  key={tag}
                                  className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-semibold"
                                >
                                  {tag}
                                </span>
                              ))}
                            </div>
                          )}
                          {activeOrderReview.riderComment && (
                            <p className="text-stone-600">Rider note: {activeOrderReview.riderComment}</p>
                          )}
                          <div className="pt-1 flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                handleOpenReviewEditor(activeOrderSummary, activeOrderReview);
                                void handleSubmitOrderReview(activeOrderSummary, true);
                              }}
                              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                              <span>Also Send Review on WhatsApp</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-4">
                          {/* 1. Food Items Rating */}
                          <div className="rounded-2xl bg-white/95 border border-stone-200/80 p-3.5 space-y-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-stone-900">1. Food &amp; Items Quality</span>
                              <div className="flex items-center gap-1">
                                {[1, 2, 3, 4, 5].map((star) => (
                                  <button
                                    key={star}
                                    type="button"
                                    onClick={() => setReviewItemRating(star)}
                                    aria-label={`Rate food ${star} stars`}
                                    className="p-1 cursor-pointer"
                                  >
                                    <Star
                                      className={`w-5 h-5 ${
                                        star <= reviewItemRating
                                          ? 'fill-amber-400 text-amber-500'
                                          : 'text-stone-300'
                                      }`}
                                    />
                                  </button>
                                ))}
                              </div>
                            </div>
                            <textarea
                              rows={2}
                              value={reviewItemComment}
                              onChange={(e) => setReviewItemComment(e.target.value)}
                              placeholder="How was the taste, freshness, and packaging?"
                              className="w-full px-3 py-2 rounded-xl bg-stone-50 border border-stone-200 text-xs text-stone-900 placeholder:text-stone-400 focus:outline-none focus:border-orange-400"
                            />
                          </div>

                          {/* 2. Delivery Rider Rating */}
                          <div className="rounded-2xl bg-white/95 border border-stone-200/80 p-3.5 space-y-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <span className="text-xs font-bold text-stone-900 block">
                                  2. Rider Rating
                                  {(liveTracking?.riderName || activeOrderSummary.riderName)
                                    ? ` (${liveTracking?.riderName || activeOrderSummary.riderName})`
                                    : ''}
                                </span>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                {[1, 2, 3, 4, 5].map((star) => (
                                  <button
                                    key={star}
                                    type="button"
                                    onClick={() => setReviewRiderRating(star)}
                                    aria-label={`Rate rider ${star} stars`}
                                    className="p-1 cursor-pointer"
                                  >
                                    <Star
                                      className={`w-5 h-5 ${
                                        star <= reviewRiderRating
                                          ? 'fill-emerald-500 text-emerald-600'
                                          : 'text-stone-300'
                                      }`}
                                    />
                                  </button>
                                ))}
                              </div>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {['Fast Delivery', 'Polite Rider', 'Hot Food', 'Careful Handling'].map((tag) => {
                                const selected = reviewRiderTags.includes(tag);
                                return (
                                  <button
                                    key={tag}
                                    type="button"
                                    onClick={() =>
                                      setReviewRiderTags((prev) =>
                                        selected ? prev.filter((x) => x !== tag) : [...prev, tag],
                                      )
                                    }
                                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer transition ${
                                      selected
                                        ? 'bg-emerald-600 text-white border-emerald-600'
                                        : 'bg-stone-50 text-stone-700 border-stone-200'
                                    }`}
                                  >
                                    {tag}
                                  </button>
                                );
                              })}
                            </div>
                            <input
                              type="text"
                              value={reviewRiderComment}
                              onChange={(e) => setReviewRiderComment(e.target.value)}
                              placeholder="Optional feedback about your rider..."
                              className="w-full px-3 py-2 rounded-xl bg-stone-50 border border-stone-200 text-xs text-stone-900 placeholder:text-stone-400 focus:outline-none focus:border-emerald-500"
                            />
                          </div>

                          {/* 3. Submit Directly OR Send Review on WhatsApp */}
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <button
                              type="button"
                              disabled={submittingReview}
                              onClick={() => void handleSubmitOrderReview(activeOrderSummary, false)}
                              className="min-h-[44px] px-4 rounded-2xl bg-stone-950 hover:bg-stone-800 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                            >
                              <Star className="w-4 h-4 fill-amber-400 text-amber-400" />
                              <span>{submittingReview ? 'Saving...' : 'Submit Food & Rider Review'}</span>
                            </button>
                            <button
                              type="button"
                              disabled={submittingReview}
                              onClick={() => void handleSubmitOrderReview(activeOrderSummary, true)}
                              className="min-h-[44px] px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                            >
                              <MessageCircle className="w-4 h-4" />
                              <span>Send Review on WhatsApp</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2.5">
                    <button
                      type="button"
                      onClick={() => openWhatsAppWithOrder(activeOrderSummary)}
                      className="px-4 py-2.5 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
                    >
                      <MessageCircle className="w-4 h-4" />
                      <span>Send Order on WhatsApp</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleReorder(activeOrderSummary)}
                      className="px-4 py-2.5 rounded-2xl bg-stone-900 hover:bg-stone-800 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
                    >
                      <RotateCcw className="w-4 h-4" />
                      <span>Order Again</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setView('home')}
                      className="px-4 py-2.5 rounded-2xl bg-white border border-stone-200 text-stone-800 text-xs font-bold cursor-pointer"
                    >
                      Back to Menu
                    </button>
                  </div>
                </>
              ) : (
                <div className="py-12 text-center space-y-3">
                  <Clock className="w-10 h-10 text-stone-300 mx-auto" />
                  <div className="text-base font-bold text-stone-900">No recent orders yet</div>
                  <p className="text-xs text-stone-500">Place your first order from the menu to track it live here.</p>
                  <button
                    type="button"
                    onClick={() => setView('home')}
                    className="px-5 py-2.5 rounded-full bg-stone-900 text-white text-xs font-bold cursor-pointer"
                  >
                    Explore Menu
                  </button>
                </div>
              )}
            </div>

            {/* Past Local Orders History */}
            <div className="lg:col-span-5 rounded-2xl sm:rounded-3xl bg-white/95 border border-stone-200/80 p-4 sm:p-6 space-y-4">
              <h2 className="text-base font-bold text-stone-950 font-display">Recent Orders on This Device</h2>
              {orderHistory.length === 0 ? (
                <p className="text-xs text-stone-500">Your placed orders will appear here for 1-tap reorder.</p>
              ) : (
                <div className="space-y-2.5">
                  {orderHistory.map((ord) => {
                    const ordReview =
                      mySubmittedReviews[ord.id] || publicReviews.find((r) => r.orderId === ord.id);
                    const canReview = ord.status === 'delivered' || ord.status === 'completed';
                    return (
                      <div
                        key={ord.id}
                        className={`rounded-2xl border p-3.5 transition ${
                          activeOrderSummary?.id === ord.id
                            ? 'bg-orange-50/70 border-orange-300'
                            : 'bg-stone-50/70 border-stone-200/80'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => setActiveTrackOrderId(ord.id)}
                            className="text-left min-w-0 cursor-pointer"
                          >
                            <div className="text-sm font-bold font-mono text-stone-900">#{ord.orderNumber}</div>
                            <div className="text-[11px] text-stone-500 truncate">
                              {ord.items.length} dish(es) · {ord.status}
                            </div>
                          </button>
                          <div className="flex items-center gap-1.5 flex-wrap justify-end">
                            <span className="text-xs font-bold text-stone-900 tabular-nums">
                              {formatPkr(ord.totalPkr)}
                            </span>
                            {canReview && (
                              <button
                                type="button"
                                onClick={() => handleOpenReviewEditor(ord, ordReview)}
                                className={`px-2.5 py-1.5 rounded-full text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer ${
                                  ordReview
                                    ? 'bg-emerald-50 border border-emerald-200 text-emerald-700'
                                    : 'bg-amber-400 text-stone-950'
                                }`}
                              >
                                <Star className="w-3 h-3 fill-current" />
                                <span>{ordReview ? `${ordReview.itemRating}/5` : 'Review'}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleReorder(ord)}
                              className="px-3 py-1.5 rounded-full bg-white border border-stone-200 hover:border-orange-400 text-[11px] font-bold text-stone-800 cursor-pointer"
                            >
                              Reorder
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        ) : (
          <>
            {/* Quick Action Bar on Home: Track Active Order Pill + Favorites + Scan Receipt */}
            {view === 'home' && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                {activeOrderForPill ? (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTrackOrderId(activeOrderForPill.id);
                      setView('track');
                    }}
                    className="flex-1 sm:flex-initial min-h-[42px] px-4 py-2 rounded-2xl bg-gradient-to-r from-stone-950 to-amber-950 border border-amber-500/40 text-white text-xs font-bold inline-flex items-center justify-between sm:justify-start gap-2.5 shadow-md cursor-pointer transition hover:brightness-110"
                  >
                    <span className="inline-flex items-center gap-2 min-w-0">
                      <span className="w-2.5 h-2.5 rounded-full bg-amber-400 animate-pulse shrink-0" />
                      <span className="truncate">
                        Track Active Order #{activeOrderForPill.orderNumber} · {activeOrderForPill.status.toUpperCase()}
                      </span>
                    </span>
                    <ChevronRight className="w-4 h-4 text-amber-400 shrink-0" />
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setView('track')}
                      className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white border border-stone-200 text-stone-700 hover:border-amber-400 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Clock className="w-3.5 h-3.5 text-amber-600" />
                      <span>Order History</span>
                    </button>
                  </div>
                )}

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setView('favorites')}
                    className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white border border-stone-200 text-stone-700 hover:border-rose-300 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Heart className="w-3.5 h-3.5 text-rose-500" />
                    <span>Favorites ({favorites.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setScanReceiptModalOpen(true)}
                    className="min-h-[36px] px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Scan Receipt</span>
                  </button>
                </div>
              </div>
            )}

            {/* Live Daily Promotions Carousel / Banner (on Home) */}
            {view === 'home' && activeValidOffers.length > 0 && (
              <section className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-amber-600" />
                    <h2 className="text-sm sm:text-base font-extrabold text-stone-950 font-display">
                      Today&apos;s Live Offers
                    </h2>
                    {(!isOnline || offersMeta.stale) && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-bold">
                        Cached
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setView('offers')}
                    className="text-xs font-bold text-orange-600 hover:text-orange-700 inline-flex items-center gap-0.5 cursor-pointer"
                  >
                    <span>View All ({activeValidOffers.length})</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
                  {activeValidOffers.map((offer) => (
                    <div
                      key={offer.id}
                      onClick={() => setView('offers')}
                      className="min-w-[270px] sm:min-w-[320px] max-w-[340px] rounded-2xl bg-gradient-to-r from-stone-950 via-stone-900 to-amber-950 border border-amber-500/35 p-3.5 text-white flex items-center gap-3 shadow-md shrink-0 cursor-pointer hover:border-amber-400 transition"
                    >
                      <div className="w-16 h-16 rounded-xl bg-stone-800 overflow-hidden shrink-0 relative border border-amber-400/30">
                        <img
                          src={safeExternalUrl(offer.imageUrl || '') || './branding/customer/customer-logo-original.png'}
                          alt={offer.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                        <span className="absolute bottom-0 inset-x-0 bg-amber-500 text-stone-950 text-[9px] font-black text-center py-0.5">
                          {offer.discountPercent}% OFF
                        </span>
                      </div>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="text-xs font-extrabold text-white truncate">{offer.title}</div>
                        <div className="flex items-baseline gap-1.5 tabular-nums">
                          <span className="text-sm font-black text-amber-400">
                            {formatPkr(offer.discountedPricePkr)}
                          </span>
                          <span className="text-[11px] text-stone-400 line-through">
                            {formatPkr(offer.regularPricePkr)}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 pt-0.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleAddOfferToCart(offer, 1);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-stone-950 text-[10px] font-black cursor-pointer"
                          >
                            + Add Offer
                          </button>
                          <span className="text-[10px] text-stone-300 truncate">Details →</span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Soft Gradient Hero Split (Shown on Menu Home) */}
            {view === 'home' && (
              <section className="rounded-3xl sm:rounded-[2rem] bg-gradient-to-br from-[#FFE7D6] via-[#FFF6EE] to-[#E6F8EF] border border-orange-200/50 p-4 sm:p-8 shadow-[0_20px_48px_-24px_rgba(234,88,12,0.18)]">
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-stretch">
                  <div className="lg:col-span-7 flex flex-col justify-between gap-4 sm:gap-5">
                    <div className="space-y-2.5 sm:space-y-3">
                      <div className="flex items-center gap-3">
                        <img
                          src={logoSrc}
                          alt={settings.name || 'Dera Shanwari'}
                          referrerPolicy="no-referrer"
                          onError={(e) => {
                            const target = e.currentTarget;
                            if (!target.dataset.fallbackUsed) {
                              target.dataset.fallbackUsed = '1';
                              target.src = './branding/customer/customer-logo-original.png';
                            }
                          }}
                          className="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl object-cover border border-white shadow-sm bg-stone-950 shrink-0"
                        />
                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] sm:text-xs text-stone-600 font-medium min-w-0">
                          <span>{settings.urduName || 'دیره شنوار'}</span>
                          <span aria-hidden="true">·</span>
                          <span>{settings.openingHours || 'Open Daily 12 PM – 2 AM'}</span>
                          <span aria-hidden="true">·</span>
                          <span>{categories.length} Categories</span>
                        </div>
                      </div>

                      <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-stone-950 font-display text-balance leading-tight">
                        Authentic Shanwari Karahi &amp; BBQ, ordered in seconds.
                      </h1>
                      <p className="text-xs sm:text-base text-stone-600 max-w-2xl leading-relaxed">
                        Pin your exact location once with GPS, pay with Cash on Delivery, EasyPaisa, or JazzCash, and send your order directly to our kitchen.
                      </p>
                    </div>

                    {/* Interactive Mode Switcher & Search */}
                    <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2.5 sm:gap-3">
                      <div className="grid grid-cols-3 sm:inline-flex p-1 rounded-2xl bg-white/90 border border-stone-200/80 shadow-xs w-full sm:w-auto">
                        {(
                          [
                            {id: 'delivery' as OrderType, label: 'Delivery'},
                            {id: 'takeaway' as OrderType, label: 'Takeaway'},
                            {id: 'dine_in' as OrderType, label: 'Dine-In'},
                          ]
                        ).map((mode) => (
                          <button
                            key={mode.id}
                            type="button"
                            onClick={() => setOrderType(mode.id)}
                            className={`min-h-[38px] px-2.5 sm:px-4 rounded-xl text-xs font-bold transition cursor-pointer whitespace-nowrap ${
                              orderType === mode.id
                                ? 'bg-stone-950 text-white shadow-xs'
                                : 'text-stone-600 hover:text-stone-950'
                            }`}
                          >
                            {mode.label}
                          </button>
                        ))}
                      </div>

                      <div className="relative w-full sm:flex-1 sm:min-w-[210px]">
                        <Search className="w-4 h-4 text-stone-400 absolute start-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder="Search Mutton Karahi, Tikka, Naan..."
                          className="w-full min-h-[44px] sm:min-h-[46px] ps-10 pe-4 rounded-2xl bg-white/95 border border-stone-200/90 text-sm text-stone-900 placeholder:text-stone-400 focus:outline-none focus:border-orange-400"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Hero Official Restaurant Brand Emblem & House Specialty Showcase */}
                  <div className="lg:col-span-5">
                    <div className="h-full min-h-[220px] rounded-3xl overflow-hidden bg-gradient-to-br from-stone-900 via-stone-950 to-orange-950 border border-orange-500/30 shadow-xl relative flex flex-col justify-between p-5 text-white">
                      {/* Decorative Background Accent */}
                      <div className="absolute -top-12 -right-12 w-40 h-40 bg-orange-500/20 rounded-full blur-2xl pointer-events-none" />
                      <div className="absolute -bottom-8 -left-8 w-36 h-36 bg-amber-500/15 rounded-full blur-xl pointer-events-none" />

                      {/* Official Restaurant Brand Header */}
                      <div className="relative z-10 flex items-center gap-3.5">
                        <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-white/10 border-2 border-orange-400/50 p-1 flex items-center justify-center shrink-0 shadow-lg overflow-hidden backdrop-blur-sm">
                          {logoSrc ? (
                            <img
                              src={logoSrc}
                              alt={settings.name || 'Dera Shanwari'}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover rounded-xl"
                            />
                          ) : (
                            <div className="w-full h-full rounded-xl bg-orange-500/20 flex items-center justify-center text-orange-400">
                              <UtensilsCrossed className="w-8 h-8" />
                            </div>
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-orange-500/20 border border-orange-400/35 text-[10px] font-bold text-orange-300 uppercase tracking-wider mb-1">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                            <span>Official Verified Store</span>
                          </div>
                          <h2 className="text-lg sm:text-xl font-black text-white tracking-tight leading-snug">
                            {settings.name || 'Dera Shanwari'}
                          </h2>
                          <p className="text-xs text-orange-200/90 font-medium">
                            {settings.urduName || 'دیره شنوار'} · {settings.descriptor || 'Restaurant and Fast Food'}
                          </p>
                        </div>
                      </div>

                      {/* Featured Specialty Callout */}
                      {featuredDish && (
                        <div className="relative z-10 mt-4 pt-3 border-t border-white/10 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-[10px] uppercase font-bold text-amber-300 tracking-wider">
                              ⭐ House Specialty
                            </div>
                            <div className="text-sm font-extrabold text-white truncate">
                              {featuredDish.name}
                            </div>
                            <div className="text-xs font-bold text-stone-300 tabular-nums">
                              {featuredDish.variants && featuredDish.variants.length > 0
                                ? `From ${formatPkr(getItemStartingPricePkr(featuredDish))}`
                                : formatPkr(featuredDish.pricePkr)}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              if (featuredDish.variants && featuredDish.variants.length > 0) {
                                openDishModal(featuredDish);
                              } else {
                                adjustCart(featuredDish.id, 1);
                              }
                            }}
                            className="px-4 py-2 rounded-2xl bg-orange-500 hover:bg-orange-400 text-white text-xs font-bold transition shadow-md shrink-0 cursor-pointer"
                          >
                            {featuredDish.variants && featuredDish.variants.length > 0 ? 'Select Size' : '+ Add'}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </section>
            )}

            {/* Popular Dishes Strip (Shown on Home when browsing All Dishes) */}
            {view === 'home' && selectedCategory === 'all' && !searchQuery.trim() && popularDishes.length > 0 && (
              <section className="space-y-2.5">
                <div className="flex items-center gap-2">
                  <Flame className="w-4 h-4 text-orange-600" />
                  <h2 className="text-sm sm:text-base font-extrabold text-stone-950 font-display">
                    Popular at {settings.name || 'Dera Shanwari'}
                  </h2>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
                  {popularDishes.map((dish) => {
                    const hasVars = getSelectableDishOptions(dish).length > 0;
                    const price = hasVars ? getItemStartingPricePkr(dish) : dish.pricePkr;
                    return (
                      <div
                        key={`pop_${dish.id}`}
                        onClick={() => openDishModal(dish)}
                        className="rounded-2xl bg-white/95 border border-stone-200/80 p-2.5 flex items-center gap-2.5 shadow-xs hover:border-amber-400 transition cursor-pointer"
                      >
                        <img
                          src={resolveDishDisplayImage(dish)}
                          alt={dish.name}
                          referrerPolicy="no-referrer"
                          loading="lazy"
                          onError={(e) => {
                            const fb = resolveDishFallbackImage(dish);
                            if (e.currentTarget.src !== fb) e.currentTarget.src = fb;
                          }}
                          className="w-12 h-12 rounded-xl object-cover shrink-0 bg-orange-50"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-bold text-stone-950 truncate">{dish.name}</div>
                          <div className="text-[11px] font-extrabold text-orange-600 tabular-nums">
                            {hasVars ? `From ${formatPkr(price)}` : formatPkr(price)}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Main 12-Column Storefront Workspace */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 items-start">
              {/* Left 8 Columns: Category Strip + Menu Dish Grid */}
              <div className="lg:col-span-8 space-y-5">
                {view === 'home' ? (
                  <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                    <button
                      type="button"
                      onClick={() => setSelectedCategory('all')}
                      className={`min-h-[38px] sm:min-h-[40px] px-3.5 sm:px-4 rounded-full text-xs font-bold whitespace-nowrap shrink-0 transition cursor-pointer ${
                        selectedCategory === 'all'
                          ? 'bg-stone-950 text-amber-400 shadow-sm'
                          : 'bg-white border border-stone-200 text-stone-600 hover:text-stone-950'
                      }`}
                    >
                      All Dishes ({menuItems.filter((m) => m.available !== false).length})
                    </button>
                    {categories.map((cat) => (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setSelectedCategory(cat.id)}
                        className={`min-h-[38px] sm:min-h-[40px] px-3.5 sm:px-4 rounded-full text-xs font-bold whitespace-nowrap shrink-0 transition cursor-pointer ${
                          selectedCategory === cat.id
                            ? 'bg-stone-950 text-amber-400 shadow-sm'
                            : 'bg-white border border-stone-200 text-stone-600 hover:text-stone-950'
                        }`}
                      >
                        {cat.name}
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-xl sm:text-2xl font-extrabold text-stone-950 font-display">
                      Your Favorite Dishes ({filteredMenu.length})
                    </h2>
                    <button
                      type="button"
                      onClick={() => setView('home')}
                      className="text-xs font-bold text-orange-600 underline cursor-pointer"
                    >
                      Browse Full Menu
                    </button>
                  </div>
                )}

                {filteredMenu.length === 0 ? (
                  <div className="rounded-3xl bg-white/90 border border-stone-200 p-8 sm:p-10 text-center space-y-2">
                    <UtensilsCrossed className="w-8 h-8 text-stone-300 mx-auto" />
                    <div className="text-sm font-bold text-stone-800">
                      {view === 'favorites' ? 'No favorite dishes saved yet' : 'No matching dishes found'}
                    </div>
                    <p className="text-xs text-stone-500">
                      {view === 'favorites'
                        ? 'Tap the heart icon on any dish to save it here for quick ordering.'
                        : 'Try clearing your search or choosing another category.'}
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3.5 sm:gap-4">
                    {filteredMenu.map((item) => {
                      const imgUrl = resolveDishDisplayImage(item);
                      const fallbackImg = resolveDishFallbackImage(item);
                      const selectableOptions = getSelectableDishOptions(item);
                      const hasVariants = selectableOptions.length > 0;
                      const qty = cart[item.id] || 0;
                      const totalDishQty = hasVariants ? getDishTotalQtyInCart(item.id) : qty;
                      const isFav = favorites.includes(item.id);
                      const startingPrice = hasVariants ? getItemStartingPricePkr(item) : item.pricePkr;
                      return (
                        <article
                          key={item.id}
                          onClick={() => openDishModal(item)}
                          className="rounded-2xl sm:rounded-3xl bg-white/95 border border-stone-200/80 overflow-hidden shadow-[0_10px_28px_-16px_rgba(24,24,27,0.14)] hover:-translate-y-0.5 hover:border-orange-300/70 transition flex flex-col justify-between cursor-pointer group"
                        >
                          <div>
                            <div className="aspect-[16/10] sm:aspect-[4/3] bg-gradient-to-br from-orange-50 to-amber-50 relative overflow-hidden">
                              <img
                                src={imgUrl}
                                alt={item.name}
                                referrerPolicy="no-referrer"
                                loading="lazy"
                                onError={(e) => {
                                  const target = e.currentTarget;
                                  if (target.src !== fallbackImg) target.src = fallbackImg;
                                }}
                                className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                              />
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleFavorite(item.id);
                                }}
                                aria-label={isFav ? `Remove ${item.name} from favorites` : `Save ${item.name} to favorites`}
                                className="absolute top-2.5 end-2.5 w-10 h-10 rounded-full bg-white/90 backdrop-blur-sm flex items-center justify-center shadow-sm cursor-pointer"
                              >
                                <Heart
                                  className={`w-4 h-4 ${
                                    isFav ? 'fill-rose-500 text-rose-500' : 'text-stone-600'
                                  }`}
                                />
                              </button>
                            </div>

                            <div className="p-3.5 sm:p-4 pb-2 space-y-1.5">
                              <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-stone-500">
                                <span className="truncate">{item.categoryName}</span>
                                {itemRatingsMap[item.id]?.count > 0 && (
                                  <span className="inline-flex items-center gap-0.5 font-bold text-amber-600 shrink-0 tabular-nums">
                                    <Star className="w-3 h-3 fill-amber-400 text-amber-500" />
                                    <span>{itemRatingsMap[item.id].avg}</span>
                                    <span className="text-stone-400 font-normal">
                                      ({itemRatingsMap[item.id].count})
                                    </span>
                                  </span>
                                )}
                              </div>
                              <h3 className="text-[15px] font-bold text-stone-950 leading-snug line-clamp-2">
                                {item.name}
                              </h3>
                              {item.description && (
                                <p className="text-xs text-stone-500 line-clamp-1">{item.description}</p>
                              )}
                              {hasVariants && (
                                <div className="text-[11px] font-semibold text-orange-700 truncate">
                                  {selectableOptions.length > 6
                                    ? `${selectableOptions.length} Drinks & Bottle Sizes`
                                    : selectableOptions.length <= 3
                                      ? selectableOptions.map((o) => `${o.label} ${formatPkr(o.pricePkr)}`).join(' · ')
                                      : selectableOptions.map((o) => o.label).join(' · ')}
                                </div>
                              )}
                            </div>
                          </div>

                          <div
                            className="px-3.5 sm:px-4 pb-3.5 sm:pb-4 pt-2 flex flex-wrap items-center justify-between gap-2"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="min-w-0">
                              <span className="text-sm font-extrabold text-stone-950 tabular-nums">
                                {hasVariants ? `From ${formatPkr(startingPrice)}` : formatPkr(item.pricePkr)}
                              </span>
                            </div>

                            {hasVariants ? (
                              <button
                                type="button"
                                onClick={() => openDishModal(item)}
                                className="min-h-[38px] px-3.5 rounded-full bg-gradient-to-r from-[#EA580C] to-[#DC2626] hover:from-[#DC4D07] hover:to-[#B91C1C] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
                              >
                                <span>
                                  {totalDishQty > 0
                                    ? `${totalDishQty} Added · ${selectableOptions.length > 6 ? 'Drink' : 'Options'}`
                                    : selectableOptions.length > 6
                                      ? 'Select Drink'
                                      : 'Select Option'}
                                </span>
                              </button>
                            ) : qty > 0 ? (
                              <div className="inline-flex items-center gap-1.5 rounded-full bg-stone-100 p-1">
                                <button
                                  type="button"
                                  onClick={() => adjustCart(item.id, -1)}
                                  className="w-8 h-8 rounded-full bg-white text-stone-800 flex items-center justify-center shadow-xs cursor-pointer"
                                  aria-label={`Decrease ${item.name}`}
                                >
                                  <Minus className="w-3.5 h-3.5" />
                                </button>
                                <span className="w-5 text-center text-xs font-extrabold text-stone-950 tabular-nums">
                                  {qty}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => adjustCart(item.id, 1)}
                                  className="w-8 h-8 rounded-full bg-stone-950 text-white flex items-center justify-center cursor-pointer"
                                  aria-label={`Increase ${item.name}`}
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => adjustCart(item.id, 1)}
                                className="min-h-[38px] px-4 rounded-full bg-gradient-to-r from-[#EA580C] to-[#DC2626] hover:from-[#DC4D07] hover:to-[#B91C1C] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                <span>Add</span>
                              </button>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Right 4 Columns: Desktop Sticky Checkout / Saved Address / Payment */}
              <aside
                ref={checkoutSectionRef}
                className="hidden lg:block lg:col-span-4 sticky top-20 rounded-[2rem] bg-white/95 border border-stone-200/80 p-5 shadow-[0_18px_42px_-20px_rgba(24,24,27,0.16)]"
              >
                {renderCheckoutModule()}
              </aside>
            </div>

            {/* Restaurant Info & WhatsApp Contact Card on Home */}
            {view === 'home' && (
              <section className="rounded-3xl bg-gradient-to-br from-stone-950 via-stone-900 to-amber-950/95 border border-amber-500/25 p-5 sm:p-6 text-white shadow-lg flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1.5 min-w-0">
                  <div className="text-xs font-bold text-amber-400 uppercase tracking-wider">
                    {settings.urduName || 'دیره شنوار'} · {settings.descriptor || 'Restaurant & Fast Food'}
                  </div>
                  <h2 className="text-lg sm:text-xl font-extrabold font-display">
                    {settings.name || 'Dera Shanwari'}
                  </h2>
                  <p className="text-xs text-stone-300 leading-relaxed">
                    {settings.address || 'Authentic Shanwari Karahi, Charcoal BBQ & Fast Food'} · Open{' '}
                    {settings.openingHours || '12:00 PM – 2:00 AM'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {toWhatsAppNumber(settings.officialWhatsApp || settings.phone || '') && (
                    <a
                      href={`https://wa.me/${toWhatsAppNumber(settings.officialWhatsApp || settings.phone || '')}?text=${encodeURIComponent(
                        'Assalam-o-Alaikum Dera Shanwari! I would like to place an order.',
                      )}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[42px] px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold inline-flex items-center gap-2 shadow-sm"
                    >
                      <MessageCircle className="w-4 h-4" />
                      <span>WhatsApp Us</span>
                    </a>
                  )}
                  {(settings.phone || settings.officialWhatsApp) && (
                    <a
                      href={`tel:${normalizePkPhone(settings.phone || settings.officialWhatsApp || '')}`}
                      className="min-h-[42px] px-4 rounded-2xl bg-amber-500 hover:bg-amber-400 text-stone-950 text-xs font-extrabold inline-flex items-center gap-2 shadow-sm"
                    >
                      <Phone className="w-4 h-4" />
                      <span>Call Now</span>
                    </a>
                  )}
                </div>
              </section>
            )}
          </>
        )}
      </main>

      {/* Fixed 4-Button Mobile-First Bottom Navigation Bar: HOME | CART | OFFERS | SETTINGS */}
      <nav
        aria-label="Primary customer navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-stone-950/95 backdrop-blur-md border-t border-amber-500/25 shadow-[0_-10px_30px_-10px_rgba(0,0,0,0.45)] pb-safe"
        style={{paddingBottom: 'env(safe-area-inset-bottom, 0px)'}}
      >
        <div className="max-w-xl mx-auto grid grid-cols-4 h-16 px-1">
          {(
            [
              {
                id: 'home' as CustomerPageView,
                label: 'HOME',
                icon: Home,
                badge: 0,
                activeMatch: view === 'home' || view === 'favorites' || view === 'track',
              },
              {
                id: 'cart' as CustomerPageView,
                label: 'CART',
                icon: ShoppingBag,
                badge: totalQty,
                badgeStyle: 'bg-amber-400 text-stone-950',
                activeMatch: view === 'cart',
              },
              {
                id: 'offers' as CustomerPageView,
                label: 'OFFERS',
                icon: Tag,
                badge: activeValidOffers.length,
                badgeStyle: 'bg-orange-500 text-white',
                activeMatch: view === 'offers',
              },
              {
                id: 'settings' as CustomerPageView,
                label: 'SETTINGS',
                icon: Settings,
                badge: 0,
                activeMatch: view === 'settings',
              },
            ]
          ).map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setMobileBagOpen(false);
                  setView(tab.id);
                }}
                aria-current={tab.activeMatch ? 'page' : undefined}
                className={`relative flex flex-col items-center justify-center gap-1 transition-all duration-150 cursor-pointer active:scale-95 ${
                  tab.activeMatch ? 'text-amber-400' : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                {tab.activeMatch && (
                  <span className="absolute top-0 inset-x-5 h-0.5 rounded-full bg-gradient-to-r from-amber-400 to-orange-500" />
                )}
                <span className="relative inline-flex items-center justify-center">
                  <Icon className="w-5 h-5" />
                  {tab.badge > 0 && (
                    <span
                      className={`absolute -top-1.5 -end-2.5 min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-black leading-none flex items-center justify-center shadow-sm tabular-nums ${
                        tab.badgeStyle || 'bg-amber-400 text-stone-950'
                      }`}
                    >
                      {tab.badge > 99 ? '99+' : tab.badge}
                    </span>
                  )}
                </span>
                <span className="text-[10px] font-extrabold tracking-wider">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Mobile Bottom Sheet Drawer */}
      {mobileBagOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 flex items-end bg-black/50 backdrop-blur-xs"
          onClick={() => setMobileBagOpen(false)}
        >
          <div
            className="w-full max-h-[90vh] overflow-y-auto rounded-t-3xl bg-white p-4 sm:p-5 pb-6 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1.5 rounded-full bg-stone-200 mx-auto" />
            <div className="flex items-center justify-between border-b border-stone-100 pb-2">
              <span className="text-sm font-extrabold text-stone-900 font-display">Cart &amp; Checkout</span>
              <button
                type="button"
                onClick={() => setMobileBagOpen(false)}
                className="w-9 h-9 rounded-full bg-stone-100 text-stone-700 flex items-center justify-center cursor-pointer"
                aria-label="Close cart"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {renderCheckoutModule()}
          </div>
        </div>
      )}

      {/* Dish Detail & Size / Variant / Extras Selector Modal */}
      {selectedDishModal && (() => {
        const selectableOptions = getSelectableDishOptions(selectedDishModal);
        const hasVariants = selectableOptions.length > 0;
        const activeOption = hasVariants
          ? selectableOptions.find((o) => o.key === modalVariantKey) || selectableOptions[0]
          : null;
        const activeVariant = activeOption ? activeOption.variant : null;
        const dishModifiers = (selectedDishModal.modifiers || []).filter((m) => m && m.name?.trim());
        const chosenExtras = dishModifiers.filter((m) =>
          modalSelectedExtras.includes(m.id || m.name),
        );
        const extrasDelta = chosenExtras.reduce(
          (sum, m) => sum + Math.max(0, Math.round(Number(m.pricePkr ?? m.priceDeltaPkr) || 0)),
          0,
        );
        const unitPrice =
          (activeOption ? activeOption.pricePkr : selectedDishModal.pricePkr) + extrasDelta;
        const dishImg = resolveDishDisplayImage(selectedDishModal);
        const dishFallbackImg = resolveDishFallbackImage(selectedDishModal);

        return (
          <div
            className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={() => setSelectedDishModal(null)}
          >
            <div
              className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white overflow-hidden shadow-2xl max-h-[90vh] flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="relative aspect-[16/10] bg-gradient-to-br from-orange-50 to-amber-50 shrink-0">
                <img
                  src={dishImg}
                  alt={selectedDishModal.name}
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    const target = e.currentTarget;
                    if (target.src !== dishFallbackImg) target.src = dishFallbackImg;
                  }}
                  className="w-full h-full object-cover"
                />
                <button
                  type="button"
                  onClick={() => setSelectedDishModal(null)}
                  aria-label="Close dish modal"
                  className="absolute top-3 end-3 w-10 h-10 rounded-full bg-white/95 text-stone-800 flex items-center justify-center shadow-md cursor-pointer hover:bg-white"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-5 overflow-y-auto space-y-4">
                <div>
                  <div className="text-[11px] font-semibold text-orange-600">
                    {selectedDishModal.categoryName}
                  </div>
                  <div className="flex items-start justify-between gap-3 mt-0.5">
                    <h3 className="min-w-0 text-xl font-extrabold text-stone-950 font-display leading-snug">
                      {selectedDishModal.name}
                    </h3>
                    <div className="text-lg font-extrabold text-orange-600 tabular-nums shrink-0">
                      {formatPkr(unitPrice)}
                    </div>
                  </div>
                  {selectedDishModal.description && (
                    <p className="text-xs text-stone-600 mt-1.5 leading-relaxed">
                      {selectedDishModal.description}
                    </p>
                  )}
                </div>

                {hasVariants && (() => {
                  const vq = modalVariantSearch.trim().toLowerCase();
                  const filteredOptions = vq
                    ? selectableOptions.filter((o) => o.label.toLowerCase().includes(vq))
                    : selectableOptions;
                  return (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-stone-900">
                          {selectableOptions.length > 6
                            ? `All Drinks & Bottle Sizes (${selectableOptions.length})`
                            : 'Select Size / Portion'}
                        </span>
                        <span className="text-[11px] font-semibold text-stone-500">Required</span>
                      </div>
                      {selectableOptions.length > 8 && (
                        <div className="relative">
                          <Search className="w-3.5 h-3.5 text-stone-400 absolute start-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={modalVariantSearch}
                            onChange={(e) => setModalVariantSearch(e.target.value)}
                            placeholder="Filter brand or liter (e.g. Pepsi, 1.5 Liter, Water)..."
                            className="w-full ps-8 pe-3 py-2 rounded-xl bg-stone-50 border border-stone-200 text-xs text-stone-900 placeholder:text-stone-400 focus:outline-none focus:border-orange-400"
                          />
                        </div>
                      )}
                      <div className="space-y-2">
                        {filteredOptions.length === 0 ? (
                          <div className="text-xs text-stone-500 py-4 text-center">
                            No matching drink or size found.
                          </div>
                        ) : (
                          filteredOptions.map((opt) => {
                            const isSelected = activeOption ? activeOption.key === opt.key : false;
                            const inBagCount =
                              cart[`${selectedDishModal.id}::${opt.key}`] ||
                              (opt.isBasePriceOption ? cart[selectedDishModal.id] || 0 : 0);
                            return (
                              <button
                                key={opt.key}
                                type="button"
                                onClick={() => setModalVariantKey(opt.key)}
                                className={`w-full px-4 py-3 rounded-2xl border text-left flex items-center justify-between gap-3 transition cursor-pointer ${
                                  isSelected
                                    ? 'border-orange-500 bg-orange-50/90 shadow-xs'
                                    : 'border-stone-200 bg-stone-50/70 hover:border-stone-300'
                                }`}
                              >
                                <div className="flex items-center gap-3 min-w-0">
                                  <span
                                    className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 ${
                                      isSelected ? 'border-orange-600 bg-orange-600' : 'border-stone-300 bg-white'
                                    }`}
                                  >
                                    {isSelected && <span className="w-2 h-2 rounded-full bg-white" />}
                                  </span>
                                  <div className="min-w-0">
                                    <span className="text-sm font-bold text-stone-900 block truncate">
                                      {opt.label}
                                    </span>
                                    {inBagCount > 0 && (
                                      <span className="text-[11px] font-semibold text-emerald-700">
                                        {inBagCount} in bag
                                      </span>
                                    )}
                                  </div>
                                </div>
                                <span className="text-sm font-extrabold text-stone-950 tabular-nums shrink-0">
                                  {formatPkr(opt.pricePkr)}
                                </span>
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>
                  );
                })()}

                {/* Optional Extras / Add-Ons */}
                {dishModifiers.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-stone-900">Extras &amp; Add-Ons</span>
                      <span className="text-[11px] font-semibold text-stone-500">Optional</span>
                    </div>
                    <div className="space-y-1.5">
                      {dishModifiers.map((mod) => {
                        const modKey = mod.id || mod.name;
                        const checked = modalSelectedExtras.includes(modKey);
                        const delta = Math.max(0, Math.round(Number(mod.pricePkr ?? mod.priceDeltaPkr) || 0));
                        return (
                          <button
                            key={modKey}
                            type="button"
                            onClick={() =>
                              setModalSelectedExtras((prev) =>
                                checked ? prev.filter((k) => k !== modKey) : [...prev, modKey],
                              )
                            }
                            className={`w-full px-3.5 py-2.5 rounded-2xl border text-left flex items-center justify-between gap-2 transition cursor-pointer ${
                              checked
                                ? 'border-amber-500 bg-amber-50/90'
                                : 'border-stone-200 bg-stone-50/70 hover:border-stone-300'
                            }`}
                          >
                            <span className="flex items-center gap-2.5 min-w-0">
                              <span
                                className={`w-4 h-4 rounded-md border flex items-center justify-center shrink-0 ${
                                  checked ? 'bg-amber-500 border-amber-500 text-stone-950' : 'bg-white border-stone-300'
                                }`}
                              >
                                {checked && <Check className="w-3 h-3" />}
                              </span>
                              <span className="text-xs font-bold text-stone-900 truncate">{mod.name}</span>
                            </span>
                            <span className="text-xs font-bold text-stone-700 tabular-nums shrink-0">
                              +{formatPkr(delta)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Recent Customer Reviews for this Dish */}
                {itemRatingsMap[selectedDishModal.id]?.count > 0 && (
                  <div className="rounded-2xl bg-amber-50/70 border border-amber-200/70 p-3.5 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-stone-900 flex items-center gap-1">
                        <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-500" />
                        <span>
                          {itemRatingsMap[selectedDishModal.id].avg} / 5 Dish Rating
                        </span>
                      </span>
                      <span className="text-[11px] text-stone-500">
                        {itemRatingsMap[selectedDishModal.id].count} verified review(s)
                      </span>
                    </div>
                    {itemRatingsMap[selectedDishModal.id].comments.slice(0, 3).map((c, idx) => (
                      <div key={idx} className="rounded-xl bg-white/90 px-3 py-2 text-[11px] space-y-0.5">
                        <div className="flex items-center justify-between font-bold text-stone-800">
                          <span>{c.customerName}</span>
                          <span className="text-amber-600">{'★'.repeat(c.rating)}</span>
                        </div>
                        <p className="text-stone-600">{c.comment}</p>
                      </div>
                    ))}
                  </div>
                )}

                <div className="pt-2 border-t border-stone-100 flex items-center gap-3">
                  <div className="inline-flex items-center gap-2 rounded-2xl bg-stone-100 p-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setModalQty((q) => Math.max(1, q - 1))}
                      aria-label="Decrease quantity"
                      className="w-9 h-9 rounded-xl bg-white text-stone-800 flex items-center justify-center shadow-xs cursor-pointer"
                    >
                      <Minus className="w-4 h-4" />
                    </button>
                    <span className="w-6 text-center text-sm font-extrabold text-stone-950 tabular-nums">
                      {modalQty}
                    </span>
                    <button
                      type="button"
                      onClick={() => setModalQty((q) => q + 1)}
                      aria-label="Increase quantity"
                      className="w-9 h-9 rounded-xl bg-white text-stone-800 flex items-center justify-center shadow-xs cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      addDishSelectionToCart(selectedDishModal, activeVariant, modalQty, chosenExtras);
                      setSelectedDishModal(null);
                    }}
                    className="flex-1 min-h-[48px] px-4 rounded-2xl bg-gradient-to-r from-[#EA580C] to-[#DC2626] hover:from-[#DC4D07] hover:to-[#B91C1C] text-white text-sm font-extrabold shadow-lg shadow-orange-600/20 flex items-center justify-between gap-2 cursor-pointer tabular-nums"
                  >
                    <span>Add to Cart</span>
                    <span>{formatPkr(unitPrice * modalQty)}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Customer Profile, Manual Address, GPS Control & Delete Account Modal */}
      {loginModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setLoginModalOpen(false)}
        >
          <form
            onSubmit={handleCustomerAccountLogin}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white p-6 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-orange-100 text-orange-600 flex items-center justify-center">
                  <User className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-lg font-extrabold text-stone-950 font-display">
                    Customer Profile &amp; Location
                  </h3>
                  <p className="text-xs text-stone-500">
                    Manage your name, mobile, manual address, GPS sharing, or delete account.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setLoginModalOpen(false)}
                className="p-2 rounded-full bg-stone-100 text-stone-700 cursor-pointer"
                aria-label="Close profile modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="text-[11px] font-bold text-stone-700 block mb-1">Full Name *</label>
                <input
                  type="text"
                  value={addrForm.name}
                  onChange={(e) => setAddrForm({...addrForm, name: e.target.value})}
                  placeholder="Enter your name"
                  className="w-full min-h-[42px] px-3 rounded-xl bg-stone-50 border border-stone-200 text-stone-900 focus:outline-none focus:border-orange-500"
                  required
                />
              </div>
              <div>
                <label className="text-[11px] font-bold text-stone-700 block mb-1">Mobile Number *</label>
                <input
                  type="tel"
                  value={addrForm.phone}
                  onChange={(e) => setAddrForm({...addrForm, phone: e.target.value})}
                  placeholder="03XXXXXXXXX"
                  className="w-full min-h-[42px] px-3 rounded-xl bg-stone-50 border border-stone-200 text-stone-900 font-mono focus:outline-none focus:border-orange-500"
                  required
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-bold text-stone-700">Manual Delivery Address</label>
                  <div className="flex items-center gap-1">
                    {(['Home', 'Office', 'Other'] as const).map((lbl) => (
                      <button
                        key={lbl}
                        type="button"
                        onClick={() => setAddrForm({...addrForm, label: lbl})}
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold cursor-pointer ${
                          addrForm.label === lbl
                            ? 'bg-stone-900 text-white'
                            : 'bg-stone-100 text-stone-600'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>
                <textarea
                  rows={2}
                  value={addrForm.address}
                  onChange={(e) => setAddrForm({...addrForm, address: e.target.value})}
                  placeholder="House #, Street, Sector / Area (type manually anytime)..."
                  className="w-full px-3 py-2 rounded-xl bg-stone-50 border border-stone-200 text-stone-900 focus:outline-none focus:border-orange-500"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold text-stone-700 block mb-1">Landmark / Delivery Note</label>
                <input
                  type="text"
                  value={addrForm.instructions}
                  onChange={(e) => setAddrForm({...addrForm, instructions: e.target.value})}
                  placeholder="Optional landmark or gate instructions"
                  className="w-full min-h-[40px] px-3 rounded-xl bg-stone-50 border border-stone-200 text-stone-900 focus:outline-none focus:border-orange-500"
                />
              </div>

              {/* GPS Location Controls */}
              <div className="rounded-2xl bg-stone-50 border border-stone-200 p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-emerald-600" />
                    <span className="font-bold text-stone-900">GPS &amp; Live Location</span>
                  </div>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      typeof addrForm.lat === 'number' || addrForm.liveLocationEnabled
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-stone-200 text-stone-600'
                    }`}
                  >
                    {addrForm.liveLocationEnabled
                      ? 'Live GPS ON'
                      : typeof addrForm.lat === 'number'
                        ? 'GPS Pin Saved'
                        : 'GPS OFF'}
                  </span>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleUseCurrentLocation}
                    disabled={locatingGps}
                    className="flex-1 min-h-[40px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-70"
                  >
                    {locatingGps ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Locating...</span>
                      </>
                    ) : (
                      <>
                        <Crosshair className="w-3.5 h-3.5" />
                        <span>
                          {typeof addrForm.lat === 'number'
                            ? 'Update GPS Pin'
                            : 'Pin Current Location'}
                        </span>
                      </>
                    )}
                  </button>

                  {(typeof addrForm.lat === 'number' ||
                    typeof savedAddress?.lat === 'number' ||
                    addrForm.liveLocationEnabled ||
                    savedAddress?.liveLocationEnabled) && (
                    <button
                      type="button"
                      onClick={() => void handleClearGpsLocation()}
                      className="min-h-[40px] px-3 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Turn Off &amp; Clear GPS</span>
                    </button>
                  )}
                </div>

                {typeof addrForm.lat === 'number' && typeof addrForm.lng === 'number' && (
                  <div className="text-[11px] text-emerald-700 font-mono">
                    Active Pin: {addrForm.lat.toFixed(5)}, {addrForm.lng.toFixed(5)}
                  </div>
                )}

                <label className="flex items-center justify-between gap-3 pt-1.5 border-t border-stone-200/80 cursor-pointer">
                  <div>
                    <div className="font-bold text-stone-900">Live Location Sharing</div>
                    <div className="text-[11px] text-stone-500">
                      Turn ON to auto-share live GPS with riders, or OFF for manual address only.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(addrForm.liveLocationEnabled)}
                    onChange={(e) => {
                      const nextLive = e.target.checked;
                      setAddrForm((prev) => ({...prev, liveLocationEnabled: nextLive}));
                      if (!nextLive && savedAddress) {
                        const updated = {...savedAddress, liveLocationEnabled: false, updatedAt: new Date().toISOString()};
                        setSavedAddress(updated);
                        writeSavedCustomerAddress(updated);
                      }
                    }}
                    className="w-4 h-4 accent-emerald-600 shrink-0"
                  />
                </label>
              </div>
            </div>

            {loginError && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700 font-medium">
                {loginError}
              </div>
            )}

            <div className="flex items-center gap-2 pt-1">
              <button
                type="submit"
                disabled={loginSubmitting || deletingProfile}
                className="flex-1 min-h-[46px] rounded-2xl bg-gradient-to-r from-[#EA580C] to-[#DC2626] text-white font-bold text-sm cursor-pointer disabled:opacity-60"
              >
                {loginSubmitting ? 'Saving...' : 'Save Profile'}
              </button>
              {savedAddress?.loggedIn && (
                <button
                  type="button"
                  onClick={() => {
                    const updated = {...savedAddress, loggedIn: false, liveLocationEnabled: false};
                    writeSavedCustomerAddress(updated);
                    setSavedAddress(updated);
                    setAddrForm(updated);
                    setLoginModalOpen(false);
                    showToast('Logged out on this device.');
                  }}
                  className="px-4 min-h-[46px] rounded-2xl bg-stone-100 text-stone-700 font-bold text-xs cursor-pointer"
                >
                  Logout
                </button>
              )}
            </div>

            {(savedAddress?.phone || savedAddress?.name || addrForm.phone || addrForm.name) && (
              <div className="pt-3 border-t border-stone-200">
                {!confirmDeleteProfile ? (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteProfile(true)}
                    className="w-full min-h-[40px] rounded-xl border border-rose-200 bg-rose-50/70 text-rose-700 hover:bg-rose-100/80 font-bold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                    <span>Delete Account &amp; Saved Data</span>
                  </button>
                ) : (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-300 space-y-2">
                    <p className="text-[11px] text-rose-800 font-semibold leading-relaxed">
                      Permanently delete your customer account, saved address, GPS coordinates, favorites, and order history from this device and Firebase?
                    </p>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={deletingProfile}
                        onClick={handleDeleteCustomerProfile}
                        className="flex-1 min-h-[38px] rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs cursor-pointer disabled:opacity-60 flex items-center justify-center gap-1"
                      >
                        {deletingProfile ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                        <span>Confirm Delete Account</span>
                      </button>
                      <button
                        type="button"
                        disabled={deletingProfile}
                        onClick={() => setConfirmDeleteProfile(false)}
                        className="px-3 min-h-[38px] rounded-lg bg-stone-200 hover:bg-stone-300 text-stone-700 font-semibold text-xs cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </form>
        </div>
      )}

      {/* Floating Toast */}
      {toastMsg && (
        <div className="fixed bottom-20 lg:bottom-6 inset-x-3 sm:inset-x-auto sm:end-4 z-50 rounded-2xl bg-stone-950 text-white px-4 py-3 text-xs font-semibold shadow-xl flex items-center gap-2 sm:max-w-sm">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{toastMsg}</span>
        </div>
      )}

      <ReceiptScannerModal
        isOpen={scanReceiptModalOpen}
        onClose={() => setScanReceiptModalOpen(false)}
        orders={orderHistory as unknown as OrderRecord[]}
        settings={settings as unknown as RestaurantSettings}
      />
    </div>
  );
};
