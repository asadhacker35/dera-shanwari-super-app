import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {AnimatePresence, motion} from 'framer-motion';
import {DS_SPRING_SNAPPY, OrderTimeline} from './ui';
import {PortalAiChatBot} from './PortalAiChatBot';
import type {AgentActionPayload, AgentActionResult} from '../lib/portalAiAgent';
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
  LayoutGrid,
  LogOut,
  MapPin,
  MessageCircle,
  Navigation,
  Package,
  Phone,
  Power,
  RefreshCw,
  ShieldCheck,
  Sparkles,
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
  getDocs,
  limit,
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
  formatStaffFriendlyError,
  googleProvider,
  isPrimaryOwnerEmail,
  logFirestoreDiagnostic,
  OperationType,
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
  buildGoogleRiderOnlineWrite,
  formatRiderClientError,
  resolveRiderApprovalState,
} from '../lib/riderAccountState';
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
import {buildRiderAssignmentNotification} from '../lib/lifecycleNotifications';
import {
  sqlFetchRiderAssignments,
  sqlPatchRiderAssignment,
} from '../lib/sqlOrdersClient';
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
import type {AuthorizedStaffEmail, PortalKey, RiderAssignment, RiderRecord} from '../types';
import {PortalSwitcherModal} from './PortalSwitcherModal';
import {LiveDeliveryMap} from './LiveDeliveryMap';
import {LocationShareControls} from './LocationShareControls';
import {recordOpsError} from '../lib/opsDiagnostics';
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
  onSwitchPortal?: (portal: PortalKey | 'kitchen') => void;
  onExploreDemo?: () => void;
}

type RiderTab = 'orders' | 'history' | 'ai_chat';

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

const RIDER_PHONE_SESSION_KEY = 'dera_rider_phone_session_v1';
const RIDER_GOOGLE_PROFILE_CACHE_PREFIX = 'dera_rider_google_profile_v1_';

function readCachedGoogleRiderProfile(emailLower: string): RiderRecord | null {
  if (!emailLower) return null;
  try {
    const raw = window.localStorage.getItem(`${RIDER_GOOGLE_PROFILE_CACHE_PREFIX}${emailLower}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<RiderRecord>;
    if (parsed && typeof parsed.id === 'string' && typeof parsed.name === 'string') {
      return parsed as RiderRecord;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function saveCachedGoogleRiderProfile(emailLower: string, record: RiderRecord | null): void {
  if (!emailLower) return;
  try {
    const key = `${RIDER_GOOGLE_PROFILE_CACHE_PREFIX}${emailLower}`;
    if (!record) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, JSON.stringify(record));
    }
  } catch {
    // ignore storage errors
  }
}

interface RiderPhoneSession {
  riderId: string;
  phone: string;
  token: string;
  rider: RiderRecord;
}

function readStoredRiderPhoneSession(): RiderPhoneSession | null {
  try {
    const raw = window.localStorage.getItem(RIDER_PHONE_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<RiderPhoneSession>;
    if (
      parsed &&
      typeof parsed.riderId === 'string' &&
      parsed.riderId.trim() &&
      typeof parsed.phone === 'string' &&
      typeof parsed.token === 'string' &&
      parsed.token.trim() &&
      parsed.rider &&
      typeof parsed.rider === 'object'
    ) {
      return parsed as RiderPhoneSession;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function saveStoredRiderPhoneSession(session: RiderPhoneSession | null): void {
  try {
    if (!session) {
      window.localStorage.removeItem(RIDER_PHONE_SESSION_KEY);
    } else {
      window.localStorage.setItem(RIDER_PHONE_SESSION_KEY, JSON.stringify(session));
    }
  } catch {
    // ignore storage errors
  }
}

export const RiderApp: React.FC<RiderAppProps> = ({
  onExploreDemo,
  onBackToCustomer,
  onOpenCustomerMenu,
  onSwitchPortal,
}) => {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');

  const [profile, setProfile] = useState<RiderRecord | null>(null);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [authEntryLoaded, setAuthEntryLoaded] = useState(false);
  const [phoneSession, setPhoneSession] = useState<RiderPhoneSession | null>(() =>
    readStoredRiderPhoneSession(),
  );
  const [phoneStatusChecked, setPhoneStatusChecked] = useState<boolean>(false);
  const [phoneFormName, setPhoneFormName] = useState('');
  const [phoneFormNumber, setPhoneFormNumber] = useState('');
  const [phoneFormVehicle, setPhoneFormVehicle] = useState('Bike');
  const [phoneFormPlate, setPhoneFormPlate] = useState('');
  const [phoneBusy, setPhoneBusy] = useState(false);
  const [phoneError, setPhoneError] = useState('');

  const [fastRiderOk] = useState<boolean>(() =>
    Boolean(auth.currentUser && readValidFastSessionMarker('rider', auth.currentUser.uid)),
  );
  const [assignments, setAssignments] = useState<RiderAssignment[]>([]);

  const isPhoneMode = Boolean(!user && phoneSession);
  const activeRiderId = user ? user.uid : (phoneSession?.riderId || '');
  const effectiveProfile = user ? profile : (phoneSession?.rider || null);

  const [activeTab, setActiveTab] = useState<RiderTab>('orders');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [toast, setToast] = useState<{type: 'success' | 'error' | 'info'; text: string} | null>(null);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [notificationsModalOpen, setNotificationsModalOpen] = useState(false);
  const [soundPickerOpen, setSoundPickerOpen] = useState(false);
  const [portalSwitcherOpen, setPortalSwitcherOpen] = useState(false);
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

  const isOwnerEmail = Boolean(user?.email && isPrimaryOwnerEmail(user.email));
  const approvalState = useMemo(
    () =>
      resolveRiderApprovalState({
        hasUser: Boolean(user),
        isOwnerEmail,
        effectiveProfile,
        gmailAuthEntry,
      }),
    [effectiveProfile, gmailAuthEntry, isOwnerEmail, user],
  );
  const {isGmailPreAuthorizedRider, isEffectiveApproved, canSelfHealStatus} = approvalState;

  // Persist fast session marker & self-heal stale rider status doc for Owner/Admin (permitted by firestore.rules)
  useEffect(() => {
    if (!authReady) return;
    if (!user) {
      if (!phoneSession) clearFastSessionMarker('rider');
      return;
    }
    if (profileLoaded && authEntryLoaded && user.email) {
      if (isEffectiveApproved) {
        saveFastSessionMarker({
          uid: user.uid,
          email: user.email,
          role: 'rider',
          portal: 'rider',
        });
        if (canSelfHealStatus) {
          void updateDoc(doc(db, 'riders', user.uid), {
            status: 'approved',
            updatedAt: new Date().toISOString(),
          }).catch(() => {});
        }
      } else {
        clearFastSessionMarker('rider');
      }
    }
  }, [authEntryLoaded, authReady, canSelfHealStatus, isEffectiveApproved, phoneSession, profileLoaded, user]);

  const seenAssignmentIdsRef = useRef<Set<string>>(new Set());
  const initialAssignmentsLoadedRef = useRef(false);
  const lastGpsPushMsRef = useRef(0);
  const activeAssignmentsRef = useRef<RiderAssignment[]>([]);
  const prevActiveCountRef = useRef(0);
  const flushingOutboxRef = useRef(false);

  const showToast = useCallback((type: 'success' | 'error' | 'info', text: string) => {
    setToast({type, text});
  }, []);

  // Poll server proxy for phone-only riders (auto-unlocks on approval & fetches live assignments)
  const refreshPhoneRiderStatus = useCallback(
    async (sessionOverride?: RiderPhoneSession) => {
      const target = sessionOverride ?? phoneSession;
      if (!target || user) return;
      try {
        const res = await fetch('/api/rider/phone/status', {
          headers: {Authorization: `Bearer ${target.token}`},
        });
        if (res.status === 401 || res.status === 404) {
          const data = (await res.json().catch(() => ({}))) as {error?: string};
          saveStoredRiderPhoneSession(null);
          setPhoneSession(null);
          setAssignments([]);
          setPhoneError(data.error || 'Session expired. Enter your phone number again.');
          setPhoneStatusChecked(true);
          return;
        }
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          status?: string;
          rider?: RiderRecord;
          assignments?: RiderAssignment[];
          error?: string;
        };
        if (!res.ok && data.error) {
          setRiderLastSyncError(formatRiderClientError(data.error));
          return;
        }
        if (res.ok && data.ok && data.rider) {
          const nextStatus = data.rider.status || (data.status as RiderRecord['status']) || 'pending';
          const updatedSession: RiderPhoneSession = {
            ...target,
            rider: {...target.rider, ...data.rider, status: nextStatus},
          };
          const prevStatus = target.rider.status;
          setPhoneSession(updatedSession);
          saveStoredRiderPhoneSession(updatedSession);
          setRiderHasSyncedOnce(true);
          setRiderLastSyncError(null);
          if (Array.isArray(data.assignments)) {
            setAssignments(data.assignments);
          }
          if (prevStatus !== 'approved' && nextStatus === 'approved') {
            playRiderChime();
            showToast('success', 'Approved! Welcome back — ready for deliveries.');
          }
        }
      } catch {
        // Keep current cached phone session while offline
      } finally {
        setPhoneStatusChecked(true);
      }
    },
    [phoneSession, showToast, user],
  );

  useEffect(() => {
    if (!isPhoneMode || !phoneSession) return;
    void refreshPhoneRiderStatus(phoneSession);
    const intervalMs = phoneSession.rider.status === 'approved' ? 10_000 : 4_000;
    const id = window.setInterval(() => {
      void refreshPhoneRiderStatus(phoneSession);
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [isPhoneMode, phoneSession?.token, phoneSession?.rider?.status]); // eslint-disable-line react-hooks/exhaustive-deps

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
    setAuthEntryLoaded(false);
    setProfileLoaded(false);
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
            setAuthEntryLoaded(true);
          },
          () => {
            setAuthEntryLoaded(true);
          },
        ),
      );
    } else {
      setAuthEntryLoaded(true);
    }
    unsubs.push(
      onSnapshot(
        doc(db, 'riders', user.uid),
        (snap) => {
          if (snap.exists()) {
            const loadedProfile: RiderRecord = {
              id: snap.id,
              ...(snap.data() as Omit<RiderRecord, 'id'>),
            };
            setProfile(loadedProfile);
            if (emailLower) saveCachedGoogleRiderProfile(emailLower, loadedProfile);
            setRegName((prev) => prev || loadedProfile.name || '');
            setRegPhone((prev) => prev || loadedProfile.phone || '');
            setRegVehicle((prev) => prev || loadedProfile.vehicleType || 'Bike');
            setRegPlate((prev) => prev || loadedProfile.plateNumber || '');
            setRiderHasSyncedOnce(true);
            setRiderLastSyncError(null);
            setProfileLoaded(true);
            return;
          }

          // Fallback: check if this Gmail already has a saved rider profile (e.g. created by Admin with phone ID)
          if (emailLower) {
            const emailQuery = query(
              collection(db, 'riders'),
              where('email', '==', emailLower),
              limit(1),
            );
            void getDocs(emailQuery)
              .then((emailSnap) => {
                if (!emailSnap.empty) {
                  const found = emailSnap.docs[0];
                  const existing: RiderRecord = {
                    id: found.id,
                    ...(found.data() as Omit<RiderRecord, 'id'>),
                  };
                  setProfile(existing);
                  saveCachedGoogleRiderProfile(emailLower, existing);
                  setRegName((prev) => prev || existing.name || '');
                  setRegPhone((prev) => prev || existing.phone || '');
                  setRegVehicle((prev) => prev || existing.vehicleType || 'Bike');
                  setRegPlate((prev) => prev || existing.plateNumber || '');
                  setRiderHasSyncedOnce(true);
                  setRiderLastSyncError(null);
                  setProfileLoaded(true);
                  return;
                }
                const cached = readCachedGoogleRiderProfile(emailLower);
                if (cached) {
                  setProfile(cached);
                  setRegName((prev) => prev || cached.name || '');
                  setRegPhone((prev) => prev || cached.phone || '');
                  setRegVehicle((prev) => prev || cached.vehicleType || 'Bike');
                  setRegPlate((prev) => prev || cached.plateNumber || '');
                } else {
                  setProfile(null);
                }
                setRiderHasSyncedOnce(true);
                setRiderLastSyncError(null);
                setProfileLoaded(true);
              })
              .catch(() => {
                const cached = readCachedGoogleRiderProfile(emailLower);
                setProfile(cached);
                setRiderHasSyncedOnce(true);
                setRiderLastSyncError(null);
                setProfileLoaded(true);
              });
            return;
          }

          setProfile(null);
          setRiderHasSyncedOnce(true);
          setRiderLastSyncError(null);
          setProfileLoaded(true);
        },
        (err) => {
          logFirestoreDiagnostic(OperationType.GET, `riders/${user.uid}`, err);
          recordOpsError('rider_profile_load', err);
          const cached = emailLower ? readCachedGoogleRiderProfile(emailLower) : null;
          if (cached) {
            setProfile(cached);
          }
          setRiderLastSyncError(formatStaffFriendlyError(err, 'Unable to load rider profile.'));
          setProfileLoaded(true);
        },
      ),
    );
    return () => {
      for (const u of unsubs) u();
    };
  }, [user]);

  useEffect(() => {
    if (!user || !profile || !isEffectiveApproved) return;
    let cancelled = false;
    const pollSqlAssignments = async () => {
      const rows = await sqlFetchRiderAssignments(profile.id);
      if (cancelled || !rows) return;
      const list = rows
        .map((d) => ({id: String(d.id || ''), ...(d as unknown as Omit<RiderAssignment, 'id'>)}))
        .sort((a, b) => compareDateDesc(a.assignedAt || a.updatedAt, b.assignedAt || b.updatedAt));
      setAssignments(list);
      void saveLocalCacheKv(`rider_assignments_${user.uid}`, list);
    };
    void pollSqlAssignments();
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void pollSqlAssignments();
    }, 4000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [user, profile?.id, isEffectiveApproved]);

  // Sync Web Push FCM token when approved via authenticated server registry
  const syncRiderFcmDevice = useCallback(async () => {
    if (!user || !profile || !isEffectiveApproved) return;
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
  }, [user, profile, isEffectiveApproved]);

  useEffect(() => {
    if (!user || !profile) return;
    if (profile.status === 'suspended' && !isEffectiveApproved) {
      void user
        .getIdToken()
        .then((idToken) => unregisterPortalPush({idToken, portal: 'rider'}))
        .catch(() => {});
      return;
    }
    if (!isEffectiveApproved) return;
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
  }, [user, profile, isEffectiveApproved, notifPerm, syncRiderFcmDevice]);

  // Hydrate cached rider assignments locally for offline continuity (live feed comes from Firebase Firestore realtime)
  useEffect(() => {
    if (isPhoneMode) return;
    if (!user || !profile || !isEffectiveApproved) {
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
  }, [user, profile, isEffectiveApproved, isPhoneMode]);

  const ownAssignments = useMemo(
    () => (activeRiderId ? assignments.filter((a) => a.riderId === activeRiderId) : []),
    [assignments, activeRiderId],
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

  // Real-time privacy-safe notification + sound whenever a new delivery is assigned to this rider
  useEffect(() => {
    if (!isEffectiveApproved) return;
    if (!initialAssignmentsLoadedRef.current) {
      for (const a of activeAssignments) {
        seenAssignmentIdsRef.current.add(a.id);
      }
      if (assignments.length > 0 || activeAssignments.length > 0) {
        initialAssignmentsLoadedRef.current = true;
      }
      return;
    }

    for (const a of activeAssignments) {
      if (seenAssignmentIdsRef.current.has(a.id)) continue;
      seenAssignmentIdsRef.current.add(a.id);
      const alert = buildRiderAssignmentNotification(a);
      showToast('info', `${alert.title} — ${alert.body}`);
      playConfiguredAlertSound({portal: 'rider', kind: 'rider_dispatch'});
      void showSystemNotification({
        title: alert.title,
        body: alert.body,
        tag: alert.tag,
        orderId: a.orderId || a.id,
        mode: 'rider',
        url: alert.url,
      });
    }
  }, [activeAssignments, assignments.length, isEffectiveApproved, showToast]);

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
      if (!isEffectiveApproved) return;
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
        if (isPhoneMode && phoneSession) {
          const gpsRes = await fetch('/api/rider/phone/online', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${phoneSession.token}`,
            },
            body: JSON.stringify({lat, lng, accuracy: roundedAccuracy}),
          });
          if (!gpsRes.ok) {
            const errData = (await gpsRes.json().catch(() => ({}))) as {error?: string};
            if (errData.error) setRiderLastSyncError(formatRiderClientError(errData.error));
          }
          return;
        }
        if (!user) return;
        const targetId = effectiveProfile?.id || user.uid;
        await setDoc(
          doc(db, 'riders', targetId),
          {
            lastLat: lat,
            lastLng: lng,
            lastAccuracy: roundedAccuracy,
            lastLocationAt: nowIso,
            updatedAt: nowIso,
          },
          {merge: true},
        );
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
    [effectiveProfile, isEffectiveApproved, isPhoneMode, phoneSession, user],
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
    if (!effectiveProfile || !isEffectiveApproved) return;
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
  }, [activeAssignments.length, effectiveProfile, isEffectiveApproved, isLiveSharing, pushLiveGpsCoords, showToast]);

  // Consent-based Live GPS watcher — runs ONLY when Rider explicitly starts live sharing
  useEffect(() => {
    if (!effectiveProfile || !isEffectiveApproved || !isLiveSharing) {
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
      ((prevCount > 0 && activeAssignments.length === 0) || !effectiveProfile?.isOnline)
    ) {
      setIsLiveSharing(false);
      setGpsStatus('idle');
      setLocationMode('stopped');
      showToast('info', 'Delivery complete / offline — live location sharing stopped automatically.');
    }
  }, [activeAssignments.length, effectiveProfile?.isOnline, isLiveSharing, showToast]);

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

  const handlePhoneRiderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPhoneError('');
    const cleanPhone = normalizePkPhone(phoneFormNumber.trim());
    if (cleanPhone.length < 10) {
      setPhoneError('Enter a valid mobile number (e.g. 0300-1234567).');
      return;
    }
    setPhoneBusy(true);
    try {
      const res = await fetch('/api/rider/phone/request', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          name: phoneFormName.trim(),
          phone: cleanPhone,
          vehicleType: phoneFormVehicle.trim() || 'Bike',
          plateNumber: phoneFormPlate.trim().toUpperCase(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        status?: string;
        rider?: RiderRecord;
        riderSessionToken?: string;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.rider || !data.riderSessionToken) {
        setPhoneError(
          formatRiderClientError(
            data.error || 'Could not submit request. Please check details and try again.',
          ),
        );
        return;
      }
      const nextSession: RiderPhoneSession = {
        riderId: data.rider.id,
        phone: data.rider.phone || cleanPhone,
        token: data.riderSessionToken,
        rider: {
          ...data.rider,
          status: (data.status as RiderRecord['status']) || data.rider.status || 'pending',
        },
      };
      saveStoredRiderPhoneSession(nextSession);
      setPhoneSession(nextSession);
      setPhoneStatusChecked(true);
      if (nextSession.rider.status === 'approved') {
        playRiderChime();
        showToast('success', `Welcome back, ${nextSession.rider.name}! Ready for deliveries.`);
        void refreshPhoneRiderStatus(nextSession);
      } else {
        showToast('success', 'Request sent to Admin! Once approved, this screen opens automatically.');
      }
    } catch (err) {
      setPhoneError(err instanceof Error ? err.message : 'Network error. Check internet and try again.');
    } finally {
      setPhoneBusy(false);
    }
  };

  const handleManualSignOut = async () => {
    if (isPhoneMode) {
      saveStoredRiderPhoneSession(null);
      setPhoneSession(null);
      setAssignments([]);
      setSelectedId(null);
      clearFastSessionMarker('rider');
      return;
    }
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
      const riderPayload: RiderRecord = {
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
      };
      await setDoc(doc(db, 'riders', user.uid), riderPayload, {merge: true});
      setProfile(riderPayload);
      if (riderPayload.email) saveCachedGoogleRiderProfile(riderPayload.email, riderPayload);
      showToast(
        'success',
        initialStatus === 'approved'
          ? 'Rider account approved & ready!'
          : 'Registration submitted! Ask Admin to approve your Gmail in Staff Access or Riders.',
      );
    } catch (err) {
      logFirestoreDiagnostic(OperationType.CREATE, `riders/${user.uid}`, err, {
        emailVerified: user.emailVerified,
        hasExistingProfile: Boolean(profile),
      });
      recordOpsError('rider_register', err);
      showToast(
        'error',
        formatStaffFriendlyError(
          err,
          'Unable to submit rider registration. Please refresh and try again.',
        ),
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleOnline = async () => {
    if (!isEffectiveApproved) {
      showToast('error', 'Your rider account is not approved yet. Ask Admin to approve it first.');
      return;
    }
    setBusyAction('online');
    try {
      const next = !Boolean(effectiveProfile?.isOnline);
      const nowIso = new Date().toISOString();
      if (isPhoneMode && phoneSession) {
        const res = await fetch('/api/rider/phone/online', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${phoneSession.token}`,
          },
          body: JSON.stringify({isOnline: next}),
        });
        const data = (await res.json().catch(() => ({}))) as {ok?: boolean; error?: string};
        if (!res.ok || !data.ok) {
          throw new Error(formatRiderClientError(data.error || 'Unable to update online status.'));
        }
        const updatedSession: RiderPhoneSession = {
          ...phoneSession,
          rider: {...phoneSession.rider, isOnline: next, lastSeenAt: nowIso},
        };
        setPhoneSession(updatedSession);
        saveStoredRiderPhoneSession(updatedSession);
      } else {
        if (!user) {
          throw new Error('Please sign in first to go online.');
        }
        const write = buildGoogleRiderOnlineWrite({
          uid: user.uid,
          email: user.email,
          displayName: user.displayName,
          gmailName: gmailAuthEntry?.name,
          existingProfile: profile,
          nextOnline: next,
          nowIso,
        });
        if (write.mode === 'set') {
          await setDoc(doc(db, 'riders', write.riderId), write.payload, {merge: true});
          setProfile(write.payload as unknown as RiderRecord);
        } else {
          await updateDoc(doc(db, 'riders', write.riderId), write.payload);
          setProfile((prev) => (prev ? {...prev, isOnline: next, lastSeenAt: nowIso} : prev));
        }
      }
      showToast('success', next ? 'You are now ONLINE & ready for deliveries.' : 'You are now OFFLINE.');
      if (next && 'geolocation' in navigator) {
        navigator.geolocation.getCurrentPosition(
          (pos) => void pushLiveGpsCoords(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy, true),
          () => {},
          {enableHighAccuracy: true, timeout: 10_000},
        );
      }
    } catch (err) {
      recordOpsError('rider_toggle_online', err);
      const raw = err instanceof Error ? err.message : 'Unable to update rider status.';
      showToast('error', formatRiderClientError(raw));
    } finally {
      setBusyAction(null);
    }
  };

  const handlePhoneAssignmentAction = async (
    assignment: RiderAssignment,
    nextStatus: 'accepted' | 'picked_up' | 'arrived_customer' | 'delivered' | 'delivery_failed',
    failureReason?: string,
  ) => {
    if (!phoneSession) return;
    setBusyAction(`${assignment.id}_${nextStatus}`);
    try {
      const payInfo = getRiderPaymentDisplay(assignment);
      const res = await fetch(`/api/rider/phone/assignment/${encodeURIComponent(assignment.id)}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${phoneSession.token}`,
        },
        body: JSON.stringify({
          status: nextStatus,
          ...(nextStatus === 'delivered' && payInfo.isCod ? {codCollectedPkr: payInfo.codAmountPkr} : {}),
          ...(failureReason ? {failureReason} : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {ok?: boolean; error?: string; updatedAt?: string};
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Could not update delivery status.');
      }
      const nowIso = data.updatedAt || new Date().toISOString();
      setAssignments((prev) =>
        prev.map((a) =>
          a.id === assignment.id
            ? {
                ...a,
                status: nextStatus === 'delivery_failed' ? 'failed' : nextStatus,
                updatedAt: nowIso,
                ...(failureReason ? {failureReason} : {}),
              }
            : a,
        ),
      );
      setDeliveringTarget(null);
      setFailingTarget(null);
      showToast(
        'success',
        nextStatus === 'delivered'
          ? 'Delivery completed! Status updated in Admin.'
          : nextStatus === 'picked_up'
            ? 'Order picked up — now On The Way!'
            : `Order updated: ${nextStatus.replace(/_/g, ' ')}`,
      );
      void refreshPhoneRiderStatus(phoneSession);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Unable to update delivery.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAcceptAssignment = async (assignment: RiderAssignment) => {
    if (isPhoneMode) {
      await handlePhoneAssignmentAction(assignment, 'accepted');
      return;
    }
    if (!user || !profile) return;
    setBusyAction(`${assignment.id}_accepted`);
    const nowIso = new Date().toISOString();
    try {
      const acceptPatch = {
        status: 'accepted',
        acceptedAt: nowIso,
        updatedAt: nowIso,
      };
      const acceptOrderPatch = {
        riderAcceptedAt: nowIso,
        updatedAt: nowIso,
      };
      await sqlPatchRiderAssignment(
        assignment.id,
        {...assignment, ...acceptPatch},
        acceptOrderPatch,
      );
      void updateDoc(doc(db, 'riderAssignments', assignment.id), acceptPatch).catch(() => {});
      void updateDoc(doc(db, 'orders', assignment.orderId), acceptOrderPatch).catch(() => {});
      setAssignments((prev) =>
        prev.map((a) => (a.id === assignment.id ? {...a, status: 'accepted', acceptedAt: nowIso, updatedAt: nowIso} : a)),
      );
      showToast('success', 'Order accepted! Customer phone, address & GPS navigation unlocked.');
    } catch (err) {
      logFirestoreDiagnostic(OperationType.UPDATE, `riderAssignments/${assignment.id}`, err, {
        assignmentRiderId: assignment.riderId,
        currentUid: user.uid,
        action: 'accepted',
      });
      recordOpsError('rider_accept_assignment', err);
      showToast('error', formatStaffFriendlyError(err, 'Unable to accept delivery.'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeclineAssignment = async (assignment: RiderAssignment, reason: string) => {
    if (isPhoneMode) {
      showToast('info', 'Call Counter / Admin to reassign this order.');
      setDecliningTarget(null);
      return;
    }
    if (!user || !profile) return;
    const cleanReason = reason.trim();
    if (cleanReason.length < 3) {
      showToast('error', 'Please enter a short decline reason (e.g. bike puncture / far location).');
      return;
    }
    setBusyAction(`${assignment.id}_declined`);
    const nowIso = new Date().toISOString();
    try {
      const declinePatch = {
        status: 'declined',
        declineReason: cleanReason.slice(0, 300),
        updatedAt: nowIso,
      };
      const declineOrderPatch = {
        status: 'ready',
        riderId: '',
        riderName: '',
        updatedAt: nowIso,
      };
      await sqlPatchRiderAssignment(
        assignment.id,
        {...assignment, ...declinePatch},
        declineOrderPatch,
      );
      void updateDoc(doc(db, 'riderAssignments', assignment.id), declinePatch).catch(() => {});
      void updateDoc(doc(db, 'orders', assignment.orderId), declineOrderPatch).catch(() => {});
      setAssignments((prev) =>
        prev.map((a) => (a.id === assignment.id ? {...a, status: 'declined', declineReason: cleanReason, updatedAt: nowIso} : a)),
      );
      setDecliningTarget(null);
      setDeclineReason('');
      setSelectedId(null);
      showToast('info', `Order ${assignment.orderNumber} declined and returned to Counter READY queue.`);
    } catch (err) {
      logFirestoreDiagnostic(OperationType.UPDATE, `riderAssignments/${assignment.id}`, err, {
        assignmentRiderId: assignment.riderId,
        currentUid: user.uid,
        action: 'declined',
      });
      recordOpsError('rider_decline_assignment', err);
      showToast('error', formatStaffFriendlyError(err, 'Unable to decline delivery.'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleTransitionStatus = async (
    assignment: RiderAssignment,
    nextStatus: 'accepted' | 'arrived_restaurant' | 'picked_up' | 'arrived_customer' | 'delivered' | 'failed',
    options?: {failureReason?: string},
  ) => {
    if (isPhoneMode) {
      if (nextStatus === 'arrived_restaurant') {
        await handlePhoneAssignmentAction(assignment, 'accepted');
      } else if (nextStatus === 'failed') {
        await handlePhoneAssignmentAction(assignment, 'delivery_failed', options?.failureReason);
      } else {
        await handlePhoneAssignmentAction(assignment, nextStatus);
      }
      return;
    }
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
            ? `${profile.name} marked delivery order completed.`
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

      await sqlPatchRiderAssignment(
        assignment.id,
        {...assignment, ...assignPatch},
        orderPatch || undefined,
      );
      void updateDoc(doc(db, 'riderAssignments', assignment.id), assignPatch).catch(() => {});
      if (orderPatch && assignment.orderId) {
        void updateDoc(doc(db, 'orders', assignment.orderId), orderPatch).catch(() => {});
      }
      if (trackingPatch && assignment.orderId) {
        void setDoc(doc(db, 'publicOrderTracking', assignment.orderId), trackingPatch, {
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
          ? 'Delivery completed! Status updated in Admin.'
          : nextStatus === 'picked_up'
            ? 'Order picked up — now On The Way!'
            : `Delivery status updated: ${nextStatus.replace(/_/g, ' ')}`,
      );
      setDeliveringTarget(null);
      setFailingTarget(null);
    } catch (err) {
      logFirestoreDiagnostic(OperationType.UPDATE, `riderAssignments/${assignment.id}`, err, {
        assignmentRiderId: assignment.riderId,
        currentUid: user.uid,
        nextStatus,
      });
      console.error('Status transition error:', err);
      showToast('error', formatStaffFriendlyError(err, 'Failed to update delivery status.'));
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

  // Loading state (first login only, unless phone session already restored)
  if (!authReady && !phoneSession) {
    return <StaffLoadingScreen label="Connecting Dera Shanwari Rider App..." />;
  }

  // Phone-Only Primary Rider Login / Request Screen (NO Google Sign-In Required!)
  if (!user && !phoneSession) {
    return (
      <div className="min-h-screen bg-[var(--ds-bg)] text-[var(--ds-text)] flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-md rounded-3xl bg-[var(--ds-surface)] border border-[var(--ds-border)] p-6 sm:p-7 space-y-5 shadow-xl">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <img
                src="./branding/rider/rider-icon-192.png"
                alt="Dera Shanwari Rider"
                className="w-11 h-11 rounded-2xl object-cover border border-[var(--ds-border)] shrink-0"
              />
              <div className="min-w-0">
                <h1 className="text-lg font-extrabold text-[var(--ds-text)] leading-tight">
                  Dera Shanwari Rider
                </h1>
                <p className="text-xs text-[var(--ds-text-muted)]">
                  Phone Number Login · No Google needed
                </p>
              </div>
            </div>
            <ThemeToggleButton
              defaultMode="light"
              className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface-elevated)] text-[var(--ds-text)] cursor-pointer shrink-0"
            />
          </div>

          <form onSubmit={(e) => void handlePhoneRiderSubmit(e)} className="space-y-3.5" data-testid="rider-phone-form">
            <div>
              <label htmlFor="rider-phone-name" className="text-xs font-semibold text-[var(--ds-text)] block mb-1">
                Full Name
              </label>
              <input
                id="rider-phone-name"
                type="text"
                value={phoneFormName}
                onChange={(e) => setPhoneFormName(e.target.value)}
                required
                placeholder="e.g. Bilal Ahmed"
                className="w-full h-11 px-3.5 rounded-xl bg-[var(--ds-surface-elevated)] border border-[var(--ds-border)] text-sm text-[var(--ds-text)] placeholder:text-[var(--ds-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ds-accent)]"
              />
            </div>

            <div>
              <label htmlFor="rider-phone-number" className="text-xs font-semibold text-[var(--ds-text)] block mb-1">
                Mobile / WhatsApp Number
              </label>
              <input
                id="rider-phone-number"
                type="tel"
                value={phoneFormNumber}
                onChange={(e) => setPhoneFormNumber(e.target.value)}
                required
                placeholder="0300-1234567"
                className="w-full h-11 px-3.5 rounded-xl bg-[var(--ds-surface-elevated)] border border-[var(--ds-border)] text-sm font-mono text-[var(--ds-text)] placeholder:text-[var(--ds-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ds-accent)]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="rider-phone-vehicle" className="text-xs font-semibold text-[var(--ds-text)] block mb-1">
                  Vehicle
                </label>
                <select
                  id="rider-phone-vehicle"
                  value={phoneFormVehicle}
                  onChange={(e) => setPhoneFormVehicle(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl bg-[var(--ds-surface-elevated)] border border-[var(--ds-border)] text-sm text-[var(--ds-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ds-accent)]"
                >
                  <option value="Bike">Bike</option>
                  <option value="Scooter">Scooter</option>
                  <option value="Car">Car</option>
                  <option value="Cycle">Cycle / E-Bike</option>
                </select>
              </div>
              <div>
                <label htmlFor="rider-phone-plate" className="text-xs font-semibold text-[var(--ds-text)] block mb-1">
                  Plate Number
                </label>
                <input
                  id="rider-phone-plate"
                  type="text"
                  value={phoneFormPlate}
                  onChange={(e) => setPhoneFormPlate(e.target.value)}
                  required
                  placeholder="RIW-4421"
                  className="w-full h-11 px-3.5 rounded-xl bg-[var(--ds-surface-elevated)] border border-[var(--ds-border)] text-sm font-mono uppercase text-[var(--ds-text)] placeholder:text-[var(--ds-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ds-accent)]"
                />
              </div>
            </div>

            {phoneError && (
              <p role="alert" className="rounded-xl border border-[var(--ds-danger)]/40 bg-[var(--ds-danger-bg)] px-3 py-2 text-xs font-medium text-[var(--ds-danger)]">
                {phoneError}
              </p>
            )}

            <button
              type="submit"
              data-testid="rider-send-request-btn"
              disabled={phoneBusy}
              className="w-full h-12 rounded-xl bg-[var(--ds-primary)] hover:opacity-95 text-[var(--ds-primary-text)] font-bold text-sm cursor-pointer disabled:opacity-60 transition"
            >
              {phoneBusy ? 'Sending Request...' : 'Send Admin Request'}
            </button>
            <p className="text-[11px] text-center text-[var(--ds-text-muted)]">
              Already approved by Admin? Enter the same phone number to sign right in.
            </p>
          </form>

          <div className="pt-2 border-t border-[var(--ds-border)] space-y-2.5">
            <button
              type="button"
              disabled={authBusy}
              onClick={() => void handleGoogleLogin()}
              className="w-full h-10 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-elevated)] hover:opacity-90 text-[var(--ds-text)] font-semibold text-xs cursor-pointer disabled:opacity-60"
            >
              {authBusy ? 'Signing in...' : 'Or sign in with Google'}
            </button>
            {authError && (
              <p role="alert" className="text-xs text-[var(--ds-danger)] text-center">
                {authError}
              </p>
            )}
            <div className="flex items-center justify-center gap-4 text-xs text-[var(--ds-text-muted)]">
              {onExploreDemo && (
                <button type="button" onClick={onExploreDemo} className="hover:text-[var(--ds-text)] underline cursor-pointer">
                  Try demo
                </button>
              )}
              {(onBackToCustomer || onOpenCustomerMenu) && (
                <button
                  type="button"
                  onClick={onBackToCustomer || onOpenCustomerMenu}
                  className="hover:text-[var(--ds-text)] underline cursor-pointer"
                >
                  Back to Menu
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Wait for Google profile & Gmail authorization fetch (prevents false "Account Paused" flash)
  if (!isPhoneMode && (!profileLoaded || !authEntryLoaded)) {
    return <StaffLoadingScreen label="Loading your Rider profile..." />;
  }

  // Registration screen (Google user with no riders/{uid} doc yet AND not pre-authorized)
  if (!isPhoneMode && user && !profile && !isEffectiveApproved) {
    const isOwner = Boolean(user.email && user.emailVerified && isPrimaryOwnerEmail(user.email));
    return (
      <div className="min-h-screen bg-[var(--ds-bg)] text-[var(--ds-text)] flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-3xl bg-[var(--ds-surface)] border border-[var(--ds-border)] p-6 space-y-5 shadow-xl">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <img
                src="./branding/rider/rider-icon-192.png"
                alt="Dera Rider"
                className="w-10 h-10 rounded-2xl object-cover border border-[var(--ds-border)] shrink-0"
              />
              <div className="min-w-0">
                <h1 className="text-lg font-extrabold text-[var(--ds-text)]">Rider Registration</h1>
                <p className="text-xs text-[var(--ds-text-muted)] truncate max-w-[220px]">{user.email}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleManualSignOut()}
              className="p-2 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-elevated)] text-[var(--ds-text)] cursor-pointer"
              title="Sign Out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={(e) => void handleRegisterRider(e, false)} className="space-y-3.5">
            <div>
              <label className="text-xs font-semibold text-[var(--ds-text)] block mb-1">Full Name</label>
              <input
                value={regName}
                onChange={(e) => setRegName(e.target.value)}
                required
                placeholder="e.g. Bilal Ahmed"
                className="w-full h-11 px-3.5 rounded-xl bg-[var(--ds-surface-elevated)] border border-[var(--ds-border)] text-sm text-[var(--ds-text)]"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-[var(--ds-text)] block mb-1">Mobile / WhatsApp Number</label>
              <input
                value={regPhone}
                onChange={(e) => setRegPhone(e.target.value)}
                required
                placeholder="0300-1234567"
                className="w-full h-11 px-3.5 rounded-xl bg-[var(--ds-surface-elevated)] border border-[var(--ds-border)] text-sm font-mono text-[var(--ds-text)]"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold text-[var(--ds-text)] block mb-1">Vehicle</label>
                <select
                  value={regVehicle}
                  onChange={(e) => setRegVehicle(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl bg-[var(--ds-surface-elevated)] border border-[var(--ds-border)] text-sm text-[var(--ds-text)]"
                >
                  <option value="Bike">Bike (CD-70 / 125)</option>
                  <option value="Scooter">Scooter</option>
                  <option value="Car">Car</option>
                  <option value="Cycle">Cycle / E-Bike</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold text-[var(--ds-text)] block mb-1">Plate Number</label>
                <input
                  value={regPlate}
                  onChange={(e) => setRegPlate(e.target.value)}
                  placeholder="RIW-4421"
                  className="w-full h-11 px-3.5 rounded-xl bg-[var(--ds-surface-elevated)] border border-[var(--ds-border)] text-sm font-mono uppercase text-[var(--ds-text)]"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={busyAction === 'register'}
              className="w-full h-12 rounded-xl bg-[var(--ds-primary)] hover:opacity-95 text-[var(--ds-primary-text)] font-bold text-sm cursor-pointer disabled:opacity-50"
            >
              {busyAction === 'register' ? 'Submitting...' : 'Register & Request Admin Approval'}
            </button>

            {isOwner && (
              <button
                type="button"
                disabled={busyAction === 'register'}
                onClick={(e) => void handleRegisterRider(e, true)}
                className="w-full py-2.5 rounded-xl border border-[var(--ds-accent)]/50 bg-[var(--ds-accent)]/15 text-[var(--ds-accent-text)] font-bold text-xs cursor-pointer"
              >
                Admin Quick-Activate (Auto-Approve My Rider Profile)
              </button>
            )}
          </form>

          {toast && (
            <div
              role={toast.type === 'error' ? 'alert' : 'status'}
              className={`rounded-xl border p-3 text-xs font-medium ${
                toast.type === 'error'
                  ? 'border-[var(--ds-danger)]/40 bg-[var(--ds-danger-bg)] text-[var(--ds-danger)]'
                  : 'bg-[var(--ds-surface-elevated)] border-[var(--ds-border)] text-[var(--ds-text)]'
              }`}
            >
              {toast.text}
            </div>
          )}
        </div>
      </div>
    );
  }

  // Fallback synthetic profile when a Gmail-authorized Rider signs in before creating riders/{uid}
  const activeProfile: RiderRecord = effectiveProfile || {
    id: activeRiderId || 'rider',
    uid: user?.uid,
    email: user?.email || undefined,
    name: gmailAuthEntry?.name || user?.displayName || 'Authorized Rider',
    phone: '',
    vehicleType: 'Bike',
    plateNumber: '',
    status: isEffectiveApproved ? 'approved' : 'pending',
    isOnline: false,
    totalDeliveries: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  // Pending / Suspended screen (high contrast in both light & dark modes)
  if (!isEffectiveApproved) {
    const isSuspended = approvalState.isSuspended;
    return (
      <div className="min-h-screen bg-[var(--ds-bg)] text-[var(--ds-text)] flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-3xl bg-[var(--ds-surface)] border border-[var(--ds-border)] p-6 sm:p-8 text-center space-y-4 shadow-xl">
          <div className="w-14 h-14 rounded-2xl bg-[var(--ds-warning-bg)] border border-[var(--ds-warning)]/40 flex items-center justify-center text-[var(--ds-warning)] mx-auto">
            <Clock className="w-7 h-7" />
          </div>
          <h1 className="text-xl font-extrabold text-[var(--ds-text)]">
            {isSuspended ? 'Account Paused' : 'Waiting for Admin Approval'}
          </h1>
          <p className="text-sm text-[var(--ds-text-muted)] leading-relaxed">
            {isSuspended
              ? `Your rider access (${activeProfile.name}${activeProfile.phone ? ` · ${activeProfile.phone}` : activeProfile.email ? ` · ${activeProfile.email}` : ''}) is currently paused. Ask Admin to tap "Reinstate & Approve" in Riders, then tap Check Status.`
              : `Assalam-o-Alaikum ${activeProfile.name}! Your request (${activeProfile.phone || activeProfile.email || 'Rider'}${activeProfile.plateNumber ? ` · ${activeProfile.plateNumber}` : ''}) has been sent. Once Admin taps Approve in Staff Access or Riders, this screen unlocks automatically.`}
          </p>
          {riderLastSyncError && isPhoneMode && (
            <p role="alert" className="rounded-xl border border-[var(--ds-danger)]/40 bg-[var(--ds-danger-bg)] px-3 py-2 text-xs font-medium text-[var(--ds-danger)] text-left">
              {riderLastSyncError}
            </p>
          )}
          {!isSuspended && isPhoneMode && !riderLastSyncError && (
            <p className="text-xs font-medium text-[var(--ds-text-muted)]">
              {phoneStatusChecked ? 'Auto-checking approval every few seconds...' : 'Checking approval status...'}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
            {isPhoneMode && (
              <button
                type="button"
                onClick={() => void refreshPhoneRiderStatus()}
                className="px-4 h-10 rounded-xl bg-[var(--ds-primary)] text-[var(--ds-primary-text)] text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Check Status</span>
              </button>
            )}
            {isPhoneMode && (
              <button
                type="button"
                disabled={authBusy}
                onClick={() => void handleGoogleLogin()}
                className="px-4 h-10 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-elevated)] text-[var(--ds-text)] text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {authBusy ? 'Signing in...' : 'Sign in with Google'}
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleManualSignOut()}
              className="px-4 h-10 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-elevated)] text-[var(--ds-text)] text-xs font-semibold cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Approved Rider Workspace (Outdoor Glare-Proof High-Contrast Partner Theme)
  return (
    <div className="min-h-screen bg-[#121212] text-white pb-20 relative overflow-x-hidden">
      {/* Crisp High-Contrast Rider Header */}
      <header className="sticky top-0 z-30 bg-[#1C1F26] border-b border-[#323846] px-3 sm:px-5 py-3 shadow-sm">
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="relative shrink-0">
              <img
                src="./branding/rider/rider-icon-192.png"
                alt="Dera Rider"
                className="w-10 h-10 rounded-xl object-cover border border-[#323846] bg-[#121212]"
              />
              <span
                className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-[#1C1F26] ${
                  activeProfile.isOnline ? 'bg-[#10B981]' : 'bg-zinc-500'
                }`}
              />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-extrabold text-sm sm:text-base text-white truncate">
                  {activeProfile.name}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-lg text-[10px] font-black tracking-wider border shrink-0 ${
                    activeProfile.isOnline
                      ? 'bg-[#059669]/20 text-[#34D399] border-[#10B981]/60'
                      : 'bg-[#262A33] text-zinc-300 border-[#3F4655]'
                  }`}
                >
                  {activeProfile.isOnline ? 'ONLINE' : 'OFFLINE'}
                </span>
              </div>
              <div className="text-[11px] font-medium text-zinc-300 flex items-center gap-1.5 truncate">
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    locationMode === 'error' || gpsStatus === 'error'
                      ? 'bg-red-400'
                      : isLiveSharing
                        ? 'bg-[#10B981]'
                        : 'bg-zinc-500'
                  }`}
                />
                <span className="truncate">
                  {locationMode === 'error' || gpsStatus === 'error'
                    ? 'GPS permission needed'
                    : isLiveSharing
                      ? 'Live GPS Sharing ON'
                      : activeProfile.plateNumber
                        ? `${activeProfile.vehicleType || 'Bike'} · ${activeProfile.plateNumber}`
                        : 'Ready for deliveries'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="rider-online-toggle-btn"
              disabled={busyAction === 'online'}
              onClick={() => void handleToggleOnline()}
              className={`px-4 min-h-[44px] rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer border transition shrink-0 active:scale-[0.98] disabled:opacity-60 ${
                activeProfile.isOnline
                  ? 'bg-[#059669] text-white border-[#10B981] hover:bg-[#047857]'
                  : 'bg-[#262A33] text-white border-[#3F4655] hover:border-[#10B981]'
              }`}
            >
              <Power className="w-4 h-4 shrink-0" />
              <span>{busyAction === 'online' ? '...' : activeProfile.isOnline ? 'ON' : 'OFF'}</span>
            </button>

            {(onSwitchPortal || onBackToCustomer || onOpenCustomerMenu) && (
              <button
                type="button"
                data-testid="rider-switch-app-btn"
                onClick={() => setPortalSwitcherOpen(true)}
                title="Customer Menu & Switch App"
                aria-label="Customer Menu & Switch App"
                className="w-11 h-11 rounded-xl bg-[#262A33] border border-[#3F4655] text-white hover:bg-[#323846] flex items-center justify-center cursor-pointer shrink-0"
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              data-testid="rider-profile-menu-btn"
              onClick={() => {
                setProfileModalOpen(true);
                setConfirmDeleteProfile(false);
              }}
              title="Rider Profile, Bell Sound & Settings"
              className="w-11 h-11 rounded-xl bg-[#262A33] border border-[#3F4655] text-white hover:bg-[#323846] flex items-center justify-center cursor-pointer shrink-0"
            >
              <UserIcon className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Offline / Pending Sync Banner */}
      {!isOnlineNet ? (
        <div className="max-w-3xl mx-auto px-3 sm:px-5 pt-3">
          <div className="rounded-2xl bg-[#2E2208] border border-amber-500/60 px-4 py-2.5 text-xs text-amber-100 flex items-center gap-2 font-semibold">
            <WifiOff className="w-4 h-4 text-amber-300 shrink-0" />
            <span>
              Offline Mode — {riderPendingSyncCount} update(s) saved safely and will sync when back online.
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
          <div className="rounded-2xl bg-[#2E2208] border border-amber-500/50 px-4 py-2.5 text-xs text-amber-100 flex items-center justify-between gap-2 font-semibold">
            <span>
              {riderSyncing
                ? `Syncing ${riderPendingSyncCount} update(s)...`
                : `${riderPendingSyncCount} update(s) waiting to sync.`}
            </span>
            <button
              type="button"
              onClick={() => void flushRiderOutbox(true)}
              className="min-h-[36px] px-3 py-1 rounded-xl bg-amber-400 text-slate-950 text-xs font-black shrink-0 cursor-pointer"
            >
              Sync Now
            </button>
          </div>
        </div>
      ) : null}

      {/* Toast */}
      <AnimatePresence>
      {toast && (
        <motion.div
          initial={{opacity: 0, y: -10, scale: 0.98}}
          animate={{opacity: 1, y: 0, scale: 1}}
          exit={{opacity: 0, y: -8, scale: 0.98}}
          transition={DS_SPRING_SNAPPY}
          className="max-w-3xl mx-auto px-3 sm:px-5 pt-3"
        >
          <div
            className={`rounded-2xl px-4 py-3 text-xs font-bold border shadow-lg ${
              toast.type === 'error'
                ? 'bg-red-950 border-red-500/60 text-red-100'
                : toast.type === 'success'
                  ? 'bg-emerald-950 border-emerald-500/60 text-emerald-100'
                  : 'bg-[#1C1F26] border-[#F97316]/60 text-white'
            }`}
          >
            {toast.text}
          </div>
        </motion.div>
      )}
      </AnimatePresence>

      {/* Clean High-Contrast Notification Prompt */}
      {notifPerm !== 'granted' && notifPerm !== 'unsupported' && (
        <div className="max-w-3xl mx-auto px-3 sm:px-5 pt-3">
          <button
            type="button"
            onClick={() => void handleEnableNotifications()}
            className="w-full rounded-2xl bg-[#2E2208] border border-amber-500/60 px-4 py-3 text-left flex items-center justify-between gap-3 cursor-pointer hover:border-amber-400 transition"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-400/50 flex items-center justify-center shrink-0">
                <BellRing className="w-5 h-5 text-amber-300" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-extrabold text-white">Enable Order Sound Alerts</div>
                <div className="text-[11px] text-amber-100 leading-snug">
                  Tap Enable so new deliveries ring loudly on your phone.
                </div>
              </div>
            </div>
            <span className="min-h-[38px] px-4 py-2 rounded-xl bg-amber-400 text-slate-950 text-xs font-black shrink-0 flex items-center">
              Enable
            </span>
          </button>
        </div>
      )}

      {/* Main Content */}
      <main className="max-w-3xl mx-auto px-3 sm:px-5 pt-4 pb-24 space-y-4">
        {activeTab === 'ai_chat' ? (
          <PortalAiChatBot
            portal="rider"
            mode="board"
            theme="dark"
            boardClassName="h-[calc(100dvh-154px)] min-h-[460px]"
            boardSummaryBar={
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-extrabold ${
                      activeProfile.isOnline
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-zinc-700/60 text-zinc-300'
                    }`}
                  >
                    <span
                      className={`w-2 h-2 rounded-full ${
                        activeProfile.isOnline ? 'bg-emerald-400 animate-pulse' : 'bg-zinc-400'
                      }`}
                    />
                    {activeProfile.isOnline ? 'ONLINE' : 'OFFLINE'}
                  </span>
                  <span className="px-2 py-1 rounded-lg bg-[#262A33] text-zinc-200 font-bold">
                    {activeAssignments.length} Active
                  </span>
                  <span className="px-2 py-1 rounded-lg bg-[#262A33] text-zinc-200 font-bold">
                    GPS: {isLiveSharing ? 'ON' : 'OFF'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleToggleOnline()}
                  className="px-2.5 py-1 rounded-lg bg-[#F97316] text-[#111827] font-extrabold text-[11px] cursor-pointer"
                >
                  {activeProfile.isOnline ? 'Go Offline' : 'Go Online'}
                </button>
              </div>
            }
            onExecuteActions={async (actions: AgentActionPayload[]): Promise<AgentActionResult[]> => {
              const results: AgentActionResult[] = [];
              for (const act of actions) {
                if (act.type === 'navigate') {
                  const t = (act.target || '').toLowerCase();
                  if (t === 'history' || t === 'completed') {
                    setActiveTab('history');
                    results.push({type: act.type, ok: true, summary: 'Opened Delivery History'});
                  } else {
                    setActiveTab('orders');
                    results.push({type: act.type, ok: true, summary: 'Opened Active Deliveries'});
                  }
                  continue;
                }
                if (act.type === 'toggle_rider_online') {
                  const desired = typeof act.enabled === 'boolean' ? act.enabled : !activeProfile.isOnline;
                  if (Boolean(activeProfile.isOnline) !== desired) {
                    await handleToggleOnline();
                  }
                  results.push({
                    type: act.type,
                    ok: true,
                    summary: desired ? 'Switched Online' : 'Switched Offline',
                  });
                  continue;
                }
                if (act.type === 'toggle_rider_gps') {
                  const desired = typeof act.enabled === 'boolean' ? act.enabled : !isLiveSharing;
                  setIsLiveSharing(desired);
                  results.push({
                    type: act.type,
                    ok: true,
                    summary: desired ? 'Live GPS Sharing ON' : 'Live GPS Sharing OFF',
                  });
                  continue;
                }
                if (act.type === 'update_delivery_status') {
                  const targetAssign =
                    activeAssignments.find(
                      (a) =>
                        act.orderRef &&
                        (a.orderNumber.toLowerCase().includes(act.orderRef.toLowerCase()) ||
                          a.id === act.orderRef),
                    ) ||
                    selectedAssignment ||
                    activeAssignments[0];
                  if (!targetAssign) {
                    results.push({type: act.type, ok: false, summary: 'No active delivery found'});
                    continue;
                  }
                  const st = (act.status || '').toLowerCase();
                  const nextStatus =
                    st.includes('accept')
                      ? 'accepted'
                      : st.includes('restaurant')
                        ? 'arrived_restaurant'
                        : st.includes('pick')
                          ? 'picked_up'
                          : st.includes('arriv')
                            ? 'arrived_customer'
                            : st.includes('deliver')
                              ? 'delivered'
                              : null;
                  if (!nextStatus) {
                    results.push({type: act.type, ok: false, summary: 'Unclear delivery step'});
                    continue;
                  }
                  await handleTransitionStatus(targetAssign, nextStatus);
                  results.push({
                    type: act.type,
                    ok: true,
                    summary: `#${targetAssign.orderNumber} → ${nextStatus.replace(/_/g, ' ')}`,
                  });
                }
              }
              return results;
            }}
            context={{
              riderOnline: activeProfile.isOnline,
              activeDeliveriesCount: activeAssignments.length,
              completedDeliveriesCount: completedDeliveryCount,
              gpsLiveSharing: isLiveSharing,
              networkOnline: isOnlineNet,
              pendingSyncUpdates: riderPendingSyncCount,
              selectedOrderNumber: selectedAssignment?.orderNumber || null,
              selectedOrderStatus: selectedAssignment?.status || null,
              activeDeliveries: activeAssignments.slice(0, 6).map((a) => ({
                orderNumber: a.orderNumber,
                status: a.status,
                customerName: a.customerName || 'Guest',
                address: a.deliveryAddress || '',
              })),
            }}
          />
        ) : (
        <>
        {/* High-Contrast Tab Cards */}
        <div className="grid grid-cols-2 gap-3">
          <motion.button
            type="button"
            whileTap={{scale: 0.96}}
            transition={DS_SPRING_SNAPPY}
            onClick={() => {
              setActiveTab('orders');
              setSelectedId(null);
            }}
            className={`p-4 rounded-2xl border text-left transition-colors cursor-pointer ${
              activeTab === 'orders'
                ? 'bg-[#059669] border-[#10B981] text-white shadow-lg shadow-emerald-950/40'
                : 'bg-[#1C1F26] border-[#323846] text-white hover:border-[#10B981]/60'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold opacity-95">Active Deliveries</span>
              <Truck className="w-4 h-4 shrink-0" />
            </div>
            <div className="text-3xl font-black mt-1.5 tabular-nums leading-none">
              {activeAssignments.length}
            </div>
            <div className="text-[11px] font-semibold opacity-90 mt-1">
              {activeAssignments.length === 1 ? '1 order assigned' : `${activeAssignments.length} orders live`}
            </div>
          </motion.button>

          <motion.button
            type="button"
            whileTap={{scale: 0.96}}
            transition={DS_SPRING_SNAPPY}
            onClick={() => {
              setActiveTab('history');
              setSelectedId(null);
            }}
            className={`p-4 rounded-2xl border text-left transition-colors cursor-pointer ${
              activeTab === 'history'
                ? 'bg-[#E64A19] border-[#F97316] text-white shadow-lg shadow-orange-950/40'
                : 'bg-[#1C1F26] border-[#323846] text-white hover:border-[#F97316]/60'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold opacity-95">Delivery History</span>
              <Clock className="w-4 h-4 shrink-0" />
            </div>
            <div className="text-3xl font-black mt-1.5 tabular-nums leading-none">
              {completedDeliveryCount}
            </div>
            <div className="text-[11px] font-semibold opacity-90 mt-1">
              {recentHistory.length} total recorded
            </div>
          </motion.button>
        </div>

        {/* Single Clean Location Sharing ON/OFF Card */}
        <div className="rounded-2xl bg-[#1C1F26] border border-[#323846] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span
                  className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                    isLiveSharing
                      ? 'bg-emerald-400 shadow-[0_0_12px_rgba(52,211,153,0.85)] animate-pulse'
                      : locationMode === 'error' || gpsStatus === 'error'
                        ? 'bg-rose-400'
                        : 'bg-slate-500'
                  }`}
                />
                <span className="text-xs font-black uppercase tracking-wider text-white">
                  {isLiveSharing ? 'GPS Live Sharing: ON' : 'Location Sharing: OFF'}
                </span>
              </div>
              <div className="text-[11px] text-slate-300 mt-0.5">
                {isLiveSharing
                  ? 'Sharing live position with Counter & Customer.'
                  : locationMode === 'single_snapshot'
                    ? 'Current pin sent. Turn Live ON while riding.'
                    : 'Tap START LIVE or Send Pin when heading out.'}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={locatingOnce}
                onClick={() => void handleShareCurrentLocationOnce()}
                data-testid="rider-share-location-btn"
                className="min-h-[42px] px-3.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <MapPin className="w-3.5 h-3.5 text-cyan-300" />
                <span>{locatingOnce ? 'Pinning...' : 'Send Pin'}</span>
              </button>

              <button
                type="button"
                disabled={locatingOnce}
                onClick={() => void handleToggleLiveLocationSharing()}
                data-testid="rider-live-toggle-btn"
                className={`min-h-[44px] px-4 rounded-xl text-xs font-black inline-flex items-center gap-1.5 cursor-pointer border transition disabled:opacity-60 ${
                  isLiveSharing
                    ? 'bg-[#059669] text-white border-[#10B981]'
                    : 'bg-[#E64A19] text-white border-[#F97316] hover:bg-[#D84315]'
                }`}
              >
                <Navigation className="w-4 h-4" />
                <span>{isLiveSharing ? 'LIVE ON' : 'START LIVE'}</span>
              </button>
            </div>
          </div>

          {locationErrorMsg && (
            <div className="rounded-xl bg-rose-950/70 border border-rose-400/50 px-3 py-2 text-xs text-rose-100 font-semibold">
              {locationErrorMsg}
            </div>
          )}

          {isValidLatLng(liveCoords?.lat ?? activeProfile.lastLat, liveCoords?.lng ?? activeProfile.lastLng) && (
            <LocationShareControls
              theme="dark"
              lat={liveCoords?.lat ?? activeProfile.lastLat}
              lng={liveCoords?.lng ?? activeProfile.lastLng}
              accuracyMeters={liveCoords?.accuracy ?? activeProfile.locationAccuracyMeters}
              timestamp={liveCoords?.updatedAt ?? activeProfile.lastSeenAt}
              label="Rider Current Location"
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
              className="inline-flex items-center gap-1.5 min-h-[42px] px-3.5 rounded-xl bg-[#1C1F26] border border-[#323846] text-xs font-bold text-white hover:bg-[#262A33] cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back to Deliveries</span>
            </button>

            <div className="rounded-2xl bg-[#1C1F26] border border-[#323846] p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-mono font-black uppercase tracking-wider text-[#34D399] tabular-nums">
                    {selectedAssignment.orderNumber || selectedAssignment.orderId}
                  </div>
                  <h2 className="text-xl font-black text-white mt-0.5">
                    {isRiderAuthorizedForCustomerDetails(selectedAssignment.status)
                      ? selectedAssignment.customerName || 'Customer'
                      : 'Pickup from Dera Shanwari'}
                  </h2>
                  <div className="text-xs text-zinc-300">
                    Assigned {formatKarachiTime(selectedAssignment.assignedAt || selectedAssignment.updatedAt)}
                  </div>
                </div>
                <span className="inline-block px-3 py-1 rounded-lg text-[11px] font-black uppercase bg-[#262A33] text-[#FB923C] border border-[#F97316]/50">
                  {String(selectedAssignment.status || 'assigned').replace(/_/g, ' ')}
                </span>
              </div>

              <div className="pt-2 border-t border-[#323846]">
                <OrderTimeline
                  cancelled={selectedAssignment.status === 'failed' || selectedAssignment.status === 'cancelled'}
                  activeIndex={
                    selectedAssignment.status === 'delivered'
                      ? 3
                      : selectedAssignment.status === 'arrived_customer' || selectedAssignment.status === 'picked_up'
                        ? 2
                        : selectedAssignment.status === 'accepted' || selectedAssignment.status === 'arrived_restaurant'
                          ? 1
                          : 0
                  }
                  steps={[
                    {id: 'assigned', label: 'Assigned'},
                    {id: 'accepted', label: 'Accepted'},
                    {id: 'picked_up', label: 'On Way'},
                    {id: 'delivered', label: 'Delivered'},
                  ]}
                />
              </div>

              {isRiderAuthorizedForCustomerDetails(selectedAssignment.status) ? (
                <>
                  {/* High-Contrast Road-Ready Contact & Google Maps Actions */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {selectedAssignment.customerPhone && (
                      <a
                        href={`tel:${normalizePkPhone(selectedAssignment.customerPhone)}`}
                        className="min-h-[48px] px-3 rounded-xl bg-[#059669] hover:bg-[#047857] text-white font-extrabold text-xs flex items-center justify-center gap-1.5"
                      >
                        <Phone className="w-4 h-4" />
                        <span>Call Customer</span>
                      </a>
                    )}
                    {selectedAssignment.customerPhone && (
                      <a
                        href={`https://wa.me/${toWhatsAppNumber(selectedAssignment.customerPhone)}?text=${encodeURIComponent(
                          `Assalam-o-Alaikum ${selectedAssignment.customerName || ''}, main Dera Shanwari rider ${activeProfile.name} bol raha hun. Aap ka order ${selectedAssignment.orderNumber || ''} le kar aa raha hun.`,
                        )}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[48px] px-3 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white font-extrabold text-xs flex items-center justify-center gap-1.5"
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
                        className="col-span-2 sm:col-span-1 min-h-[48px] px-3 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-extrabold text-xs flex items-center justify-center gap-1.5"
                      >
                        <Navigation className="w-4 h-4" />
                        <span>Open in Google Maps</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>

                  {/* Delivery Address & Items */}
                  <div className="rounded-xl bg-[#121212] border border-[#323846] p-3.5 space-y-2.5 text-xs">
                    <div className="flex items-start gap-2.5 text-white">
                      <MapPin className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-bold text-white">Delivery Address</div>
                        <div className="text-slate-200 mt-0.5">
                          {selectedAssignment.deliveryAddress || 'Tap Open in Google Maps above'}
                        </div>
                        {selectedAssignment.deliveryInstructions && (
                          <div className="text-amber-300 font-medium mt-1">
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
                        label="Customer Delivery Pin"
                        orderNumber={selectedAssignment.orderNumber}
                        whatsappPhone={selectedAssignment.customerPhone}
                        onFeedback={(msg) => showToast('info', msg)}
                        testIdPrefix="rider-customer-location"
                      />
                    )}

                    {selectedAssignment.itemsSummary && (
                      <div className="pt-2 border-t border-slate-800 flex items-start gap-2.5 text-white">
                        <Package className="w-4 h-4 text-cyan-300 shrink-0 mt-0.5" />
                        <div>
                          <div className="font-bold text-white">Order Items</div>
                          <div className="text-slate-200 mt-0.5">{selectedAssignment.itemsSummary}</div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Direct Google Maps GPS Pin Card (No Embedded Map) */}
                  <LiveDeliveryMap
                    theme="dark"
                    riderLat={liveCoords?.lat ?? selectedAssignment.riderLat ?? activeProfile.lastLat}
                    riderLng={liveCoords?.lng ?? selectedAssignment.riderLng ?? activeProfile.lastLng}
                    riderName={activeProfile.name}
                    riderLocationUpdatedAt={
                      liveCoords?.updatedAt ?? selectedAssignment.riderLocationUpdatedAt ?? activeProfile.lastSeenAt
                    }
                    deliveryLat={selectedAssignment.deliveryLat}
                    deliveryLng={selectedAssignment.deliveryLng}
                    deliveryLabel={selectedAssignment.customerName || 'Customer Location'}
                  />
                </>
              ) : (
                <div className="rounded-2xl bg-cyan-950/60 border border-cyan-400/40 p-4 space-y-2 text-xs text-cyan-50">
                  <div className="font-extrabold text-white flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-cyan-300" />
                    <span>Customer Details Unlock After Accept</span>
                  </div>
                  <p className="text-slate-200 leading-relaxed">
                    Tap <strong>Accept &amp; Pick Up</strong> below to unlock the customer&apos;s phone number, address, and Google Maps pin.
                  </p>
                  {selectedAssignment.itemsSummary && (
                    <div className="pt-2 border-t border-cyan-400/25 text-white">
                      <span className="font-bold text-cyan-300">Items:</span>{' '}
                      {selectedAssignment.itemsSummary}
                    </div>
                  )}
                </div>
              )}

              {/* Step-by-Step Delivery Action Buttons */}
              {!isTerminalStatus(selectedAssignment.status) && (
                <div className="space-y-3 pt-1">
                  <div className="rounded-xl border border-blue-500/40 bg-blue-950/30 px-4 py-2.5 text-center">
                    <div className="text-xs font-bold text-blue-200 uppercase tracking-wide">
                      Delivery Only Mode · Payment handled by Counter
                    </div>
                  </div>

                  {selectedAssignment.status === 'picked_up' ||
                  selectedAssignment.status === 'arrived_customer' ? (
                    <button
                      type="button"
                      disabled={Boolean(busyAction)}
                      onClick={() => setDeliveringTarget(selectedAssignment)}
                      className="w-full min-h-[54px] rounded-xl bg-[#059669] hover:bg-[#047857] text-white font-black text-base flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 active:scale-[0.98]"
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
                      className="w-full min-h-[54px] rounded-xl bg-[#E64A19] hover:bg-[#D84315] text-white font-black text-base flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 active:scale-[0.98]"
                    >
                      <Truck className="w-5 h-5" />
                      <span>Accept &amp; Pick Up (On The Way)</span>
                    </button>
                  )}

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <div className="text-xs text-slate-300 capitalize">
                      Status:{' '}
                      <span className="text-white font-bold">
                        {String(selectedAssignment.status || 'assigned').replace(/_/g, ' ')}
                      </span>
                    </div>
                    <OverflowMenu
                      label="More"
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
          /* ACTIVE DELIVERIES LIST */
          <div className="space-y-3">
            {activeAssignments.length === 0 ? (
              <div className="rounded-2xl bg-[#1C1F26] border border-[#323846] p-10 text-center space-y-2.5">
                <div className="w-12 h-12 rounded-xl bg-[#059669]/15 border border-[#10B981]/40 text-[#34D399] flex items-center justify-center mx-auto">
                  <Truck className="w-6 h-6" />
                </div>
                <div className="text-base font-extrabold text-white">No active deliveries right now</div>
                <p className="text-xs text-zinc-300 max-w-sm mx-auto leading-relaxed">
                  Keep your status <strong className="text-[#34D399]">ON</strong>. New assignments from Counter will appear here with sound alert.
                </p>
              </div>
            ) : (
              activeAssignments.map((a) => {
                const unlocked = isRiderAuthorizedForCustomerDetails(a.status);
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => setSelectedId(a.id)}
                    className="w-full text-left rounded-2xl bg-[#1C1F26] hover:bg-[#262A33] border border-[#323846] hover:border-[#10B981] p-4 space-y-2.5 transition cursor-pointer active:scale-[0.99]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-xs font-black text-[#34D399] tabular-nums">
                            {a.orderNumber || a.orderId}
                          </span>
                          <span className="px-2 py-0.5 rounded-lg text-[10px] font-black uppercase bg-[#262A33] text-[#FB923C] border border-[#F97316]/50">
                            {String(a.status || 'assigned').replace(/_/g, ' ')}
                          </span>
                        </div>
                        <div className="text-base font-black text-white mt-1">
                          {unlocked ? a.customerName || 'Customer' : 'Pickup · Dera Shanwari Counter'}
                        </div>
                      </div>
                      <div className="text-right text-[11px] text-slate-300 font-mono">
                        {formatKarachiTime(a.assignedAt || a.updatedAt)}
                      </div>
                    </div>

                    <div className="flex items-start gap-2 text-xs text-slate-200">
                      <MapPin className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                      <span className="line-clamp-2">
                        {unlocked
                          ? a.deliveryAddress || 'Tap to open Customer Google Maps Pin'
                          : 'Tap to accept pickup & unlock customer address'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between pt-1 text-xs font-black text-emerald-300">
                      <span>{unlocked ? 'Open Delivery →' : 'Accept & Pick Up →'}</span>
                      {unlocked && a.customerPhone && (
                        <span className="text-cyan-200 font-mono">{a.customerPhone}</span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        ) : (
          /* DELIVERY HISTORY TAB */
          <div className="space-y-3" data-testid="rider-delivery-history-tab">
            <div className="rounded-2xl bg-slate-900/80 backdrop-blur-xl border border-cyan-400/35 px-4 py-3 flex items-center justify-between text-xs">
              <div>
                <div className="font-extrabold text-white">Delivery History</div>
                <div className="text-[11px] text-slate-300">Completed &amp; past deliveries</div>
              </div>
              <span className="px-3 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/50 text-emerald-300 font-black">
                {completedDeliveryCount} Delivered
              </span>
            </div>

            {recentHistory.length === 0 ? (
              <div className="rounded-3xl bg-slate-900/75 backdrop-blur-xl border border-slate-700/70 p-8 text-center text-xs text-slate-300">
                No completed deliveries recorded yet.
              </div>
            ) : (
              <div className="space-y-2.5">
                {recentHistory.map((h) => (
                  <div
                    key={h.id}
                    className="rounded-2xl bg-slate-900/80 backdrop-blur-xl border border-slate-700/70 p-4 space-y-1.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono font-black text-white">{h.orderNumber || h.orderId}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase border ${
                            h.status === 'delivered'
                              ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/50'
                              : 'bg-rose-500/20 text-rose-300 border-rose-400/50'
                          }`}
                        >
                          {h.status}
                        </span>
                      </div>
                      <span className="text-[11px] text-slate-300 font-mono">
                        {formatKarachiTime(h.deliveredAt || h.failedAt || h.declinedAt || h.updatedAt)}
                      </span>
                    </div>
                    {h.customerName && (
                      <div className="text-white font-bold">{h.customerName}</div>
                    )}
                    {h.deliveryAddress && (
                      <div className="text-[11px] text-slate-300 flex items-start gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-amber-300 shrink-0 mt-0.5" />
                        <span>{h.deliveryAddress}</span>
                      </div>
                    )}
                    {h.failureReason && (
                      <div className="text-[11px] text-rose-300 font-semibold">Issue: {h.failureReason}</div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        </>
        )}
      </main>

      {/* Fixed Bottom Navigation Bar: DELIVERIES | AI CHAT | HISTORY */}
      <nav
        aria-label="Rider bottom navigation"
        className="fixed bottom-0 inset-x-0 z-40 bg-[#12141A]/95 backdrop-blur-md border-t border-[#323846] pb-safe"
        style={{paddingBottom: 'env(safe-area-inset-bottom, 0px)'}}
      >
        <div className="max-w-3xl mx-auto grid grid-cols-3 h-16 px-2">
          <button
            type="button"
            onClick={() => {
              setActiveTab('orders');
              setSelectedId(null);
            }}
            className={`relative flex flex-col items-center justify-center gap-1 text-[10px] font-extrabold tracking-wider cursor-pointer transition ${
              activeTab === 'orders' ? 'text-[#10B981]' : 'text-zinc-400 hover:text-white'
            }`}
          >
            {activeTab === 'orders' && (
              <span className="absolute top-0 inset-x-6 h-0.5 rounded-full bg-[#10B981]" />
            )}
            <span className="relative">
              <Truck className="w-5 h-5" />
              {activeAssignments.length > 0 && (
                <span className="absolute -top-1.5 -end-2.5 min-w-[17px] h-[17px] px-1 rounded-full bg-[#10B981] text-[#052e16] text-[10px] font-black flex items-center justify-center">
                  {activeAssignments.length}
                </span>
              )}
            </span>
            <span>DELIVERIES</span>
          </button>

          <button
            type="button"
            data-testid="rider-nav-ai-chat"
            onClick={() => {
              setActiveTab('ai_chat');
              setSelectedId(null);
            }}
            className={`relative flex flex-col items-center justify-center gap-1 text-[10px] font-extrabold tracking-wider cursor-pointer transition ${
              activeTab === 'ai_chat' ? 'text-[#F97316]' : 'text-zinc-400 hover:text-white'
            }`}
          >
            {activeTab === 'ai_chat' && (
              <span className="absolute top-0 inset-x-6 h-0.5 rounded-full bg-[#F97316]" />
            )}
            <Sparkles className="w-5 h-5" />
            <span>AI CHAT</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('history');
              setSelectedId(null);
            }}
            className={`relative flex flex-col items-center justify-center gap-1 text-[10px] font-extrabold tracking-wider cursor-pointer transition ${
              activeTab === 'history' ? 'text-[#FB923C]' : 'text-zinc-400 hover:text-white'
            }`}
          >
            {activeTab === 'history' && (
              <span className="absolute top-0 inset-x-6 h-0.5 rounded-full bg-[#FB923C]" />
            )}
            <Clock className="w-5 h-5" />
            <span>HISTORY</span>
          </button>
        </div>
      </nav>

      {/* Confirm Delivery Modal */}
      {deliveringTarget && (() => {
        const payInfo = getRiderPaymentDisplay(deliveringTarget);
        return (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="max-w-sm w-full rounded-3xl bg-slate-900 border border-emerald-400/50 p-5 space-y-4 shadow-[0_0_40px_rgba(16,185,129,0.2)]">
              <h3 className="text-lg font-black text-white">Confirm Delivery</h3>
              <p className="text-xs text-slate-200">
                Mark order <strong className="text-emerald-300">{deliveringTarget.orderNumber || deliveringTarget.orderId}</strong> for{' '}
                <strong className="text-white">{deliveringTarget.customerName || 'Customer'}</strong> as delivered?
              </p>
              <div className="rounded-xl bg-emerald-950/60 border border-emerald-400/50 p-3 text-xs text-emerald-100">
                Order delivery status will update automatically for Counter and Admin.
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setDeliveringTarget(null)}
                  className="flex-1 h-11 rounded-xl bg-slate-800 border border-slate-600 text-white text-xs font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() => void handleTransitionStatus(deliveringTarget, 'delivered')}
                  className="flex-1 h-11 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-black cursor-pointer disabled:opacity-50"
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
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-sm w-full rounded-3xl bg-slate-900 border border-rose-400/50 p-5 space-y-4">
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
                className="flex-1 h-11 rounded-xl bg-slate-800 border border-slate-600 text-white text-xs font-bold cursor-pointer"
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
                className="flex-1 h-11 rounded-xl bg-rose-500 hover:bg-rose-400 text-white text-xs font-black cursor-pointer disabled:opacity-50"
              >
                Submit Issue
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Decline Assignment Modal */}
      {decliningTarget && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-sm w-full rounded-3xl bg-slate-900 border border-rose-400/50 p-5 space-y-4">
            <h3 className="text-lg font-black text-white">Decline Assignment</h3>
            <p className="text-xs text-slate-200">
              Order <strong>{decliningTarget.orderNumber}</strong> will return to Counter for reassignment.
            </p>
            <textarea
              value={declineReason}
              onChange={(e) => setDeclineReason(e.target.value)}
              rows={3}
              placeholder="Reason (e.g. Bike issue / Too far) *"
              className="w-full px-3 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white"
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setDecliningTarget(null)}
                className="flex-1 h-11 rounded-xl bg-slate-800 border border-slate-600 text-white text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(busyAction) || declineReason.trim().length < 3}
                onClick={() => void handleDeclineAssignment(decliningTarget, declineReason)}
                className="flex-1 h-11 rounded-xl bg-rose-500 hover:bg-rose-400 text-white text-xs font-black cursor-pointer disabled:opacity-50"
              >
                Confirm Decline
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rider Profile, Bell Sound, Notifications & Controls Menu Modal */}
      {profileModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4"
          onClick={() => {
            setProfileModalOpen(false);
            setConfirmDeleteProfile(false);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-slate-900 border border-cyan-400/40 rounded-t-3xl sm:rounded-3xl p-5 space-y-4 shadow-[0_0_40px_rgba(34,211,238,0.2)] max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-cyan-500/20 border border-cyan-400/50 flex items-center justify-center text-cyan-300">
                  <UserIcon className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-black text-white">{activeProfile.name}</h3>
                  <div className="text-[11px] font-mono text-emerald-300">{activeProfile.phone}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setProfileModalOpen(false);
                  setConfirmDeleteProfile(false);
                }}
                className="w-9 h-9 rounded-xl bg-slate-800 border border-slate-600 text-slate-200 hover:text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-2xl bg-slate-900/80 border border-slate-700/70 p-3.5 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-300">Vehicle</span>
                <span className="font-bold text-white">
                  {activeProfile.vehicleType || 'Bike'} · {activeProfile.plateNumber || '—'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-300">Account</span>
                <span className="text-white">{user?.email || 'Phone Login'}</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-300">Status</span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-emerald-500/20 border border-emerald-400/50 text-emerald-300">
                  {activeProfile.status}
                </span>
              </div>
            </div>

            {/* Clean Quick Controls Inside Menu */}
            <div className="space-y-2">
              {(onSwitchPortal || onBackToCustomer || onOpenCustomerMenu) && (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    data-testid="rider-back-to-menu-btn"
                    onClick={() => {
                      setProfileModalOpen(false);
                      if (onSwitchPortal) onSwitchPortal('customer');
                      else (onBackToCustomer || onOpenCustomerMenu)?.();
                    }}
                    className="h-11 px-3 rounded-2xl bg-emerald-500/15 border border-emerald-400/50 hover:bg-emerald-500/25 text-emerald-100 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Store className="w-4 h-4 text-emerald-300 shrink-0" />
                    <span className="truncate">Customer Menu</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileModalOpen(false);
                      setPortalSwitcherOpen(true);
                    }}
                    className="h-11 px-3 rounded-2xl bg-cyan-500/15 border border-cyan-400/50 hover:bg-cyan-500/25 text-cyan-100 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <LayoutGrid className="w-4 h-4 text-cyan-300 shrink-0" />
                    <span className="truncate">Switch App</span>
                  </button>
                </div>
              )}

              <button
                type="button"
                data-testid="rider-bell-sound-btn"
                onClick={() => {
                  setProfileModalOpen(false);
                  setSoundPickerOpen(true);
                }}
                className="w-full h-12 px-4 rounded-2xl bg-slate-900/90 border border-amber-400/40 hover:border-amber-300 text-white font-bold text-xs flex items-center justify-between gap-2 cursor-pointer"
              >
                <span className="flex items-center gap-2.5">
                  <Volume2 className="w-4 h-4 text-amber-300" />
                  <span>Alert Bell Sound</span>
                </span>
                <span className="text-[11px] font-semibold text-amber-300">Choose</span>
              </button>

              <button
                type="button"
                data-testid="rider-notifications-btn"
                onClick={() => {
                  setProfileModalOpen(false);
                  setNotificationsModalOpen(true);
                }}
                className="w-full h-12 px-4 rounded-2xl bg-slate-900/90 border border-cyan-400/40 hover:border-cyan-300 text-white font-bold text-xs flex items-center justify-between gap-2 cursor-pointer"
              >
                <span className="flex items-center gap-2.5">
                  {notifPerm === 'granted' ? (
                    <BellRing className="w-4 h-4 text-emerald-300" />
                  ) : (
                    <Bell className="w-4 h-4 text-cyan-300" />
                  )}
                  <span>Notifications</span>
                </span>
                <span
                  className={`text-[11px] font-bold ${
                    notifPerm === 'granted' ? 'text-emerald-300' : 'text-amber-300'
                  }`}
                >
                  {notifPerm === 'granted' ? 'Active' : 'Setup'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => void flushRiderOutbox(true)}
                className="w-full h-12 px-4 rounded-2xl bg-slate-900/90 border border-slate-700 hover:border-emerald-400/50 text-white font-bold text-xs flex items-center justify-between gap-2 cursor-pointer"
              >
                <span className="flex items-center gap-2.5">
                  {riderSyncing ? (
                    <RefreshCw className="w-4 h-4 text-cyan-300 animate-spin" />
                  ) : isOnlineNet ? (
                    <Wifi className="w-4 h-4 text-emerald-300" />
                  ) : (
                    <WifiOff className="w-4 h-4 text-amber-300" />
                  )}
                  <span>Sync Status</span>
                </span>
                <span className="text-[11px] font-semibold text-slate-300">{riderSyncBadge.label}</span>
              </button>
            </div>

            {!confirmDeleteProfile ? (
              <div className="space-y-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setProfileModalOpen(false);
                    void handleManualSignOut();
                  }}
                  className="w-full h-11 rounded-2xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-white font-bold text-xs flex items-center justify-center gap-2 cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Sign Out</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteProfile(true)}
                  className="w-full h-11 rounded-2xl bg-rose-950/60 border border-rose-400/50 hover:bg-rose-900/60 text-rose-200 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Delete My Profile</span>
                </button>
              </div>
            ) : (
              <div className="rounded-2xl bg-rose-950/70 border border-rose-400/60 p-3.5 space-y-3 text-xs">
                <div className="font-bold text-rose-100">Permanently Delete Account?</div>
                <p className="text-[11px] text-rose-200/90 leading-relaxed">
                  This removes your rider account from Dera Shanwari immediately.
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteProfile(false)}
                    className="h-10 rounded-xl bg-slate-800 text-white font-bold text-xs cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={isDeletingProfile}
                    onClick={async () => {
                      setIsDeletingProfile(true);
                      try {
                        if (user) {
                          const idToken = await user.getIdToken().catch(() => null);
                          if (idToken) {
                            await unregisterPortalPush({idToken, portal: 'rider'}).catch(() => {});
                          }
                          await deleteUser(user).catch(() => {});
                          await signOut(auth).catch(() => {});
                        }
                        saveStoredRiderPhoneSession(null);
                        setPhoneSession(null);
                        localStorage.clear();
                      } catch (err) {
                        showToast('error', 'Failed to delete profile: ' + (err instanceof Error ? err.message : String(err)));
                        setIsDeletingProfile(false);
                      }
                    }}
                    className="h-10 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-black text-xs cursor-pointer disabled:opacity-50"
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
      {notificationsModalOpen && (profile || phoneSession) && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4"
          onClick={() => setNotificationsModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[90vh] rounded-t-3xl sm:rounded-3xl bg-slate-900 border border-cyan-400/40 flex flex-col overflow-hidden"
          >
            <div className="flex items-center justify-between px-4 py-3.5 border-b border-slate-800">
              <div className="flex items-center gap-2 text-white">
                <Bell className="w-4 h-4 text-amber-300" />
                <h3 className="text-sm font-extrabold">Order Alerts</h3>
              </div>
              <button
                type="button"
                onClick={() => setNotificationsModalOpen(false)}
                className="w-8 h-8 rounded-xl bg-slate-900 border border-slate-700 text-slate-200 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto flex-1">
              <NotificationSettingsPanel
                portal="rider"
                riderId={activeProfile.id}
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

      <PortalSwitcherModal
        open={portalSwitcherOpen}
        currentPortal="rider"
        tone="dark-glass"
        onClose={() => setPortalSwitcherOpen(false)}
        onSelectPortal={(portal) => {
          if (onSwitchPortal) onSwitchPortal(portal);
          else if (portal === 'customer') (onBackToCustomer || onOpenCustomerMenu)?.();
        }}
      />
    </div>
  );
};
