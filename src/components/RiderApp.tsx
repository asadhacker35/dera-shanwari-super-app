import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  deleteUser,
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  BellRing,
  CheckCircle2,
  Clock,
  ExternalLink,
  Flame,
  LogOut,
  MapPin,
  MessageCircle,
  Navigation,
  Package,
  Phone,
  Power,
  RefreshCw,
  ShieldCheck,
  Store,
  Trash2,
  Truck,
  User as UserIcon,
  Volume2,
  Wifi,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import {
  collection,
  doc,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  auth,
  authPersistenceReady,
  db,
  googleProvider,
  isPrimaryOwnerEmail,
} from '../firebase';
import {
  compareDateDesc,
  formatKarachiTime,
  normalizePkPhone,
  toSafeIsoString,
  toWhatsAppNumber,
} from '../lib/format';
import {checkServerConnectivity} from '../lib/offlineSyncEngine';
import {reportUnauthorizedAccessAttempt} from '../lib/securityAlerts';
import {resolveEffectiveRoles} from '../lib/staffRoles';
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
  unregisterPortalPush,
} from '../lib/pushNotifications';
import {
  buildRiderTransitionPatches,
  getRiderPaymentDisplay,
} from '../lib/riderDeliveryFlow';
import {NotificationSettingsPanel} from './NotificationSettingsPanel';
import {AlertSoundPickerModal} from './AlertSoundPickerModal';
import {playConfiguredAlertSound} from '../lib/alertSounds';
import {
  createOutboxRecord,
  listOutboxItems,
  loadLocalCacheKv,
  markOutboxItemRetry,
  putOutboxItem,
  removeOutboxItem,
  saveLocalCacheKv,
} from '../lib/offlineOutbox';
import {
  buildGoogleMapsUrl,
  isValidLatLng,
  requestCurrentLocation,
  shouldAutoStopRiderLiveSharing,
  type LocationShareMode,
  type LocationTrackingStatus,
} from '../lib/locationSharing';
import {
  getLocationFreshness,
  getOrCreateDeviceId,
  isRiderAuthorizedForCustomerDetails,
  normalizeAuthorizedEmailKey,
} from '../lib/orderStateMachine';
import {
  clearFastSessionMarker,
  readValidFastSessionMarker,
  saveFastSessionMarker,
} from '../lib/fastAuthSession';
import {
  AlertsStatusChip,
  PushSetupChecklist,
  resolveAlertsChipState,
} from './staff-ui/PushSetupChecklist';
import {Skeleton} from '../design';
import type {AuthorizedStaffEmail, RiderAssignment, RiderRecord} from '../types';
import {LiveDeliveryMap} from './LiveDeliveryMap';
import {LocationShareControls} from './LocationShareControls';
import {recordOpsError} from '../lib/opsErrorLog';
import {
  StaffEmptyState,
  StaffFriendlyErrorBanner,
  StaffLoadingScreen,
  StaffStatusIndicator,
  mapOrderStatusToTone,
} from './staff-ui/StaffDesignSystem';
import {StaffLoginShell} from './staff-ui/StaffLoginShell';
import {OverflowMenu} from '../design/components';
import {ThemeToggleButton} from '../lib/theme';

interface RiderAppProps {
  onBackToAdmin?: () => void;
  onOpenCustomerMenu?: () => void;
  onBackToCustomer?: () => void;
  onExploreDemo?: () => void;
}

type RiderTab = 'orders' | 'history';

function isTerminalStatus(status: RiderAssignment['status']): boolean {
  return (
    status === 'delivered' ||
    status === 'cancelled' ||
    status === 'failed' ||
    status === 'declined'
  );
}

function playRiderChime() {
  playConfiguredAlertSound({portal: 'rider', kind: 'rider_dispatch'});
}

export const RiderApp: React.FC<RiderAppProps> = ({
  onExploreDemo,
  onBackToCustomer,
  onOpenCustomerMenu,
}) => {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');

  const [profile, setProfile] = useState<RiderRecord | null>(null);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [fastRiderOk] = useState<boolean>(() =>
    Boolean(auth.currentUser && readValidFastSessionMarker('rider', auth.currentUser.uid)),
  );
  const [assignments, setAssignments] = useState<RiderAssignment[]>([]);

  useEffect(() => {
    if (!authReady) return;
    if (!user) {
      clearFastSessionMarker('rider');
      return;
    }
    if (profileLoaded && user.email) {
      if (profile?.status === 'approved' || isPrimaryOwnerEmail(user.email)) {
        saveFastSessionMarker({
          uid: user.uid,
          email: user.email,
          role: 'rider',
          portal: 'rider',
        });
      } else {
        clearFastSessionMarker('rider');
      }
    }
  }, [authReady, profileLoaded, user, profile?.status]);

  const [activeTab, setActiveTab] = useState<RiderTab>('orders');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [toast, setToast] = useState<{type: 'success' | 'error' | 'info'; text: string} | null>(null);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [notificationsModalOpen, setNotificationsModalOpen] = useState(false);
  const [soundPickerOpen, setSoundPickerOpen] = useState(false);
  const [confirmDeleteProfile, setConfirmDeleteProfile] = useState(false);
  const [isDeletingProfile, setIsDeletingProfile] = useState(false);

  // Registration form
  const [regName, setRegName] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regVehicle, setRegVehicle] = useState('Bike');
  const [regPlate, setRegPlate] = useState('');

  // Delivery confirmation modal state (delivery records only — no financial data)
  const [deliveringTarget, setDeliveringTarget] = useState<RiderAssignment | null>(null);

  // Failure & Decline modal state
  const [failingTarget, setFailingTarget] = useState<RiderAssignment | null>(null);
  const [failReason, setFailReason] = useState('');
  const [decliningTarget, setDecliningTarget] = useState<RiderAssignment | null>(null);
  const [declineReason, setDeclineReason] = useState('');

  // Network, Offline Outbox Sync, Gmail RBAC, GPS & Push state
  const [isOnlineNet, setIsOnlineNet] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );
  const [riderPendingSyncCount, setRiderPendingSyncCount] = useState(0);
  const [riderSyncing, setRiderSyncing] = useState(false);
  const [riderLastSyncError, setRiderLastSyncError] = useState<string | null>(null);
  const [riderHasSyncedOnce, setRiderHasSyncedOnce] = useState(false);
  const [gmailAuthEntry, setGmailAuthEntry] = useState<AuthorizedStaffEmail | null>(null);
  const [fcmStatus, setFcmStatus] = useState<'idle' | 'active' | 'fallback'>('idle');
  const [gpsStatus, setGpsStatus] = useState<'idle' | 'watching' | 'error'>('idle');
  const [isLiveSharing, setIsLiveSharing] = useState(false);
  const [locationMode, setLocationMode] = useState<LocationTrackingStatus>('idle');
  const [locatingOnce, setLocatingOnce] = useState(false);
  const [locationErrorMsg, setLocationErrorMsg] = useState<string | null>(null);
  const [liveCoords, setLiveCoords] = useState<{
    lat: number;
    lng: number;
    accuracy?: number;
    updatedAt: string;
    mode: LocationShareMode;
  } | null>(null);
  const [notifPerm, setNotifPerm] = useState<SystemNotificationPermission>(() =>
    getNotificationPermissionState(),
  );

  const seenAssignmentIdsRef = useRef<Set<string>>(new Set());
  const initialAssignmentsLoadedRef = useRef(false);
  const lastGpsPushMsRef = useRef(0);
  const activeAssignmentsRef = useRef<RiderAssignment[]>([]);
  const prevActiveCountRef = useRef(0);
  const flushingOutboxRef = useRef(false);

  const showToast = useCallback((type: 'success' | 'error' | 'info', text: string) => {
    setToast({type, text});
  }, []);

  const refreshRiderPendingCount = useCallback(async () => {
    const items = await listOutboxItems('rider');
    setRiderPendingSyncCount(items.length);
  }, []);

  const flushRiderOutbox = useCallback(
    async (forceRetry = false) => {
      if (flushingOutboxRef.current) return;
      const online = typeof navigator === 'undefined' ? isOnlineNet : navigator.onLine;
      if (!online || !user) return;
      const queued = await listOutboxItems('rider');
      setRiderPendingSyncCount(queued.length);
      if (queued.length === 0) {
        setRiderLastSyncError(null);
        return;
      }

      const conn = await checkServerConnectivity();
      if (!conn.online) return;

      flushingOutboxRef.current = true;
      setRiderSyncing(true);
      let firstErr: string | null = null;
      let syncedAny = false;
      const nowMs = Date.now();

      try {
        for (const item of queued) {
          if (!forceRetry && item.nextRetryAt && Date.parse(item.nextRetryAt) > nowMs) {
            continue;
          }
          try {
            await putOutboxItem({...item, syncState: 'syncing', syncStatus: 'syncing'});
            if (item.collectionName === 'riderAssignments' && typeof item.payload.status === 'string') {
              const nowIso = new Date().toISOString();
                await updateDoc(doc(db, 'riderAssignments', item.entityId), {
                  status: item.payload.status,
                  ...(typeof item.payload.failureReason === 'string'
                    ? {failureReason: item.payload.failureReason}
                    : {}),
                  updatedAt: nowIso,
                });
                const orderId =
                  typeof item.payload.orderId === 'string' ? item.payload.orderId : '';
                if (orderId) {
                  const mappedOrderStatus =
                    item.payload.status === 'delivered'
                      ? 'delivered'
                      : item.payload.status === 'picked_up' || item.payload.status === 'arrived_customer'
                        ? 'dispatched'
                        : undefined;
                  if (mappedOrderStatus) {
                    await updateDoc(doc(db, 'orders', orderId), {
                      status: mappedOrderStatus,
                      ...(mappedOrderStatus === 'delivered' ? {deliveredAt: nowIso} : {}),
                      updatedAt: nowIso,
                    }).catch(() => {});
                    await setDoc(
                      doc(db, 'publicOrderTracking', orderId),
                      {status: mappedOrderStatus, updatedAt: nowIso},
                      {merge: true},
                    ).catch(() => {});
                  }
                }
            }
            await removeOutboxItem(item.operationId);
            syncedAny = true;
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Rider sync write failed';
            if (!firstErr) firstErr = msg;
            recordOpsError('rider_outbox_flush', err);
            await markOutboxItemRetry(item, msg, 'failed');
          }
        }
      } finally {
        flushingOutboxRef.current = false;
        setRiderSyncing(false);
        const remaining = await listOutboxItems('rider');
        setRiderPendingSyncCount(remaining.length);
        setRiderLastSyncError(firstErr);
        if (syncedAny && remaining.length === 0) {
          setRiderHasSyncedOnce(true);
          showToast('success', 'Offline rider delivery status updates synced.');
        }
      }
    },
    [isOnlineNet, showToast, user],
  );

  const riderSyncBadge = useMemo(() => {
    if (!isOnlineNet) {
      return {
        state: 'offline' as const,
        label: riderPendingSyncCount > 0 ? `Offline (${riderPendingSyncCount})` : 'Offline',
        cls: 'bg-rose-500/15 border-rose-500/40 text-rose-300',
      };
    }
    if (riderSyncing) {
      return {
        state: 'syncing' as const,
        label: riderPendingSyncCount > 0 ? `Syncing (${riderPendingSyncCount})...` : 'Syncing...',
        cls: 'bg-amber-500/15 border-amber-500/40 text-amber-300',
      };
    }
    if (riderLastSyncError) {
      return {
        state: 'sync_failed' as const,
        label: riderPendingSyncCount > 0 ? `Sync Failed (${riderPendingSyncCount})` : 'Sync Failed',
        cls: 'bg-rose-500/20 border-rose-500/50 text-rose-200',
      };
    }
    if (riderPendingSyncCount > 0) {
      return {
        state: 'pending_sync' as const,
        label: `Sync Pending (${riderPendingSyncCount})`,
        cls: 'bg-amber-500/15 border-amber-500/40 text-amber-300',
      };
    }
    if (riderHasSyncedOnce) {
      return {
        state: 'synced' as const,
        label: 'Synced',
        cls: 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300',
      };
    }
    return {
      state: 'online' as const,
      label: 'Online',
      cls: 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300',
    };
  }, [isOnlineNet, riderHasSyncedOnce, riderLastSyncError, riderPendingSyncCount, riderSyncing]);

  useEffect(() => {
    void refreshRiderPendingCount();
  }, [refreshRiderPendingCount]);

  useEffect(() => {
    const onOnline = () => {
      setIsOnlineNet(true);
      void flushRiderOutbox(true);
    };
    const onOffline = () => setIsOnlineNet(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [flushRiderOutbox]);

  useEffect(() => {
    if (isOnlineNet && user && riderPendingSyncCount > 0 && !riderSyncing) {
      void flushRiderOutbox(false);
    }
  }, [flushRiderOutbox, isOnlineNet, riderPendingSyncCount, riderSyncing, user]);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(id);
  }, [toast]);

  // Register Service Worker for background OS notifications & deep-link clicks
  useEffect(() => {
    void registerNotificationServiceWorker();
    const handleNotifClick = (evt: Event) => {
      const detail = (evt as CustomEvent<{orderId?: string}>).detail;
      if (detail?.orderId) {
        const match = activeAssignmentsRef.current.find((a) => a.orderId === detail.orderId);
        if (match) {
          setActiveTab('orders');
          setSelectedId(match.id);
        }
      }
    };
    window.addEventListener('dera-notification-order-click', handleNotifClick);
    return () => window.removeEventListener('dera-notification-order-click', handleNotifClick);
  }, []);

  // Wait for persistent auth before listening (attach once per mount)
  useEffect(() => {
    let unsub: (() => void) | null = null;
    let active = true;
    void getRedirectResult(auth).catch((err) => {
      const msg = err instanceof Error ? err.message : '';
      if (msg && active) setAuthError(msg);
    });
    void authPersistenceReady.finally(() => {
      if (!active) return;
      unsub = onAuthStateChanged(auth, (u) => {
        setUser(u);
        setAuthReady(true);
        if (u?.displayName) {
          setRegName((prev) => prev || u.displayName || '');
        }
      });
    });
    return () => {
      active = false;
      unsub?.();
    };
  }, []);

  // Clear cached Gmail authorization when switching accounts
  useEffect(() => {
    setGmailAuthEntry(null);
  }, [user?.email]);

  // Real-time Firestore listeners for rider profile, Gmail RBAC, and assigned deliveries
  useEffect(() => {
    if (!user) return;
    const emailLower = (user.email || '').trim().toLowerCase();
    const unsubs: (() => void)[] = [];
    if (emailLower) {
      unsubs.push(
        onSnapshot(
          doc(db, 'authorizedEmails', emailLower),
          (snap) => {
            if (snap.exists()) {
              const d = snap.data() as Omit<AuthorizedStaffEmail, 'id'>;
              setGmailAuthEntry({id: snap.id, ...d, email: d.email || emailLower});
            } else {
              setGmailAuthEntry(null);
            }
          },
          () => {},
        ),
      );
    }
    unsubs.push(
      onSnapshot(
        doc(db, 'riders', user.uid),
        (snap) => {
          if (snap.exists()) {
            setProfile({id: snap.id, ...(snap.data() as Omit<RiderRecord, 'id'>)});
          } else {
            setProfile(null);
          }
          setRiderHasSyncedOnce(true);
          setRiderLastSyncError(null);
          setProfileLoaded(true);
        },
        (err) => {
          recordOpsError('rider_profile_load', err);
          setRiderLastSyncError(err.message);
          setProfileLoaded(true);
        },
      ),
    );
    return () => {
      for (const u of unsubs) u();
    };
  }, [user]);

  useEffect(() => {
    if (!user || !profile || profile.status !== 'approved') return;
    const q = query(collection(db, 'riderAssignments'), where('riderId', '==', profile.id));
    return onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({id: d.id, ...(d.data() as Omit<RiderAssignment, 'id'>)}))
          .sort((a, b) => compareDateDesc(a.assignedAt || a.updatedAt, b.assignedAt || b.updatedAt));
        setAssignments(list);
        void saveLocalCacheKv(`rider_assignments_${user.uid}`, list);
      },
      (err) => {
        recordOpsError('rider_assignments_listen', err);
      },
    );
  }, [user, profile?.id, profile?.status]);

  // Sync Web Push FCM token when approved via authenticated server registry
  const syncRiderFcmDevice = useCallback(async () => {
    if (!user || !profile || profile.status !== 'approved') return;
    if (getNotificationPermissionState() !== 'granted') return;
    try {
      const idToken = await user.getIdToken();
      const res = await syncPortalPushRegistration({
        idToken,
        portal: 'rider',
        riderId: profile.id,
      });
      if (res.ok && res.tokenRegistered && res.fcmPushConfigured) {
        setFcmStatus('active');
      } else {
        setFcmStatus('fallback');
      }
    } catch {
      setFcmStatus('fallback');
    }
  }, [user, profile]);

  useEffect(() => {
    if (!user || !profile) return;
    if (profile.status === 'suspended') {
      void user
        .getIdToken()
        .then((idToken) => unregisterPortalPush({idToken, portal: 'rider'}))
        .catch(() => {});
      return;
    }
    if (profile.status !== 'approved') return;
    if (notifPerm === 'granted') {
      void syncRiderFcmDevice();
    }
    let unsub: (() => void) | null = null;
    let cancelled = false;
    void subscribeForegroundFcmMessages('rider').then((fn) => {
      if (cancelled) fn();
      else unsub = fn;
    });
    return () => {
      cancelled = true;
      unsub?.();
    };
  }, [user, profile, notifPerm, syncRiderFcmDevice]);

  // Hydrate cached rider assignments locally for offline continuity (live feed comes from Firebase Firestore realtime)
  useEffect(() => {
    if (!user || !profile || profile.status !== 'approved') {
      setAssignments([]);
      initialAssignmentsLoadedRef.current = false;
      seenAssignmentIdsRef.current.clear();
      return;
    }

    const cacheKey = `rider_assignments_${user.uid}`;
    let cancelled = false;
    void loadLocalCacheKv<RiderAssignment[]>(cacheKey).then((cached) => {
      if (cancelled || !cached || !Array.isArray(cached.value)) return;
      const ownCached = cached.value.filter((a) => a.riderId === user.uid || a.riderId === profile.id);
      if (ownCached.length > 0) {
        setAssignments((prev) => (prev.length === 0 ? ownCached : prev));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [user, profile]);

  const ownAssignments = useMemo(
    () => (user ? assignments.filter((a) => a.riderId === user.uid) : []),
    [assignments, user],
  );

  const activeAssignments = useMemo(
    () => ownAssignments.filter((a) => !isTerminalStatus(a.status)),
    [ownAssignments],
  );

  const recentHistory = useMemo(
    () => ownAssignments.filter((a) => isTerminalStatus(a.status)).slice(0, 12),
    [ownAssignments],
  );

  useEffect(() => {
    activeAssignmentsRef.current = activeAssignments;
    // Deep-link ?orderId=... from FCM / SW notification click
    try {
      const params = new URLSearchParams(window.location.search);
      const deepOrderId = params.get('orderId');
      if (deepOrderId && activeAssignments.length > 0) {
        const match = activeAssignments.find((a) => a.orderId === deepOrderId || a.id === deepOrderId);
        if (match) {
          setActiveTab('orders');
          setSelectedId(match.id);
          params.delete('orderId');
          const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
          window.history.replaceState({}, '', nextUrl);
        }
      }
    } catch {
      // ignore URL parsing errors
    }
  }, [activeAssignments]);

  const selectedAssignment = useMemo(
    () => assignments.find((a) => a.id === selectedId) || null,
    [assignments, selectedId],
  );

  // Completed & past delivery records only (no financial totals)
  const completedDeliveryCount = useMemo(
    () => assignments.filter((a) => a.status === 'delivered').length,
    [assignments],
  );

  // Push GPS coordinates to rider profile, own active assignments, and publicOrderTracking (only when explicitly shared)
  const pushLiveGpsCoords = useCallback(
    async (
      lat: number,
      lng: number,
      accuracy?: number,
      force = false,
      mode: LocationShareMode = 'single_snapshot',
      capturedAtIso?: string,
    ) => {
      if (!user || !profile || profile.status !== 'approved') return;
      if (!isValidLatLng(lat, lng)) return;
      const nowMs = Date.now();
      if (!force && nowMs - lastGpsPushMsRef.current < 9_000) return;
      lastGpsPushMsRef.current = nowMs;

      const nowIso = capturedAtIso || new Date(nowMs).toISOString();
      const roundedAccuracy =
        typeof accuracy === 'number' && Number.isFinite(accuracy)
          ? Math.min(50000, Math.max(0, Math.round(accuracy)))
          : undefined;
      setLiveCoords({lat, lng, accuracy: roundedAccuracy, updatedAt: nowIso, mode});
      setLocationErrorMsg(null);
      setLocationMode(mode === 'live_tracking' ? 'live_tracking' : 'single_snapshot');

      try {
        await updateDoc(doc(db, 'riders', profile.id), {
          lastLat: lat,
          lastLng: lng,
          lastAccuracy: roundedAccuracy,
          lastLocationAt: nowIso,
          updatedAt: nowIso,
        });
        const activeOrderId = activeAssignmentsRef.current[0]?.orderId;
        if (activeOrderId) {
          await setDoc(
            doc(db, 'publicOrderTracking', activeOrderId),
            {deliveryLat: lat, deliveryLng: lng, updatedAt: nowIso},
            {merge: true},
          ).catch(() => {});
        }
      } catch (err) {
        recordOpsError('rider_gps_update', err);
      }
    },
    [user, profile],
  );

  // Explicit 1-tap Share Location (single snapshot — never silently triggers live tracking)
  const handleShareCurrentLocationOnce = useCallback(async () => {
    setLocatingOnce(true);
    setLocationErrorMsg(null);
    const res = await requestCurrentLocation({
      enableHighAccuracy: true,
      timeout: 14_000,
      maximumAge: 0,
      mode: 'single_snapshot',
    });
    setLocatingOnce(false);
    if (!res.ok) {
      setGpsStatus('error');
      setLocationMode('error');
      setLocationErrorMsg(res.message);
      showToast('error', res.message);
      return;
    }
    setGpsStatus('idle');
    await pushLiveGpsCoords(
      res.location.lat,
      res.location.lng,
      res.location.accuracy,
      true,
      'single_snapshot',
      res.location.timestamp,
    );
    showToast(
      'success',
      `Location snapshot captured (${res.location.lat.toFixed(5)}, ${res.location.lng.toFixed(5)}) and linked to active delivery.`,
    );
  }, [pushLiveGpsCoords, showToast]);

  // Explicit Live Location Sharing start/stop control
  const handleToggleLiveLocationSharing = useCallback(async () => {
    if (isLiveSharing) {
      setIsLiveSharing(false);
      setGpsStatus('idle');
      setLocationMode('stopped');
      showToast('info', 'Live location sharing stopped.');
      return;
    }
    if (!user || !profile || profile.status !== 'approved') return;
    if (activeAssignments.length === 0) {
      showToast('info', 'Accept a delivery order before starting continuous live delivery tracking (or tap Share Location for a single pin).');
      return;
    }
    setLocatingOnce(true);
    setLocationErrorMsg(null);
    const initial = await requestCurrentLocation({
      enableHighAccuracy: true,
      timeout: 14_000,
      maximumAge: 0,
      mode: 'live_tracking',
    });
    setLocatingOnce(false);
    if (!initial.ok) {
      setGpsStatus('error');
      setLocationMode('error');
      setLocationErrorMsg(initial.message);
      showToast('error', initial.message);
      return;
    }
    await pushLiveGpsCoords(
      initial.location.lat,
      initial.location.lng,
      initial.location.accuracy,
      true,
      'live_tracking',
      initial.location.timestamp,
    );
    setIsLiveSharing(true);
    setLocationMode('live_tracking');
    showToast('success', 'Live delivery tracking started. Sharing will auto-stop when delivery completes.');
  }, [activeAssignments.length, isLiveSharing, profile, pushLiveGpsCoords, showToast, user]);

  // Consent-based Live GPS watcher — runs ONLY when Rider explicitly starts live sharing
  useEffect(() => {
    if (!user || !profile || profile.status !== 'approved' || !isLiveSharing) {
      if (gpsStatus === 'watching') setGpsStatus('idle');
      return;
    }
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setIsLiveSharing(false);
      setGpsStatus('error');
      setLocationMode('error');
      setLocationErrorMsg('Geolocation is not supported on this device/browser.');
      return;
    }

    setGpsStatus('watching');
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        setGpsStatus('watching');
        void pushLiveGpsCoords(
          pos.coords.latitude,
          pos.coords.longitude,
          pos.coords.accuracy,
          false,
          'live_tracking',
        );
      },
      (err) => {
        console.warn('Geolocation watch error:', err);
        setGpsStatus('error');
        setLocationMode('error');
        setIsLiveSharing(false);
        setLocationErrorMsg(
          err.code === 1
            ? 'GPS permission denied — live sharing stopped.'
            : 'GPS signal unavailable — live sharing paused.',
        );
      },
      {enableHighAccuracy: true, maximumAge: 5_000, timeout: 15_000},
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [user, profile, isLiveSharing, gpsStatus, pushLiveGpsCoords]);

  // Auto-stop live location sharing if all active deliveries conclude or rider goes offline
  useEffect(() => {
    const prevCount = prevActiveCountRef.current;
    prevActiveCountRef.current = activeAssignments.length;
    if (
      isLiveSharing &&
      ((prevCount > 0 && activeAssignments.length === 0) || !profile?.isOnline)
    ) {
      setIsLiveSharing(false);
      setGpsStatus('idle');
      setLocationMode('stopped');
      showToast('info', 'Delivery complete / offline — live location sharing stopped automatically.');
    }
  }, [activeAssignments.length, isLiveSharing, profile?.isOnline, showToast]);

  const handleGoogleLogin = async () => {
    setAuthBusy(true);
    setAuthError('');
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code = (err as {code?: string})?.code || '';
      if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
        try {
          await signInWithRedirect(auth, googleProvider);
          return;
        } catch (redirectErr) {
          setAuthError(redirectErr instanceof Error ? redirectErr.message : 'Google Sign-In failed.');
        }
      } else {
        setAuthError(err instanceof Error ? err.message : 'Google Sign-In failed.');
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleEnableNotifications = async () => {
    const perm = await requestSystemNotificationPermission();
    setNotifPerm(perm);
    playRiderChime();
    if (perm === 'granted') {
      await syncRiderFcmDevice();
      setNotificationsModalOpen(true);
    } else if (perm === 'denied') {
      showToast('error', 'Notifications blocked in browser settings. Enable Notifications for this site.');
      setNotificationsModalOpen(true);
    }
  };

  const handleManualSignOut = async () => {
    const idToken = await user?.getIdToken().catch(() => null);
    if (idToken) {
      await unregisterPortalPush({idToken, portal: 'rider'}).catch(() => {});
    }
    clearFastSessionMarker('rider');
    await signOut(auth).catch(() => {});
  };

  const handleRegisterRider = async (e: React.FormEvent, autoApproveForOwner = false) => {
    e.preventDefault();
    if (!user) return;
    const cleanName = regName.trim();
    const cleanPhone = normalizePkPhone(regPhone.trim());
    if (!cleanName || cleanPhone.length < 10) {
      showToast('error', 'Please enter your full name and valid mobile number (e.g. 0300-1234567).');
      return;
    }
    setBusyAction('register');
    try {
      const nowIso = new Date().toISOString();
      const isOwner = isPrimaryOwnerEmail(user.email);
      const riderEffectiveRoles = gmailAuthEntry ? resolveEffectiveRoles(gmailAuthEntry) : [];
      const isGmailPreAuthorizedRider =
        gmailAuthEntry?.active === true &&
        gmailAuthEntry.status === 'active' &&
        (riderEffectiveRoles.includes('rider') || riderEffectiveRoles.includes('owner'));
      const initialStatus = (autoApproveForOwner && isOwner) || isGmailPreAuthorizedRider ? 'approved' : 'pending';
      await setDoc(
        doc(db, 'riders', user.uid),
        {
          id: user.uid,
          uid: user.uid,
          email: (user.email || '').trim().toLowerCase().slice(0, 200),
          name: cleanName.slice(0, 120),
          phone: cleanPhone.slice(0, 32),
          vehicleType: (regVehicle.trim() || 'Bike').slice(0, 60),
          plateNumber: regPlate.trim().slice(0, 40),
          status: initialStatus,
          isOnline: false,
          totalDeliveries: 0,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {merge: true},
      );
      showToast(
        'success',
        initialStatus === 'approved'
          ? 'Rider account approved & ready!'
          : 'Registration submitted! Ask Admin to approve your Gmail in Staff Access or Riders.',
      );
    } catch (err) {
      recordOpsError('rider_register', err);
      showToast('error', err instanceof Error ? err.message : 'Unable to register rider.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleOnline = async () => {
    if (!user || !profile || profile.status !== 'approved') return;
    setBusyAction('online');
    try {
      const next = !profile.isOnline;
      const nowIso = new Date().toISOString();
      await updateDoc(doc(db, 'riders', profile.id), {
        isOnline: next,
        lastSeenAt: nowIso,
        updatedAt: nowIso,
      });
      setProfile((prev) => (prev ? {...prev, isOnline: next, lastSeenAt: nowIso} : prev));
      showToast('success', next ? 'You are now ONLINE & sharing live GPS.' : 'You are now OFFLINE.');
      if (next && 'geolocation' in navigator) {
        navigator.geolocation.getCurrentPosition(
          (pos) => void pushLiveGpsCoords(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy, true),
          () => {},
          {enableHighAccuracy: true, timeout: 10_000},
        );
      }
    } catch (err) {
      recordOpsError('rider_toggle_online', err);
      showToast('error', err instanceof Error ? err.message : 'Unable to update rider status.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAcceptAssignment = async (assignment: RiderAssignment) => {
    if (!user || !profile) return;
    setBusyAction(`${assignment.id}_accepted`);
    const nowIso = new Date().toISOString();
    try {
      await updateDoc(doc(db, 'riderAssignments', assignment.id), {
        status: 'accepted',
        acceptedAt: nowIso,
        updatedAt: nowIso,
      });
      await updateDoc(doc(db, 'orders', assignment.orderId), {
        riderAcceptedAt: nowIso,
        updatedAt: nowIso,
      }).catch(() => {});
      setAssignments((prev) =>
        prev.map((a) => (a.id === assignment.id ? {...a, status: 'accepted', acceptedAt: nowIso, updatedAt: nowIso} : a)),
      );
      showToast('success', 'Order accepted! Customer phone, address & GPS navigation unlocked.');
    } catch (err) {
      recordOpsError('rider_accept_assignment', err);
      showToast('error', err instanceof Error ? err.message : 'Unable to accept delivery.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeclineAssignment = async (assignment: RiderAssignment, reason: string) => {
    if (!user || !profile) return;
    const cleanReason = reason.trim();
    if (cleanReason.length < 3) {
      showToast('error', 'Please enter a short decline reason (e.g. bike puncture / far location).');
      return;
    }
    setBusyAction(`${assignment.id}_declined`);
    const nowIso = new Date().toISOString();
    try {
      await updateDoc(doc(db, 'riderAssignments', assignment.id), {
        status: 'declined',
        declineReason: cleanReason.slice(0, 300),
        updatedAt: nowIso,
      });
      await updateDoc(doc(db, 'orders', assignment.orderId), {
        status: 'ready',
        riderId: '',
        riderName: '',
        updatedAt: nowIso,
      }).catch(() => {});
      setAssignments((prev) =>
        prev.map((a) => (a.id === assignment.id ? {...a, status: 'declined', declineReason: cleanReason, updatedAt: nowIso} : a)),
      );
      setDecliningTarget(null);
      setDeclineReason('');
      setSelectedId(null);
      showToast('info', `Order ${assignment.orderNumber} declined and returned to Counter READY queue.`);
    } catch (err) {
      recordOpsError('rider_decline_assignment', err);
      showToast('error', err instanceof Error ? err.message : 'Unable to decline delivery.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleTransitionStatus = async (
    assignment: RiderAssignment,
    nextStatus: 'accepted' | 'arrived_restaurant' | 'picked_up' | 'arrived_customer' | 'delivered' | 'failed',
    options?: {failureReason?: string},
  ) => {
    if (!user || !profile) return;
    if (nextStatus === 'accepted') {
      await handleAcceptAssignment(assignment);
      return;
    }
    setBusyAction(`${assignment.id}_${nextStatus}`);
    const nowIso = new Date().toISOString();
    const eventId = `evt_rider_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    try {
      // Build patches so both online writes and offline IndexedDB outbox stay identical (delivery status only)
      const riderActor = user.email || profile.name || user.uid;
      const built = buildRiderTransitionPatches({
        assignment,
        nextStatus,
        nowIso,
        riderActor,
        eventId,
        failureReason: options?.failureReason,
        liveCoords,
      });
      const assignPatch = built.assignmentPatch;
      const orderPatch = assignment.orderId ? built.orderPatch : null;
      const trackingPatch = assignment.orderId ? built.trackingPatch : null;
      const clearActiveOrderOnRider = built.clearActiveOrderOnRider;

      // Notification to Admin & Counter
      const notifTypeMap: Record<Exclude<typeof nextStatus, 'accepted'>, string> = {
        arrived_restaurant: 'rider_arrived_restaurant',
        picked_up: 'rider_picked_up',
        arrived_customer: 'rider_arrived_customer',
        delivered: 'rider_delivered',
        failed: 'rider_delivery_issue',
      };
      const notifId = `notif_${eventId}`;
      const notifPayload: Record<string, unknown> = {
        id: notifId,
        type: notifTypeMap[nextStatus],
        title: `Order ${assignment.orderNumber || assignment.orderId} · ${nextStatus.replace(/_/g, ' ')}`.slice(0, 160),
        message:
          nextStatus === 'delivered'
            ? built.isOnlinePaid
              ? `${profile.name} delivered Online Paid order (completed directly to Admin).`
              : `${profile.name} delivered COD order (Rs ${built.codAmountPkr} cash pending at Counter).`
            : nextStatus === 'picked_up'
              ? `${profile.name} picked up order — now On The Way.`
              : nextStatus === 'failed'
                ? `${profile.name} reported delivery issue (${String(assignPatch.failureReason || 'Unreachable')}).`
                : `${profile.name} updated status to ${nextStatus.replace(/_/g, ' ')}.`,
        orderId: assignment.orderId,
        riderId: user.uid,
        status: 'logged',
        read: false,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const queueOfflineTransition = async () => {
        if (orderPatch && assignment.orderId) {
          await putOutboxItem(
            createOutboxRecord({
              collectionName: 'orders',
              entityId: assignment.orderId,
              type: 'update',
              payload: orderPatch,
              sourcePortal: 'rider',
              userId: user.uid,
              idempotencyKey: `rider_order_${assignment.orderId}_${eventId}`,
            }),
          );
        }
        await putOutboxItem(
          createOutboxRecord({
            collectionName: 'riderAssignments',
            entityId: assignment.id,
            type: 'update',
            payload: assignPatch,
            sourcePortal: 'rider',
            userId: user.uid,
            idempotencyKey: `rider_assign_${assignment.id}_${eventId}`,
          }),
        );
        if (clearActiveOrderOnRider) {
          await putOutboxItem(
            createOutboxRecord({
              collectionName: 'riders',
              entityId: user.uid,
              type: 'update',
              payload: {activeOrderId: '', updatedAt: nowIso},
              sourcePortal: 'rider',
              userId: user.uid,
              idempotencyKey: `rider_clear_${user.uid}_${eventId}`,
            }),
          );
        }
        await putOutboxItem(
          createOutboxRecord({
            collectionName: 'notifications',
            entityId: notifId,
            type: 'set',
            payload: notifPayload,
            sourcePortal: 'rider',
            userId: user.uid,
            idempotencyKey: `rider_notif_${notifId}`,
          }),
        );
        // Optimistic local state update so Rider sees updated status & COD balance immediately offline
        setAssignments((prev) => {
          const updated = prev.map((a) =>
            a.id === assignment.id ? ({...a, ...assignPatch} as RiderAssignment) : a,
          );
          void saveLocalCacheKv(`rider_assignments_${user.uid}`, updated);
          return updated;
        });
        await refreshRiderPendingCount();
      };

      const currentlyOnline = typeof navigator === 'undefined' ? isOnlineNet : navigator.onLine;
      if (!currentlyOnline) {
        await queueOfflineTransition();
        showToast(
          'info',
          `Saved offline (${nextStatus.replace(/_/g, ' ')}) — queued in IndexedDB and will auto-sync on reconnect.`,
        );
        setDeliveringTarget(null);
        setFailingTarget(null);
        return;
      }

      await updateDoc(doc(db, 'riderAssignments', assignment.id), assignPatch);
      if (orderPatch && assignment.orderId) {
        try {
          await updateDoc(doc(db, 'orders', assignment.orderId), orderPatch);
        } catch (orderErr) {
          console.error('[RiderApp] Failed to sync order status patch:', orderErr);
          showToast(
            'error',
            `Assignment updated, but order sync failed: ${orderErr instanceof Error ? orderErr.message : 'check permissions'}.`,
          );
        }
      }
      if (trackingPatch && assignment.orderId) {
        await setDoc(doc(db, 'publicOrderTracking', assignment.orderId), trackingPatch, {
          merge: true,
        }).catch(() => {});
      }
      if (clearActiveOrderOnRider) {
        await updateDoc(doc(db, 'riders', user.uid), {activeOrderId: '', updatedAt: nowIso}).catch(() => {});
      }
      await setDoc(doc(db, 'notifications', notifId), notifPayload, {merge: true}).catch(() => {});

      setAssignments((prev) =>
        prev.map((item) =>
          item.id === assignment.id ? ({...item, ...assignPatch} as RiderAssignment) : item,
        ),
      );

      // Stop live location sharing automatically when delivery completes or fails
      const remainingActiveCount = activeAssignmentsRef.current.filter((a) => a.id !== assignment.id).length;
      if (
        shouldAutoStopRiderLiveSharing({
          isLiveActive: isLiveSharing,
          activeAssignmentCount: remainingActiveCount,
          transitionedStatus: nextStatus,
        })
      ) {
        setIsLiveSharing(false);
        setGpsStatus('idle');
        setLocationMode('stopped');
      }

      showToast(
        'success',
        nextStatus === 'delivered'
          ? built.isOnlinePaid
            ? 'Online Paid order delivered & completed directly to Admin!'
            : `COD Delivered! Submit Rs ${built.codAmountPkr.toLocaleString('en-PK')} at Counter.`
          : nextStatus === 'picked_up'
            ? 'Order picked up — now On The Way!'
            : `Delivery status updated: ${nextStatus.replace(/_/g, ' ')}`,
      );
      setDeliveringTarget(null);
      setFailingTarget(null);
    } catch (err) {
      console.error('Status transition error:', err);
      showToast('error', err instanceof Error ? err.message : 'Failed to update delivery status.');
    } finally {
      setBusyAction(null);
    }
  };

  // Instant layout shell for returning approved Riders while role re-verifies in background
  if ((!authReady || (user && !profileLoaded)) && fastRiderOk) {
    return (
      <div className="min-h-screen bg-[var(--ds-bg)] p-4 space-y-4 max-w-3xl mx-auto">
        <Skeleton className="h-14 w-full rounded-xl" />
        <Skeleton className="h-32 w-full rounded-xl" />
        <Skeleton className="h-32 w-full rounded-xl" />
      </div>
    );
  }

  // Loading state (first login only)
  if (!authReady) {
    return <StaffLoadingScreen label="Connecting Dera Shanwari Rider App..." />;
  }

  // Sign-In screen (Unified Enterprise POS Shell + Explore Demo)
  if (!user) {
    return (
      <StaffLoginShell
        portal="rider"
        title="Dera Shanwari Rider"
        logoSrc="./branding/rider/rider-icon-192.png"
        signInLabel={authBusy ? 'Signing in...' : 'Sign in with Google'}
        signInLoading={authBusy}
        onSignIn={() => void handleGoogleLogin()}
        onExploreDemo={onExploreDemo}
        demoLabel="Try demo"
        onBackToCustomer={onBackToCustomer || onOpenCustomerMenu}
        extraAlerts={
          authError ? (
            <p role="alert" className="text-xs text-[var(--ds-danger)] text-center">
              {authError}
            </p>
          ) : undefined
        }
      />
    );
  }

  // Wait for profile fetch
  if (!profileLoaded) {
    return <StaffLoadingScreen label="Loading your Rider profile..." />;
  }

  // Registration screen (no riders/{uid} doc yet)
  if (!profile) {
    const isOwner = Boolean(user.email && user.emailVerified && isPrimaryOwnerEmail(user.email));
    return (
      <div className="min-h-screen bg-[var(--ds-surface)] text-slate-100 flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-3xl bg-[var(--ds-surface)] border border-slate-800 p-6 space-y-5 shadow-2xl">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <img
                src="./branding/rider/rider-icon-192.png"
                alt="Dera Rider"
                className="w-10 h-10 rounded-2xl object-cover border border-emerald-400/35 bg-emerald-950 shrink-0"
              />
              <div>
                <h1 className="text-lg font-black text-white">Rider Registration</h1>
                <p className="text-xs text-slate-400 truncate max-w-[220px]">{user.email}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                clearFastSessionMarker('rider');
                void signOut(auth);
              }}
              className="p-2 rounded-xl bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
              title="Sign Out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={(e) => void handleRegisterRider(e, false)} className="space-y-3.5">
            <div>
              <label className="text-xs font-semibold text-slate-300 block mb-1">Full Name</label>
              <input
                value={regName}
                onChange={(e) => setRegName(e.target.value)}
                required
                placeholder="e.g. Bilal Ahmed"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-300 block mb-1">Mobile / WhatsApp Number</label>
              <input
                value={regPhone}
                onChange={(e) => setRegPhone(e.target.value)}
                required
                placeholder="0300-1234567"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold text-slate-300 block mb-1">Vehicle</label>
                <select
                  value={regVehicle}
                  onChange={(e) => setRegVehicle(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white"
                >
                  <option value="Bike">Bike (CD-70 / 125)</option>
                  <option value="Car">Car</option>
                  <option value="Cycle">Cycle / E-Bike</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-300 block mb-1">Plate Number</label>
                <input
                  value={regPlate}
                  onChange={(e) => setRegPlate(e.target.value)}
                  placeholder="RIW-4421"
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={busyAction === 'register'}
              className="w-full py-3 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-sm cursor-pointer disabled:opacity-50"
            >
              {busyAction === 'register' ? 'Submitting...' : 'Register & Request Admin Approval'}
            </button>

            {isOwner && (
              <button
                type="button"
                disabled={busyAction === 'register'}
                onClick={(e) => void handleRegisterRider(e, true)}
                className="w-full py-2.5 rounded-2xl bg-cyan-500/20 border border-cyan-400/40 text-cyan-200 font-bold text-xs cursor-pointer"
              >
                Admin Quick-Activate (Auto-Approve My Rider Profile)
              </button>
            )}
          </form>

          {toast && (
            <div className="rounded-xl bg-slate-900 border border-slate-700 p-3 text-xs text-amber-200">
              {toast.text}
            </div>
          )}
        </div>
      </div>
    );
  }

  // Pending / Suspended screen
  if (profile.status !== 'approved') {
    return (
      <div className="min-h-screen bg-[var(--ds-surface)] text-slate-100 flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-3xl bg-[var(--ds-surface)] border border-amber-500/30 p-6 sm:p-8 text-center space-y-4 shadow-2xl">
          <div className="w-14 h-14 rounded-2xl bg-amber-500/15 border border-amber-400/35 flex items-center justify-center text-amber-300 mx-auto">
            <Clock className="w-7 h-7" />
          </div>
          <h1 className="text-xl font-black text-white">
            {profile.status === 'suspended' ? 'Account Suspended' : 'Waiting for Admin Approval'}
          </h1>
          <p className="text-xs text-slate-300 leading-relaxed">
            {profile.status === 'suspended'
              ? 'Your rider access is currently paused. Please contact Dera Shanwari restaurant management.'
              : `Assalam-o-Alaikum ${profile.name}! Your registration (${profile.phone}) is sent. Once Admin taps Approve in Riders & Dispatch, this screen unlocks automatically.`}
          </p>
          <div className="flex items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                clearFastSessionMarker('rider');
                void signOut(auth);
              }}
              className="px-4 py-2 rounded-xl bg-slate-800 text-slate-200 text-xs font-semibold cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Approved Rider Workspace (Unified Enterprise POS Canvas & Header)
  return (
    <div className="staff-portal-root min-h-screen bg-[var(--ds-bg)] text-[var(--ds-text)] pb-20">
      {/* One-time background alerts checklist + compact status chip */}
      <div className="max-w-3xl mx-auto px-3 sm:px-5 pt-3 space-y-2">
        <div className="flex justify-end">
          <AlertsStatusChip
            state={resolveAlertsChipState(notifPerm, fcmStatus === 'active')}
            onClick={() => setNotificationsModalOpen(true)}
          />
        </div>
        <PushSetupChecklist
          portal="rider"
          onPermissionUpdated={(next) => setNotifPerm(next)}
        />
      </div>

      {/* Top App Bar */}
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-[var(--ds-surface)]/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-3 sm:px-5 py-3">
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="./branding/rider/rider-icon-192.png"
              alt="Dera Rider"
              className="w-9 h-9 rounded-lg object-cover border border-slate-200 dark:border-slate-700 bg-[var(--ds-surface)] shrink-0"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-bold text-sm text-slate-900 dark:text-white truncate">
                  {profile.name}
                </span>
                <StaffStatusIndicator
                  label={profile.isOnline ? 'ONLINE' : 'OFFLINE'}
                  tone={profile.isOnline ? 'success' : 'neutral'}
                />
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                {(() => {
                  const fresh = getLocationFreshness(liveCoords?.updatedAt ?? profile.lastSeenAt);
                  return (
                    <>
                      <span
                        className={`w-2 h-2 rounded-full ${
                          locationMode === 'error' || gpsStatus === 'error'
                            ? 'bg-red-500'
                            : isLiveSharing
                              ? 'bg-emerald-600'
                              : locationMode === 'single_snapshot'
                                ? 'bg-teal-600'
                                : locationMode === 'stopped'
                                  ? 'bg-slate-400'
                                  : fresh.status === 'live'
                                    ? 'bg-emerald-600'
                                    : 'bg-slate-400'
                        }`}
                      />
                      <span>
                        {locationMode === 'error' || gpsStatus === 'error'
                          ? 'GPS Error / Permission Denied'
                          : isLiveSharing
                            ? `Live Tracking Active (${fresh.label})`
                            : locationMode === 'single_snapshot'
                              ? `Snapshot Shared (${fresh.label})`
                              : locationMode === 'stopped'
                                ? 'Location Sharing Stopped'
                                : 'Location Not Shared Yet'}
                      </span>
                    </>
                  );
                })()}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            <button
              type="button"
              data-testid="rider-bell-sound-btn"
              onClick={() => setSoundPickerOpen(true)}
              title="Custom Dispatch Bell Sound (10 High-Frequency Bells)"
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl border border-amber-400/50 bg-amber-500/15 text-amber-700 dark:text-amber-300 flex items-center justify-center cursor-pointer shrink-0"
            >
              <Volume2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </button>
            <ThemeToggleButton
              defaultMode="light"
              className="inline-flex items-center justify-center w-8 h-8 sm:w-9 sm:h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer shrink-0 transition-colors"
            />
            <button
              type="button"
              onClick={() => void flushRiderOutbox(true)}
              title={riderLastSyncError || riderSyncBadge.label}
              className={`h-8 sm:h-9 px-2 sm:px-2.5 rounded-xl border text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0 ${riderSyncBadge.cls}`}
            >
              {riderSyncing ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : isOnlineNet ? (
                <Wifi className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <WifiOff className="w-3.5 h-3.5 shrink-0" />
              )}
              <span className="hidden sm:inline">{riderSyncBadge.label}</span>
            </button>

            <button
              type="button"
              data-testid="rider-notifications-btn"
              onClick={() => setNotificationsModalOpen(true)}
              title="Push Notification Settings & Status"
              className={`w-8 h-8 sm:w-9 sm:h-9 rounded-xl border flex items-center justify-center cursor-pointer shrink-0 ${
                notifPerm === 'granted' && fcmStatus === 'active'
                  ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-700 dark:text-emerald-300'
                  : 'bg-amber-500/20 border-amber-400/50 text-amber-700 dark:text-amber-300'
              }`}
            >
              {notifPerm === 'granted' && fcmStatus === 'active' ? (
                <BellRing className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              ) : (
                <Bell className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              )}
            </button>

            <button
              type="button"
              disabled={busyAction === 'online'}
              onClick={() => void handleToggleOnline()}
              className={`px-2 sm:px-3 h-8 sm:h-9 rounded-xl text-[11px] sm:text-xs font-extrabold flex items-center gap-1 cursor-pointer border shrink-0 ${
                profile.isOnline
                  ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                  : 'bg-slate-800 text-slate-200 border-slate-700'
              }`}
            >
              <Power className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">{profile.isOnline ? 'ONLINE' : 'OFFLINE'}</span>
              <span className="sm:hidden">{profile.isOnline ? 'ON' : 'OFF'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setProfileModalOpen(true);
                setConfirmDeleteProfile(false);
              }}
              title="Rider Profile & Account"
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-slate-900 border border-slate-700 text-slate-300 hover:text-emerald-400 flex items-center justify-center cursor-pointer shrink-0"
            >
              <UserIcon className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </button>

            <button
              type="button"
              onClick={() => void handleManualSignOut()}
              title="Sign Out"
              className="hidden sm:flex w-9 h-9 rounded-xl bg-slate-900 border border-slate-700 text-slate-300 hover:text-rose-300 items-center justify-center cursor-pointer shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Offline / Pending Sync / Sync Failed Banner */}
      {!isOnlineNet ? (
        <div className="max-w-3xl mx-auto px-3 sm:px-5 pt-3">
          <div className="rounded-2xl bg-amber-500/20 border border-amber-400/50 px-4 py-2.5 text-xs text-amber-100 flex items-center gap-2 font-semibold">
            <WifiOff className="w-4 h-4 text-amber-300 shrink-0" />
            <span>
              Offline Mode — Delivery status updates are queued locally in IndexedDB ({riderPendingSyncCount} pending) and auto-sync when online.
            </span>
          </div>
        </div>
      ) : riderLastSyncError ? (
        <div className="max-w-3xl mx-auto px-3 sm:px-5 pt-3">
          <StaffFriendlyErrorBanner
            title={`Sync paused (${riderPendingSyncCount} pending)`}
            error={riderLastSyncError}
            onRetry={() => void flushRiderOutbox(true)}
            retryLabel="Retry Sync"
          />
        </div>
      ) : riderPendingSyncCount > 0 ? (
        <div className="max-w-3xl mx-auto px-3 sm:px-5 pt-3">
          <div className="rounded-2xl bg-amber-500/15 border border-amber-400/40 px-4 py-2.5 text-xs text-amber-100 flex items-center justify-between gap-2 font-semibold">
            <span>
              {riderSyncing
                ? `Syncing ${riderPendingSyncCount} queued delivery/cash event(s)...`
                : `${riderPendingSyncCount} delivery/cash event(s) pending sync.`}
            </span>
            <button
              type="button"
              onClick={() => void flushRiderOutbox(true)}
              className="px-2.5 py-1 rounded-lg bg-amber-500 text-slate-950 text-[11px] font-bold shrink-0 cursor-pointer"
            >
              Sync Now
            </button>
          </div>
        </div>
      ) : null}

      {/* Toast */}
      {toast && (
        <div className="max-w-3xl mx-auto px-3 sm:px-5 pt-3">
          <div
            className={`rounded-2xl px-4 py-3 text-xs font-semibold border ${
              toast.type === 'error'
                ? 'bg-rose-500/15 border-rose-500/40 text-rose-100'
                : toast.type === 'success'
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-100'
                  : 'bg-cyan-500/15 border-cyan-500/40 text-cyan-100'
            }`}
          >
            {toast.text}
          </div>
        </div>
      )}

      {/* Notification prompt & honest Android background reliability notice */}
      {notifPerm !== 'granted' && notifPerm !== 'unsupported' ? (
        <div className="max-w-3xl mx-auto px-3 sm:px-5 pt-3">
          <button
            type="button"
            onClick={() => void handleEnableNotifications()}
            className="w-full rounded-2xl bg-amber-500/15 border border-amber-400/40 px-4 py-3 text-left flex items-center justify-between gap-3 cursor-pointer"
          >
            <div className="flex items-center gap-2.5 text-xs text-amber-100">
              <BellRing className="w-4 h-4 text-amber-300 shrink-0" />
              <span>
                <strong>Enable Instant Order Push Alerts:</strong> Tap here so new assignments alert you with sound. On Android, disable battery optimization for reliable background delivery.
              </span>
            </div>
            <span className="px-3 py-1 rounded-xl bg-amber-400 text-slate-950 text-[11px] font-black shrink-0">
              Enable
            </span>
          </button>
        </div>
      ) : fcmStatus === 'fallback' ? (
        <div className="max-w-3xl mx-auto px-3 sm:px-5 pt-3">
          <button
            type="button"
            onClick={() => setNotificationsModalOpen(true)}
            className="w-full text-left rounded-xl bg-slate-900/80 border border-slate-700 hover:border-amber-400/50 px-3.5 py-2 text-[11px] text-slate-300 flex items-center justify-between gap-2 cursor-pointer"
          >
            <span>
              Background FCM push is not active yet (check VAPID key / backend FCM setup). Tap to inspect Notification Settings.
            </span>
            <span className="text-amber-300 font-bold shrink-0">Settings</span>
          </button>
        </div>
      ) : null}

      {/* Main Content */}
      <main className="max-w-3xl mx-auto px-3 sm:px-5 py-4 space-y-4">
        {/* Top Summary Strip + Tabs */}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => {
              setActiveTab('orders');
              setSelectedId(null);
            }}
            className={`p-3.5 rounded-2xl border text-left transition cursor-pointer ${
              activeTab === 'orders'
                ? 'bg-emerald-500/15 border-emerald-400/50 text-white'
                : 'bg-slate-900/70 border-slate-800 text-slate-300'
            }`}
          >
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Active Deliveries</span>
              <Truck className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="text-2xl font-black text-white mt-1 tabular-nums">{activeAssignments.length}</div>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('history');
              setSelectedId(null);
            }}
            className={`p-3.5 rounded-2xl border text-left transition cursor-pointer ${
              activeTab === 'history'
                ? 'bg-cyan-500/15 border-cyan-400/50 text-white'
                : 'bg-slate-900/70 border-slate-800 text-slate-300'
            }`}
          >
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Delivery History</span>
              <Clock className="w-4 h-4 text-cyan-400" />
            </div>
            <div className="text-2xl font-black text-cyan-300 mt-1 tabular-nums">
              {completedDeliveryCount}
            </div>
            <div className="text-[11px] text-slate-400">
              {recentHistory.length} total recorded
            </div>
          </button>
        </div>

        {/* Explicit Rider Location Sharing Control Card (Never silent — consent required) */}
        <div className="rounded-2xl bg-[var(--ds-surface)] border border-[var(--ds-border)] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold uppercase tracking-wider text-[var(--ds-accent-text)] dark:text-[var(--ds-accent-text)]">
                Location Sharing
              </div>
              <div className="text-[11px] text-[var(--ds-text-muted)]">
                {isLiveSharing
                  ? 'Live coordinates updating. Stops automatically when delivery completes.'
                  : locationMode === 'single_snapshot'
                    ? 'Single snapshot shared.'
                    : locationMode === 'stopped'
                      ? 'Location sharing stopped.'
                      : 'Tap Share location to send your current position.'}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={locatingOnce}
                onClick={() => void handleShareCurrentLocationOnce()}
                data-testid="rider-share-location-btn"
                className="min-h-[40px] px-3.5 rounded-lg bg-[var(--ds-primary)] hover:opacity-90 text-[var(--ds-primary-text)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <MapPin className="w-3.5 h-3.5 text-[var(--ds-accent-text)]" />
                <span>{locatingOnce ? 'Locating...' : 'Share location'}</span>
              </button>
              <button
                type="button"
                disabled={locatingOnce}
                onClick={() => void handleToggleLiveLocationSharing()}
                data-testid="rider-live-toggle-btn"
                className={`min-h-[40px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer border disabled:opacity-60 ${
                  isLiveSharing
                    ? 'bg-[var(--ds-danger)]/10 hover:bg-[var(--ds-danger)]/20 border-[var(--ds-danger)]/40 text-[var(--ds-danger)]'
                    : 'bg-[var(--ds-surface-2)] hover:opacity-90 border-[var(--ds-border)] text-[var(--ds-text)]'
                }`}
              >
                <Navigation className="w-3.5 h-3.5" />
                <span>{isLiveSharing ? 'Stop live' : 'Live'}</span>
              </button>
            </div>
          </div>

          {locationErrorMsg && (
            <div className="rounded-xl bg-rose-500/15 border border-rose-500/40 px-3 py-2 text-xs text-rose-200 font-medium">
              {locationErrorMsg}
            </div>
          )}

          {isValidLatLng(liveCoords?.lat ?? profile.lastLat, liveCoords?.lng ?? profile.lastLng) && (
            <LocationShareControls
              theme="dark"
              lat={liveCoords?.lat ?? profile.lastLat}
              lng={liveCoords?.lng ?? profile.lastLng}
              accuracyMeters={liveCoords?.accuracy ?? profile.locationAccuracyMeters}
              timestamp={liveCoords?.updatedAt ?? profile.lastSeenAt}
              label="Rider Current Delivery Location"
              orderNumber={selectedAssignment?.orderNumber || activeAssignments[0]?.orderNumber}
              trackingStatus={
                isLiveSharing
                  ? 'live_tracking'
                  : locationMode === 'stopped'
                    ? 'stopped'
                    : 'single_snapshot'
              }
              onFeedback={(msg) => showToast('info', msg)}
              testIdPrefix="rider-own-location"
            />
          )}
        </div>

        {/* DETAIL VIEW FOR SELECTED ORDER */}
        {selectedAssignment ? (
          <div className="space-y-4">
            <button
              type="button"
              onClick={() => setSelectedId(null)}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-cyan-300 hover:text-cyan-200 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back to All Deliveries</span>
            </button>

            <div className="rounded-3xl bg-[var(--ds-surface)] border border-slate-800 p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                    {selectedAssignment.orderNumber || selectedAssignment.orderId}
                  </div>
                  <h2 className="text-xl font-black text-white mt-0.5">
                    {isRiderAuthorizedForCustomerDetails(selectedAssignment.status)
                      ? selectedAssignment.customerName || 'Customer'
                      : 'Pickup from Dera Shanwari'}
                  </h2>
                  <div className="text-xs text-slate-400">
                    Assigned {formatKarachiTime(selectedAssignment.assignedAt || selectedAssignment.updatedAt)}
                  </div>
                </div>
                <div className="text-right">
                  <span className="inline-block px-2.5 py-1 rounded-full text-[11px] font-bold uppercase bg-cyan-500/20 text-cyan-200 border border-cyan-400/40">
                    {String(selectedAssignment.status || 'assigned').replace(/_/g, ' ')}
                  </span>
                </div>
              </div>

              {isRiderAuthorizedForCustomerDetails(selectedAssignment.status) ? (
                <>
                  {/* 1-Tap Customer Contact Buttons (Unlocked only after Rider accepts order) */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {selectedAssignment.customerPhone && (
                      <a
                        href={`tel:${normalizePkPhone(selectedAssignment.customerPhone)}`}
                        className="py-3 px-3 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs flex items-center justify-center gap-1.5"
                      >
                        <Phone className="w-4 h-4" />
                        <span>Call Customer</span>
                      </a>
                    )}
                    {selectedAssignment.customerPhone && (
                      <a
                        href={`https://wa.me/${toWhatsAppNumber(selectedAssignment.customerPhone)}?text=${encodeURIComponent(
                          `Assalam-o-Alaikum ${selectedAssignment.customerName || ''}, main Dera Shanwari rider ${profile.name} bol raha hun. Aap ka order ${selectedAssignment.orderNumber || ''} le kar aa raha hun.`,
                        )}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="py-3 px-3 rounded-2xl bg-green-600 hover:bg-green-500 text-white font-black text-xs flex items-center justify-center gap-1.5"
                      >
                        <MessageCircle className="w-4 h-4" />
                        <span>WhatsApp</span>
                      </a>
                    )}
                    {isValidLatLng(selectedAssignment.deliveryLat, selectedAssignment.deliveryLng) && (
                      <a
                        href={buildGoogleMapsUrl(
                          selectedAssignment.deliveryLat as number,
                          selectedAssignment.deliveryLng as number,
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="col-span-2 sm:col-span-1 py-3 px-3 rounded-2xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-black text-xs flex items-center justify-center gap-1.5"
                      >
                        <Navigation className="w-4 h-4" />
                        <span>Open in Google Maps</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>

                  {/* Customer Delivery Address + Direct Google Maps / Share Controls */}
                  <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-3.5 space-y-2.5 text-xs">
                    <div className="flex items-start gap-2 text-slate-200">
                      <MapPin className="w-4 h-4 text-orange-400 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-bold text-white">Delivery Address</div>
                        <div className="text-slate-300 mt-0.5">
                          {selectedAssignment.deliveryAddress || 'See GPS Pin on Map below'}
                        </div>
                        {selectedAssignment.deliveryInstructions && (
                          <div className="text-amber-300 mt-1">
                            Note: {selectedAssignment.deliveryInstructions}
                          </div>
                        )}
                      </div>
                    </div>

                    {isValidLatLng(selectedAssignment.deliveryLat, selectedAssignment.deliveryLng) && (
                      <LocationShareControls
                        theme="dark"
                        compact
                        lat={selectedAssignment.deliveryLat}
                        lng={selectedAssignment.deliveryLng}
                        label="Customer Delivery Location Pin"
                        orderNumber={selectedAssignment.orderNumber}
                        whatsappPhone={selectedAssignment.customerPhone}
                        onFeedback={(msg) => showToast('info', msg)}
                        testIdPrefix="rider-customer-location"
                      />
                    )}

                    {selectedAssignment.itemsSummary && (
                      <div className="pt-2 border-t border-slate-800 flex items-start gap-2 text-slate-200">
                        <Package className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                        <div>
                          <div className="font-bold text-white">Order Items</div>
                          <div className="text-slate-300 mt-0.5">{selectedAssignment.itemsSummary}</div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Live Google Map (Customer Delivery Pin + Shared Rider GPS) */}
                  <LiveDeliveryMap
                    theme="dark"
                    riderLat={liveCoords?.lat ?? selectedAssignment.riderLat ?? profile.lastLat}
                    riderLng={liveCoords?.lng ?? selectedAssignment.riderLng ?? profile.lastLng}
                    riderName={profile.name}
                    riderLocationUpdatedAt={
                      liveCoords?.updatedAt ?? selectedAssignment.riderLocationUpdatedAt ?? profile.lastSeenAt
                    }
                    deliveryLat={selectedAssignment.deliveryLat}
                    deliveryLng={selectedAssignment.deliveryLng}
                    deliveryLabel={selectedAssignment.customerName || 'Customer Location'}
                  />
                </>
              ) : (
                <div className="rounded-2xl bg-[var(--ds-accent)]/30 border border-[var(--ds-accent)]/40 p-4 space-y-2 text-xs text-blue-100">
                  <div className="font-extrabold text-white flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-[var(--ds-accent-text)]" />
                    <span>Customer Phone &amp; Address Protected Until Accepted</span>
                  </div>
                  <p className="text-slate-300 leading-relaxed">
                    Tap <strong>1. Accept Order</strong> below to confirm pickup from Dera Shanwari
                    Counter and unlock the customer&apos;s phone number, delivery address, and live GPS navigation.
                  </p>
                  {selectedAssignment.itemsSummary && (
                    <div className="pt-2 border-t border-slate-700/70 text-slate-200">
                      <span className="font-bold text-white">Items to Pick Up:</span>{' '}
                      {selectedAssignment.itemsSummary}
                    </div>
                  )}
                </div>
              )}

              {/* Step-by-Step Delivery Action Buttons */}
              {!isTerminalStatus(selectedAssignment.status) && (
                <div className="space-y-2.5 pt-1">
                  {/* Payment callout: exact COD amount or explicit online-paid notice */}
                  {(() => {
                    const payInfo = getRiderPaymentDisplay(selectedAssignment);
                    if (payInfo.isCod) {
                      return (
                        <div className="rounded-[var(--ds-radius-card)] border border-[var(--ds-warning)]/40 bg-[var(--ds-warning-bg)] px-4 py-3 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-[var(--ds-warning)]">
                              Collect cash (COD)
                            </span>
                            <span className="text-xl font-bold text-[var(--ds-text)] tabular-nums">
                              Rs {payInfo.codAmountPkr.toLocaleString('en-PK')}
                            </span>
                          </div>
                          <p className="text-[11px] text-[var(--ds-text-muted)]">
                            Hand over collected cash to Counter after delivery.
                          </p>
                        </div>
                      );
                    }
                    return (
                      <div className="rounded-[var(--ds-radius-card)] border border-[var(--ds-success)]/45 bg-[var(--ds-success-bg)] px-4 py-3 text-center space-y-0.5">
                        <div className="text-xs font-extrabold text-[var(--ds-success)] uppercase tracking-wide">
                          ONLINE PAID ({payInfo.methodLabel}) — DO NOT COLLECT CASH
                        </div>
                        <div className="text-[11px] text-[var(--ds-text-muted)]">
                          Deliver order only (Rs 0 to collect). Completes directly to Admin.
                        </div>
                      </div>
                    );
                  })()}

                  {/* 2-tap primary action button */}
                  <div className="space-y-2">
                    {selectedAssignment.status === 'picked_up' ||
                    selectedAssignment.status === 'arrived_customer' ? (
                      <button
                        type="button"
                        disabled={Boolean(busyAction)}
                        onClick={() => setDeliveringTarget(selectedAssignment)}
                        className="w-full min-h-[52px] rounded-[var(--ds-radius-control)] bg-[var(--ds-accent)] text-[var(--ds-accent-ink)] font-semibold text-base flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-5 h-5" />
                        <span>Mark Delivered</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={Boolean(busyAction)}
                        onClick={() =>
                          void handleTransitionStatus(selectedAssignment, 'picked_up')
                        }
                        className="w-full min-h-[52px] rounded-[var(--ds-radius-control)] bg-[var(--ds-primary)] text-[var(--ds-primary-text)] font-semibold text-base flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                      >
                        <Truck className="w-5 h-5" />
                        <span>Accept &amp; Pick Up (On The Way)</span>
                      </button>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <div className="text-xs text-[var(--ds-text-muted)] capitalize">
                      Status: <span className="text-[var(--ds-text)] font-medium">{String(selectedAssignment.status || 'assigned').replace(/_/g, ' ')}</span>
                    </div>
                    <OverflowMenu
                      label="Delivery actions"
                      items={[
                        ...(selectedAssignment.status === 'assigned'
                          ? [
                              {
                                label: 'Decline assignment',
                                icon: <XCircle className="w-4 h-4" />,
                                danger: true,
                                disabled: Boolean(busyAction),
                                onClick: () => {
                                  setDecliningTarget(selectedAssignment);
                                  setDeclineReason('');
                                },
                              },
                            ]
                          : []),
                        {
                          label: 'Report delivery issue',
                          icon: <AlertTriangle className="w-4 h-4" />,
                          danger: true,
                          onClick: () => {
                            setFailingTarget(selectedAssignment);
                            setFailReason('');
                          },
                        },
                      ]}
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : activeTab === 'orders' ? (
          /* ACTIVE DELIVERIES LIST (Delivery Records Only — Zero Financial Data) */
          <div className="space-y-3">
            {activeAssignments.length === 0 ? (
              <div className="rounded-xl bg-[var(--ds-surface)] border border-slate-800">
                <StaffEmptyState
                  icon={<Truck className="w-5 h-5" />}
                  title="No active deliveries right now"
                  description="Keep your status ONLINE. As soon as Counter assigns a delivery, you will receive an alert with pickup and customer drop-off details."
                />
              </div>
            ) : (
              activeAssignments.map((a) => {
                const unlocked = isRiderAuthorizedForCustomerDetails(a.status);
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => setSelectedId(a.id)}
                    className="w-full text-left rounded-xl bg-[var(--ds-surface)] hover:bg-slate-900 border border-slate-800 hover:border-emerald-500/50 p-4 space-y-2.5 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/50 cursor-pointer"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2.5 flex-wrap">
                          <span className="font-mono text-xs font-bold text-emerald-400 tabular-nums">
                            {a.orderNumber || a.orderId}
                          </span>
                          <StaffStatusIndicator
                            label={String(a.status || 'assigned').replace(/_/g, ' ')}
                            tone={mapOrderStatusToTone(String(a.status || 'assigned'))}
                          />
                        </div>
                        <div className="text-base font-black text-white mt-0.5">
                          {unlocked ? a.customerName || 'Customer' : 'Pickup · Dera Shanwari Counter'}
                        </div>
                      </div>
                      <div className="text-right text-[11px] text-slate-400 font-mono">
                        {formatKarachiTime(a.assignedAt || a.updatedAt)}
                      </div>
                    </div>

                    <div className="flex items-start gap-2 text-xs text-slate-300">
                      <MapPin className="w-4 h-4 text-orange-400 shrink-0 mt-0.5" />
                      <span className="line-clamp-2">
                        {unlocked
                          ? a.deliveryAddress || 'Tap to open Customer GPS Pin'
                          : 'Accept delivery to unlock customer address, phone & GPS map'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between pt-1 text-xs font-bold text-emerald-300">
                      <span>
                        {unlocked
                          ? 'Tap to view Live Map, Call & WhatsApp →'
                          : 'Tap to Accept Delivery →'}
                      </span>
                      {unlocked && a.customerPhone && (
                        <span className="text-slate-400 font-mono">{a.customerPhone}</span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        ) : (
          /* DELIVERY HISTORY TAB (Delivery Records Only — Strictly No Financial Data) */
          <div className="space-y-3" data-testid="rider-delivery-history-tab">
            <div className="rounded-2xl bg-[var(--ds-surface)] border border-slate-800 px-4 py-3 flex items-center justify-between text-xs">
              <div>
                <div className="font-bold text-white">Delivery History</div>
                <div className="text-[11px] text-slate-400">
                  Order ID, delivery address, timestamps &amp; delivery completion status
                </div>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-300 font-bold">
                {completedDeliveryCount} Delivered
              </span>
            </div>

            {recentHistory.length === 0 ? (
              <div className="rounded-3xl bg-[var(--ds-surface)] border border-slate-800 p-8 text-center text-xs text-slate-400">
                No completed or past deliveries recorded yet.
              </div>
            ) : (
              <div className="space-y-2.5">
                {recentHistory.map((h) => (
                  <div
                    key={h.id}
                    className="rounded-2xl bg-[var(--ds-surface)] border border-slate-800 p-4 space-y-1.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono font-bold text-white">{h.orderNumber || h.orderId}</span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                            h.status === 'delivered'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-rose-500/15 text-rose-300'
                          }`}
                        >
                          {h.status}
                        </span>
                      </div>
                      <span className="text-[11px] text-slate-400 font-mono">
                        {formatKarachiTime(h.deliveredAt || h.failedAt || h.declinedAt || h.updatedAt)}
                      </span>
                    </div>
                    {h.customerName && (
                      <div className="text-slate-200 font-semibold">{h.customerName}</div>
                    )}
                    {h.deliveryAddress && (
                      <div className="text-[11px] text-slate-400 flex items-start gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-orange-400 shrink-0 mt-0.5" />
                        <span>{h.deliveryAddress}</span>
                      </div>
                    )}
                    {h.failureReason && (
                      <div className="text-[11px] text-rose-300">Issue: {h.failureReason}</div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Confirm Delivery Modal (Clear COD vs Online Paid Notice) */}
      {deliveringTarget && (() => {
        const payInfo = getRiderPaymentDisplay(deliveringTarget);
        return (
          <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="max-w-sm w-full rounded-3xl bg-[var(--ds-surface)] border border-slate-700 p-5 space-y-4">
              <h3 className="text-lg font-black text-white">Confirm Delivery</h3>
              <p className="text-xs text-slate-300">
                Mark order <strong>{deliveringTarget.orderNumber || deliveringTarget.orderId}</strong> for{' '}
                <strong>{deliveringTarget.customerName || 'Customer'}</strong> as delivered?
              </p>
              {payInfo.isCod ? (
                <div className="rounded-xl bg-amber-500/15 border border-amber-400/40 p-3 text-xs text-amber-200 space-y-1">
                  <div className="font-black text-amber-300">
                    COD Cash Collected: Rs {payInfo.codAmountPkr.toLocaleString('en-PK')}
                  </div>
                  <div>
                    This order will appear in Counter&apos;s <strong>COD Cash Pending</strong> section until you hand over the cash at Counter.
                  </div>
                </div>
              ) : (
                <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/35 p-3 text-xs text-emerald-200 space-y-1">
                  <div className="font-black text-emerald-300">
                    ONLINE PAID ({payInfo.methodLabel}) — Rs 0 Cash to Collect
                  </div>
                  <div>
                    Deliver order only. Order will complete immediately and record directly in Admin.
                  </div>
                </div>
              )}

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setDeliveringTarget(null)}
                  className="flex-1 py-2.5 rounded-xl bg-slate-800 text-slate-200 text-xs font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() => void handleTransitionStatus(deliveringTarget, 'delivered')}
                  className="flex-1 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black cursor-pointer disabled:opacity-50"
                >
                  {busyAction ? 'Saving...' : 'Confirm Delivered'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Report Issue Modal */}
      {failingTarget && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-sm w-full rounded-3xl bg-[var(--ds-surface)] border border-rose-500/40 p-5 space-y-4">
            <h3 className="text-lg font-black text-white">Report Delivery Issue</h3>
            <textarea
              value={failReason}
              onChange={(e) => setFailReason(e.target.value)}
              rows={3}
              placeholder="e.g. Customer phone powered off / wrong address..."
              className="w-full px-3 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white"
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setFailingTarget(null)}
                className="flex-1 py-2.5 rounded-xl bg-slate-800 text-slate-200 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(busyAction) || !failReason.trim()}
                onClick={() =>
                  void handleTransitionStatus(failingTarget, 'failed', {
                    failureReason: failReason.trim(),
                  })
                }
                className="flex-1 py-2.5 rounded-xl bg-rose-500 hover:bg-rose-400 text-white text-xs font-black cursor-pointer disabled:opacity-50"
              >
                Submit Issue
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Decline Assignment Modal */}
      {decliningTarget && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-sm w-full rounded-3xl bg-[var(--ds-surface)] border border-rose-500/40 p-5 space-y-4">
            <h3 className="text-lg font-black text-white">Decline Delivery Assignment</h3>
            <p className="text-xs text-slate-300">
              Order <strong>{decliningTarget.orderNumber}</strong> will return immediately to the Counter READY queue for reassignment.
            </p>
            <textarea
              value={declineReason}
              onChange={(e) => setDeclineReason(e.target.value)}
              rows={3}
              placeholder="Reason (e.g. Bike issue / Too far / Shift ended) *"
              className="w-full px-3 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white"
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setDecliningTarget(null)}
                className="flex-1 py-2.5 rounded-xl bg-slate-800 text-slate-200 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(busyAction) || declineReason.trim().length < 3}
                onClick={() => void handleDeclineAssignment(decliningTarget, declineReason)}
                className="flex-1 py-2.5 rounded-xl bg-rose-500 hover:bg-rose-400 text-white text-xs font-black cursor-pointer disabled:opacity-50"
              >
                Confirm Decline
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rider Profile & Self-Service Account Deletion Modal */}
      {profileModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[var(--ds-surface)] border border-slate-800 rounded-2xl p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <UserIcon className="w-5 h-5 text-emerald-400" />
                <h3 className="text-base font-black text-white">Rider Profile</h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setProfileModalOpen(false);
                  setConfirmDeleteProfile(false);
                }}
                className="w-8 h-8 rounded-lg bg-slate-800 text-slate-400 hover:text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3.5 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-400">Name:</span>
                <span className="font-bold text-white">{profile.name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Phone:</span>
                <span className="font-mono text-emerald-300">{profile.phone}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Email:</span>
                <span className="text-slate-200">{user.email || '—'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Vehicle:</span>
                <span className="text-slate-200">{profile.vehicleType || 'Bike'} · {profile.plateNumber || '—'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Status:</span>
                <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-emerald-500/20 text-emerald-300">
                  {profile.status}
                </span>
              </div>
            </div>

            {!confirmDeleteProfile ? (
              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setProfileModalOpen(false);
                    void handleManualSignOut();
                  }}
                  className="w-full h-10 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Sign Out</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteProfile(true)}
                  className="w-full h-10 rounded-xl bg-rose-500/15 border border-rose-500/40 hover:bg-rose-500/25 text-rose-300 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Delete My Profile</span>
                </button>
              </div>
            ) : (
              <div className="rounded-xl bg-rose-950/40 border border-rose-500/50 p-3.5 space-y-3 text-xs">
                <div className="font-bold text-rose-200">Permanently Delete Account?</div>
                <p className="text-[11px] text-rose-300/80 leading-relaxed">
                  This will permanently delete your rider document from Firestore, clear device push notifications, and remove your account from Dera Shanwari&apos;s delivery fleet immediately.
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteProfile(false)}
                    className="h-9 rounded-xl bg-slate-800 text-slate-300 font-bold text-xs cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={isDeletingProfile}
                    onClick={async () => {
                      setIsDeletingProfile(true);
                      try {
                        const idToken = await user.getIdToken().catch(() => null);
                        if (idToken) {
                          await unregisterPortalPush({idToken, portal: 'rider'}).catch(() => {});
                        }
                        await deleteUser(user).catch(() => {});
                        localStorage.clear();
                        await signOut(auth).catch(() => {});
                      } catch (err) {
                        showToast('error', 'Failed to delete profile: ' + (err instanceof Error ? err.message : String(err)));
                        setIsDeletingProfile(false);
                      }
                    }}
                    className="h-9 rounded-xl bg-[var(--ds-danger)] hover:bg-red-700 text-white font-extrabold text-xs cursor-pointer disabled:opacity-50"
                  >
                    {isDeletingProfile ? 'Deleting...' : 'Confirm Delete'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Rider Push Notification Settings Modal */}
      {notificationsModalOpen && profile && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4"
          onClick={() => setNotificationsModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[90vh] rounded-t-3xl sm:rounded-3xl bg-slate-950 border border-slate-800 flex flex-col overflow-hidden"
          >
            <div className="flex items-center justify-between px-4 py-3.5 border-b border-slate-800">
              <div className="flex items-center gap-2 text-white">
                <Bell className="w-4 h-4 text-amber-400" />
                <h3 className="text-sm font-extrabold">Rider Notification Settings</h3>
              </div>
              <button
                type="button"
                onClick={() => setNotificationsModalOpen(false)}
                className="w-8 h-8 rounded-xl bg-slate-900 border border-slate-700 text-slate-300 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto flex-1">
              <NotificationSettingsPanel
                portal="rider"
                riderId={profile.id}
                theme="dark"
                onStatusChange={(st) => {
                  setNotifPerm(st.permission);
                  setFcmStatus(st.tokenRegistered && st.fcmPushConfigured && st.enabled ? 'active' : 'fallback');
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Custom 10-Sound Rider Dispatch Bell Picker */}
      <AlertSoundPickerModal
        portal="rider"
        open={soundPickerOpen}
        onClose={() => setSoundPickerOpen(false)}
      />
    </div>
  );
};
