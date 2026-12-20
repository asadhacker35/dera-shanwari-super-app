import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  deleteUser,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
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
  Wallet,
  Wifi,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import {
  auth,
  authPersistenceReady,
  db,
  googleProvider,
  isPrimaryOwnerEmail,
  registerWebPushFcmToken,
} from '../firebase';
import {
  compareDateDesc,
  formatKarachiTime,
  formatPkr,
  normalizePkPhone,
  toSafeIsoString,
  toWhatsAppNumber,
} from '../lib/format';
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
import type {AuthorizedStaffEmail, CashHandoverStatus, RiderAssignment, RiderRecord} from '../types';
import {LiveDeliveryMap} from './LiveDeliveryMap';
import {LocationShareControls} from './LocationShareControls';
import {isSupabaseActive} from '../lib/backendMode';
import {
  formatSupabaseFriendlyError,
  onSupabaseAuthChange,
  signInWithGoogleSupabase,
  signOutSupabase,
} from '../lib/supabaseAuth';
import {getSupabaseBrowserClient} from '../lib/supabaseClient';
import {
  mapSupabaseRowToRider,
  mapSupabaseRowToRiderAssignment,
} from '../lib/firebaseToSupabaseMapper';
import {subscribePortalRealtime} from '../lib/supabaseRealtime';
import {updateRiderAssignmentStatusSupabase, updateRiderLocationSupabase} from '../lib/supabaseDb';

interface RiderAppProps {
  onBackToAdmin?: () => void;
  onOpenCustomerMenu?: () => void;
}

type RiderTab = 'orders' | 'cash';

function isTerminalStatus(status: RiderAssignment['status']): boolean {
  return (
    status === 'delivered' ||
    status === 'cancelled' ||
    status === 'failed' ||
    status === 'declined'
  );
}

function isCodAssignment(a: RiderAssignment): boolean {
  const paid = a.paymentStatus === 'paid';
  const method = (a.paymentMethod || '').toLowerCase();
  return !paid && (!method || method.includes('cash') || method.includes('cod'));
}

function effectiveCashStatus(a: RiderAssignment): CashHandoverStatus {
  if (a.cashHandoverStatus) return a.cashHandoverStatus;
  if (!isCodAssignment(a)) return 'not_applicable';
  if (a.status === 'delivered') return 'with_rider';
  return 'pending_collection';
}

function playRiderChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as {webkitAudioContext: typeof AudioContext}).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const playTone = (freq: number, start: number, duration: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, ctx.currentTime + start);
      gain.gain.setValueAtTime(0.25, ctx.currentTime + start);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + start + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + start);
      osc.stop(ctx.currentTime + start + duration);
    };
    playTone(784, 0, 0.22);
    playTone(1046.5, 0.24, 0.32);
    playTone(1318.5, 0.56, 0.4);
  } catch {
    // ignore autoplay restriction
  }
}

export const RiderApp: React.FC<RiderAppProps> = () => {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');

  const [profile, setProfile] = useState<RiderRecord | null>(null);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [assignments, setAssignments] = useState<RiderAssignment[]>([]);

  const [activeTab, setActiveTab] = useState<RiderTab>('orders');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [toast, setToast] = useState<{type: 'success' | 'error' | 'info'; text: string} | null>(null);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [confirmDeleteProfile, setConfirmDeleteProfile] = useState(false);
  const [isDeletingProfile, setIsDeletingProfile] = useState(false);

  // Registration form
  const [regName, setRegName] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regVehicle, setRegVehicle] = useState('Bike');
  const [regPlate, setRegPlate] = useState('');

  // Cash delivery modal state
  const [deliveringTarget, setDeliveringTarget] = useState<RiderAssignment | null>(null);
  const [collectedInput, setCollectedInput] = useState('');
  const [mismatchNote, setMismatchNote] = useState('');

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
            const targetRef = doc(db, item.collectionName, item.entityId);
            if (item.type === 'set') {
              await setDoc(targetRef, item.payload, {merge: true});
            } else {
              await updateDoc(targetRef, item.payload);
            }
            await removeOutboxItem(item.operationId);
            syncedAny = true;
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Rider sync write failed';
            if (!firstErr) firstErr = msg;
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
          showToast('success', 'Offline rider delivery & cash updates synced to Counter.');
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
    if (isSupabaseActive()) {
      let cancelled = false;
      let unsubRt: (() => void) | null = null;

      const loadRiderState = async (uid: string, email: string) => {
        const supabase = getSupabaseBrowserClient();
        if (!supabase || cancelled) return;
        const {data: riderRow} = await supabase
          .from('riders')
          .select('*')
          .or(`user_id.eq.${uid},email.eq.${email}`)
          .maybeSingle();
        if (cancelled) return;
        if (riderRow) {
          const mapped = mapSupabaseRowToRider(riderRow as Record<string, unknown>);
          setProfile(mapped);
          const {data: assignRows} = await supabase
            .from('rider_assignments')
            .select('*')
            .eq('rider_id', (riderRow as {id: string}).id)
            .order('assigned_at', {ascending: false});
          if (!cancelled && Array.isArray(assignRows)) {
            setAssignments(
              assignRows.map((r) => mapSupabaseRowToRiderAssignment(r as Record<string, unknown>)),
            );
          }
        } else {
          setProfile(null);
          setAssignments([]);
        }
        setProfileLoaded(true);
      };

      const unsubSupa = onSupabaseAuthChange((session) => {
        unsubRt?.();
        unsubRt = null;
        if (!session?.user) {
          setUser(null);
          setProfile(null);
          setAssignments([]);
          setAuthReady(true);
          return;
        }
        const su = session.user;
        const email = (su.email || '').trim().toLowerCase();
        setUser({
          uid: su.id,
          email,
          emailVerified: true,
          displayName: (su.user_metadata?.full_name as string) || email.split('@')[0],
          photoURL: (su.user_metadata?.avatar_url as string) || null,
        } as unknown as User);
        setAuthReady(true);
        void loadRiderState(su.id, email);
        unsubRt = subscribePortalRealtime({
          channelName: `dera_rider_${su.id.slice(0, 8)}`,
          tables: ['rider_assignments', 'riders', 'orders'],
          onTableChange: () => {
            void loadRiderState(su.id, email);
          },
        });
      });

      return () => {
        cancelled = true;
        unsubSupa();
        unsubRt?.();
      };
    }

    let unsub: (() => void) | null = null;
    let active = true;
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

  // Real-time Gmail RBAC authorization & instant revocation watcher
  useEffect(() => {
    if (isSupabaseActive()) return;
    if (!user?.email) {
      setGmailAuthEntry(null);
      return;
    }
    const emailKey = normalizeAuthorizedEmailKey(user.email);
    const unsub = onSnapshot(
      doc(db, 'authorizedEmails', emailKey),
      (snap) => {
        if (!snap.exists()) {
          setGmailAuthEntry(null);
          return;
        }
        const data = {id: snap.id, ...(snap.data() as Omit<AuthorizedStaffEmail, 'id'>)};
        setGmailAuthEntry(data);
        if (data.status === 'suspended' || data.status === 'revoked') {
          void reportUnauthorizedAccessAttempt({
            user,
            portal: 'rider',
            reason: `Rider Gmail (${user.email || emailKey}) with status "${data.status}" attempted to enter the Rider Portal.`,
            source: 'rider_login_gate',
          });
          setAuthError('Your rider Gmail access was suspended or revoked by Admin.');
          void signOut(auth);
        }
      },
      () => {
        // ignore rules error when email is not pre-authorized
      },
    );
    return () => unsub();
  }, [user?.email]);

  // Listen to rider profile
  useEffect(() => {
    if (isSupabaseActive()) return;
    if (!user) {
      setProfile(null);
      setProfileLoaded(false);
      setAssignments([]);
      return;
    }
    const unsub = onSnapshot(
      doc(db, 'riders', user.uid),
      (snap) => {
        if (snap.exists()) {
          setProfile({id: snap.id, ...(snap.data() as Omit<RiderRecord, 'id'>)});
        } else {
          setProfile(null);
        }
        setProfileLoaded(true);
      },
      (err) => {
        console.warn('Rider profile listener error:', err);
        setProfileLoaded(true);
      },
    );
    return unsub;
  }, [user]);

  // Sync Web Push FCM token into riderDevices/{deviceId} + riders/{uid}.fcmToken when approved
  const syncRiderFcmDevice = useCallback(async () => {
    if (!user || !profile || profile.status !== 'approved') return;
    if (getNotificationPermissionState() !== 'granted') return;
    try {
      const {token} = await registerWebPushFcmToken();
      if (!token) {
        setFcmStatus('fallback');
        return;
      }
      const deviceId = getOrCreateDeviceId('rider');
      const nowIso = new Date().toISOString();
      await setDoc(
        doc(db, 'riderDevices', deviceId),
        {
          id: deviceId,
          deviceId,
          riderId: user.uid,
          riderEmail: user.email || '',
          fcmToken: token,
          platform: 'web_pwa',
          active: true,
          permissionStatus: 'granted',
          lastRefreshedAt: nowIso,
          updatedAt: nowIso,
        },
        {merge: true},
      );
      await updateDoc(doc(db, 'riders', user.uid), {
        fcmToken: token,
        updatedAt: nowIso,
      });
      setFcmStatus('active');
    } catch {
      setFcmStatus('fallback');
    }
  }, [user, profile]);

  useEffect(() => {
    if (user && profile?.status === 'approved' && notifPerm === 'granted') {
      void syncRiderFcmDevice();
    }
  }, [user, profile?.status, notifPerm, syncRiderFcmDevice]);

  // Listen to rider assignments (strict own-orders-only view) + cache locally for offline continuity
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
      const ownCached = cached.value.filter((a) => a.riderId === user.uid);
      if (ownCached.length > 0) {
        setAssignments((prev) => (prev.length === 0 ? ownCached : prev));
      }
    });

    const q = query(collection(db, 'riderAssignments'), where('riderId', '==', user.uid));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => {
            const raw = d.data() as Omit<RiderAssignment, 'id'> & {assignedAt?: unknown; updatedAt?: unknown};
            return {
              ...raw,
              id: d.id,
              assignedAt: toSafeIsoString(raw.assignedAt),
              updatedAt: toSafeIsoString(raw.updatedAt),
            };
          })
          .filter((a) => a.riderId === user.uid)
          .sort((a, b) => compareDateDesc(a.assignedAt || a.updatedAt, b.assignedAt || b.updatedAt));

        void saveLocalCacheKv(cacheKey, list);

        if (!initialAssignmentsLoadedRef.current) {
          list.forEach((a) => seenAssignmentIdsRef.current.add(a.id));
          initialAssignmentsLoadedRef.current = true;
        } else {
          const freshAssigned = list.filter(
            (a) => !seenAssignmentIdsRef.current.has(a.id) && !isTerminalStatus(a.status),
          );
          freshAssigned.forEach((a) => {
            seenAssignmentIdsRef.current.add(a.id);
            playRiderChime();
            const codText = isCodAssignment(a) ? `COD ${formatPkr(a.totalPkr || 0)}` : 'ONLINE PAID — DO NOT COLLECT CASH';
            showToast(
              'info',
              `New Delivery Assigned: ${a.orderNumber || a.orderId} (${codText}) — Accept to unlock customer address.`,
            );
            void showSystemNotification({
              title: `New Delivery Assigned · ${a.orderNumber || 'Order'}`,
              body: `Tap to accept pickup from Dera Shanwari.\n${codText}`,
              tag: `rider-order-${a.id}`,
              orderId: a.orderId,
              mode: 'rider',
              url: `${window.location.origin}${window.location.pathname}?mode=rider`,
            });
          });
        }

        setAssignments(list);
      },
      (err) => {
        console.warn('Rider assignments listener error:', err);
      },
    );
    return () => {
      cancelled = true;
      unsub();
    };
  }, [user, profile, showToast]);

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

  // Cash handover summaries
  const codDeliveredList = useMemo(
    () => assignments.filter((a) => a.status === 'delivered' && isCodAssignment(a)),
    [assignments],
  );

  const cashMetrics = useMemo(() => {
    let withRiderPkr = 0;
    let submittedPkr = 0;
    let receivedAtCounterPkr = 0;
    let withRiderCount = 0;

    for (const a of codDeliveredList) {
      const amount = typeof a.collectedCashPkr === 'number' ? a.collectedCashPkr : a.totalPkr || 0;
      const st = effectiveCashStatus(a);
      if (st === 'with_rider' || st === 'pending_collection') {
        withRiderPkr += amount;
        withRiderCount += 1;
      } else if (st === 'submitted_by_rider') {
        submittedPkr += amount;
      } else if (st === 'received_at_counter') {
        receivedAtCounterPkr += amount;
      }
    }
    return {withRiderPkr, submittedPkr, receivedAtCounterPkr, withRiderCount};
  }, [codDeliveredList]);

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

      if (isSupabaseActive()) {
        try {
          const activeOrderId = activeAssignmentsRef.current[0]?.orderId;
          await updateRiderLocationSupabase(
            user.email || user.uid,
            lat,
            lng,
            roundedAccuracy,
            activeOrderId,
          );
        } catch (err) {
          console.warn('Supabase Rider GPS update failed:', err);
        }
        return;
      }

      try {
        await updateDoc(doc(db, 'riders', user.uid), {
          lastLat: lat,
          lastLng: lng,
          ...(roundedAccuracy !== undefined ? {locationAccuracyMeters: roundedAccuracy} : {}),
          lastSeenAt: nowIso,
          updatedAt: nowIso,
        });
      } catch (err) {
        console.warn('Rider GPS rider doc update failed:', err);
      }

      const active = activeAssignmentsRef.current.filter((a) => a.riderId === user.uid);
      for (const a of active) {
        try {
          await updateDoc(doc(db, 'riderAssignments', a.id), {
            riderLat: lat,
            riderLng: lng,
            riderLocationUpdatedAt: nowIso,
            updatedAt: nowIso,
          });
        } catch (err) {
          console.warn('Rider GPS assignment update failed:', err);
        }
        if (a.orderId) {
          try {
            await updateDoc(doc(db, 'publicOrderTracking', a.orderId), {
              riderLat: lat,
              riderLng: lng,
              riderLocationUpdatedAt: nowIso,
              updatedAt: nowIso,
            });
          } catch {
            // POS/manual orders may not have a publicOrderTracking doc; ignore gracefully
          }
        }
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
      if (isSupabaseActive()) {
        await signInWithGoogleSupabase();
        return;
      }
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
        setAuthError(
          isSupabaseActive()
            ? formatSupabaseFriendlyError(err)
            : err instanceof Error
              ? err.message
              : 'Google Sign-In failed.',
        );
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
      void syncRiderFcmDevice();
      showToast('success', 'Order alerts enabled! FCM push & real-time alerts are active.');
      void showSystemNotification({
        title: 'Dera Shanwari Rider Alerts Active',
        body: 'New delivery assignments will alert you here. Accept to view customer details.',
        tag: 'rider-test-alert',
        mode: 'rider',
      });
    } else if (perm === 'denied') {
      showToast('error', 'Notifications blocked in browser settings. Enable Notifications for this site.');
    }
  };

  const handleManualSignOut = async () => {
    try {
      if (user) {
        const deviceId = getOrCreateDeviceId('rider');
        await setDoc(
          doc(db, 'riderDevices', deviceId),
          {active: false, updatedAt: new Date().toISOString()},
          {merge: true},
        ).catch(() => {});
      }
    } finally {
      if (isSupabaseActive()) {
        await signOutSupabase();
      } else {
        await signOut(auth);
      }
    }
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
      await setDoc(doc(db, 'riders', user.uid), {
        id: user.uid,
        uid: user.uid,
        email: (user.email || '').slice(0, 200),
        ...(user.photoURL ? {photoUrl: user.photoURL.slice(0, 1000)} : {}),
        name: cleanName.slice(0, 120),
        phone: cleanPhone.slice(0, 32),
        vehicleType: (regVehicle.trim() || 'Bike').slice(0, 60),
        plateNumber: regPlate.trim().slice(0, 40),
        status: initialStatus,
        isOnline: false,
        totalDeliveries: 0,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      showToast(
        'success',
        initialStatus === 'approved'
          ? 'Rider account approved & ready!'
          : 'Registration submitted! Ask Admin to approve your Gmail in Staff Access or Riders.',
      );
    } catch (err) {
      console.error('Rider register failed:', err);
      showToast('error', err instanceof Error ? err.message : 'Failed to register rider profile.');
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
      await updateDoc(doc(db, 'riders', user.uid), {
        isOnline: next,
        lastSeenAt: nowIso,
        updatedAt: nowIso,
      });
      showToast('success', next ? 'You are now ONLINE & sharing live GPS.' : 'You are now OFFLINE.');
      if (next && 'geolocation' in navigator) {
        navigator.geolocation.getCurrentPosition(
          (pos) => void pushLiveGpsCoords(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy, true),
          () => {},
          {enableHighAccuracy: true, timeout: 10_000},
        );
      }
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to update online status.');
    } finally {
      setBusyAction(null);
    }
  };

  // Atomic transaction for Rider ACCEPT (prevents double-accept or stale reassignment)
  const handleAcceptAssignment = async (assignment: RiderAssignment) => {
    if (!user || !profile) return;
    setBusyAction(`${assignment.id}_accepted`);
    const nowIso = new Date().toISOString();
    const eventId = `evt_rider_accept_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    try {
      await runTransaction(db, async (tx) => {
        const assignRef = doc(db, 'riderAssignments', assignment.id);
        const snap = await tx.get(assignRef);
        if (!snap.exists()) {
          throw new Error('Assignment no longer exists.');
        }
        const latest = snap.data() as RiderAssignment;
        if (latest.riderId !== user.uid) {
          throw new Error('This order was reassigned to another rider.');
        }
        if (latest.status !== 'assigned') {
          throw new Error(`Order is already ${latest.status.replace(/_/g, ' ')}.`);
        }
        tx.update(assignRef, {
          status: 'accepted',
          acceptedAt: nowIso,
          lastEventId: eventId,
          ...(liveCoords
            ? {riderLat: liveCoords.lat, riderLng: liveCoords.lng, riderLocationUpdatedAt: nowIso}
            : {}),
          updatedAt: nowIso,
        });
      });
      // Notify Counter/Admin
      const notifId = `notif_${eventId}`;
      await setDoc(doc(db, 'notifications', notifId), {
        id: notifId,
        type: 'rider_accepted',
        title: `Rider Accepted · ${assignment.orderNumber || assignment.orderId}`,
        message: `${profile.name} accepted delivery assignment.`,
        orderId: assignment.orderId,
        riderId: user.uid,
        status: 'logged',
        read: false,
        createdAt: nowIso,
        updatedAt: nowIso,
      }).catch(() => {});
      showToast('success', 'Order accepted! Customer phone, address & GPS navigation unlocked.');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Could not accept order.');
    } finally {
      setBusyAction(null);
    }
  };

  // Atomic transaction for Rider DECLINE (returns order cleanly to Counter READY queue)
  const handleDeclineAssignment = async (assignment: RiderAssignment, reason: string) => {
    if (!user || !profile) return;
    const cleanReason = reason.trim();
    if (cleanReason.length < 3) {
      showToast('error', 'Please enter a short decline reason (e.g. bike puncture / far location).');
      return;
    }
    setBusyAction(`${assignment.id}_declined`);
    const nowIso = new Date().toISOString();
    const eventId = `evt_rider_decline_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    try {
      await runTransaction(db, async (tx) => {
        const assignRef = doc(db, 'riderAssignments', assignment.id);
        const snap = await tx.get(assignRef);
        if (!snap.exists()) throw new Error('Assignment not found.');
        const latest = snap.data() as RiderAssignment;
        if (latest.riderId !== user.uid) throw new Error('Order already reassigned.');
        if (latest.status !== 'assigned') {
          throw new Error('Only newly assigned orders can be declined.');
        }
        tx.update(assignRef, {
          status: 'declined',
          declinedAt: nowIso,
          declineReason: cleanReason.slice(0, 300),
          lastEventId: eventId,
          updatedAt: nowIso,
        });
        if (assignment.orderId) {
          tx.update(doc(db, 'orders', assignment.orderId), {
            status: 'ready',
            operationalState: 'READY',
            riderId: '',
            riderName: '',
            riderPhone: '',
            updatedAt: nowIso,
          });
        }
        tx.update(doc(db, 'riders', user.uid), {
          activeOrderId: '',
          updatedAt: nowIso,
        });
      });

      const notifId = `notif_${eventId}`;
      await setDoc(doc(db, 'notifications', notifId), {
        id: notifId,
        type: 'rider_declined',
        title: `Rider Declined · ${assignment.orderNumber || assignment.orderId}`,
        message: `${profile.name} declined delivery (${cleanReason}). Order returned to Counter READY queue.`,
        orderId: assignment.orderId,
        riderId: user.uid,
        status: 'logged',
        read: false,
        createdAt: nowIso,
        updatedAt: nowIso,
      }).catch(() => {});

      setDecliningTarget(null);
      setDeclineReason('');
      setSelectedId(null);
      showToast('info', `Order ${assignment.orderNumber} declined and returned to Counter READY queue.`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Could not decline order.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleTransitionStatus = async (
    assignment: RiderAssignment,
    nextStatus: 'accepted' | 'arrived_restaurant' | 'picked_up' | 'arrived_customer' | 'delivered' | 'failed',
    options?: {collectedCashPkr?: number; cashMismatchNote?: string; failureReason?: string},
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
      if (isSupabaseActive()) {
        await updateRiderAssignmentStatusSupabase(assignment.id, nextStatus, {
          collectedCashPkr:
            nextStatus === 'delivered' && isCodAssignment(assignment)
              ? (options?.collectedCashPkr ?? assignment.totalPkr ?? 0)
              : undefined,
          cashHandoverStatus:
            nextStatus === 'delivered' && isCodAssignment(assignment) ? 'with_rider' : undefined,
          failureReason: options?.failureReason,
        });
        setAssignments((prev) =>
          prev.map((item) =>
            item.id === assignment.id ? {...item, status: nextStatus, updatedAt: nowIso} : item,
          ),
        );
        showToast('success', `Delivery #${assignment.orderNumber} updated to ${nextStatus.replace(/_/g, ' ')}.`);
        setBusyAction(null);
        return;
      }

      // Build patches so both online Firestore batch and offline IndexedDB outbox stay identical
      const assignPatch: Record<string, unknown> = {
        status: nextStatus,
        lastEventId: eventId,
        updatedAt: nowIso,
      };
      if (liveCoords) {
        assignPatch.riderLat = liveCoords.lat;
        assignPatch.riderLng = liveCoords.lng;
        assignPatch.riderLocationUpdatedAt = nowIso;
      }

      if (nextStatus === 'arrived_restaurant') assignPatch.arrivedRestaurantAt = nowIso;
      if (nextStatus === 'picked_up') assignPatch.pickedUpAt = nowIso;
      if (nextStatus === 'arrived_customer') assignPatch.arrivedCustomerAt = nowIso;

      if (nextStatus === 'delivered') {
        assignPatch.deliveredAt = nowIso;
        if (isCodAssignment(assignment)) {
          const collected =
            typeof options?.collectedCashPkr === 'number' && Number.isFinite(options.collectedCashPkr)
              ? Math.max(0, options.collectedCashPkr)
              : assignment.totalPkr || 0;
          assignPatch.collectedCashPkr = collected;
          assignPatch.cashHandoverStatus = 'with_rider';
          assignPatch.cashCollectedAt = nowIso;
          if (options?.cashMismatchNote?.trim()) {
            assignPatch.cashMismatchNote = options.cashMismatchNote.trim().slice(0, 300);
          }
        } else {
          assignPatch.cashHandoverStatus = 'not_applicable';
        }
      }

      if (nextStatus === 'failed') {
        const cleanFailure = (options?.failureReason || 'Customer unreachable').trim().slice(0, 300);
        assignPatch.failedAt = nowIso;
        assignPatch.failureReason = cleanFailure;
      }

      let trackingStatus: 'dispatched' | 'delivered' | 'completed' | null = null;
      let orderPatch: Record<string, unknown> | null = null;
      let clearActiveOrderOnRider = false;

      if (nextStatus === 'picked_up' && assignment.orderId) {
        trackingStatus = 'dispatched';
        orderPatch = {
          status: 'dispatched',
          operationalState: 'OUT_FOR_DELIVERY',
          dispatchedAt: nowIso,
          updatedAt: nowIso,
        };
      } else if (nextStatus === 'delivered' && assignment.orderId) {
        const codOrder = isCodAssignment(assignment);
        if (codOrder) {
          const collected = Number(assignPatch.collectedCashPkr ?? assignment.totalPkr ?? 0);
          trackingStatus = 'delivered';
          orderPatch = {
            status: 'delivered',
            operationalState: 'DELIVERED_PENDING_HANDOVER',
            paymentState: 'COD_COLLECTED_BY_RIDER',
            codCollectedByRiderPkr: collected,
            codCollectionStatus: 'collected_by_rider',
            deliveredAt: nowIso,
            updatedAt: nowIso,
          };
        } else {
          // Verified online-paid orders complete directly with ZERO COD handover
          trackingStatus = 'completed';
          orderPatch = {
            status: 'completed',
            operationalState: 'COMPLETED',
            paymentState: 'ONLINE_PAID_VERIFIED',
            deliveredAt: nowIso,
            completedAt: nowIso,
            updatedAt: nowIso,
          };
        }
        clearActiveOrderOnRider = true;
      } else if (nextStatus === 'failed') {
        const cleanFailure = (options?.failureReason || 'Delivery issue reported by rider')
          .trim()
          .slice(0, 300);
        if (assignment.orderId) {
          orderPatch = {
            status: 'ready',
            operationalState: 'READY',
            incompleteReason: 'delivery_failed',
            incompleteNote: cleanFailure,
            paymentState: 'PAYMENT_ISSUE',
            needsAdminReview: true,
            riderId: '',
            riderName: '',
            riderPhone: '',
            updatedAt: nowIso,
          };
        }
        clearActiveOrderOnRider = true;
      }

      // Notification to Admin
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
          nextStatus === 'delivered' && isCodAssignment(assignment)
            ? `${profile.name} delivered order & collected ${formatPkr(Number(assignPatch.collectedCashPkr || 0))} COD (cash with rider).`
            : nextStatus === 'failed'
              ? `${profile.name} reported delivery issue (${String(assignPatch.failureReason || 'Unreachable')}). Order returned to Counter READY & flagged for Admin Review.`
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

      const batch = writeBatch(db);
      const assignRef = doc(db, 'riderAssignments', assignment.id);
      batch.update(assignRef, assignPatch);
      if (orderPatch && assignment.orderId) {
        batch.update(doc(db, 'orders', assignment.orderId), orderPatch);
      }
      if (clearActiveOrderOnRider) {
        batch.update(doc(db, 'riders', user.uid), {
          activeOrderId: '',
          updatedAt: nowIso,
        });
      }
      batch.set(doc(db, 'notifications', notifId), notifPayload);

      try {
        await batch.commit();
      } catch (commitErr) {
        const errMsg = commitErr instanceof Error ? commitErr.message.toLowerCase() : '';
        if (!navigator.onLine || errMsg.includes('offline') || errMsg.includes('network') || errMsg.includes('unavailable')) {
          await queueOfflineTransition();
          showToast('info', 'Network dropped — delivery status queued offline and will auto-sync.');
          setDeliveringTarget(null);
          setFailingTarget(null);
          return;
        }
        throw commitErr;
      }

      // Best-effort sync to publicOrderTracking (outside batch so POS orders without tracking doc don't fail)
      if (trackingStatus && assignment.orderId) {
        try {
          await updateDoc(doc(db, 'publicOrderTracking', assignment.orderId), {
            status: trackingStatus,
            ...(liveCoords
              ? {riderLat: liveCoords.lat, riderLng: liveCoords.lng, riderLocationUpdatedAt: nowIso}
              : {}),
            updatedAt: nowIso,
          });
        } catch {
          // ignore if publicOrderTracking doc does not exist
        }
      }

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
          ? isCodAssignment(assignment)
            ? `Delivered! ${formatPkr(Number(assignPatch.collectedCashPkr || 0))} added to your Cash-in-Hand counter balance.`
            : 'Order marked Delivered!'
          : `Status updated: ${nextStatus.replace(/_/g, ' ')}`,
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

  const handleSubmitCashToCounter = async (assignment: RiderAssignment) => {
    if (!user || !profile) return;
    const currentCashStatus = effectiveCashStatus(assignment);
    if (currentCashStatus === 'submitted_by_rider' || currentCashStatus === 'received_at_counter') {
      showToast('info', 'This COD handover is already submitted or confirmed at Counter.');
      return;
    }
    setBusyAction(`cash_${assignment.id}`);
    const nowIso = new Date().toISOString();
    const amount =
      typeof assignment.collectedCashPkr === 'number'
        ? assignment.collectedCashPkr
        : assignment.totalPkr || 0;
    const cashPatch: Record<string, unknown> = {
      cashHandoverStatus: 'submitted_by_rider',
      cashSubmittedAt: nowIso,
      updatedAt: nowIso,
    };
    const notifId = `notif_cash_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const notifPayload: Record<string, unknown> = {
      id: notifId,
      type: 'rider_cash_submitted',
      title: `Cash Submitted · ${assignment.orderNumber || assignment.orderId}`,
      message: `${profile.name} handed over ${formatPkr(amount)} to the restaurant counter. Tap Confirm in Riders & Cash Ledger.`,
      orderId: assignment.orderId,
      riderId: user.uid,
      status: 'logged',
      read: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const queueOfflineCash = async () => {
      await putOutboxItem(
        createOutboxRecord({
          collectionName: 'riderAssignments',
          entityId: assignment.id,
          type: 'update',
          payload: cashPatch,
          sourcePortal: 'rider',
          userId: user.uid,
          idempotencyKey: `rider_cash_${assignment.id}_${nowIso}`,
        }),
      );
      await putOutboxItem(
        createOutboxRecord({
          collectionName: 'notifications',
          entityId: notifId,
          type: 'set',
          payload: notifPayload,
          sourcePortal: 'rider',
          userId: user.uid,
          idempotencyKey: `rider_cash_notif_${notifId}`,
        }),
      );
      setAssignments((prev) => {
        const updated = prev.map((a) =>
          a.id === assignment.id ? ({...a, ...cashPatch} as RiderAssignment) : a,
        );
        void saveLocalCacheKv(`rider_assignments_${user.uid}`, updated);
        return updated;
      });
      await refreshRiderPendingCount();
    };

    try {
      const currentlyOnline = typeof navigator === 'undefined' ? isOnlineNet : navigator.onLine;
      if (!currentlyOnline) {
        await queueOfflineCash();
        showToast('info', `Cash handover (${formatPkr(amount)}) queued offline — will sync automatically when online.`);
        return;
      }

      try {
        await updateDoc(doc(db, 'riderAssignments', assignment.id), cashPatch);
      } catch (err) {
        const errMsg = err instanceof Error ? err.message.toLowerCase() : '';
        if (!navigator.onLine || errMsg.includes('offline') || errMsg.includes('network') || errMsg.includes('unavailable')) {
          await queueOfflineCash();
          showToast('info', `Cash handover (${formatPkr(amount)}) queued offline — will sync automatically.`);
          return;
        }
        throw err;
      }

      // Notify Admin counter so they can 1-tap Confirm Received
      try {
        await setDoc(doc(db, 'notifications', notifId), notifPayload);
      } catch {
        // non-blocking
      }

      showToast('success', `Marked ${formatPkr(amount)} as given to counter. Waiting for Admin confirmation.`);
    } catch (err) {
      console.error('Cash submission error:', err);
      showToast('error', err instanceof Error ? err.message : 'Failed to submit cash handover.');
    } finally {
      setBusyAction(null);
    }
  };

  // Loading state
  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#060913] text-slate-100 flex items-center justify-center p-6">
        <div className="rounded-2xl bg-slate-900/90 border border-slate-800 px-6 py-5 flex items-center gap-3 text-sm">
          <span className="w-3 h-3 rounded-full bg-emerald-400 animate-pulse" />
          <span>Connecting Dera Shanwari Rider App...</span>
        </div>
      </div>
    );
  }

  // Sign-In screen
  if (!user) {
    return (
      <div className="min-h-screen bg-[#060913] text-slate-100 flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-3xl bg-[#0b1222] border border-slate-800 p-6 sm:p-8 space-y-6 shadow-2xl">
          <div className="flex items-center gap-3">
            <img
              src="./branding/rider/rider-icon-192.png"
              alt="Dera Rider"
              className="w-12 h-12 rounded-2xl object-cover border border-emerald-400/35 bg-emerald-950 shrink-0 shadow-md"
            />
            <div>
              <h1 className="text-xl font-black text-white">Dera Shanwari Rider</h1>
              <p className="text-xs text-slate-400">Live Orders · Customer GPS · Cash Counter Sync</p>
            </div>
          </div>

          <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-4 space-y-2 text-xs text-slate-300">
            <div className="font-bold text-emerald-300">How Rider Delivery Works:</div>
            <p>1. Sign in with Google to receive instant order notifications from Admin.</p>
            <p>2. Open any assigned order to see Customer GPS pin, Call &amp; WhatsApp buttons.</p>
            <p>3. Stream your live GPS to Customer &amp; record COD cash handed to counter.</p>
          </div>

          {authError && (
            <div className="rounded-2xl bg-rose-500/15 border border-rose-500/40 p-3 text-xs text-rose-200">
              {authError}
            </div>
          )}

          <button
            type="button"
            disabled={authBusy}
            onClick={handleGoogleLogin}
            className="w-full py-3.5 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <ShieldCheck className="w-5 h-5" />
            <span>{authBusy ? 'Signing In...' : 'Sign In with Google (Rider)'}</span>
          </button>

          <p className="text-[11px] text-slate-500 pt-1">
            Dedicated Rider Delivery Portal · Authorized Riders Only
          </p>
        </div>
      </div>
    );
  }

  // Wait for profile fetch
  if (!profileLoaded) {
    return (
      <div className="min-h-screen bg-[#060913] text-slate-100 flex items-center justify-center p-6">
        <div className="rounded-2xl bg-slate-900/90 border border-slate-800 px-6 py-5 flex items-center gap-3 text-sm">
          <RefreshCw className="w-4 h-4 text-emerald-400 animate-spin" />
          <span>Loading your Rider profile...</span>
        </div>
      </div>
    );
  }

  // Registration screen (no riders/{uid} doc yet)
  if (!profile) {
    const isOwner = Boolean(user.email && user.emailVerified && isPrimaryOwnerEmail(user.email));
    return (
      <div className="min-h-screen bg-[#060913] text-slate-100 flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-3xl bg-[#0b1222] border border-slate-800 p-6 space-y-5 shadow-2xl">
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
              onClick={() => void signOut(auth)}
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
      <div className="min-h-screen bg-[#060913] text-slate-100 flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-3xl bg-[#0b1222] border border-amber-500/30 p-6 sm:p-8 text-center space-y-4 shadow-2xl">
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
              onClick={() => void signOut(auth)}
              className="px-4 py-2 rounded-xl bg-slate-800 text-slate-200 text-xs font-semibold cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Approved Rider Workspace
  return (
    <div className="min-h-screen bg-[#060913] text-slate-100 pb-20">
      {/* Top App Bar */}
      <header className="sticky top-0 z-30 bg-[#080f21]/95 backdrop-blur-md border-b border-slate-800 px-3 sm:px-5 py-3">
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="./branding/rider/rider-icon-192.png"
              alt="Dera Rider"
              className="w-9 h-9 rounded-2xl object-cover border border-emerald-400/35 bg-emerald-950 shrink-0"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="font-black text-sm text-white truncate">{profile.name}</span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase tracking-wide shrink-0 ${
                    profile.isOnline
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                      : 'bg-slate-800 text-slate-400 border border-slate-700'
                  }`}
                >
                  {profile.isOnline ? 'ONLINE' : 'OFFLINE'}
                </span>
              </div>
              <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
                {(() => {
                  const fresh = getLocationFreshness(liveCoords?.updatedAt ?? profile.lastSeenAt);
                  return (
                    <>
                      <span
                        className={`w-2 h-2 rounded-full ${
                          locationMode === 'error' || gpsStatus === 'error'
                            ? 'bg-rose-400'
                            : isLiveSharing
                              ? 'bg-emerald-400 animate-pulse'
                              : locationMode === 'single_snapshot'
                                ? 'bg-cyan-400'
                                : locationMode === 'stopped'
                                  ? 'bg-slate-400'
                                  : fresh.status === 'live'
                                    ? 'bg-emerald-400'
                                    : 'bg-slate-500'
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

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void flushRiderOutbox(true)}
              title={riderLastSyncError || riderSyncBadge.label}
              className={`h-9 px-2.5 rounded-xl border text-[11px] font-bold flex items-center gap-1.5 cursor-pointer ${riderSyncBadge.cls}`}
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
              onClick={() => void handleEnableNotifications()}
              title={
                notifPerm === 'granted'
                  ? 'Background notifications enabled'
                  : 'Tap to enable pop-up order alerts'
              }
              className={`w-9 h-9 rounded-xl border flex items-center justify-center cursor-pointer ${
                notifPerm === 'granted'
                  ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                  : 'bg-amber-500/20 border-amber-400/50 text-amber-300 animate-pulse'
              }`}
            >
              {notifPerm === 'granted' ? <BellRing className="w-4 h-4" /> : <Bell className="w-4 h-4" />}
            </button>

            <button
              type="button"
              disabled={busyAction === 'online'}
              onClick={() => void handleToggleOnline()}
              className={`px-3 h-9 rounded-xl text-xs font-extrabold flex items-center gap-1.5 cursor-pointer border ${
                profile.isOnline
                  ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                  : 'bg-slate-800 text-slate-300 border-slate-700'
              }`}
            >
              <Power className="w-3.5 h-3.5" />
              <span>{profile.isOnline ? 'ONLINE' : 'OFFLINE'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setProfileModalOpen(true);
                setConfirmDeleteProfile(false);
              }}
              title="Rider Profile & Account"
              className="w-9 h-9 rounded-xl bg-slate-900 border border-slate-700 text-slate-300 hover:text-emerald-400 flex items-center justify-center cursor-pointer"
            >
              <UserIcon className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => void handleManualSignOut()}
              title="Sign Out"
              className="w-9 h-9 rounded-xl bg-slate-900 border border-slate-700 text-slate-300 hover:text-rose-300 flex items-center justify-center cursor-pointer"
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
              Offline Mode — Delivery status &amp; COD cash updates are queued locally in IndexedDB ({riderPendingSyncCount} pending) and auto-sync when online.
            </span>
          </div>
        </div>
      ) : riderLastSyncError ? (
        <div className="max-w-3xl mx-auto px-3 sm:px-5 pt-3">
          <div className="rounded-2xl bg-rose-500/20 border border-rose-400/50 px-4 py-2.5 text-xs text-rose-100 flex items-center justify-between gap-2 font-semibold">
            <span>
              Sync Failed ({riderPendingSyncCount} pending): {riderLastSyncError}
            </span>
            <button
              type="button"
              onClick={() => void flushRiderOutbox(true)}
              className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold shrink-0 cursor-pointer"
            >
              Retry Sync
            </button>
          </div>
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
          <div className="rounded-xl bg-slate-900/80 border border-slate-700 px-3.5 py-2 text-[11px] text-slate-300">
            Live real-time order alerts are active while app is open. Full background push requires FCM VAPID key &amp; Android battery optimization turned off.
          </div>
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
              setActiveTab('cash');
              setSelectedId(null);
            }}
            className={`p-3.5 rounded-2xl border text-left transition cursor-pointer ${
              activeTab === 'cash'
                ? 'bg-amber-500/15 border-amber-400/50 text-white'
                : 'bg-slate-900/70 border-slate-800 text-slate-300'
            }`}
          >
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Cash to Handover</span>
              <Wallet className="w-4 h-4 text-amber-400" />
            </div>
            <div className="text-2xl font-black text-amber-300 mt-1 tabular-nums">
              {formatPkr(cashMetrics.withRiderPkr)}
            </div>
            {cashMetrics.withRiderCount > 0 && (
              <div className="text-[11px] text-amber-200/80">
                {cashMetrics.withRiderCount} order(s) to give counter
              </div>
            )}
          </button>
        </div>

        {/* Explicit Rider Location Sharing Control Card (Never silent — consent required) */}
        <div className="rounded-3xl bg-[#0b1222] border border-slate-800 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-extrabold uppercase tracking-wider text-cyan-300">
                Delivery Location Sharing
              </div>
              <div className="text-[11px] text-slate-400">
                {isLiveSharing
                  ? 'Live coordinates updating for active order(s). Stops automatically when delivery completes.'
                  : locationMode === 'single_snapshot'
                    ? 'Single location snapshot shared (not live tracking).'
                    : locationMode === 'stopped'
                      ? 'Location sharing stopped.'
                      : 'Location is not shared automatically. Tap below to share with permission.'}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={locatingOnce}
                onClick={() => void handleShareCurrentLocationOnce()}
                data-testid="rider-share-location-btn"
                className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <MapPin className="w-3.5 h-3.5" />
                <span>{locatingOnce ? 'Locating...' : 'Share Location'}</span>
              </button>
              <button
                type="button"
                disabled={locatingOnce}
                onClick={() => void handleToggleLiveLocationSharing()}
                data-testid="rider-live-toggle-btn"
                className={`px-3.5 py-2 rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer border disabled:opacity-60 ${
                  isLiveSharing
                    ? 'bg-rose-500/20 hover:bg-rose-500/30 border-rose-400/50 text-rose-200'
                    : 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-100'
                }`}
              >
                <Navigation className="w-3.5 h-3.5" />
                <span>{isLiveSharing ? 'Stop Sharing' : 'Start Live Sharing'}</span>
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

            <div className="rounded-3xl bg-[#0b1222] border border-slate-800 p-4 sm:p-5 space-y-4">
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
                  <div className="text-xl font-black text-amber-300 tabular-nums">
                    {formatPkr(selectedAssignment.totalPkr || 0)}
                  </div>
                  <span
                    className={`inline-block mt-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase ${
                      isCodAssignment(selectedAssignment)
                        ? 'bg-amber-500/20 text-amber-200 border border-amber-400/40'
                        : 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/40'
                    }`}
                  >
                    {isCodAssignment(selectedAssignment)
                      ? 'COD — COLLECT CASH'
                      : 'ONLINE PAID — DO NOT COLLECT CASH'}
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
                <div className="rounded-2xl bg-[#1E3A8A]/30 border border-[#3B82F6]/40 p-4 space-y-2 text-xs text-blue-100">
                  <div className="font-extrabold text-white flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-[#3B82F6]" />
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
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Current Step: <span className="text-emerald-300">{String(selectedAssignment.status || 'assigned').replace(/_/g, ' ')}</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {selectedAssignment.status === 'assigned' && (
                      <>
                        <button
                          type="button"
                          disabled={Boolean(busyAction)}
                          onClick={() => void handleAcceptAssignment(selectedAssignment)}
                          className="py-3.5 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-sm cursor-pointer disabled:opacity-50"
                        >
                          1. Accept Order (آرڈر قبول کریں)
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(busyAction)}
                          onClick={() => {
                            setDecliningTarget(selectedAssignment);
                            setDeclineReason('');
                          }}
                          className="py-3.5 rounded-2xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-rose-200 font-black text-sm flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <XCircle className="w-4 h-4" />
                          <span>Decline Assignment</span>
                        </button>
                      </>
                    )}

                    {selectedAssignment.status === 'accepted' && (
                      <button
                        type="button"
                        disabled={Boolean(busyAction)}
                        onClick={() => void handleTransitionStatus(selectedAssignment, 'arrived_restaurant')}
                        className="py-3.5 rounded-2xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-black text-sm cursor-pointer disabled:opacity-50"
                      >
                        2. Arrived at Restaurant (ریسٹورنٹ پہنچ گیا)
                      </button>
                    )}

                    {(selectedAssignment.status === 'accepted' ||
                      selectedAssignment.status === 'arrived_restaurant') && (
                      <button
                        type="button"
                        disabled={Boolean(busyAction)}
                        onClick={() => void handleTransitionStatus(selectedAssignment, 'picked_up')}
                        className="py-3.5 rounded-2xl bg-indigo-500 hover:bg-indigo-400 text-white font-black text-sm cursor-pointer disabled:opacity-50"
                      >
                        3. Picked Up · Out for Delivery (نکل گیا)
                      </button>
                    )}

                    {selectedAssignment.status === 'picked_up' && (
                      <button
                        type="button"
                        disabled={Boolean(busyAction)}
                        onClick={() => void handleTransitionStatus(selectedAssignment, 'arrived_customer')}
                        className="py-3.5 rounded-2xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-sm cursor-pointer disabled:opacity-50"
                      >
                        4. Arrived at Customer (کسٹمر کے پاس پہنچ گیا)
                      </button>
                    )}

                    {(selectedAssignment.status === 'picked_up' ||
                      selectedAssignment.status === 'arrived_customer') && (
                      <button
                        type="button"
                        disabled={Boolean(busyAction)}
                        onClick={() => {
                          setDeliveringTarget(selectedAssignment);
                          setCollectedInput(String(Math.round(selectedAssignment.totalPkr || 0)));
                          setMismatchNote('');
                        }}
                        className="py-3.5 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-5 h-5" />
                        <span>Mark Delivered &amp; Cash (ڈیلیور ہو گیا)</span>
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setFailingTarget(selectedAssignment);
                      setFailReason('');
                    }}
                    className="w-full py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>Report Delivery Issue / Customer Unreachable</span>
                  </button>
                </div>
              )}

              {/* Delivered Cash Handover Button right on detail screen too */}
              {selectedAssignment.status === 'delivered' &&
                isCodAssignment(selectedAssignment) &&
                effectiveCashStatus(selectedAssignment) === 'with_rider' && (
                  <button
                    type="button"
                    disabled={busyAction === `cash_${selectedAssignment.id}`}
                    onClick={() => void handleSubmitCashToCounter(selectedAssignment)}
                    className="w-full py-3.5 rounded-2xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <Wallet className="w-4 h-4" />
                    <span>
                      Cash Given to Counter ({formatPkr(selectedAssignment.collectedCashPkr ?? selectedAssignment.totalPkr ?? 0)})
                    </span>
                  </button>
                )}
            </div>
          </div>
        ) : activeTab === 'orders' ? (
          /* ACTIVE ORDERS LIST */
          <div className="space-y-3">
            {activeAssignments.length === 0 ? (
              <div className="rounded-3xl bg-[#0b1222] border border-slate-800 p-8 text-center space-y-2">
                <Truck className="w-10 h-10 text-slate-600 mx-auto" />
                <div className="font-bold text-slate-200">No Active Deliveries Right Now</div>
                <p className="text-xs text-slate-400">
                  Keep your status <strong>ONLINE</strong>. As soon as Admin assigns a ready order, you will get an instant ring &amp; pop-up alert.
                </p>
              </div>
            ) : (
              activeAssignments.map((a) => {
                const unlocked = isRiderAuthorizedForCustomerDetails(a.status);
                const isCod = isCodAssignment(a);
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => setSelectedId(a.id)}
                    className="w-full text-left rounded-3xl bg-[#0b1222] hover:bg-slate-900 border border-slate-800 hover:border-emerald-400/50 p-4 space-y-2.5 transition cursor-pointer"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-black text-emerald-400">
                            {a.orderNumber || a.orderId}
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-200 text-[10px] font-bold uppercase">
                            {String(a.status || 'assigned').replace(/_/g, ' ')}
                          </span>
                        </div>
                        <div className="text-base font-black text-white mt-0.5">
                          {unlocked ? a.customerName || 'Customer' : 'Pickup · Dera Shanwari Counter'}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-base font-black text-amber-300 tabular-nums">
                          {formatPkr(a.totalPkr || 0)}
                        </div>
                        <div
                          className={`text-[10px] font-extrabold ${
                            isCod ? 'text-amber-300' : 'text-emerald-300'
                          }`}
                        >
                          {isCod ? 'COD — Collect Cash' : 'ONLINE PAID — NO CASH'}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-start gap-2 text-xs text-slate-300">
                      <MapPin className="w-4 h-4 text-orange-400 shrink-0 mt-0.5" />
                      <span className="line-clamp-2">
                        {unlocked
                          ? a.deliveryAddress || 'Tap to open Customer GPS Pin'
                          : 'Accept order to unlock customer address, phone & GPS map'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between pt-1 text-xs font-bold text-emerald-300">
                      <span>
                        {unlocked
                          ? 'Tap to view Live Map, Call & WhatsApp →'
                          : 'Tap to Accept Order →'}
                      </span>
                      {unlocked && a.customerPhone && (
                        <span className="text-slate-400 font-mono">{a.customerPhone}</span>
                      )}
                    </div>
                  </button>
                );
              })
            )}

            {/* Recent Delivery History */}
            {recentHistory.length > 0 && (
              <div className="pt-2 space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 px-1">
                  Recent Delivery History ({recentHistory.length})
                </div>
                <div className="space-y-2">
                  {recentHistory.map((h) => {
                    const isCod = isCodAssignment(h);
                    const cashSt = effectiveCashStatus(h);
                    return (
                      <div
                        key={h.id}
                        className="rounded-2xl bg-[#0b1222]/80 border border-slate-800/90 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono font-bold text-slate-200">{h.orderNumber || h.orderId}</span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                                h.status === 'delivered'
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : 'bg-rose-500/15 text-rose-300'
                              }`}
                            >
                              {h.status}
                            </span>
                            {h.status === 'delivered' && isCod && (
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                  cashSt === 'received_at_counter'
                                    ? 'bg-emerald-500/15 text-emerald-300'
                                    : cashSt === 'submitted_by_rider'
                                      ? 'bg-cyan-500/15 text-cyan-200'
                                      : 'bg-amber-500/15 text-amber-300'
                                }`}
                              >
                                {cashSt === 'received_at_counter'
                                  ? 'Counter Received ✓'
                                  : cashSt === 'submitted_by_rider'
                                    ? 'Handover Pending Confirm'
                                    : 'Cash to Handover'}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-400 truncate mt-0.5">
                            {formatKarachiTime(h.deliveredAt || h.failedAt || h.declinedAt || h.updatedAt)}
                            {h.failureReason ? ` · Issue: ${h.failureReason}` : ''}
                          </div>
                        </div>
                        <div className="text-right shrink-0 font-mono font-bold text-slate-200 tabular-nums">
                          {formatPkr(h.totalPkr || 0)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        ) : (
          /* CASH COLLECTION & COUNTER HANDOVER TAB */
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-2xl bg-amber-500/10 border border-amber-400/35 p-3">
                <div className="text-[10px] font-bold text-amber-200 uppercase">Cash to Handover</div>
                <div className="text-base sm:text-lg font-black text-amber-300 mt-1 tabular-nums">
                  {formatPkr(cashMetrics.withRiderPkr)}
                </div>
              </div>
              <div className="rounded-2xl bg-cyan-500/10 border border-cyan-400/35 p-3">
                <div className="text-[10px] font-bold text-cyan-200 uppercase">Submitted</div>
                <div className="text-base sm:text-lg font-black text-cyan-300 mt-1 tabular-nums">
                  {formatPkr(cashMetrics.submittedPkr)}
                </div>
              </div>
              <div className="rounded-2xl bg-emerald-500/10 border border-emerald-400/35 p-3">
                <div className="text-[10px] font-bold text-emerald-200 uppercase">Counter Received ✓</div>
                <div className="text-base sm:text-lg font-black text-emerald-300 mt-1 tabular-nums">
                  {formatPkr(cashMetrics.receivedAtCounterPkr)}
                </div>
              </div>
            </div>

            {codDeliveredList.length === 0 ? (
              <div className="rounded-3xl bg-[#0b1222] border border-slate-800 p-8 text-center text-xs text-slate-400">
                No COD deliveries recorded yet. When you deliver a Cash on Delivery order, it appears here so you can submit the cash to the restaurant counter.
              </div>
            ) : (
              <div className="space-y-2.5">
                {codDeliveredList.map((a) => {
                  const st = effectiveCashStatus(a);
                  const amount = typeof a.collectedCashPkr === 'number' ? a.collectedCashPkr : a.totalPkr || 0;
                  return (
                    <div
                      key={a.id}
                      className="rounded-2xl bg-[#0b1222] border border-slate-800 p-4 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="space-y-0.5">
                        <div className="text-xs font-black text-white">
                          {a.orderNumber || a.orderId} · {a.customerName || 'Customer'}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          Delivered {formatKarachiTime(a.deliveredAt || a.updatedAt)}
                        </div>
                        <div className="text-sm font-black text-amber-300 tabular-nums">
                          Collected: {formatPkr(amount)}
                        </div>
                      </div>

                      <div>
                        {st === 'received_at_counter' ? (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-400/40 text-emerald-300 text-xs font-bold">
                            <CheckCircle2 className="w-4 h-4" />
                            <span>Counter Received ✓</span>
                          </span>
                        ) : st === 'submitted_by_rider' ? (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-cyan-500/15 border border-cyan-400/40 text-cyan-200 text-xs font-bold">
                            <Clock className="w-4 h-4" />
                            <span>Waiting Admin Confirm</span>
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={busyAction === `cash_${a.id}`}
                            onClick={() => void handleSubmitCashToCounter(a)}
                            className="px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-black cursor-pointer disabled:opacity-50"
                          >
                            Cash Given to Counter
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Deliver & Record Cash Modal */}
      {deliveringTarget && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-sm w-full rounded-3xl bg-[#0b1222] border border-slate-700 p-5 space-y-4">
            <h3 className="text-lg font-black text-white">Confirm Delivery</h3>
            <p className="text-xs text-slate-300">
              Order <strong>{deliveringTarget.orderNumber}</strong> for{' '}
              <strong>{deliveringTarget.customerName}</strong>
            </p>

            {isCodAssignment(deliveringTarget) ? (
              <div className="space-y-3">
                <div>
                  <label className="text-xs font-bold text-amber-300 block mb-1">
                    Cash Collected from Customer (PKR)
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={collectedInput}
                    onChange={(e) => setCollectedInput(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-amber-400/50 text-white text-base font-black"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-400 block mb-1">
                    Note (only if cash differs from {formatPkr(deliveringTarget.totalPkr || 0)})
                  </label>
                  <input
                    value={mismatchNote}
                    onChange={(e) => setMismatchNote(e.target.value)}
                    placeholder="Optional cash note..."
                    className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white"
                  />
                </div>
              </div>
            ) : (
              <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/40 p-3 text-xs text-emerald-200 font-bold">
                ONLINE PAID — DO NOT COLLECT CASH. Tapping Confirm completes this delivery directly
                with no COD cash handover required.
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
                onClick={() =>
                  void handleTransitionStatus(deliveringTarget, 'delivered', {
                    collectedCashPkr: Number(collectedInput || 0),
                    cashMismatchNote: mismatchNote,
                  })
                }
                className="flex-1 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black cursor-pointer disabled:opacity-50"
              >
                Confirm Delivered
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Report Issue Modal */}
      {failingTarget && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-sm w-full rounded-3xl bg-[#0b1222] border border-rose-500/40 p-5 space-y-4">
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
          <div className="max-w-sm w-full rounded-3xl bg-[#0b1222] border border-rose-500/40 p-5 space-y-4">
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
          <div className="w-full max-w-md bg-[#0b1222] border border-slate-800 rounded-2xl p-5 space-y-4 shadow-2xl">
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
                        await deleteDoc(doc(db, 'riders', user.uid));
                        await deleteDoc(doc(db, 'riderDevices', getOrCreateDeviceId('rider'))).catch(() => {});
                        if (user.email) {
                          const emailKey = normalizeAuthorizedEmailKey(user.email);
                          if (emailKey) {
                            await deleteDoc(doc(db, 'authorizedEmails', emailKey)).catch(() => {});
                          }
                        }
                        await deleteUser(user).catch(() => {});
                        localStorage.clear();
                        await signOut(auth).catch(() => {});
                      } catch (err) {
                        showToast('error', 'Failed to delete profile: ' + (err instanceof Error ? err.message : String(err)));
                        setIsDeletingProfile(false);
                      }
                    }}
                    className="h-9 rounded-xl bg-[#DC2626] hover:bg-red-700 text-white font-extrabold text-xs cursor-pointer disabled:opacity-50"
                  >
                    {isDeletingProfile ? 'Deleting...' : 'Confirm Delete'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
