import React, {useCallback, useEffect, useMemo, useRef, useState, lazy, Suspense} from 'react';
import {AnimatePresence, MotionConfig, motion} from 'framer-motion';
import {DS_EASE, DS_SPRING_SNAPPY, FoodCardImage} from './ui';
import type {PortalAiChatBotProps} from './PortalAiChatBot';
// J10 perf: chatbot sirf ai_chat tab par khulta hai, is liye 232KB chunk
// portal ke pehle load ke saath nahi, tab khulne par aata hai.
const LazyPortalAiChatBot = lazy(() =>
  import('./PortalAiChatBot').then((m) => ({default: m.PortalAiChatBot})),
);
const PortalAiChatBot = (props: PortalAiChatBotProps) => (
  <Suspense
    fallback={
      <div className="flex min-h-[300px] items-center justify-center text-sm font-semibold opacity-70">
        Loading… / لوڈ ہو رہا ہے
      </div>
    }
  >
    <LazyPortalAiChatBot {...props} />
  </Suspense>
);
import {RestaurantInfoCard} from './RestaurantInfoCard';
import {
  findBestMenuItemMatch,
  normalizePortalUiOverrides,
  type AgentActionPayload,
  type AgentActionResult,
} from '../lib/portalAiAgent';
import {
  AlertTriangle,
  Bell,
  BellOff,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Clock,
  Copy,
  Crosshair,
  Download,
  Edit3,
  ExternalLink,
  Flame,
  Heart,
  Home,
  ImagePlus,
  Loader2,
  MapPin,
  MessageCircle,
  Minus,
  Phone,
  Plus,
  QrCode,
  RotateCcw,
  Search,
  Settings,
  Share2,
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
import {collection, doc, getDoc, getDocs, limit, onSnapshot, query, serverTimestamp, setDoc} from 'firebase/firestore';
import {onAuthStateChanged} from 'firebase/auth';
import {auth, db} from '../firebase';
import {useOnlineStatus} from '../hooks/usePWA';
import {useAppLanguage} from '../hooks/useAppLanguage';
import {pickText} from '../lib/i18n';
import {buildDishShareUrl, parseDishIdParam, shareDish} from '../lib/dishShare';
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
  compressPaymentProofImage,
  enqueueCustomerOrderIdb,
  listQueuedCustomerOrdersIdb,
  readCustomerFavorites,
  readCustomerOrderHistory,
  readMySubmittedReviews,
  readPublicCatalogCache,
  readPublicReviewsCache,
  readQueuedCustomerOrders,
  readSavedCustomerAddress,
  removeQueuedCustomerOrderIdb,
  reverseGeocodeCoordinates,
  saveCustomerOrderToHistory,
  saveMySubmittedReview,
  updateLocalOrderStatus,
  updateQueuedCustomerOrderStatusIdb,
  writeCustomerFavorites,
  writePublicCatalogCache,
  writeSavedCustomerAddress,
  type LocalCustomerOrderSummary,
  type SavedCustomerAddress,
} from '../lib/customerStore';
import {
  CACHE_TTL_POLICIES,
  deleteScopedCacheEntry,
  writeScopedCache,
} from '../lib/persistentCache';
import {publicQrTableFromDoc, qrTableHasActiveBill} from '../lib/tableReservationPrivate';
import {
  buildCustomerOrderExportText,
  buildCustomerOrdersBatchExportText,
  buildWhatsAppOrderComplaintMessage,
  cleanOrderNumberLabel,
  computeOrderVerificationCode,
  downloadOrderProofTextFile,
  formatElapsedOrderWait,
  formatVerifiedKarachiTimestamp,
  resolveDefaultComplaintReason,
  type ComplaintReasonKey,
} from '../lib/customerOrderProof';

const CUSTOMER_CART_STORAGE_KEY = 'dera_customer_cart_v1';

interface PersistedCustomerCart {
  cart: Record<string, number>;
  cartModifiers: Record<string, {name: string; priceDeltaPkr: number}[]>;
  updatedAt: string;
}

function readPersistedCustomerCart(): PersistedCustomerCart | null {
  try {
    const raw = localStorage.getItem(CUSTOMER_CART_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedCustomerCart;
    if (!parsed || typeof parsed.cart !== 'object' || !parsed.cart) return null;
    const updatedMs = Date.parse(parsed.updatedAt || '');
    if (Number.isFinite(updatedMs) && Date.now() - updatedMs > 14 * 24 * 60 * 60 * 1000) {
      localStorage.removeItem(CUSTOMER_CART_STORAGE_KEY);
      return null;
    }
    return {
      cart: parsed.cart,
      cartModifiers: parsed.cartModifiers && typeof parsed.cartModifiers === 'object' ? parsed.cartModifiers : {},
      updatedAt: parsed.updatedAt || new Date().toISOString(),
    };
  } catch {
    return null;
  }
}
import {CATEGORY_DISH_FALLBACKS, resolveDishDisplayImage, resolveDishFallbackImage} from '../lib/dishAssets';
import {
  buildServerOrderCreatePayload,
  cancelCustomerOrderOnServer,
  submitCustomerOrderToServer,
  type ServerOrderCreatePayload,
} from '../lib/customerOrderClient';
import {
  sqlFetchOrders,
  sqlFetchPublicOrderTracking,
  sqlMergeCustomerTableItems,
} from '../lib/sqlOrdersClient';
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
  buildCustomerEightStageTracker,
  computePrepRemainingSeconds,
  normalizeCanonicalOrderSource,
  resolveOperationalMode,
} from '../lib/onlineAutomation';
import {
  DINE_IN_STATUS_STEPS,
  resolveDineInTrackingStepIndex,
} from '../lib/dineInTracking';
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
import {recordOpsError} from '../lib/opsDiagnostics';
import {
  buildCustomerOfferNotification,
  buildCustomerOrderUpdateNotification,
} from '../lib/lifecycleNotifications';
import {
  getNotificationPermissionState,
  registerNotificationServiceWorker,
  requestSystemNotificationPermission,
  showSystemNotification,
  type SystemNotificationPermission,
} from '../lib/notifications';
import {
  subscribeForegroundFcmMessages,
  syncPortalPushRegistration,
} from '../lib/pushNotifications';

type CustomerPageView = 'home' | 'cart' | 'offers' | 'settings' | 'favorites' | 'track' | 'ai_chat';
type PaymentChoice = CustomerPaymentPreference;

interface CustomerAppProps {
  onOpenAdminPortal?: () => void;
  onOpenPortal?: (portal: PortalKey | 'kitchen') => void;
  openSettingsSignal?: number;
}

const DEFAULT_PUBLIC_SETTINGS: Partial<RestaurantSettings> = {
  name: 'Dera Shanwari',
  urduName: 'دیره شنوار',
  descriptor: 'Restaurant & Fast Food',
  defaultDeliveryFeePkr: 150,
  taxPercent: 0,
  prepTargetMinutes: 20,
  openingHours: '10:00 AM – 12:00 AM',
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
  qrToken: string | null;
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
      const rawToken = (searchParams.get('q') || '').trim();
      return {
        tableId: paramTableId || (paramTableNum ? sanitizeId(`table_${paramTableNum}`) : null),
        tableNumber: paramTableNum || (paramTableId ? cleanNum(paramTableId) : null),
        qrToken: /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(rawToken) ? rawToken : null,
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
          const rawToken = (hashParams.get('q') || '').trim();
          return {
            tableId: hId || (hNum ? sanitizeId(`table_${hNum}`) : null),
            tableNumber: hNum || (hId ? cleanNum(hId) : null),
            qrToken: /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(rawToken) ? rawToken : null,
          };
        }
      }
      const match = hash.match(/^#table[-_:]?([a-zA-Z0-9_-]+)/i);
      if (match?.[1]) {
        const n = cleanNum(match[1]);
        if (n) return {tableId: sanitizeId(`table_${n}`), tableNumber: n, qrToken: null};
      }
    }

    const pathMatch = (window.location.pathname || '').match(/\/(?:table|t)\/([a-zA-Z0-9_-]+)\/?$/i);
    if (pathMatch?.[1]) {
      const n = cleanNum(pathMatch[1]);
      if (n) return {tableId: sanitizeId(`table_${n}`), tableNumber: n, qrToken: null};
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

export const CustomerApp: React.FC<CustomerAppProps> = ({
  onOpenAdminPortal,
  onOpenPortal,
  openSettingsSignal = 0,
}) => {
  const isOnline = useOnlineStatus();
  const {language: appLanguage} = useAppLanguage();
  const dishDeepLinkDoneRef = useRef(false);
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

  const [view, setView] = useState<CustomerPageView>(() =>
    openSettingsSignal > 0 ? 'settings' : 'home',
  );
  const [showStaffPortals, setShowStaffPortals] = useState(false);
  useEffect(() => {
    if (openSettingsSignal > 0) {
      setView('settings');
      if (typeof window !== 'undefined') {
        window.scrollTo({top: 0, behavior: 'smooth'});
      }
    }
  }, [openSettingsSignal]);
  const [orderType, setOrderType] = useState<OrderType>(() =>
    initialQrParam ? 'dine_in' : 'delivery',
  );
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [favorites, setFavorites] = useState<string[]>(() => readCustomerFavorites());

  // Bag / Cart State (persisted across page refresh & browser restart)
  const initialPersistedCart = useMemo(() => readPersistedCustomerCart(), []);
  const [cart, setCart] = useState<Record<string, number>>(() => initialPersistedCart?.cart || {});
  const [cartModifiers, setCartModifiers] = useState<
    Record<string, {name: string; priceDeltaPkr: number}[]>
  >(() => initialPersistedCart?.cartModifiers || {});
  useEffect(() => {
    const hasItems = Object.values(cart).some((q) => (q || 0) > 0);
    if (!hasItems) {
      try {
        localStorage.removeItem(CUSTOMER_CART_STORAGE_KEY);
      } catch {
        // ignore
      }
      void deleteScopedCacheEntry('public', 'customer_cart', 'cart');
      return;
    }
    const payload: PersistedCustomerCart = {
      cart,
      cartModifiers,
      updatedAt: new Date().toISOString(),
    };
    try {
      localStorage.setItem(CUSTOMER_CART_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // ignore quota errors
    }
    void writeScopedCache({
      portal: 'public',
      uid: 'customer_cart',
      slice: 'cart',
      data: payload,
      policy: CACHE_TTL_POLICIES.customerCart,
    });
  }, [cart, cartModifiers]);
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
  const [qrTableToken, setQrTableToken] = useState<string | null>(() => initialQrParam?.qrToken || null);
  const [qrTableLookupState, setQrTableLookupState] = useState<'idle' | 'loading' | 'valid' | 'invalid'>(() =>
    initialQrParam ? 'loading' : 'idle',
  );
  const [qrTableError, setQrTableError] = useState<string | null>(null);
  const [mobileBagOpen, setMobileBagOpen] = useState(false);
  // Add-to-cart halki bounce feedback (sirf transform, reduced motion CSS mein band)
  const [justAddedKey, setJustAddedKey] = useState<string | null>(null);
  const justAddedTimerRef = useRef<number | null>(null);
  // Menu pehli dafa load ho raha hai to skeleton, cache ho to foran menu
  const [catalogLoading, setCatalogLoading] = useState<boolean>(
    () => initialCatalog.menuItems.length === 0,
  );

  // Payment proof resubmission state (when Admin rejects proof)
  const [resubmitTid, setResubmitTid] = useState('');
  const [resubmitProofUrl, setResubmitProofUrl] = useState('');
  const [resubmittingProof, setResubmittingProof] = useState(false);
  const [cancellingOrder, setCancellingOrder] = useState(false);
  const [customerUid, setCustomerUid] = useState<string>(() => auth.currentUser?.uid || '');
  const [customerNotifPerm, setCustomerNotifPerm] = useState<SystemNotificationPermission>(() =>
    getNotificationPermissionState(),
  );
  const prevTrackingRef = useRef<PublicOrderTracking | null>(null);
  const offersBootstrappedRef = useRef(false);
  const seenOfferIdsRef = useRef<Set<string>>(new Set());
  const submitLockRef = useRef(false);
  const aiPlaceViaChatbotRef = useRef(false);
  const [trackingClockMs, setTrackingClockMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (view !== 'track') return;
    setTrackingClockMs(Date.now());
    const timer = window.setInterval(() => setTrackingClockMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [view]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      setCustomerUid(fbUser?.uid || '');
    });
    return unsub;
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

  // Saved First-Time Address State (collapsible in Cart, editable on demand)
  const [savedAddress, setSavedAddress] = useState<SavedCustomerAddress | null>(() => readSavedCustomerAddress());
  const [isEditingAddress, setIsEditingAddress] = useState<boolean>(() => !readSavedCustomerAddress());
  const [addressPanelOpen, setAddressPanelOpen] = useState<boolean>(false);
  const [paymentPanelOpen, setPaymentPanelOpen] = useState<boolean>(false);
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
  const [failedQueuedCount, setFailedQueuedCount] = useState<number>(
    () => readQueuedCustomerOrders().filter((q) => q.syncStatus === 'failed').length,
  );
  const [retryingOrderId, setRetryingOrderId] = useState<string | null>(null);

  // Customer Login Modal & Live Location Sync State
  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [loginSubmitting, setLoginSubmitting] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [confirmDeleteProfile, setConfirmDeleteProfile] = useState(false);
  const [deletingProfile, setDeletingProfile] = useState(false);
  const [scanReceiptModalOpen, setScanReceiptModalOpen] = useState(false);

  // Reviews State (Item + Rider + WhatsApp)
  const [publicReviews] = useState<OrderReview[]>(() => readPublicReviewsCache());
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
  const [complaintReason, setComplaintReason] = useState<ComplaintReasonKey>('order_delayed');
  const [complaintPhoneOverride, setComplaintPhoneOverride] = useState<string>('');
  const [complaintNote, setComplaintNote] = useState<string>('');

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

  const enableCustomerNotifications = useCallback(async () => {
    const perm = await requestSystemNotificationPermission();
    setCustomerNotifPerm(perm);
    if (perm !== 'granted') {
      showToast(
        perm === 'denied'
          ? 'Notifications are blocked in browser settings.'
          : 'Notification permission not enabled.',
      );
      return;
    }
    await registerNotificationServiceWorker();
    const currentUser = auth.currentUser;
    if (currentUser) {
      try {
        const idToken = await currentUser.getIdToken();
        const res = await syncPortalPushRegistration({
          idToken,
          portal: 'customer',
          requestPermissionIfDefault: false,
          enabled: true,
        });
        showToast(
          res.ok && res.tokenRegistered
            ? 'Alerts enabled! You will get live order, rider & new offer notifications.'
            : 'Live in-app order & offer alerts enabled!',
        );
        return;
      } catch {
        // Fallback toast below
      }
    }
    showToast('Live order & offer alerts enabled on this device!');
  }, [showToast]);

  // Auto-sync Customer FCM token & foreground messages when permission is already granted
  useEffect(() => {
    if (customerNotifPerm !== 'granted' || !customerUid) return;
    let cancelled = false;
    let unsubFg: (() => void) | undefined;
    void (async () => {
      const currentUser = auth.currentUser;
      if (!currentUser) return;
      try {
        const idToken = await currentUser.getIdToken();
        if (!cancelled) {
          await syncPortalPushRegistration({
            idToken,
            portal: 'customer',
            requestPermissionIfDefault: false,
            enabled: true,
          });
        }
      } catch {
        // non-fatal
      }
      const fn = await subscribeForegroundFcmMessages('customer', (payload) => {
        showToast(`${payload.title}: ${payload.body}`);
      });
      if (cancelled) fn();
      else unsubFg = fn;
    })();
    return () => {
      cancelled = true;
      unsubFg?.();
    };
  }, [customerNotifPerm, customerUid, showToast]);

  // Skeleton hamesha na atke: kamzor net par bhi 10 second baad asal khali haalat dikhao
  useEffect(() => {
    if (!catalogLoading) return;
    const t = window.setTimeout(() => setCatalogLoading(false), 10000);
    return () => window.clearTimeout(t);
  }, [catalogLoading]);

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
        setCatalogLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Subscribe to real-time published Daily Offers from Firebase Firestore + notify on newly published deals
  useEffect(() => {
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
      if (!offersBootstrappedRef.current) {
        for (const o of offers) {
          seenOfferIdsRef.current.add(o.id);
        }
        offersBootstrappedRef.current = true;
        return;
      }
      for (const o of offers) {
        if (seenOfferIdsRef.current.has(o.id)) continue;
        seenOfferIdsRef.current.add(o.id);
        const alert = buildCustomerOfferNotification(o);
        if (!alert) continue;
        showToast(`${alert.title} — ${alert.body}`);
        void showSystemNotification({
          title: alert.title,
          body: alert.body,
          tag: alert.tag,
          mode: 'customer',
          url: alert.url,
        });
      }
    });
    return unsub;
  }, [showToast]);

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
      } finally {
        if (!cancelled) setCatalogLoading(false);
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

      const currentUid = auth.currentUser?.uid;
      if (!currentUid) return;

      try {
        const customerDocId = `cust_${sanitizeId(normalizedPhone)}`;
        await setDoc(
          doc(db, 'customers', customerDocId),
          {
            id: customerDocId,
            customerUid: currentUid,
            phone: normalizedPhone.slice(0, 32),
            name: cleanName.slice(0, 120),
            ...(profile.address.trim() ? {address: profile.address.trim().slice(0, 400)} : {}),
            ...(profile.instructions.trim()
              ? {deliveryInstructions: profile.instructions.trim().slice(0, 300)}
              : {}),
            addressLabel: profile.label,
            ...(validCoords ? {lastLat: profile.lat, lastLng: profile.lng} : {}),
            ...(resolvedMapUrl ? {locationMapUrl: resolvedMapUrl} : {}),
            ...(validCoords ? {locationUpdatedAt: nowIso} : {}),
            websiteLoggedIn: Boolean(options?.loggedIn || profile.loggedIn),
            ...(options?.loggedIn || profile.loggedIn ? {loggedInAt: nowIso} : {}),
            ...(options?.lastOrderAt ? {lastOrderAt: options.lastOrderAt} : {}),
            ...(options?.clearGps ? {lastLat: null, lastLng: null, locationMapUrl: null} : {}),
            updatedAt: nowIso,
          },
          {merge: true},
        );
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

  // Helper to sync customer order queue counts from IndexedDB
  const refreshCustomerQueueCounts = useCallback(async () => {
    const all = await listQueuedCustomerOrdersIdb();
    setQueuedCount(all.length);
    setFailedQueuedCount(all.filter((q) => q.syncStatus === 'failed').length);
    return all;
  }, []);

  // Retry a single failed/pending queued customer order from IndexedDB (never deleted until server confirms!)
  const handleRetryQueuedCustomerOrder = useCallback(
    async (targetOrderId: string) => {
      if (!isOnline) {
        showToast('You are offline — order stays safely saved locally.');
        return;
      }
      setRetryingOrderId(targetOrderId);
      try {
        const queued = await listQueuedCustomerOrdersIdb();
        const entry = queued.find((q) => String(q.orderDoc?.id || '') === targetOrderId);
        if (!entry || !entry.serverPayload) {
          showToast('Saved order payload not found — please contact restaurant.');
          return;
        }
        await updateQueuedCustomerOrderStatusIdb(targetOrderId, 'syncing');
        const idToken = auth.currentUser ? await auth.currentUser.getIdToken().catch(() => null) : null;
        const serverRes = await submitCustomerOrderToServer(
          entry.serverPayload as unknown as ServerOrderCreatePayload,
          {idToken},
        );
        if (serverRes.ok) {
          await removeQueuedCustomerOrderIdb(targetOrderId);
          setOrderHistory(
            updateLocalOrderStatus(serverRes.orderId || targetOrderId, serverRes.status, {
              pendingSync: false,
              syncStatus: 'synced',
              lastError: undefined,
            }),
          );
          void patchSyncHistoryEntry(targetOrderId, {
            serverRecordId: serverRes.orderId || targetOrderId,
            syncStatus: 'synced_to_admin',
            failureReason: undefined,
          });
          showToast('Order confirmed with Dera Shanwari kitchen!');
        } else if (serverRes.offline) {
          await updateQueuedCustomerOrderStatusIdb(targetOrderId, 'pending', serverRes.error || 'Offline');
          setOrderHistory(
            updateLocalOrderStatus(targetOrderId, 'pending', {
              pendingSync: true,
              syncStatus: 'pending',
              lastError: undefined,
            }),
          );
          showToast('Server unreachable — order stays saved locally.');
        } else {
          const errMsg = serverRes.error || 'Server rejected order.';
          await updateQueuedCustomerOrderStatusIdb(targetOrderId, 'failed', errMsg);
          setOrderHistory(
            updateLocalOrderStatus(targetOrderId, 'pending', {
              pendingSync: true,
              syncStatus: 'failed',
              lastError: errMsg,
            }),
          );
          void patchSyncHistoryEntry(targetOrderId, {
            syncStatus: 'sync_failed',
            failureReason: errMsg,
          });
          showToast(`Failed: ${errMsg} — Order kept safely; tap Retry after fixing.`);
        }
        await refreshCustomerQueueCounts();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Retry failed';
        await updateQueuedCustomerOrderStatusIdb(targetOrderId, 'failed', msg);
        setOrderHistory(
          updateLocalOrderStatus(targetOrderId, 'pending', {
            pendingSync: true,
            syncStatus: 'failed',
            lastError: msg,
          }),
        );
        await refreshCustomerQueueCounts();
        showToast(`Failed: ${msg}`);
      } finally {
        setRetryingOrderId(null);
      }
    },
    [isOnline, showToast, refreshCustomerQueueCounts],
  );

  // Flush queued customer offline orders automatically when reconnected (skips 'failed' until manual Retry)
  useEffect(() => {
    if (!isOnline) return;
    let cancelled = false;
    const flush = async () => {
      const queued = await listQueuedCustomerOrdersIdb();
      setQueuedCount(queued.length);
      setFailedQueuedCount(queued.filter((q) => q.syncStatus === 'failed').length);
      const pendingOnly = queued.filter((q) => q.syncStatus !== 'failed');
      if (pendingOnly.length === 0) return;

      const conn = await checkServerConnectivity();
      if (!conn.online || cancelled) return;

      let syncedCount = 0;
      for (const next of pendingOnly) {
        if (cancelled) break;
        const orderDoc = next.orderDoc as unknown as Partial<OrderRecord> & {items?: OrderLineItem[]};
        const orderId = String(orderDoc.id || '');
        if (!orderId) continue;
        try {
          if (!next.serverPayload) {
            await updateQueuedCustomerOrderStatusIdb(orderId, 'failed', 'Missing server payload');
            continue;
          }

          const idToken = auth.currentUser ? await auth.currentUser.getIdToken().catch(() => null) : null;
          const serverRes = await submitCustomerOrderToServer(
            next.serverPayload as unknown as ServerOrderCreatePayload,
            {idToken},
          );
          if (serverRes.ok) {
            await removeQueuedCustomerOrderIdb(orderId);
            setOrderHistory(
              updateLocalOrderStatus(serverRes.orderId || orderId, serverRes.status, {
                pendingSync: false,
                syncStatus: 'synced',
                lastError: undefined,
              }),
            );
            void patchSyncHistoryEntry(orderId, {
              serverRecordId: serverRes.orderId || orderId,
              syncStatus: 'synced_to_admin',
              failureReason: undefined,
            });
            syncedCount += 1;
            continue;
          }
          if (!serverRes.ok) {
            // ORDERING-TRUTH: server catalog price ke baghair queued order
            // seedha Firestore nahi jayega. Purani queue entry mehfooz
            // rahegi (catch mein remaining save hota hai), client price
            // par order nahi banega.
            throw new Error('Queued order needs server confirmation. Please call the restaurant.');
          }
        } catch (err) {
          recordOpsError('flush_customer_orders', err);
          const msg = err instanceof Error ? err.message : 'Sync failed';
          const isOff = isOfflineLikeCheckoutError(err);
          await updateQueuedCustomerOrderStatusIdb(orderId, isOff ? 'pending' : 'failed', msg);
          setOrderHistory(
            updateLocalOrderStatus(orderId, 'pending', {
              pendingSync: true,
              syncStatus: isOff ? 'pending' : 'failed',
              lastError: isOff ? undefined : msg,
            }),
          );
          void patchSyncHistoryEntry(orderId, {
            syncStatus: isOff ? 'waiting_for_internet' : 'sync_failed',
            failureReason: msg,
          });
          if (isOff) break;
        }
      }
      await refreshCustomerQueueCounts();
      if (syncedCount > 0) {
        showToast('Saved offline order confirmed with Dera Shanwari kitchen!');
      }
    };
    void flush();
    const onRecover = () => {
      if (typeof navigator !== 'undefined' && navigator.onLine) {
        void flush();
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') onRecover();
    };
    window.addEventListener('focus', onRecover);
    document.addEventListener('visibilitychange', onVisibility);
    const retryId = window.setInterval(onRecover, 15_000);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', onRecover);
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(retryId);
    };
  }, [isOnline, showToast, isOfflineLikeCheckoutError, refreshCustomerQueueCounts]);

  // Subscribe to active tracked order non-PII status updates + fire live Customer notifications (status & rider info)
  useEffect(() => {
    if (!activeTrackOrderId || !isOnline) {
      setLiveTracking(null);
      prevTrackingRef.current = null;
      return;
    }

    prevTrackingRef.current = null;
    let cancelled = false;
    const applyTrackingUpdate = (data: PublicOrderTracking) => {
      if (cancelled) return;
      const prev = prevTrackingRef.current;
      const isSameRider =
        !prev?.riderId || !data.riderId || prev.riderId === data.riderId;
      const merged: PublicOrderTracking = {
        ...(prev && isSameRider ? prev : {}),
        ...data,
        riderId: data.riderId || (isSameRider ? prev?.riderId : undefined),
        riderName: data.riderName || (isSameRider ? prev?.riderName : undefined),
        riderPhone: data.riderPhone || (isSameRider ? prev?.riderPhone : undefined),
        riderLat:
          typeof data.riderLat === 'number' && Number.isFinite(data.riderLat)
            ? data.riderLat
            : isSameRider
              ? prev?.riderLat
              : undefined,
        riderLng:
          typeof data.riderLng === 'number' && Number.isFinite(data.riderLng)
            ? data.riderLng
            : isSameRider
              ? prev?.riderLng
              : undefined,
        riderLocationUpdatedAt:
          data.riderLocationUpdatedAt || (isSameRider ? prev?.riderLocationUpdatedAt : undefined),
        deliveryLat:
          typeof data.deliveryLat === 'number' && Number.isFinite(data.deliveryLat)
            ? data.deliveryLat
            : prev?.deliveryLat,
        deliveryLng:
          typeof data.deliveryLng === 'number' && Number.isFinite(data.deliveryLng)
            ? data.deliveryLng
            : prev?.deliveryLng,
        automationException:
          data.automationException === 'NO_AVAILABLE_RIDER' && (data.riderId || data.riderName)
            ? undefined
            : data.automationException,
      };
      prevTrackingRef.current = merged;
      setLiveTracking(merged);
      setOrderHistory(
        updateLocalOrderStatus(activeTrackOrderId, merged.status, {
          isServed: merged.isServed,
          riderId: merged.riderId,
          riderName: merged.riderName,
          riderPhone: merged.riderPhone,
        }),
      );
      const alert = buildCustomerOrderUpdateNotification(prev, {...merged, id: activeTrackOrderId});
      if (alert) {
        showToast(`${alert.title} — ${alert.body}`);
        void showSystemNotification({
          title: alert.title,
          body: alert.body,
          tag: alert.tag,
          orderId: activeTrackOrderId,
          mode: 'customer',
          url: alert.url,
        });
      }
    };
    const pollSqlTracking = async () => {
      const tracking = await sqlFetchPublicOrderTracking(activeTrackOrderId);
      if (tracking && !cancelled) {
        applyTrackingUpdate(tracking as unknown as PublicOrderTracking);
      }
    };
    void pollSqlTracking();
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void pollSqlTracking();
    }, 4000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [activeTrackOrderId, isOnline, showToast]);

  // Sync signed-in customer's authoritative order history from Supabase
  useEffect(() => {
    if (!customerUid || !isOnline) return;
    let cancelled = false;
    const syncMySupabaseOrders = async () => {
      const rows = await sqlFetchOrders({limit: 40});
      if (!rows || cancelled) return;
      setOrderHistory((prev) => {
        const prevById = new Map<string, LocalCustomerOrderSummary>();
        for (const local of prev) prevById.set(local.id, local);
        const byId = new Map<string, LocalCustomerOrderSummary>();
        for (const r of rows) {
          const rec = r as unknown as OrderRecord;
          if (!rec.id) continue;
          const prevMatch = prevById.get(rec.id);
          byId.set(rec.id, {
            id: rec.id,
            orderNumber: rec.orderNumber || rec.id,
            orderType: rec.orderType || 'delivery',
            tableId: rec.tableId,
            tableLabel: rec.tableLabel,
            paymentMethod: rec.paymentMethod || 'Cash',
            transactionId: rec.transactionId,
            totalPkr: Number(rec.totalPkr || 0),
            status: rec.status || 'new',
            isServed: rec.isServed,
            customerName: rec.customerName || prevMatch?.customerName,
            customerPhone: rec.customerPhone || prevMatch?.customerPhone,
            riderId: rec.riderId,
            riderName: rec.riderName,
            riderPhone: rec.riderPhone,
            items: Array.isArray(rec.items) ? rec.items : [],
            deliveryAddress: rec.deliveryAddress,
            createdAt: toSafeIsoString(rec.createdAt),
            pendingSync: false,
          });
        }
        // Preserve any locally queued / pending-sync orders not yet acknowledged
        for (const local of prev) {
          if (!byId.has(local.id) && local.pendingSync) {
            byId.set(local.id, local);
          }
        }
        const merged = Array.from(byId.values()).sort((a, b) => compareDateDesc(a.createdAt, b.createdAt));
        try {
          localStorage.setItem('dera_shanwari_customer_orders_v1', JSON.stringify(merged.slice(0, 40)));
        } catch {
          // ignore storage quota errors
        }
        return merged;
      });
    };
    void syncMySupabaseOrders();
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void syncMySupabaseOrders();
    }, 12_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [customerUid, isOnline]);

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

  useEffect(() => {
    if (dishDeepLinkDoneRef.current || menuItems.length === 0 || typeof window === 'undefined') return;
    const dishId = parseDishIdParam(window.location.search);
    if (!dishId) { dishDeepLinkDoneRef.current = true; return; }
    const dish = menuItems.find((m) => m.id === dishId);
    if (!dish) return;
    dishDeepLinkDoneRef.current = true;
    if ((dish as {available?: boolean}).available !== false) openDishModal(dish);
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('dish');
      window.history.replaceState({}, '', url.toString());
    } catch { /* link saaf na ho to bhi dish khul gaya hai */ }
  }, [menuItems, openDishModal]);

  const handleShareDish = useCallback(async (dish: MenuItem) => {
    const url = typeof window === 'undefined' ? null : buildDishShareUrl(window.location.origin, window.location.pathname, dish.id);
    const result = await shareDish(
      {name: dish.name, language: appLanguage, url},
      {
        share: typeof navigator !== 'undefined' && 'share' in navigator ? (d) => navigator.share(d) : undefined,
        writeClipboard: typeof navigator !== 'undefined' && navigator.clipboard ? (t) => navigator.clipboard.writeText(t) : undefined,
      },
    );
    if (result === 'copied') showToast(pickText(appLanguage, 'Link copied', 'لنک نقل ہو گیا'));
    else if (result === 'failed') showToast(pickText(appLanguage, 'Could not share. Please try again.', 'شیئر نہیں ہو سکا۔ دوبارہ کوشش کریں۔'));
  }, [appLanguage, showToast]);

  const getDishTotalQtyInCart = useCallback(
    (itemId: string): number => {
      let total = 0;
      for (const [key, q] of Object.entries(cart ?? {})) {
        if (key === itemId || key.startsWith(`${itemId}::`)) {
          total += q || 0;
        }
      }
      return total;
    },
    [cart],
  );

  const adjustCart = (cartKey: string, delta: number) => {
    if (delta > 0) {
      setJustAddedKey(cartKey);
      if (justAddedTimerRef.current) window.clearTimeout(justAddedTimerRef.current);
      justAddedTimerRef.current = window.setTimeout(() => setJustAddedKey(null), 460);
    }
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
    for (const [cartKey, qty] of Object.entries(cart ?? {})) {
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
    return Object.entries(cart ?? {})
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
    for (const [cartKey, qty] of Object.entries(cart ?? {})) {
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
      try {
        for (const candidate of candidates) {
          const snap = await getDoc(doc(db, 'tables', candidate));
          if (cancelled) return;
          if (snap.exists()) {
            const raw = snap.data() as Record<string, unknown>;
            // Fix Team E: QR customer ko sirf public field, reservation
            // naam/phone kabhi nahi. Reserved table par bhi verified
            // table aur activeOrderId milega.
            const resolved = publicQrTableFromDoc(snap.id, raw, dineInTable);
            const numStr = resolved.number;
            setVerifiedQrTable(resolved);
            setDineInTable(numStr || dineInTable);
            if (typeof resolved.guestCount === 'number' && resolved.guestCount >= 1) {
              setDineInGuests(resolved.guestCount);
            }
            setOrderType('dine_in');
            setQrTableLookupState('valid');
            setQrTableError(null);
            unsubTable = onSnapshot(doc(db, 'tables', resolved.id), (liveSnap) => {
              if (!liveSnap.exists() || cancelled) return;
              const lr = liveSnap.data() as Record<string, unknown>;
              setVerifiedQrTable(publicQrTableFromDoc(liveSnap.id, lr, resolved.number));
            });
            return;
          }
        }
        setQrTableLookupState('valid');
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

  // Unlock QR Dine-In: allow customers to freely shift tables or cancel dine-in at any time
  const handleShiftDineInTable = useCallback(
    (nextTableNum: string) => {
      const clean = String(nextTableNum || '').trim();
      if (!clean) return;
      setDineInTable(clean);
      setQrTableToken(null);
      setOrderType('dine_in');
      if (qrDetectedTable || qrRequestedTableId) {
        setQrRequestedTableId(null);
        setQrDetectedTable(clean);
        try {
          const url = new URL(window.location.href);
          url.searchParams.delete('tableId');
          url.searchParams.set('table', clean);
          window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
        } catch {
          // ignore URL history errors
        }
      }
      showToast(`Switched to ${formatTableBadgeLabel(clean)}`);
    },
    [qrDetectedTable, qrRequestedTableId],
  );

  const handleCancelDineInQr = useCallback(() => {
    setQrDetectedTable(null);
    setQrRequestedTableId(null);
    setQrTableToken(null);
    setVerifiedQrTable(null);
    setQrTableLookupState('idle');
    setQrTableError(null);
    setOrderType('delivery');
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('table');
      url.searchParams.delete('tableId');
      const qs = url.searchParams.toString();
      window.history.replaceState({}, '', `${url.pathname}${qs ? `?${qs}` : ''}${url.hash}`);
    } catch {
      // ignore URL history errors
    }
    showToast('Dine-In cancelled · Switched to Delivery');
  }, []);

  const handlePlaceOrder = async (placeOptions?: {viaChatbot?: boolean}) => {
    if (submitLockRef.current || submitting) return;
    const isViaChatbot = Boolean(placeOptions?.viaChatbot || view === 'ai_chat');
    setCheckoutError(null);
    if (settings.pauseOnlineOrders) {
      setCheckoutError(
        settings.pauseOnlineOrdersMessage?.trim() ||
          'Online ordering is temporarily paused. Please try again shortly.',
      );
      return;
    }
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

    // Refresh cached menu prices & availability silently before final submission when online & cache > 2 min old
    if (isOnline) {
      const syncedMs = catalogSyncedAt ? Date.parse(catalogSyncedAt) : 0;
      const isCatalogStale = !Number.isFinite(syncedMs) || Date.now() - syncedMs > 2 * 60 * 1000;
      if (isCatalogStale) {
        try {
          const freshItemsSnap = await Promise.race([
            getDocs(query(collection(db, 'menuItems'), limit(300))),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 2000)),
          ]);
          if (freshItemsSnap && freshItemsSnap.docs.length > 0) {
            const freshAll = freshItemsSnap.docs.map((d) =>
              applyDefaultCatalogVariants({id: d.id, ...(d.data() as Omit<MenuItem, 'id'>)}),
            );
            const freshById = new Map(freshAll.map((m) => [m.id, m]));
            const unavailableNames: string[] = [];
            const priceChangedNames: string[] = [];
            for (const line of cartLines) {
              if (!line.itemId || line.itemId.startsWith('offer::')) continue;
              const live = freshById.get(line.itemId);
              if (!live || live.available === false) {
                unavailableNames.push(line.name);
                continue;
              }
              const hasVariantOrModifiers =
                line.lineId.includes('::') || (Array.isArray(line.modifiers) && line.modifiers.length > 0);
              if (!hasVariantOrModifiers && Number.isFinite(live.pricePkr) && live.pricePkr !== line.unitPricePkr) {
                priceChangedNames.push(`${line.name} (now ${formatPkr(live.pricePkr)})`);
              }
            }
            const availableList = freshAll.filter((m) => m.available !== false);
            if (availableList.length > 0) {
              const nowRefIso = new Date().toISOString();
              setMenuItems(availableList);
              setCatalogSyncedAt(nowRefIso);
              writePublicCatalogCache({
                categories: catalogStateRef.current.categories,
                menuItems: availableList,
                settings: catalogStateRef.current.settings,
                cachedAt: nowRefIso,
              });
            }
            if (unavailableNames.length > 0) {
              setCheckoutError(
                `Sorry, these dishes are currently unavailable: ${unavailableNames.join(', ')}. Please remove them before placing your order.`,
              );
              return;
            }
            if (priceChangedNames.length > 0) {
              setCheckoutError(
                `Menu prices were updated: ${priceChangedNames.join(', ')}. Please review your refreshed cart total and tap Place Order again.`,
              );
              return;
            }
          }
        } catch {
          // Proceed cleanly — backend POST /api/orders/create recomputes authoritative totals anyway
        }
      }
    }

    const activeAddr = isEditingAddress ? addrForm : savedAddress || addrForm;
    const trimmedName = activeAddr.name.trim();
    const trimmedPhone = activeAddr.phone.trim();

    if (orderType !== 'dine_in') {
      if (!trimmedName) {
        setAddressPanelOpen(true);
        setIsEditingAddress(true);
        setCheckoutError('Please enter your name.');
        return;
      }
      if (!trimmedPhone) {
        setAddressPanelOpen(true);
        setIsEditingAddress(true);
        setCheckoutError('Please enter your mobile number.');
        return;
      }
      if (orderType === 'delivery' && !activeAddr.address.trim()) {
        setAddressPanelOpen(true);
        setIsEditingAddress(true);
        setCheckoutError('Please enter your delivery address or tap "Share Location".');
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
      setPaymentPanelOpen(true);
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

    const canonicalOrderSource = normalizeCanonicalOrderSource(
      isViaChatbot ? 'CUSTOMER_AI_CHATBOT' : 'customer_web',
      orderType,
      orderType === 'dine_in' ? resolvedTableId : undefined,
    );
    const resolvedOpMode = resolveOperationalMode({
      orderSource: canonicalOrderSource,
      orderType,
      tableId: orderType === 'dine_in' ? resolvedTableId : undefined,
    });

    const cleanOrderDoc: Record<string, unknown> = {
      id: orderId,
      orderNumber,
      idempotencyKey: orderId,
      channel: 'customer_web',
      orderSource: canonicalOrderSource,
      operationalMode: resolvedOpMode,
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
      paymentStatus: isDigitalProofProvided ? 'verification_pending' : 'unpaid',
      paymentVerificationStatus,
      codCollectionStatus,
      ...(auth.currentUser?.uid ? {customerUid: auth.currentUser.uid} : {}),
      notes: combinedNote.slice(0, 300),
      createdAt: nowIso,
      createdAtTs: serverTimestamp(),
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
      ...(auth.currentUser?.uid ? {customerUid: auth.currentUser.uid} : {}),
      paymentMethod: paymentMethodLabel,
      paymentStatus: isDigitalProofProvided ? 'verification_pending' : 'unpaid',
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
      createdAtTs: serverTimestamp(),
      updatedAt: nowIso,
    };

    const serverOrderPayload = buildServerOrderCreatePayload({
      clientOrderId: orderId,
      orderType,
      orderSource: canonicalOrderSource,
      customerName: effectiveName.slice(0, 120),
      customerPhone: effectivePhone.slice(0, 32),
      deliveryAddress: orderType === 'delivery' ? savedProfile.address.slice(0, 400) : undefined,
      deliveryAddressLabel: orderType === 'delivery' ? savedProfile.label : undefined,
      deliveryInstructions:
        orderType === 'delivery' && savedProfile.instructions
          ? savedProfile.instructions.slice(0, 300)
          : undefined,
      deliveryLat:
        orderType === 'delivery' && isValidLatLng(savedProfile.lat, savedProfile.lng)
          ? (savedProfile.lat as number)
          : undefined,
      deliveryLng:
        orderType === 'delivery' && isValidLatLng(savedProfile.lat, savedProfile.lng)
          ? (savedProfile.lng as number)
          : undefined,
      locationMapUrl:
        orderType === 'delivery' && isValidLatLng(savedProfile.lat, savedProfile.lng)
          ? buildGoogleMapsUrl(savedProfile.lat as number, savedProfile.lng as number)
          : undefined,
      tableId: orderType === 'dine_in' ? resolvedTableId : undefined,
      tableLabel: orderType === 'dine_in' ? tableBadge.slice(0, 40) : undefined,
      guestCount: orderType === 'dine_in' ? safeGuests : undefined,
      qrTableToken: orderType === 'dine_in' && qrTableToken ? qrTableToken : undefined,
      paymentMethod: paymentMethodLabel,
      transactionId: transactionId.trim() ? transactionId.trim().slice(0, 80) : undefined,
      paymentProofDataUrl: paymentProofDataUrl ? paymentProofDataUrl.slice(0, 440000) : undefined,
      notes: combinedNote.slice(0, 300),
      cartLines,
    });

    let finalOrderId = orderId;
    let finalOrderNumber = orderNumber;
    let finalTotalPkr = grandTotalPkr;
    let finalItems = taggedItems;
    let finalStatus: OrderRecord['status'] = 'pending';
    let mergedIntoExistingBill = false;
    let savedOffline = !isOnline;
    let syncStatus: 'pending' | 'syncing' | 'synced' | 'failed' = isOnline ? 'pending' : 'pending';
    let syncErrorMsg: string | undefined;

    const ownActiveTableOrder =
      orderType === 'dine_in' &&
      qrTableHasActiveBill(verifiedQrTable) &&
      verifiedQrTable?.activeOrderId
        ? orderHistory.find(
            (o) =>
              o.id === verifiedQrTable.activeOrderId &&
              !['completed', 'cancelled'].includes(o.status),
          )
        : undefined;

    // RULE 1: ALWAYS write order to IndexedDB queue FIRST BEFORE any network call!
    if (!ownActiveTableOrder) {
      await enqueueCustomerOrderIdb({
        orderId,
        orderDoc: cleanOrderDoc,
        trackingDoc,
        serverPayload: serverOrderPayload as unknown as Record<string, unknown>,
        syncStatus: 'pending',
        queuedAt: nowIso,
      });
      await refreshCustomerQueueCounts();
    }

    if (isOnline) {
      try {
        if (ownActiveTableOrder) {
          console.info('[CustomerCheckout] merging QR table items into Supabase order', {
            orderId: ownActiveTableOrder.id,
            tableId: resolvedTableId,
            addedItems: taggedItems.length,
          });
          const mergeRes = await sqlMergeCustomerTableItems({
            orderId: ownActiveTableOrder.id,
            tableId: resolvedTableId,
            qrTableToken: qrTableToken || undefined,
            guestCount: safeGuests,
            notes: combinedNote || undefined,
            items: taggedItems as unknown as Array<Record<string, unknown>>,
          });
          if (mergeRes.ok) {
            mergedIntoExistingBill = true;
            finalOrderId = mergeRes.orderId || ownActiveTableOrder.id;
            finalOrderNumber = mergeRes.orderNumber || ownActiveTableOrder.orderNumber;
            finalTotalPkr = mergeRes.totalPkr ?? ownActiveTableOrder.totalPkr + grandTotalPkr;
            finalItems = (mergeRes.items as OrderLineItem[]) || [...ownActiveTableOrder.items, ...taggedItems];
            savedOffline = false;
          } else if (mergeRes.fallbackAllowed) {
            // ORDERING-TRUTH: server catalog price confirm na ho to client
            // total se bill nahi badlega. Item cart mein mehfooz hai.
            submitLockRef.current = false;
            setSubmitting(false);
            setCheckoutError('Could not confirm item prices right now. Please ask Counter to add these items.');
            return;
          } else {
            submitLockRef.current = false;
            setSubmitting(false);
            setCheckoutError(mergeRes.error || 'Could not add items to active table bill.');
            return;
          }
        } else {
          // Primary production checkout path: Server-authoritative POST /api/orders/create -> Supabase
          console.info('[CustomerCheckout] submitting order to backend', {
            orderId,
            orderType,
            itemCount: cartLines.length,
          });
          const idToken = auth.currentUser ? await auth.currentUser.getIdToken().catch(() => null) : null;
          const serverRes = await submitCustomerOrderToServer(serverOrderPayload, {idToken});

          if (serverRes.ok) {
            // RULE 1: Remove from IndexedDB queue ONLY after server confirms!
            await removeQueuedCustomerOrderIdb(orderId);
            await refreshCustomerQueueCounts();
            console.info('[CustomerCheckout] order confirmed by database', {
              orderId: serverRes.orderId,
              orderNumber: serverRes.orderNumber,
              duplicate: Boolean(serverRes.duplicate),
            });
            finalOrderId = serverRes.orderId;
            finalOrderNumber = serverRes.orderNumber;
            finalTotalPkr = serverRes.totalPkr;
            finalStatus = serverRes.status;
            if (Array.isArray(serverRes.items) && serverRes.items.length > 0) {
              finalItems = serverRes.items;
            }
            savedOffline = false;
            syncStatus = 'synced';
          } else if (serverRes.offline) {
            console.warn('[CustomerCheckout] offline during checkout, queueing locally', {orderId});
            savedOffline = true;
          } else if (serverRes.fallbackAllowed) {
            // ORDERING-TRUTH: static host par bhi client price se seedha
            // Firestore order nahi. Server na mile to saaf error.
            submitLockRef.current = false;
            setSubmitting(false);
            setCheckoutError('Online ordering is not available right now. Please call the restaurant to place your order.');
            return;
          } else {
            // RULE 2: Server rejected — NEVER delete order from IndexedDB! Mark Failed & show Retry!
            const errMsg = serverRes.error || 'Could not place order right now. Please check your details.';
            console.warn('[CustomerCheckout] order rejected by backend — keeping in IndexedDB as failed', {
              orderId,
              statusCode: serverRes.statusCode,
              error: errMsg,
            });
            await updateQueuedCustomerOrderStatusIdb(orderId, 'failed', errMsg);
            await refreshCustomerQueueCounts();
            savedOffline = true;
            syncStatus = 'failed';
            syncErrorMsg = errMsg;
            setCheckoutError(`${errMsg} — Order saved locally as Failed. You can Retry from Order Tracker.`);
          }
        }
      } catch (fbErr) {
        if (isOfflineLikeCheckoutError(fbErr)) {
          savedOffline = true;
          syncStatus = 'pending';
        } else {
          const errMsg =
            fbErr instanceof Error ? fbErr.message : 'Could not place order right now. Please try again.';
          recordOpsError('customer_place_order', fbErr);
          if (!ownActiveTableOrder) {
            await updateQueuedCustomerOrderStatusIdb(orderId, 'failed', errMsg);
            await refreshCustomerQueueCounts();
          }
          savedOffline = true;
          syncStatus = 'failed';
          syncErrorMsg = errMsg;
          setCheckoutError(`${errMsg} — Order saved locally as Failed.`);
        }
      }
    }

    const localSummary: LocalCustomerOrderSummary = {
      id: finalOrderId,
      orderNumber: finalOrderNumber,
      orderType,
      tableId: orderType === 'dine_in' ? resolvedTableId : undefined,
      tableLabel: orderType === 'dine_in' ? `${tableBadge} (${safeGuests} guests)` : undefined,
      paymentMethod: paymentMethodLabel,
      transactionId: transactionId.trim() || undefined,
      totalPkr: finalTotalPkr,
      status: finalStatus,
      items: finalItems,
      deliveryAddress: orderType === 'delivery' ? savedProfile.address : undefined,
      customerName: effectiveName || undefined,
      customerPhone: effectivePhone || undefined,
      createdAt: nowIso,
      pendingSync: savedOffline,
      syncStatus,
      lastError: syncErrorMsg,
    };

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
    setCartModifiers({});
    try {
      localStorage.removeItem(CUSTOMER_CART_STORAGE_KEY);
    } catch {
      // ignore
    }
    void deleteScopedCacheEntry('public', 'customer_cart', 'cart');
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

  // Autonomous AI Agent action executor for Customer Portal
  const aiAutoPlacePendingRef = useRef(false);
  const [aiAutoPlaceTick, setAiAutoPlaceTick] = useState(0);

  useEffect(() => {
    if (!aiAutoPlacePendingRef.current) return;
    if (cartLines.length === 0) {
      aiAutoPlacePendingRef.current = false;
      aiPlaceViaChatbotRef.current = false;
      return;
    }
    const viaBot = aiPlaceViaChatbotRef.current;
    aiAutoPlacePendingRef.current = false;
    aiPlaceViaChatbotRef.current = false;
    void handlePlaceOrder({viaChatbot: viaBot});
  }, [aiAutoPlaceTick, cartLines.length]);

  const handleCustomerAiActions = async (
    actions: AgentActionPayload[],
    meta?: {paymentProofDataUrl?: string | null},
  ): Promise<AgentActionResult[]> => {
    const results: AgentActionResult[] = [];
    if (meta?.paymentProofDataUrl) {
      setPaymentProofDataUrl(meta.paymentProofDataUrl);
    }

    for (const act of actions) {
      if (act.type === 'navigate') {
        const t = (act.target || '').toLowerCase();
        if (t === 'menu' || t === 'home') {
          setView('home');
          results.push({type: act.type, ok: true, summary: 'Opened Menu'});
        } else if (t === 'cart' || t === 'checkout') {
          setView('cart');
          results.push({type: act.type, ok: true, summary: 'Opened Cart'});
        } else if (t === 'offers' || t === 'deals') {
          setView('offers');
          results.push({type: act.type, ok: true, summary: 'Opened Offers'});
        } else if (t === 'favorites' || t === 'saved') {
          setView('favorites');
          results.push({type: act.type, ok: true, summary: 'Opened Favorites'});
        } else if (t === 'orders' || t === 'history' || t === 'track') {
          setView('track');
          results.push({type: act.type, ok: true, summary: 'Opened My Orders'});
        } else if (t === 'settings' || t === 'profile') {
          setView('settings');
          results.push({type: act.type, ok: true, summary: 'Opened Profile'});
        }
        continue;
      }

      if (act.type === 'search_menu' && act.query) {
        setSearchQuery(act.query);
        setView('home');
        results.push({type: act.type, ok: true, summary: `Searched "${act.query}"`});
        continue;
      }

      if (act.type === 'add_to_cart' && act.itemName) {
        const matched = findBestMenuItemMatch(act.itemName, menuItems);
        if (matched) {
          const qty = Math.max(1, act.quantity || 1);
          const wantedVar = (act.variantLabel || act.variantName || '').trim().toLowerCase();
          const selectableOpts = getSelectableDishOptions(matched);
          const matchedOpt = wantedVar
            ? selectableOpts.find(
                (o) =>
                  o.label.toLowerCase() === wantedVar ||
                  o.label.toLowerCase().includes(wantedVar) ||
                  wantedVar.includes(o.label.toLowerCase()),
              ) || selectableOpts[0]
            : selectableOpts[0];
          addDishSelectionToCart(matched, matchedOpt?.variant || null, qty);
          results.push({
            type: act.type,
            ok: true,
            summary: matchedOpt
              ? `Added ${qty}× ${matched.name} (${matchedOpt.label})`
              : `Added ${qty}× ${matched.name}`,
          });
        } else {
          results.push({type: act.type, ok: false, summary: `"${act.itemName}" not found in menu`});
        }
        continue;
      }

      if (act.type === 'remove_from_cart' && act.itemName) {
        const matched = findBestMenuItemMatch(act.itemName, menuItems);
        if (matched) {
          const key = Object.keys(cart).find((k) => k === matched.id || k.startsWith(`${matched.id}::`));
          if (key) {
            adjustCart(key, -(act.quantity || 99));
            results.push({type: act.type, ok: true, summary: `Removed ${matched.name}`});
          } else {
            results.push({type: act.type, ok: false, summary: `${matched.name} was not in cart`});
          }
        }
        continue;
      }

      if (act.type === 'clear_cart') {
        setCart({});
        results.push({type: act.type, ok: true, summary: 'Cleared cart'});
        continue;
      }

      if (act.type === 'set_order_details') {
        if (act.orderType) setOrderType(act.orderType);
        if (act.tableNumber) {
          setDineInTable(String(act.tableNumber));
          setOrderType('dine_in');
        }
        if (act.guestCount) setDineInGuests(act.guestCount);
        if (act.customerName || act.customerPhone || act.deliveryAddress) {
          setAddrForm((prev) => {
            const next = {
              ...prev,
              name: act.customerName?.trim() || prev.name,
              phone: act.customerPhone?.trim() || prev.phone,
              address: act.deliveryAddress?.trim() || prev.address,
              updatedAt: new Date().toISOString(),
            };
            if (next.name && next.phone) {
              writeSavedCustomerAddress(next);
              setSavedAddress(next);
            }
            return next;
          });
        }
        if (act.paymentMethod) {
          const pm = act.paymentMethod.toLowerCase();
          if (pm.includes('easy')) setPaymentMethod('EasyPaisa');
          else if (pm.includes('jazz')) setPaymentMethod('JazzCash');
          else if (pm.includes('bank') || pm.includes('online') || pm.includes('raast')) setPaymentMethod('Bank Transfer');
          else setPaymentMethod('Cash on Delivery');
        }
        if (act.transactionId) {
          setTransactionId(act.transactionId.trim().slice(0, 80));
        }
        results.push({type: act.type, ok: true, summary: 'Updated order & payment details'});
        continue;
      }

      if (act.type === 'place_order') {
        aiPlaceViaChatbotRef.current = true;
        aiAutoPlacePendingRef.current = true;
        setView('cart');
        setAiAutoPlaceTick((n) => n + 1);
        results.push({type: act.type, ok: true, summary: 'Submitting order to Counter & Kitchen'});
        continue;
      }

      if (act.type === 'add_items_to_active_order' && act.itemName) {
        const matched = findBestMenuItemMatch(act.itemName, menuItems);
        const activeOrd = orderHistory.find(
          (o) =>
            !['completed', 'delivered', 'cancelled'].includes(o.status) &&
            (!act.orderRef ||
              o.orderNumber.toLowerCase().includes(act.orderRef.toLowerCase()) ||
              o.id === act.orderRef),
        );
        if (!matched) {
          results.push({type: act.type, ok: false, summary: `"${act.itemName}" not found`});
          continue;
        }
        if (!activeOrd) {
          const qty = Math.max(1, act.quantity || 1);
          addDishSelectionToCart(matched, null, qty);
          results.push({
            type: act.type,
            ok: true,
            summary: `No active order found — added ${qty}× ${matched.name} to cart`,
          });
          continue;
        }
        try {
          const qty = Math.max(1, act.quantity || 1);
          // ORDERING-TRUTH: AI add-item bhi server catalog price se.
          // Client sirf itemId aur quantity bhejta hai, price/total nahi.
          const mergeRes = await sqlMergeCustomerTableItems({
            orderId: activeOrd.id,
            qrTableToken: qrTableToken || undefined,
            tableId:
              activeOrd.tableId ||
              (activeOrd.orderType === 'dine_in' ? qrRequestedTableId || undefined : undefined),
            items: [{itemId: matched.id, quantity: qty}],
          });
          if (!mergeRes.ok) {
            throw new Error(mergeRes.error || 'Could not confirm item price. Please ask Counter to add this item.');
          }
          const mergedItems = (mergeRes.items as OrderLineItem[]) || activeOrd.items;
          const mergedTotal = typeof mergeRes.totalPkr === 'number' ? mergeRes.totalPkr : activeOrd.totalPkr;
          setOrderHistory((prev) =>
            prev.map((o) =>
              o.id === activeOrd.id
                ? {...o, items: mergedItems, totalPkr: mergedTotal}
                : o,
            ),
          );
          showToast(`Added ${qty}\u00d7 ${matched.name} to #${activeOrd.orderNumber}`);
          results.push({
            type: act.type,
            ok: true,
            summary: `Added ${qty}\u00d7 ${matched.name} to #${activeOrd.orderNumber}`,
          });
        } catch (err) {
          results.push({
            type: act.type,
            ok: false,
            summary: err instanceof Error ? err.message : 'Could not update active order',
          });
        }
      }
    }
    return results;
  };

  const handleResubmitPaymentProof = async (orderId: string) => {
    if (!resubmitTid.trim() && !resubmitProofUrl) {
      showToast('Please paste your new Transaction ID (TID) or attach payment screenshot.');
      return;
    }
    setResubmittingProof(true);
    try {
      // K1 + Team 3: TID server registry se guzregi, aur server sirf order
      // wale customer ko proof badalne dega. Is liye login token aur order
      // wala mobile number saath jata hai, screenshot data URL apni jagah.
      const idToken = auth.currentUser ? await auth.currentUser.getIdToken().catch(() => null) : null;
      const proofRes = await fetch(`/api/orders/${encodeURIComponent(orderId)}/payment-proof`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(idToken ? {Authorization: `Bearer ${idToken}`} : {}),
        },
        body: JSON.stringify({
          transactionId: resubmitTid.trim() || undefined,
          paymentProofDataUrl: resubmitProofUrl || undefined,
          customerPhone: savedAddress?.phone || addrForm.phone || undefined,
        }),
      });
      const proofData = (await proofRes.json().catch(() => ({}))) as {ok?: boolean; error?: string};
      if (!proofRes.ok || !proofData.ok) {
        throw new Error(proofData.error || 'Could not submit payment proof.');
      }
      setResubmitTid('');
      setResubmitProofUrl('');
      showToast('New payment proof submitted — awaiting Admin verification.');
    } catch (err) {
      recordOpsError('resubmit_payment_proof', err);
      showToast(err instanceof Error ? err.message : 'Could not submit payment proof.');
    } finally {
      setResubmittingProof(false);
    }
  };

  const handleCustomerCancelOrder = async (orderId: string) => {
    setCancellingOrder(true);
    try {
      const idToken = auth.currentUser ? await auth.currentUser.getIdToken().catch(() => null) : null;
      const serverCancel = await cancelCustomerOrderOnServer({
        orderId,
        reason: 'Cancelled by customer within 5-minute window',
        idToken,
      });

      if (!serverCancel.ok) {
        showToast(serverCancel.error || 'Unable to cancel order.');
        return;
      }

      setOrderHistory(updateLocalOrderStatus(orderId, 'cancelled'));
      setLiveTracking((prev) => (prev ? {...prev, status: 'cancelled'} : prev));
      showToast('Order cancelled within 5-minute window.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to cancel order.');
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

  useEffect(() => {
    if (!activeOrderSummary) return;
    const wait = formatElapsedOrderWait(activeOrderSummary.createdAt);
    setComplaintReason(
      resolveDefaultComplaintReason(
        activeOrderSummary,
        wait.elapsedMinutes,
        settings.prepTargetMinutes || 25,
      ),
    );
    setComplaintPhoneOverride(
      activeOrderSummary.customerPhone || savedAddress?.phone || addrForm.phone || '',
    );
    setComplaintNote('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeOrderSummary?.id]);

  const handleSendWhatsAppComplaint = (
    order: LocalCustomerOrderSummary,
    opts?: {reason?: ComplaintReasonKey; phone?: string; note?: string},
  ) => {
    const phone = String(
      opts?.phone ?? order.customerPhone ?? savedAddress?.phone ?? addrForm.phone ?? '',
    ).trim();
    const customerName = String(
      order.customerName ?? savedAddress?.name ?? addrForm.name ?? '',
    ).trim();
    const msg = buildWhatsAppOrderComplaintMessage({
      order,
      customerPhone: phone,
      customerName,
      reason: opts?.reason,
      customerNote: opts?.note,
      trackedStatus: activeOrderSummary?.id === order.id ? trackedStatus : order.status,
      nowMs: Date.now(),
      prepTargetMinutes: settings.prepTargetMinutes || 25,
    });
    const target = toWhatsAppNumber(settings.officialWhatsApp || settings.phone || '');
    const url = target
      ? `https://wa.me/${target}?text=${encodeURIComponent(msg)}`
      : `https://wa.me/?text=${encodeURIComponent(msg)}`;
    const link = document.createElement('a');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.click();
    showToast(
      target
        ? 'WhatsApp opened with verified order complaint details!'
        : 'WhatsApp opened — choose restaurant contact to send verified complaint.',
    );
  };

  const handleExportSingleOrderProof = (order: LocalCustomerOrderSummary) => {
    const cleanNo = cleanOrderNumberLabel(order.orderNumber).replace(/[^a-zA-Z0-9_-]+/g, '-');
    const content = buildCustomerOrderExportText({
      order,
      customerPhone: order.customerPhone || savedAddress?.phone || addrForm.phone || '',
      customerName: order.customerName || savedAddress?.name || addrForm.name || '',
      trackedStatus: activeOrderSummary?.id === order.id ? trackedStatus : order.status,
      nowMs: Date.now(),
    });
    downloadOrderProofTextFile(`dera-shanwari-order-${cleanNo}-proof.txt`, content);
    showToast('Order proof exported!');
  };

  const handleExportAllOrdersProof = () => {
    if (orderHistory.length === 0) {
      showToast('No orders to export yet.');
      return;
    }
    const dateStamp = new Date().toISOString().slice(0, 10);
    const content = buildCustomerOrdersBatchExportText(
      orderHistory,
      {
        name: savedAddress?.name || addrForm.name || '',
        phone: savedAddress?.phone || addrForm.phone || '',
      },
      Date.now(),
    );
    downloadOrderProofTextFile(`dera-shanwari-orders-proof-${dateStamp}.txt`, content);
    showToast(`Exported ${orderHistory.length} order proof(s)!`);
  };

  const isDineInTrackedOrder =
    (liveTracking?.orderType || activeOrderSummary?.orderType) === 'dine_in';
  const trackedStatus: OrderRecord['status'] | 'served' =
    liveTracking?.status || activeOrderSummary?.status || 'pending';
  const trackedIsServed = Boolean(liveTracking?.isServed || activeOrderSummary?.isServed || trackedStatus === 'served');
  const trackedStepIdx = useMemo(() => {
    if (isDineInTrackedOrder) {
      return resolveDineInTrackingStepIndex({
        status: trackedStatus,
        isServed: trackedIsServed,
      });
    }
    if (trackedStatus === 'accepted') return 0;
    if (trackedStatus === 'completed' || trackedStatus === 'served') return 4;
    const idx = STATUS_STEPS.findIndex((s) => s.key === trackedStatus);
    return idx >= 0 ? idx : 0;
  }, [isDineInTrackedOrder, trackedStatus, trackedIsServed]);

  // Combine public + locally submitted reviews & compute dish ratings
  const allReviews = useMemo(() => {
    const map = new Map<string, OrderReview>();
    for (const r of publicReviews) map.set(r.orderId || r.id, r);
    for (const r of Object.values(mySubmittedReviews ?? {})) map.set(r.orderId || r.id, r);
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
      try {
        await setDoc(doc(db, 'orderReviews', payload.id), payload, {merge: true});
      } catch (err) {
        recordOpsError('submit_review', err);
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
                  <div className="text-xs font-bold text-orange-600 tabular-nums">
                    {line.quantity} x {formatPkr(Math.round(line.lineTotalPkr / Math.max(1, line.quantity)))}
                    {' = '}
                    {formatPkr(line.lineTotalPkr)}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => adjustCart(line.lineId, -line.quantity)}
                    className="w-10 h-10 rounded-full border border-rose-500/40 text-rose-500 flex items-center justify-center cursor-pointer"
                    aria-label={`Remove ${line.name} from cart`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => adjustCart(line.lineId, -1)}
                    className="w-10 h-10 rounded-full bg-white border border-stone-200 flex items-center justify-center text-stone-700 cursor-pointer"
                    aria-label={`Remove one ${line.name}`}
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <span className="w-6 text-center text-sm font-extrabold text-stone-900 tabular-nums" aria-live="polite">
                    {line.quantity}
                  </span>
                  <button
                    type="button"
                    onClick={() => adjustCart(line.lineId, 1)}
                    className={`w-10 h-10 rounded-full bg-gradient-to-r from-[#EA580C] to-[#DC2626] text-white flex items-center justify-center cursor-pointer ${justAddedKey === line.lineId ? 'ds-cart-bounce' : ''}`}
                    aria-label={`Add one ${line.name}`}
                  >
                    <Plus className="w-4 h-4" />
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

      {/* DINE-IN TABLE (UNLOCKED: SHIFT TABLE + CANCEL DINE-IN) OR COLLAPSIBLE ADDRESS BUTTON */}
      {orderType === 'dine_in' ? (
        <div className="rounded-2xl bg-stone-50/90 border border-stone-200 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-orange-600 text-white font-bold flex items-center justify-center shrink-0">
                <QrCode className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-extrabold text-stone-900 truncate">
                  Dine-In · {formatTableBadgeLabel(verifiedQrTable?.number || dineInTable)}
                  {verifiedQrTable?.floorName ? ` (${verifiedQrTable.floorName})` : ''}
                </div>
                <div className="text-[11px] text-emerald-700 font-medium truncate">
                  {qrTableHasActiveBill(verifiedQrTable)
                    ? 'Active table bill · Adding to current bill'
                    : 'Shift table anytime or cancel dine-in'}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={handleCancelDineInQr}
              data-testid="cart-cancel-dinein-btn"
              className="h-8 px-2.5 rounded-xl bg-white border border-rose-200 text-rose-600 hover:bg-rose-50 text-[11px] font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>Cancel Dine-In</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white border border-stone-200 p-2.5 text-xs">
            <label className="flex items-center gap-2 font-semibold text-stone-700">
              <span>Shift Table:</span>
              <select
                value={verifiedQrTable?.number || dineInTable}
                onChange={(e) => handleShiftDineInTable(e.target.value)}
                aria-label="Select Dining Table"
                data-testid="cart-shift-table-select"
                className="h-8 px-2.5 rounded-lg bg-stone-50 border border-stone-200 text-stone-900 font-bold cursor-pointer"
              >
                {tableOptions.map((num) => (
                  <option key={num} value={num}>
                    {formatTableBadgeLabel(num)}
                  </option>
                ))}
              </select>
            </label>

            <div className="inline-flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-orange-600 shrink-0" />
              <span className="text-[11px] font-semibold text-stone-600">Guests:</span>
              <button
                type="button"
                onClick={() => setDineInGuests((g) => Math.max(1, g - 1))}
                aria-label="Decrease guests"
                className="w-7 h-7 rounded-lg bg-stone-100 border border-stone-200 flex items-center justify-center text-stone-800 font-bold cursor-pointer"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span className="min-w-[24px] text-center font-extrabold text-xs text-stone-950 tabular-nums">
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

          <div className="flex items-center gap-1.5 px-1 text-[11px] font-medium text-emerald-700">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>No name or phone required — order goes straight to your table.</span>
          </div>
        </div>
      ) : (
        <div className="rounded-2xl bg-white border border-stone-200 overflow-hidden">
          <button
            type="button"
            data-testid="cart-address-toggle"
            aria-expanded={addressPanelOpen}
            onClick={() => {
              setAddressPanelOpen((open) => {
                const next = !open;
                if (next && !savedAddress) setIsEditingAddress(true);
                return next;
              });
            }}
            className="w-full px-3.5 py-3 flex items-center justify-between gap-2.5 text-left hover:bg-stone-50 transition cursor-pointer"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-8 h-8 rounded-xl bg-orange-50 text-orange-600 flex items-center justify-center shrink-0">
                <MapPin className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <div className="text-xs font-bold text-stone-900">
                  {orderType === 'delivery' ? 'Address' : 'Pickup Contact'}
                </div>
                <div className="text-[11px] text-stone-500 truncate">
                  {savedAddress
                    ? `${savedAddress.name} · ${
                        orderType === 'delivery'
                          ? savedAddress.address || savedAddress.label
                          : savedAddress.phone
                      }`
                    : 'Tap to add address & GPS pin'}
                </div>
              </div>
            </div>
            <ChevronDown
              className={`w-4 h-4 text-stone-500 shrink-0 transition-transform ${
                addressPanelOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {addressPanelOpen && (
            <div className="px-3.5 pb-3.5 pt-2 border-t border-stone-100 space-y-2.5 text-xs">
              {savedAddress && !isEditingAddress ? (
                <div className="rounded-xl bg-stone-50 border border-stone-200 p-3 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-bold text-stone-900 text-xs">
                        {savedAddress.name} · {savedAddress.label}
                      </div>
                      <div className="font-mono text-[11px] text-stone-600">{savedAddress.phone}</div>
                      {orderType === 'delivery' && (
                        <p className="text-stone-700 leading-relaxed pt-0.5">{savedAddress.address}</p>
                      )}
                      {orderType === 'delivery' && savedAddress.instructions && (
                        <p className="text-stone-500 text-[11px]">Landmark: {savedAddress.instructions}</p>
                      )}
                      {orderType === 'delivery' && isValidLatLng(savedAddress.lat, savedAddress.lng) && (
                        <div className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 pt-0.5">
                          <Crosshair className="w-3 h-3" />
                          <span>GPS Pin Saved</span>
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      data-testid="cart-address-edit-btn"
                      onClick={() => {
                        setAddrForm(savedAddress);
                        setIsEditingAddress(true);
                      }}
                      className="h-8 px-3 rounded-lg bg-white border border-stone-200 hover:border-orange-300 text-xs font-bold text-stone-800 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5 text-orange-600" />
                      <span>Edit</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {orderType === 'delivery' && (
                    <div className="space-y-2">
                      <button
                        type="button"
                        onClick={handleUseCurrentLocation}
                        disabled={locatingGps}
                        data-testid="customer-share-location-btn"
                        className="w-full min-h-[40px] px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-70"
                      >
                        {locatingGps ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Pinning your GPS location...</span>
                          </>
                        ) : (
                          <>
                            <Crosshair className="w-4 h-4" />
                            <span>Pin Current Location (GPS)</span>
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
                      {isValidLatLng(addrForm.lat, addrForm.lng) && (
                        <div className="space-y-1.5">
                          <LocationShareControls
                            lat={addrForm.lat}
                            lng={addrForm.lng}
                            mapUrl={addrForm.mapUrl}
                            accuracyMeters={addrForm.locationAccuracyMeters}
                            timestamp={addrForm.locationCapturedAt || addrForm.updatedAt}
                            label="Pinned Delivery Location"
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
                              Clear GPS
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
                      placeholder="Your Full Name *"
                      className="w-full min-h-[40px] px-3 rounded-xl bg-stone-50 border border-stone-200 text-stone-900 placeholder:text-stone-400 focus:outline-none focus:border-orange-400"
                    />
                    <input
                      type="tel"
                      value={addrForm.phone}
                      onChange={(e) => setAddrForm({...addrForm, phone: e.target.value})}
                      placeholder="Mobile (03XXXXXXXXX) *"
                      className="w-full min-h-[40px] px-3 rounded-xl bg-stone-50 border border-stone-200 text-stone-900 font-mono placeholder:text-stone-400 focus:outline-none focus:border-orange-400"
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
                            className={`px-3 py-1 rounded-full text-[11px] font-semibold transition cursor-pointer ${
                              addrForm.label === lbl
                                ? 'bg-stone-900 text-white'
                                : 'bg-stone-50 border border-stone-200 text-stone-600'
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
                        placeholder="House #, Street, Area *"
                        className="w-full px-3 py-2 rounded-xl bg-stone-50 border border-stone-200 text-stone-900 placeholder:text-stone-400 focus:outline-none focus:border-orange-400"
                      />
                      <input
                        type="text"
                        value={addrForm.instructions}
                        onChange={(e) => setAddrForm({...addrForm, instructions: e.target.value})}
                        placeholder="Nearby landmark (optional)"
                        className="w-full min-h-[38px] px-3 rounded-xl bg-stone-50 border border-stone-200 text-stone-900 placeholder:text-stone-400 focus:outline-none focus:border-orange-400"
                      />
                    </>
                  )}

                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={handleSaveAddressForm}
                      className="flex-1 min-h-[38px] rounded-xl bg-stone-900 hover:bg-stone-800 text-white font-bold cursor-pointer"
                    >
                      Save Address
                    </button>
                    {savedAddress && (
                      <button
                        type="button"
                        onClick={() => setIsEditingAddress(false)}
                        className="px-4 min-h-[38px] rounded-xl bg-white border border-stone-200 text-stone-700 font-semibold cursor-pointer"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* COLLAPSIBLE PAYMENT BUTTON (EXPANDS TO SELECT COD / EASYPAISA / JAZZCASH / BANK TRANSFER) */}
      <div className="rounded-2xl bg-white border border-stone-200 overflow-hidden">
        <button
          type="button"
          data-testid="cart-payment-toggle"
          aria-expanded={paymentPanelOpen}
          onClick={() => setPaymentPanelOpen((v) => !v)}
          className="w-full px-3.5 py-3 flex items-center justify-between gap-2.5 text-left hover:bg-stone-50 transition cursor-pointer"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-orange-50 text-orange-600 flex items-center justify-center shrink-0">
              <Wallet className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <div className="text-xs font-bold text-stone-900">Payment Method</div>
              <div className="text-[11px] text-stone-500 truncate">
                {paymentMethod === 'Cash on Delivery'
                  ? orderType === 'delivery'
                    ? 'Cash on Delivery'
                    : 'Pay at Counter'
                  : paymentMethod}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-xs font-extrabold font-mono text-orange-600 tabular-nums">
              {formatPkr(grandTotalPkr)}
            </span>
            <ChevronDown
              className={`w-4 h-4 text-stone-500 transition-transform ${
                paymentPanelOpen ? 'rotate-180' : ''
              }`}
            />
          </div>
        </button>

        {paymentPanelOpen && (
          <div className="px-3.5 pb-3.5 pt-2.5 border-t border-stone-100 space-y-3">
            <div className="grid grid-cols-2 gap-2 text-xs">
              {(
                [
                  {
                    id: 'Cash on Delivery' as PaymentChoice,
                    title: orderType === 'delivery' ? 'Cash on Delivery' : 'Pay at Counter',
                    sub: orderType === 'delivery' ? 'Pay Rider' : 'Cash / Table',
                  },
                  {id: 'EasyPaisa' as PaymentChoice, title: 'EasyPaisa', sub: 'Verify Proof'},
                  {id: 'JazzCash' as PaymentChoice, title: 'JazzCash', sub: 'Verify Proof'},
                  {id: 'Bank Transfer' as PaymentChoice, title: 'Bank Transfer', sub: 'Verify Proof'},
                ]
              ).map((pm) => {
                const active = paymentMethod === pm.id;
                return (
                  <button
                    key={pm.id}
                    type="button"
                    onClick={() => setPaymentMethod(pm.id)}
                    className={`min-h-[46px] px-2.5 py-2 rounded-xl border font-bold text-center leading-tight transition cursor-pointer flex flex-col items-center justify-center gap-0.5 ${
                      active
                        ? pm.id === 'EasyPaisa'
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : pm.id === 'JazzCash'
                            ? 'bg-rose-600 text-white border-rose-600'
                            : pm.id === 'Bank Transfer'
                              ? 'bg-amber-600 text-white border-amber-600'
                              : 'bg-stone-900 text-white border-stone-900'
                        : 'bg-stone-50 border-stone-200 text-stone-700 hover:border-stone-300'
                    }`}
                  >
                    <span>{pm.title}</span>
                    <span className={`text-[10px] font-medium ${active ? 'opacity-90' : 'text-stone-500'}`}>
                      {pm.sub}
                    </span>
                  </button>
                );
              })}
            </div>

            {activeWallet && (
              <div
                className={`rounded-xl p-3 space-y-2.5 border ${
                  activeWallet.provider === 'EasyPaisa'
                    ? 'bg-emerald-50/70 border-emerald-200'
                    : activeWallet.provider === 'Bank Transfer'
                      ? 'bg-amber-50/70 border-amber-200'
                      : 'bg-rose-50/70 border-rose-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-stone-600">
                      Send {formatPkr(grandTotalPkr)} to {activeWallet.provider}
                    </div>
                    <div className="text-xs font-bold text-stone-800 truncate">{activeWallet.title}</div>
                    <div className="text-sm font-bold font-mono text-stone-950 tracking-wide">
                      {activeWallet.number || 'Ask counter for wallet #'}
                    </div>
                  </div>
                  {activeWallet.number && (
                    <button
                      type="button"
                      onClick={() => handleCopyWalletNumber(activeWallet.number, activeWallet.provider)}
                      className="shrink-0 h-9 px-3 rounded-lg bg-white border border-stone-200 text-xs font-bold text-stone-900 inline-flex items-center gap-1 cursor-pointer"
                    >
                      {copiedWallet === activeWallet.provider ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          <span className="text-emerald-700">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5 text-stone-600" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  )}
                </div>

                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={transactionId}
                    onChange={(e) => setTransactionId(e.target.value)}
                    placeholder="Paste Transaction ID (TID)"
                    className="flex-1 min-w-0 h-10 px-3 rounded-lg bg-white border border-stone-200 text-xs font-mono text-stone-900 placeholder:text-stone-400 focus:outline-none focus:border-emerald-500"
                  />
                  <button
                    type="button"
                    onClick={handlePasteTid}
                    className="px-3 h-10 rounded-lg bg-white border border-stone-200 text-xs font-bold text-stone-800 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5" />
                    <span>Paste</span>
                  </button>
                </div>

                <div className="space-y-1.5">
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
                    width={64}
                    height={64}
                    decoding="async"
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
          onClick={() => void handlePlaceOrder()}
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
    <MotionConfig reducedMotion="user">
    <div className="customer-surface min-h-screen pb-28 lg:pb-12 overflow-x-clip">
      {/* Clean Minimal Restaurant Header */}
      <header className="ds-glass-bar sticky top-0 z-30 border-b border-orange-500/25">
        <div className="max-w-[1600px] mx-auto px-3.5 sm:px-6 lg:px-10 h-14 sm:h-16 flex items-center justify-between gap-3">
          {/* Zone 1: Brand Logo & Full Restaurant Name */}
          <div className="min-w-0 flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setView('home')}
              className="min-w-0 flex items-center gap-2.5 text-left cursor-pointer"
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
                width={36}
                height={36}
                decoding="async"
                className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl object-cover border border-orange-500/40 bg-[#120D0B] shrink-0"
              />
              <span className="min-w-0">
                <span className="block text-base sm:text-lg font-extrabold tracking-tight text-[#FFF4E6] truncate font-display leading-tight">
                  {settings.name || 'Dera Shanwari'}
                </span>
                <span className="hidden sm:block text-[11px] font-semibold text-orange-300/90 truncate leading-tight">
                  {settings.descriptor || 'Shanwari Karahi · Charcoal BBQ'}
                </span>
              </span>
            </button>
            {!isOnline && (
              <span
                data-testid="customer-connectivity-badge"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border bg-amber-50 border-amber-300 text-amber-800 shrink-0"
                title="Offline · Using saved menu"
              >
                <WifiOff className="w-3 h-3" />
                <span className="hidden sm:inline">Offline</span>
              </span>
            )}
          </div>

          {/* Zone 2: Desktop Navigation (Public Customer Tabs Only — No Staff Links) */}
          <nav className="hidden lg:flex items-center gap-6 text-sm font-semibold text-stone-600">
            <button
              type="button"
              onClick={() => setView('home')}
              className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition cursor-pointer ${
                view === 'home'
                  ? 'text-stone-950 border-orange-600'
                  : 'border-transparent hover:text-stone-950'
              }`}
            >
              Menu
            </button>
            <button
              type="button"
              data-testid="customer-desktop-nav-ai-chat"
              onClick={() => setView('ai_chat')}
              className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition cursor-pointer inline-flex items-center gap-1.5 ${
                view === 'ai_chat'
                  ? 'text-amber-700 border-amber-500 font-bold'
                  : 'border-transparent hover:text-stone-950'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-600" />
              <span>AI Chat</span>
            </button>
            <button
              type="button"
              onClick={() => setView('offers')}
              className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition cursor-pointer inline-flex items-center gap-1.5 ${
                view === 'offers'
                  ? 'text-stone-950 border-orange-600'
                  : 'border-transparent hover:text-stone-950'
              }`}
            >
              <span>Offers</span>
              {activeValidOffers.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-orange-600 text-white text-[10px] font-bold leading-none">
                  {activeValidOffers.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setView('favorites')}
              className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition cursor-pointer ${
                view === 'favorites'
                  ? 'text-stone-950 border-orange-600'
                  : 'border-transparent hover:text-stone-950'
              }`}
            >
              Favorites{favorites.length > 0 ? ` (${favorites.length})` : ''}
            </button>
            <button
              type="button"
              onClick={() => setView('track')}
              className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition cursor-pointer ${
                view === 'track'
                  ? 'text-stone-950 border-orange-600'
                  : 'border-transparent hover:text-stone-950'
              }`}
            >
              Orders
            </button>
            <button
              type="button"
              onClick={() => setView('settings')}
              className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition cursor-pointer ${
                view === 'settings'
                  ? 'text-stone-950 border-orange-600'
                  : 'border-transparent hover:text-stone-950'
              }`}
            >
              Settings
            </button>
          </nav>

          {/* Zone 3: Alerts + Theme Toggle + Cart CTA (Uncluttered on Mobile) */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {customerNotifPerm !== 'unsupported' && (
              <button
                type="button"
                onClick={() => void enableCustomerNotifications()}
                title={
                  customerNotifPerm === 'granted'
                    ? 'Order & Offer alerts ON'
                    : 'Enable Order & Offer alerts'
                }
                aria-label="Enable order and offer notifications"
                className={`p-2 rounded-xl border cursor-pointer transition shrink-0 ${
                  customerNotifPerm === 'granted'
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-700 hover:bg-emerald-100'
                    : 'bg-amber-50 border-amber-300 text-amber-700 hover:bg-amber-100'
                }`}
              >
                {customerNotifPerm === 'granted' ? (
                  <Bell className="w-4 h-4" />
                ) : (
                  <BellOff className="w-4 h-4" />
                )}
              </button>
            )}
            <button type="button" data-testid="staff-portals-button" onClick={() => setShowStaffPortals(true)} className="inline-flex min-h-[44px] px-3 rounded-xl bg-orange-600 text-white text-[13px] font-extrabold items-center cursor-pointer">Staff Portals · <span dir="rtl">عملہ</span></button>
            <ThemeToggleButton defaultMode="light" />
            <motion.button
              type="button"
              whileTap={{scale: 0.94}}
              transition={DS_SPRING_SNAPPY}
              onClick={() => setView('cart')}
              className={`min-h-[40px] px-3 sm:px-4 py-2 rounded-xl bg-gradient-to-r from-[#EA580C] to-[#DC2626] text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 shadow-[0_10px_24px_-12px_rgba(234,88,12,0.9)] cursor-pointer tabular-nums ${justAddedKey ? 'ds-cart-bounce' : ''}`}
            >
              <ShoppingBag className="w-3.5 h-3.5 shrink-0" />
              <motion.span
                key={totalQty}
                initial={{scale: 0.85}}
                animate={{scale: 1}}
                transition={DS_SPRING_SNAPPY}
              >
                Cart{totalQty > 0 ? ` (${totalQty})` : ''}
              </motion.span>
            </motion.button>
          </div>
        </div>
      </header>

      <main className="max-w-[1600px] mx-auto px-3 sm:px-6 lg:px-10 pt-3 sm:pt-5 space-y-4">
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
                  : failedQueuedCount > 0
                    ? `${failedQueuedCount} order(s) Failed to sync — kept safely on this device. Open Track Orders to Retry.`
                    : `Syncing ${queuedCount} locally saved order(s) to confirm with restaurant...`}
              </span>
            </span>
          </div>
        )}

        {/* Compact Unlocked QR Dine-In Strip (Shift Table anytime or Cancel Dine-In) */}
        {qrDetectedTable && view !== 'track' && view !== 'settings' && (
          qrTableLookupState === 'invalid' ? (
            <div className="rounded-xl bg-rose-50 border border-rose-300 text-rose-800 px-3.5 py-2.5 text-xs flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span className="font-semibold truncate">Invalid Table QR: {qrTableError}</span>
              </div>
              <button
                type="button"
                onClick={handleCancelDineInQr}
                className="h-7 px-2.5 rounded-lg bg-white border border-rose-200 text-rose-700 font-bold text-[11px] shrink-0 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          ) : (
            <div className="rounded-xl bg-stone-900 text-white px-3 py-2 flex flex-wrap items-center justify-between gap-2 shadow-xs">
              <div className="flex items-center gap-2 min-w-0">
                <QrCode className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <select
                  value={verifiedQrTable?.number || dineInTable}
                  onChange={(e) => handleShiftDineInTable(e.target.value)}
                  aria-label="Shift Dine-In Table"
                  data-testid="qr-strip-shift-table"
                  className="h-7 px-2 rounded-lg bg-white/15 border border-white/20 text-white text-xs font-bold cursor-pointer focus:outline-none"
                >
                  {tableOptions.map((num) => (
                    <option key={num} value={num} className="text-stone-900 bg-white">
                      {formatTableBadgeLabel(num)}
                    </option>
                  ))}
                </select>
                <span className="text-[11px] text-emerald-300 font-medium hidden sm:inline">
                  {qrTableHasActiveBill(verifiedQrTable)
                    ? '· Active bill'
                    : '· Dine-In'}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0 text-xs font-semibold">
                <div className="inline-flex items-center gap-1">
                  <Users className="w-3.5 h-3.5 text-stone-400" />
                  <button
                    type="button"
                    onClick={() => setDineInGuests((g) => Math.max(1, g - 1))}
                    aria-label="Decrease guest count"
                    className="w-6 h-6 rounded-md bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer"
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                  <span className="min-w-[1.25rem] text-center tabular-nums">{dineInGuests}</span>
                  <button
                    type="button"
                    onClick={() => setDineInGuests((g) => Math.min(40, g + 1))}
                    aria-label="Increase guest count"
                    className="w-6 h-6 rounded-md bg-orange-600 hover:bg-orange-500 flex items-center justify-center cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={handleCancelDineInQr}
                  data-testid="qr-strip-cancel-dinein"
                  aria-label="Cancel Dine-In"
                  className="h-7 px-2 rounded-lg bg-white/10 hover:bg-rose-600/80 text-white/90 hover:text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition"
                >
                  <X className="w-3 h-3" />
                  <span>Cancel</span>
                </button>
              </div>
            </div>
          )
        )}

        {/* DEDICATED CART & CHECKOUT TAB */}
        {view === 'ai_chat' ? (
          <section className="max-w-4xl mx-auto">
            <PortalAiChatBot
              portal="customer"
              mode="board"
              theme="gold"
              boardClassName="h-[calc(100dvh-154px)] lg:h-[calc(100dvh-116px)] min-h-[480px]"
              boardSummaryBar={
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-300 font-extrabold">
                      <ShoppingBag className="w-3.5 h-3.5" />
                      <span>{totalQty} {totalQty === 1 ? 'Item' : 'Items'}</span>
                    </span>
                    <span className="font-extrabold text-[var(--ds-text)] tabular-nums">
                      Rs. {grandTotalPkr.toLocaleString()}
                    </span>
                    {cartLines.length > 0 && (
                      <span className="hidden sm:inline text-[11px] text-[var(--ds-text-muted)] truncate max-w-[260px]">
                        {cartLines.map((l) => `${l.quantity}x ${l.name}`).join(', ')}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {cartLines.length > 0 && (
                      <>
                        <button
                          type="button"
                          onClick={() => setView('cart')}
                          className="px-2.5 py-1 rounded-lg bg-[#0A0A0B] text-[#C9A24B] font-extrabold text-[11px] cursor-pointer hover:opacity-90"
                        >
                          Checkout
                        </button>
                        <button
                          type="button"
                          onClick={() => setCart({})}
                          className="px-2 py-1 rounded-lg border border-rose-500/40 text-rose-600 dark:text-rose-400 font-bold text-[11px] cursor-pointer hover:bg-rose-500/10"
                        >
                          Clear
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => setView('home')}
                      className="px-2.5 py-1 rounded-lg bg-[var(--ds-surface)] border border-[var(--ds-border)] font-bold text-[11px] cursor-pointer"
                    >
                      Menu
                    </button>
                  </div>
                </div>
              }
              onExecuteActions={handleCustomerAiActions}
              onPaymentScreenshotAttached={(dataUrl) => {
                setPaymentProofDataUrl(dataUrl);
                showToast('Payment screenshot attached to your order!');
              }}
              onCustomButtonClick={(btn) => {
                if (btn.action.startsWith('view:')) {
                  const raw = btn.action.slice(5).trim();
                  const target = raw === 'orders' ? 'track' : raw;
                  if (
                    target === 'offers' ||
                    target === 'track' ||
                    target === 'cart' ||
                    target === 'favorites' ||
                    target === 'home' ||
                    target === 'settings' ||
                    target === 'ai_chat'
                  ) {
                    setView(target);
                  }
                } else if (btn.action.startsWith('search:')) {
                  setSearchQuery(btn.action.slice(7).trim());
                  setView('home');
                }
              }}
              portalUiOverrides={normalizePortalUiOverrides(settings?.portalUiOverrides)}
              customerVisualControls={{
                menuItems,
                cartLines,
                subtotalPkr,
                deliveryFeePkr,
                taxPkr,
                grandTotalPkr,
                orderType,
                onChangeOrderType: (t) => setOrderType(t),
                customerName: (isEditingAddress ? addrForm.name : savedAddress?.name || addrForm.name) || '',
                customerPhone: (isEditingAddress ? addrForm.phone : savedAddress?.phone || addrForm.phone) || '',
                deliveryAddress:
                  (isEditingAddress ? addrForm.address : savedAddress?.address || addrForm.address) || '',
                paymentMethod,
                transactionId,
                hasPaymentProof: Boolean(paymentProofDataUrl),
                onUpdateCustomerDetails: (patch) => {
                  if (patch.name !== undefined || patch.phone !== undefined || patch.address !== undefined) {
                    setAddrForm((prev) => {
                      const next = {
                        ...prev,
                        ...(patch.name !== undefined ? {name: patch.name} : {}),
                        ...(patch.phone !== undefined ? {phone: patch.phone} : {}),
                        ...(patch.address !== undefined ? {address: patch.address} : {}),
                        updatedAt: new Date().toISOString(),
                      };
                      if (next.name.trim() && next.phone.trim()) {
                        writeSavedCustomerAddress(next);
                        setSavedAddress(next);
                      }
                      return next;
                    });
                  }
                  if (patch.paymentMethod !== undefined) {
                    setPaymentMethod(patch.paymentMethod as PaymentChoice);
                  }
                  if (patch.transactionId !== undefined) {
                    setTransactionId(patch.transactionId);
                  }
                },
                onAddItemWithVariant: (item, variant, qty) => addDishSelectionToCart(item, variant, qty),
                onAdjustCartLine: (cartKey, delta) => adjustCart(cartKey, delta),
                onConfirmPlaceOrder: () => handlePlaceOrder({viaChatbot: true}),
                submittingOrder: submitting,
                checkoutError,
              }}
              context={{
                restaurant: settings?.name || 'Dera Shanwari',
                categories: categories.slice(0, 20).map((c) => c.name),
                menuCatalog: menuItems
                  .filter((m) => m.available !== false)
                  .slice(0, 160)
                  .map((m) => {
                    const opts = getSelectableDishOptions(m);
                    return {
                      name: m.name,
                      cat: categories.find((c) => c.id === m.categoryId)?.name || m.primaryCategory || '',
                      pkr: m.pricePkr,
                      variants:
                        opts.length > 0
                          ? opts.map((o) => ({label: o.label, pkr: o.pricePkr}))
                          : undefined,
                    };
                  }),
                activeOffers: liveOffers.slice(0, 12).map((o) => ({title: o.title, pkr: o.discountedPricePkr})),
                customerProfile: {
                  name: (savedAddress?.name || addrForm.name || '').trim() || null,
                  phone: (savedAddress?.phone || addrForm.phone || '').trim() || null,
                  address: (savedAddress?.address || addrForm.address || '').trim() || null,
                },
                paymentAccounts: {
                  easypaisa: settings?.easypaisaNumber || null,
                  easypaisaTitle: settings?.easypaisaTitle || null,
                  jazzcash: settings?.jazzcashNumber || null,
                  jazzcashTitle: settings?.jazzcashTitle || null,
                },
                orderType,
                paymentMethod,
                hasPaymentScreenshot: Boolean(paymentProofDataUrl),
                deliveryFeePkr,
                cartItems: cartLines.map((l) => ({name: l.name, qty: l.quantity, linePkr: l.lineTotalPkr})),
                cartTotalPkr: grandTotalPkr,
                activeOrders: orderHistory
                  .filter((o) => !['completed', 'delivered', 'cancelled'].includes(o.status))
                  .slice(0, 5)
                  .map((o) => ({
                    orderNumber: o.orderNumber,
                    status: o.status,
                    totalPkr: o.totalPkr,
                    itemsCount: o.items?.length || 0,
                  })),
                dineInTable: qrDetectedTable || dineInTable || undefined,
                currentView: view,
              }}
            />
          </section>
        ) : view === 'cart' ? (
          <section className="max-w-3xl mx-auto">
            <div className="rounded-3xl bg-white/95 border border-orange-500/20 p-4 sm:p-6 shadow-[0_24px_48px_-24px_rgba(0,0,0,0.85)] space-y-4">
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
          <section className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h1 className="text-xl sm:text-2xl font-extrabold font-display tracking-tight text-stone-950">
                  Daily Offers
                </h1>
                <p className="text-xs text-stone-500">
                  Limited-time combos &amp; deals from {settings.name || 'Dera Shanwari'}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {(!isOnline || offersMeta.stale) && (
                  <span className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-semibold inline-flex items-center gap-1">
                    <WifiOff className="w-3 h-3" />
                    <span>Cached</span>
                  </span>
                )}
                {activeValidOffers.length > 0 && (
                  <span className="text-xs font-semibold text-stone-600 tabular-nums">
                    {activeValidOffers.length} active
                  </span>
                )}
              </div>
            </div>

            {activeValidOffers.length === 0 ? (
              <div className="rounded-2xl bg-white border border-stone-200/80 px-6 py-10 text-center space-y-2.5">
                <Tag className="w-8 h-8 text-stone-400 mx-auto" />
                <div className="text-sm font-bold text-stone-900">
                  No active offers right now
                </div>
                <p className="text-xs text-stone-500 max-w-sm mx-auto">
                  Explore our fresh Shanwari Karahi, BBQ, and Fast Food menu in the meantime.
                </p>
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => setView('home')}
                    className="px-4 py-2 rounded-xl bg-stone-950 text-white text-xs font-semibold cursor-pointer hover:bg-stone-800 transition"
                  >
                    View Menu
                  </button>
                </div>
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
                            loading="lazy"
                            decoding="async"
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
            autoExpandStaffPortals={openSettingsSignal > 0}
            kitchenModeEnabled={Boolean(settings.kitchenModeEnabled)}
            onShowToast={showToast}
          />
        ) : view === 'track' ? (
          /* TRACK ORDER & RECENT ORDERS VIEW */
          <section className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h1 className="text-lg sm:text-xl font-extrabold font-display text-stone-950">
                Your Orders
              </h1>
              <div className="flex items-center gap-2 shrink-0">
                {orderHistory.length > 0 && (
                  <button
                    type="button"
                    data-testid="export-all-orders-btn"
                    onClick={handleExportAllOrdersProof}
                    className="px-3 py-1.5 rounded-xl bg-white border border-stone-200 text-stone-700 hover:border-orange-400 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export Orders</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setScanReceiptModalOpen(true)}
                  className="px-3 py-1.5 rounded-xl bg-white border border-stone-200 text-stone-700 hover:border-stone-400 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition"
                >
                  <QrCode className="w-3.5 h-3.5" />
                  <span>Scan Receipt</span>
                </button>
              </div>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start">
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
                      <div className="text-xs font-semibold text-emerald-700 mb-1 flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {trackedStatus === 'cancelled'
                            ? 'Order Cancelled'
                            : trackedStatus === 'completed' || trackedStatus === 'delivered'
                              ? 'Order Delivered'
                              : 'Order Placed · Live Tracker'}
                        </span>
                      </div>
                      <h1 className="text-xl sm:text-2xl font-extrabold text-stone-950 font-mono mt-0.5 tabular-nums">
                        #{String(activeOrderSummary.orderNumber || '').replace(/^#+/, '')}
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
                      <div className={`rounded-2xl border p-4 space-y-3 ${badgeCls}`}>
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

                  {/* Failed / Pending Local Sync Banner with Retry (never drops rejected orders) */}
                  {activeOrderSummary.syncStatus === 'failed' && (
                    <div
                      data-testid="customer-order-sync-failed"
                      className="rounded-2xl bg-rose-50 border border-rose-300 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-rose-800">Sync Failed — Order kept safely on this device</div>
                        {activeOrderSummary.lastError && (
                          <div className="text-rose-700 text-[11px] truncate">{activeOrderSummary.lastError}</div>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={retryingOrderId === activeOrderSummary.id || !isOnline}
                        onClick={() => void handleRetryQueuedCustomerOrder(activeOrderSummary.id)}
                        className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold cursor-pointer disabled:opacity-60"
                      >
                        {retryingOrderId === activeOrderSummary.id ? 'Retrying...' : 'Retry Sync'}
                      </button>
                    </div>
                  )}

                  {/* Step Progress Bar: 3-Step Dine-In vs 8-Stage Online Automation Tracker */}
                  {trackedStatus === 'cancelled' ? (
                    <div className="rounded-2xl bg-rose-50 border border-rose-200 p-4 text-sm font-semibold text-rose-700 space-y-1">
                      <div>
                        This order was cancelled. Please contact{' '}
                        {settings.phone || settings.officialWhatsApp || 'the restaurant'} for assistance.
                      </div>
                      {liveTracking?.cancelReason && (
                        <div className="text-xs font-bold text-rose-800">
                          Reason: {liveTracking.cancelReason}
                        </div>
                      )}
                    </div>
                  ) : isDineInTrackedOrder ? (
                    <div className="grid grid-cols-3 gap-2" data-testid="dine-in-order-steps">
                      {DINE_IN_STATUS_STEPS.map((st, idx) => {
                        const done = idx <= trackedStepIdx;
                        return (
                          <div key={st.key} className="space-y-1.5 sm:space-y-2 text-center min-w-0">
                            <div
                              className={`ds-status-bar h-2 sm:h-2.5 rounded-full ${
                                idx === trackedStepIdx && trackedStatus !== 'completed' && !trackedIsServed
                                  ? 'ds-status-active bg-gradient-to-r from-[#EA580C] to-[#DC2626]'
                                  : done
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
                  ) : (
                    <div className="space-y-3" data-testid="customer-eight-stage-tracker">
                      {(() => {
                        const stages = buildCustomerEightStageTracker({
                          status: trackedStatus,
                          paymentMethod: liveTracking?.paymentMethod || activeOrderSummary.paymentMethod,
                          paymentStatus: liveTracking?.paymentStatus,
                          paymentVerificationStatus: liveTracking?.paymentVerificationStatus,
                          riderId: liveTracking?.riderId,
                          kitchenPrintedAt: liveTracking?.kitchenPrintedAt,
                          autoAcceptedAt: liveTracking?.autoAcceptedAt,
                        });
                        const prepStart =
                          liveTracking?.prepStartedAt || liveTracking?.preparationStartedAt;
                        const prepTarget =
                          liveTracking?.prepTargetMinutes ?? liveTracking?.preparationTargetMinutes;
                        const prepStats =
                          prepStart && (trackedStatus === 'preparing' || trackedStatus === 'accepted')
                            ? computePrepRemainingSeconds({
                                prepStartedAt: prepStart,
                                prepTargetMinutes: prepTarget,
                                prepExtendedMinutes: liveTracking?.prepExtendedMinutes,
                                nowMs: trackingClockMs,
                              })
                            : null;
                        const minsRem = prepStats ? Math.floor(prepStats.remainingSeconds / 60) : 0;
                        const secsRem = prepStats
                          ? String(prepStats.remainingSeconds % 60).padStart(2, '0')
                          : '00';
                        return (
                          <>
                            <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5">
                              {stages.map((st) => (
                                <div key={st.key} className="space-y-1 text-center min-w-0">
                                  <div
                                    className={`ds-status-bar h-2 rounded-full ${
                                      st.completed
                                        ? 'bg-gradient-to-r from-emerald-500 to-teal-500'
                                        : st.active
                                          ? 'ds-status-active bg-gradient-to-r from-[#EA580C] to-[#DC2626]'
                                          : 'bg-stone-200'
                                    }`}
                                  />
                                  <div
                                    className={`text-[10px] font-bold leading-tight truncate ${
                                      st.completed
                                        ? 'text-stone-950'
                                        : st.active
                                          ? 'text-amber-700'
                                          : 'text-stone-400'
                                    }`}
                                  >
                                    {st.label}
                                  </div>
                                </div>
                              ))}
                            </div>

                            {prepStats && (
                              <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 flex items-center justify-between gap-2 text-xs">
                                <span className="inline-flex items-center gap-1.5 font-bold text-amber-900">
                                  <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                  <span>
                                    {prepStats.isOverdue
                                      ? 'Kitchen taking slightly longer — finalizing soon'
                                      : 'Estimated Kitchen Preparation Countdown'}
                                  </span>
                                </span>
                                {!prepStats.isOverdue && (
                                  <span className="font-mono font-black text-amber-950 tabular-nums">
                                    {minsRem}:{secsRem}
                                  </span>
                                )}
                              </div>
                            )}

                            {liveTracking?.automationException &&
                              liveTracking.automationException !== 'PAYMENT_VERIFICATION_FAILED' &&
                              !(
                                liveTracking.automationException === 'NO_AVAILABLE_RIDER' &&
                                (liveTracking?.riderId || liveTracking?.riderName || activeOrderSummary.riderName)
                              ) && (
                                <div className="rounded-xl bg-stone-50 border border-stone-200 px-3 py-2 text-[11px] font-semibold text-stone-700 flex items-center gap-1.5">
                                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                  <span>
                                    {liveTracking.automationException === 'NO_AVAILABLE_RIDER'
                                      ? 'Order is ready — assigning nearest online rider right now.'
                                      : liveTracking.automationException === 'PREP_DELAYED'
                                        ? 'Kitchen prep extended slightly to ensure fresh quality.'
                                        : `Status update: ${liveTracking.automationException.replace(/_/g, ' ').toLowerCase()}`}
                                  </span>
                                </div>
                              )}
                          </>
                        );
                      })()}
                    </div>
                  )}

                  {(() => {
                    const cancelStatus: OrderRecord['status'] =
                      trackedStatus === 'served' ? 'completed' : trackedStatus;
                    const cancelCheck = canCustomerCancelOrder(cancelStatus, activeOrderSummary.createdAt);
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

                  {/* Opt-in banner for instant mobile order & rider alerts */}
                  {customerNotifPerm === 'default' && (
                    <div className="rounded-2xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                      <span className="text-amber-900 font-semibold">
                        Get instant alerts for kitchen updates, rider contact &amp; offers.
                      </span>
                      <button
                        type="button"
                        onClick={() => void enableCustomerNotifications()}
                        className="px-3 py-1.5 rounded-full bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold whitespace-nowrap cursor-pointer shrink-0"
                      >
                        Enable Alerts
                      </button>
                    </div>
                  )}

                  {/* Assigned Rider Call + WhatsApp Card & Live Rider Tracking Map */}
                  {(liveTracking?.riderName || activeOrderSummary.riderName || liveTracking?.riderId) && (() => {
                    const displayOrderNo = String(activeOrderSummary.orderNumber || '').replace(/^#+/, '');
                    const displayRiderName =
                      liveTracking?.riderName || activeOrderSummary.riderName || 'Delivery Rider';
                    const displayRiderPhone =
                      liveTracking?.riderPhone || activeOrderSummary.riderPhone || '';
                    const isFinished =
                      trackedStatus === 'delivered' ||
                      trackedStatus === 'completed' ||
                      trackedStatus === 'cancelled';
                    const canSeeRiderLoc = canViewRiderLocationForOrder({
                      viewerRole: 'customer',
                      orderId: activeOrderSummary.id,
                      orderStatus: trackedStatus,
                      trackingOrderId: liveTracking?.id || activeOrderSummary.id,
                    });
                    const riderHasCoords = isValidLatLng(liveTracking?.riderLat, liveTracking?.riderLng);
                    const riderFresh = getLocationFreshness(liveTracking?.riderLocationUpdatedAt);
                    const riderMapsUrl =
                      riderHasCoords
                        ? buildGoogleMapsUrl(liveTracking!.riderLat as number, liveTracking!.riderLng as number)
                        : null;
                    return (
                      <div className="space-y-3" data-testid="customer-assigned-rider-card">
                        <div className="rounded-2xl bg-gradient-to-r from-emerald-50 to-teal-50 border border-emerald-200 p-4 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-10 h-10 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0">
                                <Truck className="w-5 h-5" />
                              </div>
                              <div className="min-w-0">
                                <div className="text-xs text-emerald-800 font-semibold">
                                  Assigned Delivery Rider
                                </div>
                                <div className="text-sm font-bold text-stone-950 truncate">
                                  {displayRiderName}
                                </div>
                                {displayRiderPhone ? (
                                  <a
                                    href={`tel:${normalizePkPhone(displayRiderPhone)}`}
                                    className="text-xs font-mono font-bold text-emerald-800 hover:underline inline-block"
                                  >
                                    {displayRiderPhone}
                                  </a>
                                ) : (
                                  <div className="text-[11px] font-medium text-amber-800">
                                    Rider phone number syncing — check again in a moment.
                                  </div>
                                )}
                              </div>
                            </div>
                            {displayRiderPhone && (
                              <div className="flex flex-wrap items-center gap-2">
                                <a
                                  href={`tel:${normalizePkPhone(displayRiderPhone)}`}
                                  className="px-3.5 py-2 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5"
                                >
                                  <Phone className="w-3.5 h-3.5" />
                                  <span>Call Rider</span>
                                </a>
                                <a
                                  href={`https://wa.me/${toWhatsAppNumber(displayRiderPhone)}?text=${encodeURIComponent(
                                    `Assalam-o-Alaikum ${displayRiderName}, I am tracking my Dera Shanwari order #${displayOrderNo}.`,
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

                          {!isFinished && activeOrderSummary.orderType === 'delivery' && (
                            <div className="pt-2.5 border-t border-emerald-200/80 flex flex-wrap items-center justify-between gap-2 text-xs">
                              {canSeeRiderLoc && riderHasCoords && riderMapsUrl ? (
                                <>
                                  <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-900">
                                    <MapPin className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                    <span>
                                      {riderFresh.status === 'live'
                                        ? 'Rider Live GPS Active'
                                        : `Rider Last Location (${riderFresh.label})`}
                                    </span>
                                  </span>
                                  <a
                                    href={riderMapsUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="px-3 py-1.5 rounded-full bg-white border border-emerald-300 hover:border-emerald-500 text-emerald-900 font-bold inline-flex items-center gap-1.5"
                                  >
                                    <ExternalLink className="w-3.5 h-3.5" />
                                    <span>Track Rider Live</span>
                                  </a>
                                </>
                              ) : (
                                <span className="inline-flex items-center gap-1.5 text-emerald-900/85 font-medium">
                                  <MapPin className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                  <span>
                                    Waiting for {displayRiderName} to share live GPS location. You can call or WhatsApp above directly.
                                  </span>
                                </span>
                              )}
                            </div>
                          )}
                        </div>

                        {activeOrderSummary.orderType === 'delivery' && (
                          <div className="space-y-2.5">
                            {isFinished ? (
                              <div className="rounded-2xl bg-stone-100 border border-stone-200 px-3.5 py-2.5 text-xs text-stone-700 font-medium">
                                Order completed — rider live location sharing has stopped.
                              </div>
                            ) : canSeeRiderLoc && riderHasCoords ? (
                              <LocationShareControls
                                lat={liveTracking?.riderLat}
                                lng={liveTracking?.riderLng}
                                timestamp={liveTracking?.riderLocationUpdatedAt}
                                label={`${displayRiderName}'s Shared Delivery Location`}
                                orderNumber={displayOrderNo}
                                whatsappPhone={displayRiderPhone || undefined}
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
                                riderLat={canSeeRiderLoc ? liveTracking?.riderLat : undefined}
                                riderLng={canSeeRiderLoc ? liveTracking?.riderLng : undefined}
                                riderName={displayRiderName}
                                riderLocationUpdatedAt={liveTracking?.riderLocationUpdatedAt}
                                deliveryLat={liveTracking?.deliveryLat ?? savedAddress?.lat}
                                deliveryLng={liveTracking?.deliveryLng ?? savedAddress?.lng}
                                deliveryLabel={activeOrderSummary.deliveryAddress || 'Your Delivery Location'}
                                showNavigateButton={true}
                              />
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })()}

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
                    {activeOrderSummary.items.map((li, idx) => (
                      <div key={li.lineId || `${li.itemId || li.name}-${idx}`} className="flex items-start justify-between gap-3 text-stone-800">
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

                  {/* Delay / Missing-Record Complaint & Verified Order Proof Export */}
                  {(() => {
                    const effectivePhone =
                      complaintPhoneOverride ||
                      activeOrderSummary.customerPhone ||
                      savedAddress?.phone ||
                      addrForm.phone ||
                      '';
                    const cleanNo = cleanOrderNumberLabel(activeOrderSummary.orderNumber);
                    const placedPkt = formatVerifiedKarachiTimestamp(activeOrderSummary.createdAt);
                    const waitInfo = formatElapsedOrderWait(
                      activeOrderSummary.createdAt,
                      trackingClockMs,
                    );
                    const verificationCode = computeOrderVerificationCode({
                      id: activeOrderSummary.id,
                      orderNumber: cleanNo,
                      customerPhone: effectivePhone,
                      createdAt: activeOrderSummary.createdAt,
                      totalPkr: activeOrderSummary.totalPkr,
                    });
                    const reasonOptions: Array<{key: ComplaintReasonKey; label: string}> = [
                      {key: 'order_delayed', label: 'Order Delayed'},
                      {key: 'missing_at_counter', label: 'Missing at Counter/Admin'},
                      {key: 'rider_delay', label: 'Rider Delayed'},
                    ];
                    return (
                      <div
                        data-testid="customer-order-complaint-panel"
                        className="rounded-2xl bg-amber-50/70 border border-amber-200/90 p-4 space-y-3"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <div className="text-xs font-extrabold text-amber-950 flex items-center gap-1.5">
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                              <span>Order Late or Not Reached Counter / Admin?</span>
                            </div>
                            <p className="text-[11px] text-amber-900/80 mt-0.5">
                              Send verified proof directly on WhatsApp or export a copy of this order.
                            </p>
                          </div>
                          <span className="px-2.5 py-1 rounded-lg bg-white border border-amber-200 font-mono text-[11px] font-bold text-stone-900 shrink-0">
                            {verificationCode}
                          </span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                          <div className="rounded-xl bg-white/90 border border-amber-200/70 px-2.5 py-1.5">
                            <span className="text-stone-500 block">Order #</span>
                            <span className="font-mono font-bold text-stone-950">#{cleanNo}</span>
                          </div>
                          <div className="rounded-xl bg-white/90 border border-amber-200/70 px-2.5 py-1.5">
                            <span className="text-stone-500 block">Verified Placed Time</span>
                            <span className="font-semibold text-stone-900">{placedPkt}</span>
                          </div>
                          <div className="rounded-xl bg-white/90 border border-amber-200/70 px-2.5 py-1.5">
                            <span className="text-stone-500 block">Waiting Time</span>
                            <span className="font-bold text-amber-900">{waitInfo.label}</span>
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-1.5">
                          {reasonOptions.map((opt) => {
                            const active = complaintReason === opt.key;
                            return (
                              <button
                                key={opt.key}
                                type="button"
                                onClick={() => setComplaintReason(opt.key)}
                                className={`px-3 py-1.5 rounded-full text-[11px] font-bold border cursor-pointer transition ${
                                  active
                                    ? 'bg-stone-950 text-white border-stone-950'
                                    : 'bg-white text-stone-700 border-amber-200 hover:border-amber-400'
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <input
                            type="tel"
                            value={complaintPhoneOverride}
                            onChange={(e) => setComplaintPhoneOverride(e.target.value)}
                            placeholder="Your phone number for verification"
                            aria-label="Phone number for order verification"
                            className="min-h-[40px] px-3 rounded-xl bg-white border border-amber-200 text-xs text-stone-900 placeholder:text-stone-400 focus:outline-none focus:border-amber-500"
                          />
                          <input
                            type="text"
                            value={complaintNote}
                            onChange={(e) => setComplaintNote(e.target.value)}
                            placeholder="Optional note (e.g. waiting 40 mins)..."
                            aria-label="Optional complaint note"
                            className="min-h-[40px] px-3 rounded-xl bg-white border border-amber-200 text-xs text-stone-900 placeholder:text-stone-400 focus:outline-none focus:border-amber-500"
                          />
                        </div>

                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            data-testid="whatsapp-delay-complaint-btn"
                            onClick={() =>
                              handleSendWhatsAppComplaint(activeOrderSummary, {
                                reason: complaintReason,
                                phone: complaintPhoneOverride,
                                note: complaintNote,
                              })
                            }
                            className="min-h-[44px] px-4 rounded-2xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer transition"
                          >
                            <MessageCircle className="w-4 h-4" />
                            <span>Complain on WhatsApp (Verified)</span>
                          </button>
                          <button
                            type="button"
                            data-testid="export-active-order-btn"
                            onClick={() => handleExportSingleOrderProof(activeOrderSummary)}
                            className="min-h-[44px] px-4 rounded-2xl bg-white border border-stone-300 hover:border-orange-400 text-stone-900 text-xs font-bold inline-flex items-center gap-2 cursor-pointer transition"
                          >
                            <Download className="w-4 h-4" />
                            <span>Export Order Proof</span>
                          </button>
                        </div>
                      </div>
                    );
                  })()}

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
                            <div className="text-sm font-bold font-mono text-stone-900">
                              #{String(ord.orderNumber || '').replace(/^#+/, '')}
                            </div>
                            <div className="text-[11px] text-stone-500 truncate">
                              {ord.items.length} dish(es) ·{' '}
                              {ord.syncStatus === 'failed'
                                ? 'Failed'
                                : ord.pendingSync
                                  ? 'Pending sync'
                                  : ord.status}
                            </div>
                          </button>
                          <div className="flex items-center gap-1.5 flex-wrap justify-end">
                            <span className="text-xs font-bold text-stone-900 tabular-nums">
                              {formatPkr(ord.totalPkr)}
                            </span>
                            {ord.syncStatus === 'failed' && (
                              <button
                                type="button"
                                disabled={retryingOrderId === ord.id || !isOnline}
                                onClick={() => void handleRetryQueuedCustomerOrder(ord.id)}
                                className="px-2.5 py-1.5 rounded-full bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold cursor-pointer disabled:opacity-60"
                              >
                                {retryingOrderId === ord.id ? 'Retrying...' : 'Retry'}
                              </button>
                            )}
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
                              onClick={() => handleExportSingleOrderProof(ord)}
                              className="px-2.5 py-1.5 rounded-full bg-white border border-stone-200 hover:border-orange-400 text-[11px] font-bold text-stone-700 inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Download className="w-3 h-3" />
                              <span>Export</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSendWhatsAppComplaint(ord)}
                              className="px-2.5 py-1.5 rounded-full bg-rose-50 border border-rose-200 hover:border-rose-400 text-[11px] font-bold text-rose-700 inline-flex items-center gap-1 cursor-pointer"
                            >
                              <MessageCircle className="w-3 h-3" />
                              <span>Complain</span>
                            </button>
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
            </div>
          </section>
        ) : (
          <>
            {/* Active Order Live Strip (Shown ONLY when customer has a live order in progress) */}
            {view === 'home' && activeOrderForPill && (
              <button
                type="button"
                onClick={() => {
                  setActiveTrackOrderId(activeOrderForPill.id);
                  setView('track');
                }}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl bg-[#1C1410] border border-orange-500/40 text-[#FFF4E6] text-xs font-bold flex items-center justify-between gap-2 cursor-pointer"
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  <Clock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span className="truncate">
                    Active Order #{String(activeOrderForPill.orderNumber || '').replace(/^#+/, '')} · {activeOrderForPill.status.toUpperCase()}
                  </span>
                </span>
                <span className="inline-flex items-center gap-0.5 text-amber-300 font-bold shrink-0">
                  <span>Track</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </span>
              </button>
            )}

            {/* Koyla Aag Hero: asal featured dish tasveer, asal price, farzi discount nahi */}
            {view === 'home' && !searchQuery.trim() && (
              <section className="space-y-3">
                <div className="ds-ember-hero relative rounded-3xl overflow-hidden min-h-[210px] sm:min-h-[260px] lg:min-h-[280px] flex items-end">
                  <img
                    src={featuredDish ? resolveDishDisplayImage(featuredDish) : CATEGORY_DISH_FALLBACKS.karahiHandi}
                    alt={`${settings.name || 'Dera Shanwari'} Shanwari Karahi and Charcoal BBQ`}
                    fetchPriority="high"
                    decoding="async"
                    onError={(e) => {
                      const fb = featuredDish ? resolveDishFallbackImage(featuredDish) : CATEGORY_DISH_FALLBACKS.karahiHandi;
                      if (e.currentTarget.src !== fb) e.currentTarget.src = fb;
                    }}
                    className="absolute inset-0 w-full h-full object-cover object-center"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#120D0B] via-[#120D0B]/55 to-transparent sm:bg-gradient-to-r sm:from-[#120D0B]/95 sm:via-[#120D0B]/60 sm:to-[#120D0B]/10" />
                  <div aria-hidden="true" className="ds-steam"><span /><span /><span /></div>
                  <div className="relative z-10 w-full p-4 sm:p-7 space-y-3">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] sm:text-xs font-bold">
                      <span dir="rtl" className="ds-ember-chip px-2.5 py-1 rounded-full">{settings.urduName || 'ڈیرہ شنواری'}</span>
                      <span className="ds-ember-chip px-2.5 py-1 rounded-full inline-flex items-center gap-1">
                        <Clock className="w-3 h-3 text-orange-400" />
                        {settings.openingHours || '10:00 AM – 12:00 AM'}
                      </span>
                      {settings.address && (
                        <span className="ds-ember-chip px-2.5 py-1 rounded-full hidden sm:inline-flex items-center gap-1 max-w-[280px]">
                          <MapPin className="w-3 h-3 text-orange-400 shrink-0" />
                          <span className="truncate">{settings.address}</span>
                        </span>
                      )}
                    </div>
                    <div className="max-w-xl space-y-1.5">
                      <h1 className="text-4xl sm:text-6xl font-black tracking-tight text-[#FFF4E6] font-display leading-[1.02]">
                        {settings.name || 'Dera Shanwari'}
                        <span className="block text-orange-400">Karahi &amp; BBQ over charcoal fire</span>
                      </h1>
                      <p className="text-xs sm:text-sm text-[#EAD9C4] leading-snug">
                        {settings.descriptor || 'Real Shanwari karahi, tikka and charcoal BBQ.'} Order from home and pay by COD, JazzCash or Easypaisa.
                      </p>
                    </div>
                    {featuredDish && (
                      <button
                        type="button"
                        onClick={() => {
                          if (featuredDish.variants && featuredDish.variants.length > 0) {
                            openDishModal(featuredDish);
                          } else {
                            adjustCart(featuredDish.id, 1);
                          }
                        }}
                        className={`w-full sm:w-auto flex items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-[#120D0B]/85 border border-orange-500/40 text-left cursor-pointer ${justAddedKey === featuredDish.id ? 'ds-cart-bounce' : ''}`}
                      >
                        <span className="min-w-0">
                          <span className="block text-[10px] font-extrabold text-orange-300 uppercase tracking-wider">
                            House Special · From the real menu
                          </span>
                          <span className="block text-sm font-bold text-[#FFF4E6] truncate max-w-[240px]">
                            {featuredDish.name}
                          </span>
                          <span className="block text-xs font-bold text-orange-300 tabular-nums">
                            {featuredDish.variants && featuredDish.variants.length > 0
                              ? `From ${formatPkr(getItemStartingPricePkr(featuredDish))}`
                              : formatPkr(featuredDish.pricePkr)}
                          </span>
                        </span>
                        <span className="min-h-[48px] px-5 rounded-xl bg-gradient-to-r from-[#EA580C] to-[#DC2626] text-white text-sm font-extrabold inline-flex items-center shrink-0">
                          {featuredDish.variants && featuredDish.variants.length > 0 ? 'Order now' : '+ Add'}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
                <RestaurantInfoCard />
              </section>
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
                          loading="lazy"
                          decoding="async"
                          width={64}
                          height={64}
                          className="w-full h-full object-cover"
                        />
                        {offer.discountPercent > 0 && offer.regularPricePkr > offer.discountedPricePkr && (
                          <span className="absolute bottom-0 inset-x-0 bg-[#EA580C] text-white text-[9px] font-black text-center py-0.5">
                            {offer.discountPercent}% OFF
                          </span>
                        )}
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
                            className={`min-h-[36px] px-3 py-1 rounded-lg bg-gradient-to-r from-[#EA580C] to-[#DC2626] text-white text-[11px] font-black cursor-pointer ${justAddedKey === `offer::${offer.id}` ? 'ds-cart-bounce' : ''}`}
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

            {view === 'home' && (
              <section className="sticky top-14 sm:top-16 z-20 space-y-2 py-2 bg-[var(--ds-bg)]/95 backdrop-blur rounded-2xl">
                {/* Clean Order Mode Switcher + Search Bar */}
                <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                  <div className="grid grid-cols-3 gap-2 w-full lg:w-auto shrink-0">
                    {(
                      [
                        {id: 'delivery' as OrderType, label: 'Delivery', urdu: 'گھر پر منگوائیں', hint: 'Food comes to your home'},
                        {id: 'takeaway' as OrderType, label: 'Takeaway', urdu: 'خود آ کر لے جائیں', hint: 'Pick up from restaurant'},
                        {id: 'dine_in' as OrderType, label: 'Dine-In', urdu: 'میز پر بیٹھ کر کھائیں', hint: 'Eat at a table here'},
                      ]
                    ).map((mode) => (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => setOrderType(mode.id)}
                        className={`min-h-[52px] px-3 sm:px-4 rounded-lg text-[13px] font-bold transition cursor-pointer ${
                          orderType === mode.id
                            ? 'bg-stone-950 text-white border-stone-950'
                            : 'bg-white text-stone-700 border-stone-200 hover:border-orange-400'
                        } border rounded-xl px-3 py-2 text-left`}
                      >
                        <span className="block text-xs font-extrabold">{mode.label} · <span dir="rtl">{mode.urdu}</span></span>
                        <span className="block text-[11px] font-medium opacity-75 leading-tight">{mode.hint}</span>
                      </button>
                    ))}
                  </div>

                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-stone-400 absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search Karahi, Tikka, Biryani, Naan..."
                      className="w-full min-h-[42px] ps-10 pe-4 rounded-xl bg-white border border-stone-200/90 text-sm text-stone-900 placeholder:text-stone-400 focus:outline-none focus:border-orange-500"
                    />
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
                        className="rounded-2xl bg-white/95 border border-stone-200/80 p-2.5 flex items-center gap-2.5 shadow-xs ds-card-hover hover:border-amber-400 cursor-pointer"
                      >
                        <FoodCardImage
                          src={resolveDishDisplayImage(dish)}
                          fallbackSrc={resolveDishFallbackImage(dish)}
                          alt={dish.name}
                          aspectClassName="aspect-square"
                          className="w-12 h-12 rounded-xl shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-bold text-stone-950 truncate">{dish.name}</div>
                          <div className="text-[11px] font-extrabold text-orange-600 tabular-nums">
                            {hasVars ? `From ${formatPkr(price)}` : formatPkr(price)}
                          </div>
                        </div>
                        <button
                          type="button"
                          aria-label={`Add ${dish.name} to cart`}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (hasVars) openDishModal(dish);
                            else adjustCart(dish.id, 1);
                          }}
                          className={`w-10 h-10 rounded-full bg-gradient-to-r from-[#EA580C] to-[#DC2626] text-white flex items-center justify-center shrink-0 cursor-pointer ${justAddedKey === dish.id ? 'ds-cart-bounce' : ''}`}
                        >
                          <Plus className="w-4 h-4" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Main 12-Column Storefront Workspace */}
            <div id="customer-menu-section" className="grid grid-cols-1 lg:grid-cols-12 gap-7 items-start scroll-mt-20">
              {/* Left 8 Columns: Category Strip + Menu Dish Grid */}
              <div className="lg:col-span-8 space-y-5">
                {view === 'home' ? (
                  <div
                    role="tablist"
                    aria-label="Menu categories"
                    className="sticky top-[150px] sm:top-[132px] z-10 flex items-center gap-2 overflow-x-auto no-scrollbar py-2 -mx-1 px-1 bg-[var(--ds-bg)]/95 backdrop-blur"
                  >
                    {[{id: 'all', name: `All Dishes (${menuItems.filter((m) => m.available !== false).length})`}, ...categories].map((cat) => {
                      const active = selectedCategory === cat.id;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setSelectedCategory(cat.id)}
                          className={`ds-cat-pill relative min-h-[42px] px-4 rounded-full text-xs font-extrabold whitespace-nowrap shrink-0 cursor-pointer ${
                            active ? 'text-white' : 'ds-glass-chip text-[#EAD9C4]'
                          }`}
                        >
                          {active && (
                            <motion.span
                              layoutId="customer-category-active"
                              transition={DS_SPRING_SNAPPY}
                              className="ds-cat-active-bg absolute inset-0 rounded-full"
                            />
                          )}
                          <span className="relative z-10">{cat.name}</span>
                        </button>
                      );
                    })}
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

                {catalogLoading && menuItems.length === 0 ? (
                  <div
                    role="status"
                    aria-label="Menu is loading"
                    className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-3.5"
                  >
                    {[0, 1, 2, 3, 4, 5].map((i) => (
                      <div key={i} className="rounded-3xl bg-[#1C1410] border border-orange-500/15 overflow-hidden">
                        <div className="ds-skeleton aspect-[16/10] lg:aspect-[16/9]" />
                        <div className="p-4 space-y-2.5">
                          <div className="ds-skeleton h-3.5 rounded-full w-2/3" />
                          <div className="ds-skeleton h-3 rounded-full w-1/2" />
                          <div className="flex items-center justify-between pt-1">
                            <div className="ds-skeleton h-4 rounded-full w-20" />
                            <div className="ds-skeleton h-9 rounded-full w-24" />
                          </div>
                        </div>
                      </div>
                    ))}
                    <span className="sr-only">Menu is loading, please wait.</span>
                  </div>
                ) : filteredMenu.length === 0 ? (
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
                  <div
                    key={`${view}-${selectedCategory}`}
                    className="ds-fade-in-up grid grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-3.5"
                  >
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
                          className="ds-food-card rounded-3xl overflow-hidden shadow-[0_18px_36px_-20px_rgba(0,0,0,0.8)] flex flex-col justify-between cursor-pointer group"
                        >
                          <div>
                            <div className="aspect-[16/10] lg:aspect-[16/9] bg-[#261B14] relative overflow-hidden">
                              <img
                                src={imgUrl}
                                alt={item.name}
                                referrerPolicy="no-referrer"
                                loading="lazy"
                                decoding="async"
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
                                className="absolute top-2.5 end-2.5 w-10 h-10 rounded-full bg-white/90 backdrop-blur-sm flex items-center justify-center shadow-sm cursor-pointer transition-transform active:scale-90"
                              >
                                <Heart
                                  className={`w-4 h-4 ${
                                    isFav ? 'fill-rose-500 text-rose-500' : 'text-stone-600'
                                  }`}
                                />
                              </button>
                            </div>

                            <div className="p-3.5 sm:p-4 pb-2 space-y-1.5">
                              <div className="flex items-center gap-1.5 text-[11px] font-medium text-stone-500 min-w-0">
                                <span className="truncate">{item.categoryName}</span>
                                {itemRatingsMap[item.id]?.count > 0 && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="inline-flex items-center gap-0.5 font-bold text-amber-600 shrink-0 tabular-nums">
                                      <Star className="w-3 h-3 fill-amber-400 text-amber-500" />
                                      <span>{itemRatingsMap[item.id].avg}</span>
                                      <span className="text-stone-400 font-normal">
                                        ({itemRatingsMap[item.id].count})
                                      </span>
                                    </span>
                                  </>
                                )}
                              </div>
                              <h3 className="text-[15px] font-bold text-stone-950 leading-snug line-clamp-2">
                                {item.name}
                              </h3>
                              {item.description && (
                                <p className="text-xs text-stone-500 line-clamp-1">{item.description}</p>
                              )}
                              {hasVariants && (
                                <div className="flex flex-wrap gap-1.5 pt-0.5">
                                  {selectableOptions.slice(0, 3).map((o) => (
                                    <span
                                      key={o.key}
                                      className="ds-variant-chip px-2 py-1 rounded-full text-[11px] font-extrabold tabular-nums"
                                    >
                                      {o.label} · {formatPkr(o.pricePkr)}
                                    </span>
                                  ))}
                                  {selectableOptions.length > 3 && (
                                    <span className="ds-variant-chip px-2 py-1 rounded-full text-[11px] font-extrabold">
                                      +{selectableOptions.length - 3} sizes
                                    </span>
                                  )}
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
                              <motion.button
                                type="button"
                                whileTap={{scale: 0.96}}
                                transition={DS_SPRING_SNAPPY}
                                onClick={() => openDishModal(item)}
                                className={`min-h-[42px] px-4 rounded-full bg-gradient-to-r from-[#EA580C] to-[#DC2626] text-white text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer shrink-0 shadow-[0_10px_22px_-12px_rgba(234,88,12,0.95)] ${totalDishQty > 0 && justAddedKey?.startsWith(item.id) ? 'ds-cart-bounce' : ''}`}
                              >
                                <span>
                                  {totalDishQty > 0
                                    ? `${totalDishQty} Added · ${selectableOptions.length > 6 ? 'Drink' : 'Options'}`
                                    : selectableOptions.length > 6
                                      ? 'Select Drink'
                                      : 'Select Option'}
                                </span>
                              </motion.button>
                            ) : qty > 0 ? (
                              <div className="inline-flex items-center gap-1.5 rounded-full bg-stone-100 p-1">
                                <button
                                  type="button"
                                  onClick={() => adjustCart(item.id, -1)}
                                  className="w-8 h-8 rounded-full bg-white text-stone-800 flex items-center justify-center shadow-xs cursor-pointer active:scale-90 transition-transform"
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
                                  className="w-8 h-8 rounded-full bg-stone-950 text-white flex items-center justify-center cursor-pointer active:scale-90 transition-transform"
                                  aria-label={`Increase ${item.name}`}
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <motion.button
                                type="button"
                                whileTap={{scale: 0.96}}
                                transition={DS_SPRING_SNAPPY}
                                onClick={() => adjustCart(item.id, 1)}
                                className={`min-h-[42px] px-5 rounded-full bg-gradient-to-r from-[#EA580C] to-[#DC2626] text-white text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer shadow-[0_10px_22px_-12px_rgba(234,88,12,0.95)] ${justAddedKey === item.id ? 'ds-cart-bounce' : ''}`}
                              >
                                <Plus className="w-3.5 h-3.5" />
                                <span>Add</span>
                              </motion.button>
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
                className="hidden lg:block lg:col-span-4 sticky top-20 rounded-[2rem] bg-white/95 border border-orange-500/20 p-5 shadow-[0_24px_48px_-24px_rgba(0,0,0,0.85)]"
              >
                {renderCheckoutModule()}
              </aside>
            </div>

            {view === 'home' && (
              <section id="staff-portals" aria-label="Staff portals" className="rounded-2xl border border-stone-200 bg-white/90 px-4 py-3 flex flex-col lg:flex-row lg:items-center gap-3">
                <div className="shrink-0">
                  <div className="text-xs font-extrabold text-stone-950">Staff Login · <span dir="rtl">عملے کے لیے</span></div>
                  <div className="text-[11px] text-stone-500">Login required · <span dir="rtl">لاگ ان لازمی ہے</span></div>
                </div>
                <nav className="flex flex-wrap gap-2">
                  {[{label:'Admin',urdu:'ایڈمن',href:'/?mode=admin'},{label:'Counter',urdu:'کاؤنٹر',href:'/?mode=counter'},{label:'Waiter',urdu:'ویٹر',href:'/?mode=waiter'},{label:'Rider',urdu:'رائیڈر',href:'/?mode=rider'},{label:'Kitchen',urdu:'کچن',href:'/?mode=kitchen'}].map((x)=>(
                    <a key={x.label} href={x.href} className="min-h-[40px] px-4 rounded-xl bg-stone-950 text-white text-xs font-extrabold inline-flex items-center gap-1.5 hover:bg-orange-700">{x.label} · <span dir="rtl">{x.urdu}</span></a>
                  ))}
                </nav>
              </section>
            )}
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
                    {settings.openingHours || '10:00 AM – 12:00 AM'}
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

      {showStaffPortals && (
        <div className="fixed inset-0 z-[70] bg-black/70 flex items-end sm:items-center justify-center p-3" role="dialog" aria-modal="true" aria-label="Staff Portals">
          <div className="w-full max-w-lg rounded-3xl bg-white p-5 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-extrabold text-stone-950">Staff Portals · <span dir="rtl">عملے کے پورٹل</span></h2>
                <p className="text-xs text-stone-500">Login required. Sales are visible to Admin only. · <span dir="rtl">لاگ ان لازمی ہے۔ سیل صرف ایڈمن کو نظر آئے گی۔</span></p>
              </div>
              <button type="button" onClick={() => setShowStaffPortals(false)} aria-label="Close staff portals" className="w-10 h-10 rounded-full bg-stone-100 font-extrabold cursor-pointer">×</button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {[{label:'Admin Dashboard',urdu:'ایڈمن ڈیش بورڈ',href:'/?mode=admin',hint:'Owner login · Sales'},{label:'Counter POS',urdu:'کاؤنٹر',href:'/?mode=counter',hint:'Tables · Bill · Print'},{label:'Waiter',urdu:'ویٹر',href:'/?mode=waiter',hint:'Table orders'},{label:'Rider',urdu:'رائیڈر',href:'/?mode=rider',hint:'Deliveries · COD'},{label:'Kitchen',urdu:'کچن',href:'/?mode=kitchen',hint:'Kitchen orders'}].map((x)=>(
                <a key={x.label} href={x.href} className="min-h-[64px] rounded-2xl bg-stone-950 text-white px-4 py-3 hover:bg-orange-700">
                  <span className="block text-sm font-extrabold">{x.label} · <span dir="rtl">{x.urdu}</span></span>
                  <span className="block text-[11px] text-stone-300">{x.hint}</span>
                </a>
              ))}
            </div>
          </div>
        </div>
      )}
      {/* Floating Cart Bar (mobile): cart drawer kholta hai, total hamesha nazar */}
      {totalQty > 0 && !mobileBagOpen && (view === 'home' || view === 'favorites' || view === 'offers') && (
        <button
          type="button"
          onClick={() => setMobileBagOpen(true)}
          aria-label={`Cart kholo, ${totalQty} items, total ${formatPkr(grandTotalPkr)}`}
          className={`ds-cart-bar-in lg:hidden fixed inset-x-3 bottom-[76px] z-40 min-h-[56px] rounded-2xl bg-gradient-to-r from-[#EA580C] to-[#DC2626] text-white px-4 flex items-center justify-between gap-3 shadow-[0_18px_36px_-14px_rgba(234,88,12,0.95)] cursor-pointer ${justAddedKey ? 'ds-cart-bounce' : ''}`}
          style={{marginBottom: 'env(safe-area-inset-bottom, 0px)'}}
        >
          <span className="inline-flex items-center gap-2 text-sm font-extrabold">
            <ShoppingBag className="w-5 h-5" />
            {totalQty} {totalQty === 1 ? 'item' : 'items'} · Cart dekho
          </span>
          <span className="text-base font-black tabular-nums">{formatPkr(grandTotalPkr)}</span>
        </button>
      )}

      {/* Fixed 5-Button Mobile-First Bottom Navigation Bar: HOME | AI CHAT | CART | OFFERS | SETTINGS */}
      <nav
        aria-label="Primary customer navigation"
        className="ds-glass-bar lg:hidden fixed bottom-0 inset-x-0 z-40 border-t border-orange-500/25 pb-safe"
        style={{paddingBottom: 'env(safe-area-inset-bottom, 0px)'}}
      >
        <div className="max-w-xl mx-auto grid grid-cols-5 h-16 px-1">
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
                id: 'ai_chat' as CustomerPageView,
                label: 'AI CHAT',
                icon: Sparkles,
                badge: 0,
                activeMatch: view === 'ai_chat',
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
                      key={tab.badge}
                      className={`absolute -top-1.5 -end-2.5 min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-black leading-none flex items-center justify-center shadow-sm tabular-nums ${
                        tab.badgeStyle || 'bg-amber-400 text-stone-950'
                      } ${tab.id === 'cart' && justAddedKey ? 'ds-cart-bounce' : ''}`}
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
      <AnimatePresence>
      {mobileBagOpen && (
        <motion.div
          initial={{opacity: 0}}
          animate={{opacity: 1}}
          exit={{opacity: 0}}
          transition={{duration: 0.18, ease: DS_EASE}}
          className="lg:hidden fixed inset-0 z-50 flex items-end bg-black/50 backdrop-blur-xs"
          onClick={() => setMobileBagOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Cart aur checkout"
            className="ds-drawer-up ds-glass-sheet w-full max-h-[90vh] overflow-y-auto rounded-t-3xl border-t border-orange-500/30 p-4 sm:p-5 pb-6 space-y-3"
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
        </motion.div>
      )}
      </AnimatePresence>

      {/* Dish Detail & Size / Variant / Extras Selector Modal */}
      <AnimatePresence>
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
          <motion.div
            initial={{opacity: 0}}
            animate={{opacity: 1}}
            exit={{opacity: 0}}
            transition={{duration: 0.16, ease: DS_EASE}}
            className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={() => setSelectedDishModal(null)}
          >
            <div
              className="ds-drawer-up ds-glass-sheet w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl overflow-hidden max-h-[90vh] flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="relative aspect-[16/10] bg-[#261B14] shrink-0">
                <img
                  src={dishImg}
                  alt={selectedDishModal.name}
                  referrerPolicy="no-referrer"
                  decoding="async"
                  onError={(e) => {
                    const target = e.currentTarget;
                    if (target.src !== dishFallbackImg) target.src = dishFallbackImg;
                  }}
                  className="w-full h-full object-cover"
                />
                <button
                  type="button"
                  data-testid="customer-share-dish"
                  onClick={() => void handleShareDish(selectedDishModal)}
                  aria-label={pickText(appLanguage, 'Share dish', 'ڈش شیئر کریں')}
                  className="absolute top-3 start-3 w-11 h-11 rounded-full bg-white/95 text-stone-800 flex items-center justify-center shadow-md cursor-pointer hover:bg-white"
                >
                  <Share2 className="w-5 h-5" />
                </button>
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
          </motion.div>
        );
      })()}
      </AnimatePresence>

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
      <AnimatePresence>
      {toastMsg && (
        <motion.div
          initial={{opacity: 0, y: 12}}
          animate={{opacity: 1, y: 0}}
          exit={{opacity: 0, y: 10}}
          transition={{duration: 0.18, ease: DS_EASE}}
          className="fixed bottom-20 lg:bottom-6 inset-x-3 sm:inset-x-auto sm:end-4 z-50 rounded-2xl bg-stone-950 text-white px-4 py-3 text-xs font-semibold shadow-xl flex items-center gap-2 sm:max-w-sm"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{toastMsg}</span>
        </motion.div>
      )}
      </AnimatePresence>

      <ReceiptScannerModal
        isOpen={scanReceiptModalOpen}
        onClose={() => setScanReceiptModalOpen(false)}
        orders={orderHistory as unknown as OrderRecord[]}
        settings={settings as unknown as RestaurantSettings}
      />
    </div>
    </MotionConfig>
  );
};
