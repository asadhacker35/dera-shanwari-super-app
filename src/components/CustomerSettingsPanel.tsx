import React, {useEffect, useState} from 'react';
import {
  AlertTriangle,
  Bell,
  Bike,
  Building2,
  Check,
  CheckCircle2,
  ChefHat,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Clock,
  Crosshair,
  Edit3,
  FileText,
  History,
  Info,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  Plus,
  RotateCcw,
  Shield,
  ShieldCheck,
  Store,
  Trash2,
  User,
  Wallet,
} from 'lucide-react';
import {
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import {doc, getDoc} from 'firebase/firestore';
import {auth, db, googleProvider, isPrimaryOwnerEmail} from '../firebase';
import {recordOpsError} from '../lib/opsErrorLog';
import {
  reverseGeocodeCoordinates,
  type LocalCustomerOrderSummary,
  type SavedCustomerAddress,
} from '../lib/customerStore';
import {formatKarachiTime, formatPkr, normalizePkPhone, toWhatsAppNumber} from '../lib/format';
import {requestCurrentLocation} from '../lib/locationSharing';
import {isValidStaffEmailFormat, normalizeAuthorizedEmailKey} from '../lib/orderStateMachine';
import {reportUnauthorizedAccessAttempt, type StaffPortalTarget} from '../lib/securityAlerts';
import {getAuthorizedPortals, hasPortalAccess} from '../lib/staffRoles';
import {
  clearAllFastSessionMarkers,
  saveFastSessionMarker,
  type FastSessionPortal,
} from '../lib/fastAuthSession';
import {prefetchPortalChunk} from '../lib/portalPrefetch';
import type {AuthorizedStaffEmail, PortalKey, RestaurantSettings} from '../types';

export type CustomerPaymentPreference =
  | 'Cash on Delivery'
  | 'EasyPaisa'
  | 'JazzCash'
  | 'Bank Transfer';

export interface SavedAddressEntry {
  id: string;
  label: 'Home' | 'Office' | 'Other';
  address: string;
  instructions: string;
  lat?: number;
  lng?: number;
  mapUrl?: string;
  isDefault: boolean;
  updatedAt: string;
}

export interface CustomerExtendedProfile {
  name: string;
  phone: string;
  email: string;
  photoUrl?: string;
  notificationsEnabled: boolean;
  preferredPayment: CustomerPaymentPreference;
  savedAddresses: SavedAddressEntry[];
  updatedAt: string;
}

const PROFILE_LS_KEY = 'dera_customer_extended_profile_v2';
const PROFILE_IDB_NAME = 'dera_shanwari_customer_profile_v1';
const PROFILE_IDB_STORE = 'profile';

function openProfileDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(PROFILE_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const database = req.result;
        if (!database.objectStoreNames.contains(PROFILE_IDB_STORE)) {
          database.createObjectStore(PROFILE_IDB_STORE, {keyPath: 'id'});
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function readCustomerExtendedProfile(
  seedAddress?: SavedCustomerAddress | null,
): CustomerExtendedProfile {
  const defaultProfile: CustomerExtendedProfile = {
    name: seedAddress?.name || '',
    phone: seedAddress?.phone || '',
    email: '',
    notificationsEnabled: true,
    preferredPayment: 'Cash on Delivery',
    savedAddresses: seedAddress?.address
      ? [
          {
            id: 'addr_default',
            label: seedAddress.label || 'Home',
            address: seedAddress.address,
            instructions: seedAddress.instructions || '',
            lat: seedAddress.lat,
            lng: seedAddress.lng,
            mapUrl: seedAddress.mapUrl,
            isDefault: true,
            updatedAt: seedAddress.updatedAt || new Date().toISOString(),
          },
        ]
      : [],
    updatedAt: new Date().toISOString(),
  };

  try {
    const raw = localStorage.getItem(PROFILE_LS_KEY);
    if (!raw) return defaultProfile;
    const parsed = JSON.parse(raw) as Partial<CustomerExtendedProfile>;
    return {
      ...defaultProfile,
      ...parsed,
      savedAddresses: Array.isArray(parsed.savedAddresses)
        ? parsed.savedAddresses
        : defaultProfile.savedAddresses,
    };
  } catch {
    return defaultProfile;
  }
}

export function writeCustomerExtendedProfile(profile: CustomerExtendedProfile): void {
  try {
    localStorage.setItem(PROFILE_LS_KEY, JSON.stringify(profile));
  } catch {
    // ignore quota errors
  }
  void openProfileDb().then((idb) => {
    if (!idb) return;
    try {
      const tx = idb.transaction(PROFILE_IDB_STORE, 'readwrite');
      tx.objectStore(PROFILE_IDB_STORE).put({id: 'current', ...profile});
      tx.oncomplete = () => {
        try {
          idb.close();
        } catch {
          // ignore
        }
      };
      tx.onerror = () => {
        try {
          idb.close();
        } catch {
          // ignore
        }
      };
    } catch {
      try {
        idb.close();
      } catch {
        // ignore
      }
    }
  });
}

export function clearCustomerExtendedProfile(): void {
  try {
    localStorage.removeItem(PROFILE_LS_KEY);
  } catch {
    // ignore
  }
  void openProfileDb().then((idb) => {
    if (!idb) return;
    try {
      const tx = idb.transaction(PROFILE_IDB_STORE, 'readwrite');
      tx.objectStore(PROFILE_IDB_STORE).clear();
      tx.oncomplete = () => {
        try {
          idb.close();
        } catch {
          // ignore
        }
      };
    } catch {
      try {
        idb.close();
      } catch {
        // ignore
      }
    }
  });
}

interface CustomerSettingsPanelProps {
  settings: Partial<RestaurantSettings>;
  savedAddress: SavedCustomerAddress | null;
  orderHistory: LocalCustomerOrderSummary[];
  isOnline: boolean;
  preferredPayment: CustomerPaymentPreference;
  onChangePreferredPayment: (method: CustomerPaymentPreference) => void;
  onSyncAddressToCheckout: (addr: SavedCustomerAddress) => void;
  onOpenOrderTracking: (orderId?: string) => void;
  onReorder: (order: LocalCustomerOrderSummary) => void;
  onClearLocalProfile: () => Promise<void> | void;
  onOpenPortal?: (portal: PortalKey | 'kitchen') => void;
  onOpenAdminPortal?: () => void;
  kitchenModeEnabled?: boolean;
  onShowToast: (msg: string) => void;
}

export const CustomerSettingsPanel: React.FC<CustomerSettingsPanelProps> = ({
  settings,
  savedAddress,
  orderHistory,
  isOnline,
  preferredPayment,
  onChangePreferredPayment,
  onSyncAddressToCheckout,
  onOpenOrderTracking,
  onReorder,
  onClearLocalProfile,
  onOpenPortal,
  onOpenAdminPortal,
  kitchenModeEnabled,
  onShowToast,
}) => {
  const [profile, setProfile] = useState<CustomerExtendedProfile>(() =>
    readCustomerExtendedProfile(savedAddress),
  );
  const [googleUser, setGoogleUser] = useState<FirebaseUser | null>(() => auth.currentUser);
  const [signingInGoogle, setSigningInGoogle] = useState(false);

  // Edit profile form
  const [editingProfile, setEditingProfile] = useState(false);
  const [nameInput, setNameInput] = useState(profile.name || savedAddress?.name || '');
  const [phoneInput, setPhoneInput] = useState(profile.phone || savedAddress?.phone || '');
  const [emailInput, setEmailInput] = useState(profile.email || '');

  // Saved addresses editor
  const [addingAddress, setAddingAddress] = useState(false);
  const [editingAddressId, setEditingAddressId] = useState<string | null>(null);
  const [addrLabel, setAddrLabel] = useState<'Home' | 'Office' | 'Other'>('Home');
  const [addrText, setAddrText] = useState('');
  const [addrInstructions, setAddrInstructions] = useState('');
  const [addrLat, setAddrLat] = useState<number | undefined>(undefined);
  const [addrLng, setAddrLng] = useState<number | undefined>(undefined);
  const [addrMapUrl, setAddrMapUrl] = useState<string | undefined>(undefined);
  const [locatingGps, setLocatingGps] = useState(false);

  // Expandable sections & modals
  const [openSection, setOpenSection] = useState<
    null | 'addresses' | 'orders' | 'payment' | 'about' | 'contact' | 'privacy' | 'terms'
  >(null);
  const [staffExpanded, setStaffExpanded] = useState(false);
  const [staffAuthRecord, setStaffAuthRecord] = useState<AuthorizedStaffEmail | null>(null);
  const [staffAuthLoading, setStaffAuthLoading] = useState(false);
  const [legacyWaiterStatus, setLegacyWaiterStatus] = useState<string | null>(null);
  const [legacyRiderStatus, setLegacyRiderStatus] = useState<string | null>(null);
  const [portalAccessError, setPortalAccessError] = useState<{
    portal: PortalKey | 'kitchen';
    label: string;
    message: string;
    attemptCount: number;
    escalated: boolean;
  } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setGoogleUser(user);
      setPortalAccessError(null);
      if (!user) {
        setStaffAuthRecord(null);
        setLegacyWaiterStatus(null);
        setLegacyRiderStatus(null);
        return;
      }
      setProfile((prev) => {
        const next: CustomerExtendedProfile = {
          ...prev,
          name: prev.name || user.displayName || '',
          email: prev.email || user.email || '',
          photoUrl: user.photoURL || prev.photoUrl,
          updatedAt: new Date().toISOString(),
        };
        writeCustomerExtendedProfile(next);
        return next;
      });
    });
    return unsub;
  }, []);

  // Verify Staff Gmail authorization ONLY when Staff Portal section is expanded & user is Google-verified
  useEffect(() => {
    if (!staffExpanded || !googleUser || !googleUser.emailVerified || !googleUser.email) {
      setStaffAuthLoading(false);
      return;
    }
    const emailLower = normalizeAuthorizedEmailKey(googleUser.email);
    if (isPrimaryOwnerEmail(emailLower)) {
      setStaffAuthRecord(null);
      setStaffAuthLoading(false);
      return;
    }
    if (!isOnline || !isValidStaffEmailFormat(emailLower)) {
      setStaffAuthLoading(false);
      return;
    }
    setStaffAuthLoading(true);
    let active = true;
    void getDoc(doc(db, 'authorizedEmails', emailLower))
      .then(async (snap) => {
        if (!active) return;
        if (snap.exists()) {
          const data = snap.data() as Omit<AuthorizedStaffEmail, 'id'>;
          setStaffAuthRecord({
            id: snap.id,
            ...data,
            email: data.email || emailLower,
          });
        } else {
          setStaffAuthRecord(null);
        }
        // Check legacy approved waiter/rider docs only if authorizedEmails doc is absent
        if (!snap.exists()) {
          try {
            const [wSnap, rSnap] = await Promise.all([
              getDoc(doc(db, 'waiters', googleUser.uid)).catch(() => null),
              getDoc(doc(db, 'riders', googleUser.uid)).catch(() => null),
            ]);
            if (active) {
              setLegacyWaiterStatus(wSnap && wSnap.exists() ? String((wSnap.data() as {status?: string}).status || '') : null);
              setLegacyRiderStatus(rSnap && rSnap.exists() ? String((rSnap.data() as {status?: string}).status || '') : null);
            }
          } catch {
            // Ignore legacy lookup denials cleanly
          }
        } else {
          setLegacyWaiterStatus(null);
          setLegacyRiderStatus(null);
        }
      })
      .catch((err) => {
        if (!active) return;
        recordOpsError('staff_access_verify', err);
        setStaffAuthRecord(null);
      })
      .finally(() => {
        if (active) setStaffAuthLoading(false);
      });
    return () => {
      active = false;
    };
  }, [staffExpanded, googleUser, isOnline]);

  // Keep profile synced if savedAddress updates externally (e.g. from Checkout)
  useEffect(() => {
    if (!savedAddress) return;
    setProfile((prev) => {
      const hasAnyAddress = prev.savedAddresses.length > 0;
      const nextAddresses =
        !hasAnyAddress && savedAddress.address
          ? [
              {
                id: 'addr_default',
                label: savedAddress.label || 'Home',
                address: savedAddress.address,
                instructions: savedAddress.instructions || '',
                lat: savedAddress.lat,
                lng: savedAddress.lng,
                mapUrl: savedAddress.mapUrl,
                isDefault: true,
                updatedAt: savedAddress.updatedAt || new Date().toISOString(),
              },
            ]
          : prev.savedAddresses;
      const next: CustomerExtendedProfile = {
        ...prev,
        name: prev.name || savedAddress.name || '',
        phone: prev.phone || savedAddress.phone || '',
        savedAddresses: nextAddresses,
      };
      return next;
    });
  }, [savedAddress]);

  const persistProfile = (next: CustomerExtendedProfile) => {
    setProfile(next);
    writeCustomerExtendedProfile(next);
  };

  useEffect(() => {
    void getRedirectResult(auth)
      .then((res) => {
        if (!res?.user) return;
        const u = res.user;
        const next: CustomerExtendedProfile = {
          ...profile,
          name: profile.name || u.displayName || '',
          email: u.email || profile.email || '',
          photoUrl: u.photoURL || profile.photoUrl,
          updatedAt: new Date().toISOString(),
        };
        persistProfile(next);
        setNameInput(next.name);
        setEmailInput(next.email);
      })
      .catch(() => {});
    // Run once on mount to capture mobile/WebView redirect sign-in
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleGoogleSignIn = async () => {
    if (!isOnline) {
      onShowToast('Connect to the internet to sign in with Google.');
      return;
    }
    setSigningInGoogle(true);
    try {
      const res = await signInWithPopup(auth, googleProvider);
      const u = res.user;
      const next: CustomerExtendedProfile = {
        ...profile,
        name: profile.name || u.displayName || '',
        email: u.email || profile.email || '',
        photoUrl: u.photoURL || profile.photoUrl,
        updatedAt: new Date().toISOString(),
      };
      persistProfile(next);
      setNameInput(next.name);
      setEmailInput(next.email);
      onShowToast(`Signed in as ${u.displayName || u.email || 'Google User'}`);
    } catch (err) {
      const code = (err as {code?: string})?.code || '';
      if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
        try {
          await signInWithRedirect(auth, googleProvider);
          return;
        } catch {
          onShowToast('Google Sign-In redirect was blocked on this device.');
          return;
        }
      }
      onShowToast('Google Sign-In was cancelled or unavailable right now.');
    } finally {
      setSigningInGoogle(false);
    }
  };

  const handleGoogleSignOut = async () => {
    try {
      await signOut(auth);
      onShowToast('Signed out of Google account.');
    } catch {
      onShowToast('Unable to sign out right now.');
    }
  };

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = nameInput.trim();
    const cleanPhone = phoneInput.trim();
    const cleanEmail = emailInput.trim();
    if (!cleanName) {
      onShowToast('Please enter your name.');
      return;
    }
    const next: CustomerExtendedProfile = {
      ...profile,
      name: cleanName,
      phone: cleanPhone,
      email: cleanEmail,
      updatedAt: new Date().toISOString(),
    };
    persistProfile(next);
    const defaultAddr = next.savedAddresses.find((a) => a.isDefault) || next.savedAddresses[0];
    onSyncAddressToCheckout({
      name: cleanName,
      phone: cleanPhone,
      address: defaultAddr?.address || savedAddress?.address || '',
      label: defaultAddr?.label || savedAddress?.label || 'Home',
      instructions: defaultAddr?.instructions || savedAddress?.instructions || '',
      lat: defaultAddr?.lat ?? savedAddress?.lat,
      lng: defaultAddr?.lng ?? savedAddress?.lng,
      mapUrl: defaultAddr?.mapUrl ?? savedAddress?.mapUrl,
      loggedIn: Boolean(cleanName && cleanPhone),
      liveLocationEnabled: savedAddress?.liveLocationEnabled,
      updatedAt: next.updatedAt,
    });
    setEditingProfile(false);
    onShowToast('Profile updated & saved.');
  };

  const openNewAddressForm = () => {
    setEditingAddressId(null);
    setAddrLabel('Home');
    setAddrText('');
    setAddrInstructions('');
    setAddrLat(undefined);
    setAddrLng(undefined);
    setAddrMapUrl(undefined);
    setAddingAddress(true);
  };

  const openEditAddressForm = (entry: SavedAddressEntry) => {
    setEditingAddressId(entry.id);
    setAddrLabel(entry.label);
    setAddrText(entry.address);
    setAddrInstructions(entry.instructions || '');
    setAddrLat(entry.lat);
    setAddrLng(entry.lng);
    setAddrMapUrl(entry.mapUrl);
    setAddingAddress(true);
  };

  const handleDetectGpsForAddress = async () => {
    setLocatingGps(true);
    const res = await requestCurrentLocation({
      enableHighAccuracy: true,
      timeout: 12000,
      maximumAge: 0,
      mode: 'single_snapshot',
    });
    if (!res.ok) {
      setLocatingGps(false);
      onShowToast(res.message);
      return;
    }
    const {lat, lng, mapUrl} = res.location;
    const resolved = await reverseGeocodeCoordinates(lat, lng);
    setAddrText(resolved);
    setAddrLat(lat);
    setAddrLng(lng);
    setAddrMapUrl(mapUrl);
    setLocatingGps(false);
    onShowToast('GPS location captured & linked to Google Maps!');
  };

  const handleSaveAddressEntry = () => {
    if (!addrText.trim()) {
      onShowToast('Please enter a street address.');
      return;
    }
    const nowIso = new Date().toISOString();
    let nextList: SavedAddressEntry[];
    if (editingAddressId) {
      nextList = profile.savedAddresses.map((a) =>
        a.id === editingAddressId
          ? {
              ...a,
              label: addrLabel,
              address: addrText.trim(),
              instructions: addrInstructions.trim(),
              lat: addrLat,
              lng: addrLng,
              mapUrl: addrMapUrl,
              updatedAt: nowIso,
            }
          : a,
      );
    } else {
      const isFirst = profile.savedAddresses.length === 0;
      const newEntry: SavedAddressEntry = {
        id: `addr_${Date.now().toString(36)}`,
        label: addrLabel,
        address: addrText.trim(),
        instructions: addrInstructions.trim(),
        lat: addrLat,
        lng: addrLng,
        mapUrl: addrMapUrl,
        isDefault: isFirst,
        updatedAt: nowIso,
      };
      nextList = [...profile.savedAddresses, newEntry];
    }

    const nextProfile: CustomerExtendedProfile = {
      ...profile,
      savedAddresses: nextList,
      updatedAt: nowIso,
    };
    persistProfile(nextProfile);
    const defaultEntry = nextList.find((a) => a.isDefault) || nextList[0];
    if (defaultEntry) {
      onSyncAddressToCheckout({
        name: nextProfile.name || savedAddress?.name || '',
        phone: nextProfile.phone || savedAddress?.phone || '',
        address: defaultEntry.address,
        label: defaultEntry.label,
        instructions: defaultEntry.instructions,
        lat: defaultEntry.lat,
        lng: defaultEntry.lng,
        mapUrl: defaultEntry.mapUrl,
        loggedIn: savedAddress?.loggedIn,
        liveLocationEnabled: savedAddress?.liveLocationEnabled,
        updatedAt: nowIso,
      });
    }
    setAddingAddress(false);
    setEditingAddressId(null);
    onShowToast(editingAddressId ? 'Address updated.' : 'Address saved.');
  };

  const handleSetDefaultAddress = (id: string) => {
    const nowIso = new Date().toISOString();
    const nextList = profile.savedAddresses.map((a) => ({...a, isDefault: a.id === id}));
    const nextProfile: CustomerExtendedProfile = {
      ...profile,
      savedAddresses: nextList,
      updatedAt: nowIso,
    };
    persistProfile(nextProfile);
    const chosen = nextList.find((a) => a.id === id);
    if (chosen) {
      onSyncAddressToCheckout({
        name: nextProfile.name || savedAddress?.name || '',
        phone: nextProfile.phone || savedAddress?.phone || '',
        address: chosen.address,
        label: chosen.label,
        instructions: chosen.instructions,
        lat: chosen.lat,
        lng: chosen.lng,
        mapUrl: chosen.mapUrl,
        loggedIn: savedAddress?.loggedIn,
        liveLocationEnabled: savedAddress?.liveLocationEnabled,
        updatedAt: nowIso,
      });
    }
    onShowToast('Default delivery address updated.');
  };

  const handleDeleteAddress = (id: string) => {
    const remaining = profile.savedAddresses.filter((a) => a.id !== id);
    if (remaining.length > 0 && !remaining.some((a) => a.isDefault)) {
      remaining[0] = {...remaining[0], isDefault: true};
    }
    const nextProfile: CustomerExtendedProfile = {
      ...profile,
      savedAddresses: remaining,
      updatedAt: new Date().toISOString(),
    };
    persistProfile(nextProfile);
    onShowToast('Address removed.');
  };

  const handleToggleNotifications = async () => {
    const nextEnabled = !profile.notificationsEnabled;
    if (nextEnabled && typeof window !== 'undefined' && 'Notification' in window) {
      if (Notification.permission === 'default') {
        try {
          await Notification.requestPermission();
        } catch {
          // ignore
        }
      }
    }
    persistProfile({
      ...profile,
      notificationsEnabled: nextEnabled,
      updatedAt: new Date().toISOString(),
    });
    onShowToast(nextEnabled ? 'Order & offer notifications enabled.' : 'Notifications muted.');
  };

  const handleSelectPreferredPayment = (method: CustomerPaymentPreference) => {
    persistProfile({
      ...profile,
      preferredPayment: method,
      updatedAt: new Date().toISOString(),
    });
    onChangePreferredPayment(method);
    onShowToast(`Preferred payment set to ${method}.`);
  };

  const handleConfirmClearProfile = async () => {
    setClearing(true);
    try {
      clearAllFastSessionMarkers();
      if (auth.currentUser) {
        await signOut(auth).catch(() => {});
      }
      clearCustomerExtendedProfile();
      await onClearLocalProfile();
      setProfile(readCustomerExtendedProfile(null));
      setNameInput('');
      setPhoneInput('');
      setEmailInput('');
      setConfirmClear(false);
    } finally {
      setClearing(false);
    }
  };

  const handleNavigatePortal = (portal: PortalKey | 'kitchen') => {
    prefetchPortalChunk(portal === 'customer' ? 'customer' : portal);
    if (onOpenPortal) {
      onOpenPortal(portal);
      return;
    }
    if (portal === 'admin' && onOpenAdminPortal) {
      onOpenAdminPortal();
      return;
    }
    window.location.assign(`/?mode=${portal}`);
  };

  const handleSwitchStaffAccount = async () => {
    clearAllFastSessionMarkers();
    setPortalAccessError(null);
    setStaffAuthRecord(null);
    setLegacyWaiterStatus(null);
    setLegacyRiderStatus(null);
    try {
      await signOut(auth);
      onShowToast('Signed out. Tap any portal to sign in with another Gmail.');
    } catch (err) {
      recordOpsError('staff_switch_account', err);
    }
  };

  const isStaffUserVerified = Boolean(googleUser && googleUser.emailVerified && googleUser.email);
  const normalizedStaffEmail = isStaffUserVerified ? normalizeAuthorizedEmailKey(googleUser!.email!) : '';
  const isOwnerVerified = isStaffUserVerified && isPrimaryOwnerEmail(normalizedStaffEmail);
  const allowedPortalSet = new Set<string>(
    isStaffUserVerified ? getAuthorizedPortals(staffAuthRecord, isOwnerVerified) : [],
  );
  if (isStaffUserVerified && legacyWaiterStatus === 'approved') allowedPortalSet.add('waiter');
  if (isStaffUserVerified && legacyRiderStatus === 'approved') allowedPortalSet.add('rider');
  if (
    isStaffUserVerified &&
    hasPortalAccess(staffAuthRecord, 'kitchen', isOwnerVerified)
  ) {
    allowedPortalSet.add('kitchen');
  }

  const handlePortalTileTap = async (tile: {
    key: Exclude<PortalKey, 'customer'> | 'kitchen';
    label: string;
  }) => {
    setPortalAccessError(null);
    prefetchPortalChunk(tile.key as FastSessionPortal);

    // 1. Signed out -> start Google Sign-In for this portal (auto redirect fallback for WebView)
    if (!isStaffUserVerified) {
      setSigningInGoogle(true);
      try {
        const res = await signInWithPopup(auth, googleProvider);
        const signedInEmail = normalizeAuthorizedEmailKey(res.user.email || '');
        const ownerNow = isPrimaryOwnerEmail(signedInEmail);
        let authDoc: AuthorizedStaffEmail | null = null;
        if (!ownerNow && isValidStaffEmailFormat(signedInEmail)) {
          const snap = await getDoc(doc(db, 'authorizedEmails', signedInEmail)).catch(() => null);
          if (snap && snap.exists()) {
            authDoc = {id: snap.id, ...(snap.data() as Omit<AuthorizedStaffEmail, 'id'>), email: signedInEmail};
            setStaffAuthRecord(authDoc);
          }
        }
        const canEnter = hasPortalAccess(authDoc, tile.key, ownerNow);
        if (canEnter) {
          saveFastSessionMarker({
            uid: res.user.uid,
            email: signedInEmail,
            role: ownerNow ? 'owner' : authDoc?.role || tile.key,
            portal: tile.key as FastSessionPortal,
          });
          handleNavigatePortal(tile.key);
        } else {
          const report = await reportUnauthorizedAccessAttempt({
            user: res.user,
            portal: (tile.key === 'kitchen' ? 'counter' : tile.key) as StaffPortalTarget,
            reason: 'not_authorized_for_portal',
            source: 'customer_settings_staff_portals',
          });
          setPortalAccessError({
            portal: tile.key,
            label: tile.label,
            message: 'No access — ask admin to allow this Gmail',
            attemptCount: report.attemptCount,
            escalated: report.escalated,
          });
        }
      } catch (err) {
        const code = String((err as {code?: string})?.code || '');
        if (
          code.includes('popup-blocked') ||
          code.includes('operation-not-supported') ||
          code.includes('web-storage-unsupported')
        ) {
          await signInWithRedirect(auth, googleProvider).catch(() => {});
          return;
        }
        if (!code.includes('popup-closed-by-user')) {
          recordOpsError('staff_portal_signin', err);
          onShowToast('Google Sign-In failed. Please try again.');
        }
      } finally {
        setSigningInGoogle(false);
      }
      return;
    }

    // 2. Signed in -> re-check latest grant status when online so revoked grants are denied immediately
    let canEnter = allowedPortalSet.has(tile.key);
    let resolvedRole = isOwnerVerified ? 'owner' : staffAuthRecord?.role || tile.key;
    if (isOnline && !isOwnerVerified && isValidStaffEmailFormat(normalizedStaffEmail)) {
      const snap = await getDoc(doc(db, 'authorizedEmails', normalizedStaffEmail)).catch(() => null);
      if (snap && snap.exists()) {
        const freshDoc = {
          id: snap.id,
          ...(snap.data() as Omit<AuthorizedStaffEmail, 'id'>),
          email: normalizedStaffEmail,
        };
        setStaffAuthRecord(freshDoc);
        canEnter = hasPortalAccess(freshDoc, tile.key, false);
        resolvedRole = freshDoc.role || tile.key;
      } else if (tile.key !== 'waiter' && tile.key !== 'rider') {
        setStaffAuthRecord(null);
        canEnter = false;
      } else {
        setStaffAuthRecord(null);
        canEnter =
          (tile.key === 'waiter' && legacyWaiterStatus === 'approved') ||
          (tile.key === 'rider' && legacyRiderStatus === 'approved');
      }
    }

    if (canEnter && googleUser) {
      saveFastSessionMarker({
        uid: googleUser.uid,
        email: normalizedStaffEmail,
        role: resolvedRole,
        portal: tile.key as FastSessionPortal,
      });
      handleNavigatePortal(tile.key);
      return;
    }

    const report = await reportUnauthorizedAccessAttempt({
      user: googleUser,
      portal: (tile.key === 'kitchen' ? 'counter' : tile.key) as StaffPortalTarget,
      reason: 'not_authorized_for_portal',
      source: 'customer_settings_staff_portals',
    });
    setPortalAccessError({
      portal: tile.key,
      label: tile.label,
      message: 'No access — ask admin to allow this Gmail',
      attemptCount: report.attemptCount,
      escalated: report.escalated,
    });
  };

  const displayName = profile.name || savedAddress?.name || googleUser?.displayName || 'Guest Diner';
  const displayPhone = profile.phone || savedAddress?.phone || 'No mobile added yet';
  const displayEmail = profile.email || googleUser?.email || 'No email added yet';
  const avatarUrl = googleUser?.photoURL || profile.photoUrl;
  const initials = displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase() || '')
    .join('') || 'DS';

  const whatsappNum = toWhatsAppNumber(settings.officialWhatsApp || settings.phone || '');
  const phoneNum = settings.phone || settings.officialWhatsApp || '';

  return (
    <section className="max-w-3xl mx-auto space-y-4 pb-6">
      {/* Top Profile Card — Warm Charcoal & Saffron Gold */}
      <div className="rounded-3xl bg-gradient-to-br from-stone-950 via-stone-900 to-amber-950/90 border border-amber-500/25 p-5 sm:p-6 text-white shadow-xl relative overflow-hidden">
        <div className="absolute -top-12 -right-12 w-40 h-40 rounded-full bg-amber-500/15 blur-2xl pointer-events-none" />
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            {avatarUrl ? (
              <img
                src={avatarUrl}
                alt={displayName}
                referrerPolicy="no-referrer"
                className="w-16 h-16 rounded-2xl object-cover border-2 border-amber-400/60 shadow-md shrink-0"
              />
            ) : (
              <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-amber-400 to-orange-600 text-stone-950 font-black text-xl flex items-center justify-center border-2 border-amber-300/60 shadow-md shrink-0">
                {initials}
              </div>
            )}
            <div className="min-w-0">
              <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-amber-400/15 border border-amber-400/30 text-[10px] font-bold text-amber-300 uppercase tracking-wider mb-1">
                <span>{googleUser ? 'Google Connected' : 'Dera Shanwari Member'}</span>
              </div>
              <h1 className="text-lg sm:text-xl font-extrabold text-white truncate font-display">
                {displayName}
              </h1>
              <p className="text-xs text-stone-300 font-mono truncate">{displayPhone}</p>
              <p className="text-xs text-stone-400 truncate">{displayEmail}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setNameInput(profile.name || savedAddress?.name || googleUser?.displayName || '');
                setPhoneInput(profile.phone || savedAddress?.phone || '');
                setEmailInput(profile.email || googleUser?.email || '');
                setEditingProfile((v) => !v);
              }}
              className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-stone-950 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition"
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>Edit Profile</span>
            </button>
            {googleUser ? (
              <button
                type="button"
                onClick={() => void handleGoogleSignOut()}
                className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-stone-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={signingInGoogle || !isOnline}
                onClick={() => void handleGoogleSignIn()}
                className="px-3 py-2 rounded-xl bg-white hover:bg-stone-100 text-stone-900 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 transition"
              >
                {signingInGoogle ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <LogIn className="w-3.5 h-3.5 text-orange-600" />
                )}
                <span>Google Sign-In</span>
              </button>
            )}
          </div>
        </div>

        {/* Inline Edit Profile Form */}
        {editingProfile && (
          <form
            onSubmit={handleSaveProfile}
            className="relative z-10 mt-4 pt-4 border-t border-white/15 grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs"
          >
            <div>
              <label className="text-[11px] font-semibold text-amber-200 block mb-1">Full Name *</label>
              <input
                type="text"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="Your full name"
                className="w-full min-h-[40px] px-3 rounded-xl bg-white/10 border border-white/20 text-white placeholder:text-stone-400 focus:outline-none focus:border-amber-400"
                required
              />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-amber-200 block mb-1">Mobile Number</label>
              <input
                type="tel"
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
                placeholder="03XXXXXXXXX"
                className="w-full min-h-[40px] px-3 rounded-xl bg-white/10 border border-white/20 text-white font-mono placeholder:text-stone-400 focus:outline-none focus:border-amber-400"
              />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-amber-200 block mb-1">Email</label>
              <input
                type="email"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="you@example.com"
                className="w-full min-h-[40px] px-3 rounded-xl bg-white/10 border border-white/20 text-white placeholder:text-stone-400 focus:outline-none focus:border-amber-400"
              />
            </div>
            <div className="sm:col-span-3 flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditingProfile(false)}
                className="px-3.5 py-2 rounded-xl bg-white/10 text-stone-200 font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-stone-950 font-extrabold cursor-pointer"
              >
                Save Changes
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Main Settings List */}
      <div className="rounded-3xl bg-white/95 border border-stone-200/80 shadow-sm divide-y divide-stone-100 overflow-hidden">
        {/* 1. Saved Addresses */}
        <div>
          <button
            type="button"
            onClick={() => setOpenSection(openSection === 'addresses' ? null : 'addresses')}
            className="w-full px-4 sm:px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-stone-50/80 transition cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-2xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
                <MapPin className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-stone-950">Saved Addresses</div>
                <div className="text-xs text-stone-500 truncate">
                  {profile.savedAddresses.length > 0
                    ? `${profile.savedAddresses.length} saved · Default: ${
                        (profile.savedAddresses.find((a) => a.isDefault) || profile.savedAddresses[0])?.label
                      }`
                    : 'Add Home, Office, or GPS delivery addresses'}
                </div>
              </div>
            </div>
            {openSection === 'addresses' ? (
              <ChevronDown className="w-4 h-4 text-stone-400 shrink-0" />
            ) : (
              <ChevronRight className="w-4 h-4 text-stone-400 shrink-0" />
            )}
          </button>

          {openSection === 'addresses' && (
            <div className="px-4 sm:px-5 pb-4 space-y-3 bg-stone-50/60">
              {profile.savedAddresses.map((entry) => (
                <div
                  key={entry.id}
                  className={`rounded-2xl border p-3.5 space-y-2 ${
                    entry.isDefault
                      ? 'bg-white border-amber-400 shadow-xs'
                      : 'bg-white/90 border-stone-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-extrabold text-stone-900">{entry.label}</span>
                      {entry.isDefault && (
                        <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">
                          Default
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      {!entry.isDefault && (
                        <button
                          type="button"
                          onClick={() => handleSetDefaultAddress(entry.id)}
                          className="px-2.5 py-1 rounded-lg bg-stone-100 hover:bg-amber-100 text-stone-700 hover:text-amber-900 text-[11px] font-bold cursor-pointer"
                        >
                          Set Default
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openEditAddressForm(entry)}
                        className="p-1.5 rounded-lg bg-stone-100 text-stone-700 hover:bg-stone-200 cursor-pointer"
                        aria-label="Edit address"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteAddress(entry.id)}
                        className="p-1.5 rounded-lg bg-rose-50 text-rose-600 hover:bg-rose-100 cursor-pointer"
                        aria-label="Delete address"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <p className="text-xs text-stone-700 leading-relaxed">{entry.address}</p>
                  {entry.instructions && (
                    <p className="text-[11px] text-stone-500">Landmark: {entry.instructions}</p>
                  )}
                </div>
              ))}

              {addingAddress ? (
                <div className="rounded-2xl bg-white border border-stone-200 p-3.5 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-stone-900">
                      {editingAddressId ? 'Edit Address' : 'Add New Address'}
                    </span>
                    <div className="flex gap-1">
                      {(['Home', 'Office', 'Other'] as const).map((lbl) => (
                        <button
                          key={lbl}
                          type="button"
                          onClick={() => setAddrLabel(lbl)}
                          className={`px-2.5 py-1 rounded-full text-[11px] font-bold cursor-pointer ${
                            addrLabel === lbl
                              ? 'bg-stone-900 text-white'
                              : 'bg-stone-100 text-stone-600'
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={locatingGps}
                    onClick={handleDetectGpsForAddress}
                    className="w-full min-h-[38px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    {locatingGps ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Detecting GPS...</span>
                      </>
                    ) : (
                      <>
                        <Crosshair className="w-3.5 h-3.5" />
                        <span>Use Current GPS Location</span>
                      </>
                    )}
                  </button>
                  <textarea
                    rows={2}
                    value={addrText}
                    onChange={(e) => setAddrText(e.target.value)}
                    placeholder="House #, Street, Sector / Area *"
                    className="w-full px-3 py-2 rounded-xl bg-stone-50 border border-stone-200 text-stone-900 focus:outline-none focus:border-amber-500"
                  />
                  <input
                    type="text"
                    value={addrInstructions}
                    onChange={(e) => setAddrInstructions(e.target.value)}
                    placeholder="Nearby landmark or delivery instructions (optional)"
                    className="w-full min-h-[38px] px-3 rounded-xl bg-stone-50 border border-stone-200 text-stone-900 focus:outline-none focus:border-amber-500"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={handleSaveAddressEntry}
                      className="flex-1 min-h-[38px] rounded-xl bg-stone-950 text-white font-bold cursor-pointer"
                    >
                      Save Address
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAddingAddress(false);
                        setEditingAddressId(null);
                      }}
                      className="px-4 min-h-[38px] rounded-xl bg-stone-100 text-stone-700 font-semibold cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={openNewAddressForm}
                  className="w-full min-h-[42px] rounded-2xl border border-dashed border-amber-400 bg-amber-50/60 hover:bg-amber-50 text-amber-900 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add New Address</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* 2. Order History & Live Tracking */}
        <div>
          <button
            type="button"
            onClick={() => setOpenSection(openSection === 'orders' ? null : 'orders')}
            className="w-full px-4 sm:px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-stone-50/80 transition cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-2xl bg-orange-50 text-orange-600 flex items-center justify-center shrink-0">
                <History className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-stone-950">Order History &amp; Tracking</div>
                <div className="text-xs text-stone-500">
                  {orderHistory.length > 0
                    ? `${orderHistory.length} recent order(s) · Tap to track or reorder`
                    : 'No past orders on this device yet'}
                </div>
              </div>
            </div>
            {openSection === 'orders' ? (
              <ChevronDown className="w-4 h-4 text-stone-400 shrink-0" />
            ) : (
              <ChevronRight className="w-4 h-4 text-stone-400 shrink-0" />
            )}
          </button>

          {openSection === 'orders' && (
            <div className="px-4 sm:px-5 pb-4 space-y-2.5 bg-stone-50/60">
              {orderHistory.length === 0 ? (
                <p className="text-xs text-stone-500 py-2">
                  Your placed orders will appear here with live status tracking and 1-tap Reorder.
                </p>
              ) : (
                <>
                  {orderHistory.slice(0, 6).map((ord) => (
                    <div
                      key={ord.id}
                      className="rounded-2xl bg-white border border-stone-200 p-3 flex flex-wrap items-center justify-between gap-2"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenOrderTracking(ord.id)}
                        className="text-left min-w-0 flex-1 cursor-pointer"
                      >
                        <div className="text-xs font-extrabold font-mono text-stone-950">
                          #{ord.orderNumber}
                        </div>
                        <div className="text-[11px] text-stone-500 truncate">
                          {ord.items.length} item(s) · {ord.status.toUpperCase()} · {formatKarachiTime(ord.createdAt)}
                        </div>
                      </button>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-xs font-extrabold text-stone-900 tabular-nums">
                          {formatPkr(ord.totalPkr)}
                        </span>
                        <button
                          type="button"
                          onClick={() => onOpenOrderTracking(ord.id)}
                          className="px-2.5 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-bold cursor-pointer"
                        >
                          Track
                        </button>
                        <button
                          type="button"
                          onClick={() => onReorder(ord)}
                          className="px-2.5 py-1.5 rounded-xl bg-stone-900 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Reorder</span>
                        </button>
                      </div>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => onOpenOrderTracking(orderHistory[0]?.id)}
                    className="w-full min-h-[40px] rounded-xl bg-stone-950 text-amber-400 text-xs font-extrabold cursor-pointer"
                  >
                    Open Full Live Order Tracker
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        {/* 3. Notifications Preferences */}
        <div className="px-4 sm:px-5 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
              <Bell className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-bold text-stone-950">Notifications</div>
              <div className="text-xs text-stone-500">
                Order status updates &amp; live Daily Offer alerts
              </div>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={profile.notificationsEnabled}
            onClick={() => void handleToggleNotifications()}
            className={`w-12 h-7 rounded-full transition-colors p-1 flex items-center shrink-0 cursor-pointer ${
              profile.notificationsEnabled ? 'bg-emerald-600 justify-end' : 'bg-stone-300 justify-start'
            }`}
          >
            <span className="w-5 h-5 rounded-full bg-white shadow-sm block" />
          </button>
        </div>

        {/* 4. Payment Information */}
        <div>
          <button
            type="button"
            onClick={() => setOpenSection(openSection === 'payment' ? null : 'payment')}
            className="w-full px-4 sm:px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-stone-50/80 transition cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-2xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
                <Wallet className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-stone-950">Payment Information</div>
                <div className="text-xs text-stone-500">Preferred: {preferredPayment}</div>
              </div>
            </div>
            {openSection === 'payment' ? (
              <ChevronDown className="w-4 h-4 text-stone-400 shrink-0" />
            ) : (
              <ChevronRight className="w-4 h-4 text-stone-400 shrink-0" />
            )}
          </button>

          {openSection === 'payment' && (
            <div className="px-4 sm:px-5 pb-4 space-y-2.5 bg-stone-50/60">
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    'Cash on Delivery',
                    'EasyPaisa',
                    'JazzCash',
                    'Bank Transfer',
                  ] as CustomerPaymentPreference[]
                ).map((method) => {
                  const active = preferredPayment === method;
                  return (
                    <button
                      key={method}
                      type="button"
                      onClick={() => handleSelectPreferredPayment(method)}
                      className={`min-h-[44px] px-3 py-2 rounded-2xl border text-xs font-bold flex items-center justify-between gap-2 cursor-pointer transition ${
                        active
                          ? 'bg-stone-950 text-amber-400 border-stone-950 shadow-xs'
                          : 'bg-white border-stone-200 text-stone-700 hover:border-amber-400'
                      }`}
                    >
                      <span className="truncate">{method}</span>
                      {active && <Check className="w-3.5 h-3.5 shrink-0" />}
                    </button>
                  );
                })}
              </div>
              {(settings.easypaisaNumber || settings.jazzcashNumber) && (
                <div className="rounded-2xl bg-white border border-stone-200 p-3 text-[11px] text-stone-600 space-y-1">
                  {settings.easypaisaNumber && (
                    <div>
                      <span className="font-bold text-emerald-700">EasyPaisa:</span>{' '}
                      <span className="font-mono">{settings.easypaisaNumber}</span>{' '}
                      ({settings.easypaisaTitle || settings.name})
                    </div>
                  )}
                  {settings.jazzcashNumber && (
                    <div>
                      <span className="font-bold text-rose-700">JazzCash:</span>{' '}
                      <span className="font-mono">{settings.jazzcashNumber}</span>{' '}
                      ({settings.jazzcashTitle || settings.name})
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* 5. About Dera Shanwari */}
        <div>
          <button
            type="button"
            onClick={() => setOpenSection(openSection === 'about' ? null : 'about')}
            className="w-full px-4 sm:px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-stone-50/80 transition cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-2xl bg-stone-100 text-stone-700 flex items-center justify-center shrink-0">
                <Info className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-stone-950">About Dera Shanwari</div>
                <div className="text-xs text-stone-500 truncate">
                  {settings.urduName || 'دیره شنوار'} · {settings.descriptor || 'Restaurant & Fast Food'}
                </div>
              </div>
            </div>
            {openSection === 'about' ? (
              <ChevronDown className="w-4 h-4 text-stone-400 shrink-0" />
            ) : (
              <ChevronRight className="w-4 h-4 text-stone-400 shrink-0" />
            )}
          </button>

          {openSection === 'about' && (
            <div className="px-4 sm:px-5 pb-4 bg-stone-50/60">
              <div className="rounded-2xl bg-white border border-stone-200 p-4 text-xs text-stone-700 space-y-2 leading-relaxed">
                <p className="font-bold text-stone-950 text-sm">
                  {settings.name || 'Dera Shanwari'} ({settings.urduName || 'دیره شنوار'})
                </p>
                <p>
                  Authentic Shanwari Karahi, charcoal BBQ, fresh tandoor naan, and fast food prepared fresh to order for dine-in, takeaway, and doorstep delivery.
                </p>
                <div className="flex items-center gap-2 text-stone-600 pt-1">
                  <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span>Hours: {settings.openingHours || '12:00 PM – 2:00 AM'}</span>
                </div>
                {settings.address && (
                  <div className="flex items-start gap-2 text-stone-600">
                    <Building2 className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                    <span>{settings.address}</span>
                  </div>
                )}
                {settings.deliveryAreas && (
                  <div className="text-[11px] text-stone-500">
                    Delivery Areas: {settings.deliveryAreas}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* 6. Contact Us */}
        <div>
          <button
            type="button"
            onClick={() => setOpenSection(openSection === 'contact' ? null : 'contact')}
            className="w-full px-4 sm:px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-stone-50/80 transition cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                <MessageCircle className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-stone-950">Contact Us</div>
                <div className="text-xs text-stone-500">WhatsApp &amp; direct restaurant helpline</div>
              </div>
            </div>
            {openSection === 'contact' ? (
              <ChevronDown className="w-4 h-4 text-stone-400 shrink-0" />
            ) : (
              <ChevronRight className="w-4 h-4 text-stone-400 shrink-0" />
            )}
          </button>

          {openSection === 'contact' && (
            <div className="px-4 sm:px-5 pb-4 bg-stone-50/60">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {whatsappNum ? (
                  <a
                    href={`https://wa.me/${whatsappNum}?text=${encodeURIComponent(
                      'Assalam-o-Alaikum Dera Shanwari! I have a question about my order.',
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[44px] px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-2"
                  >
                    <MessageCircle className="w-4 h-4" />
                    <span>WhatsApp Support</span>
                  </a>
                ) : (
                  <div className="min-h-[44px] px-4 rounded-2xl bg-stone-100 text-stone-500 text-xs font-semibold flex items-center justify-center">
                    WhatsApp not configured yet
                  </div>
                )}
                {phoneNum ? (
                  <a
                    href={`tel:${normalizePkPhone(phoneNum)}`}
                    className="min-h-[44px] px-4 rounded-2xl bg-stone-900 hover:bg-stone-800 text-white text-xs font-bold flex items-center justify-center gap-2"
                  >
                    <Phone className="w-4 h-4" />
                    <span>Call {phoneNum}</span>
                  </a>
                ) : (
                  <div className="min-h-[44px] px-4 rounded-2xl bg-stone-100 text-stone-500 text-xs font-semibold flex items-center justify-center">
                    Phone not configured yet
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* 7. Privacy Policy */}
        <div>
          <button
            type="button"
            onClick={() => setOpenSection(openSection === 'privacy' ? null : 'privacy')}
            className="w-full px-4 sm:px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-stone-50/80 transition cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-2xl bg-stone-100 text-stone-700 flex items-center justify-center shrink-0">
                <Shield className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-stone-950">Privacy Policy</div>
                <div className="text-xs text-stone-500">How we protect your contact, GPS &amp; order data</div>
              </div>
            </div>
            {openSection === 'privacy' ? (
              <ChevronDown className="w-4 h-4 text-stone-400 shrink-0" />
            ) : (
              <ChevronRight className="w-4 h-4 text-stone-400 shrink-0" />
            )}
          </button>

          {openSection === 'privacy' && (
            <div className="px-4 sm:px-5 pb-4 bg-stone-50/60">
              <div className="rounded-2xl bg-white border border-stone-200 p-4 text-xs text-stone-600 space-y-2 leading-relaxed">
                <p className="font-bold text-stone-900">Dera Shanwari Privacy Policy</p>
                <p>
                  We collect only the information needed to prepare and deliver your food: your name, phone number, delivery address, optional email, and optional GPS coordinates when you choose to share them.
                </p>
                <p>
                  Your profile, favorites, and recent orders are stored locally on your device for offline access and faster checkout. Live order tracking uses non-PII status records. You can permanently clear your local profile and delete your saved customer record at any time from Settings.
                </p>
              </div>
            </div>
          )}
        </div>

        {/* 8. Terms & Conditions */}
        <div>
          <button
            type="button"
            onClick={() => setOpenSection(openSection === 'terms' ? null : 'terms')}
            className="w-full px-4 sm:px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-stone-50/80 transition cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-2xl bg-stone-100 text-stone-700 flex items-center justify-center shrink-0">
                <FileText className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-stone-950">Terms &amp; Conditions</div>
                <div className="text-xs text-stone-500">Ordering, Daily Offers, payment &amp; delivery terms</div>
              </div>
            </div>
            {openSection === 'terms' ? (
              <ChevronDown className="w-4 h-4 text-stone-400 shrink-0" />
            ) : (
              <ChevronRight className="w-4 h-4 text-stone-400 shrink-0" />
            )}
          </button>

          {openSection === 'terms' && (
            <div className="px-4 sm:px-5 pb-4 bg-stone-50/60">
              <div className="rounded-2xl bg-white border border-stone-200 p-4 text-xs text-stone-600 space-y-2 leading-relaxed">
                <p className="font-bold text-stone-900">Terms &amp; Conditions</p>
                <p>
                  1. All prices are in Pakistani Rupees (PKR). Menu availability and prices shown while offline are cached and confirmed when back online.
                </p>
                <p>
                  2. Daily Offers are valid strictly within their published start and expiry times while available. Expired offers cannot be checked out at promotional rates.
                </p>
                <p>
                  3. EasyPaisa, JazzCash, and Bank Transfer payments require manual verification by the restaurant counter using your Transaction ID or screenshot.
                </p>
                <p>
                  4. Offline WhatsApp drafts are unconfirmed until acknowledged by Dera Shanwari staff.
                </p>
              </div>
            </div>
          )}
        </div>

        {/* 9. Staff portals (after Terms & Conditions, before Logout — collapsed by default) */}
        <div
          data-testid="customer-staff-portals-section"
          className="px-4 sm:px-5 py-4 space-y-3"
        >
          <button
            type="button"
            data-testid="staff-portals-toggle"
            aria-expanded={staffExpanded}
            onClick={() => {
              setStaffExpanded((prev) => !prev);
              setPortalAccessError(null);
            }}
            className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-[var(--ds-accent-text)] shrink-0" />
              <span className="text-sm font-bold text-stone-950">Staff portals</span>
            </span>
            {staffExpanded ? (
              <ChevronDown className="w-4 h-4 text-stone-400 shrink-0" />
            ) : (
              <ChevronRight className="w-4 h-4 text-stone-400 shrink-0" />
            )}
          </button>

          {staffExpanded && (
            <div data-testid="staff-portals-panel" className="space-y-3 pt-1">
              {isStaffUserVerified && (
                <div className="flex items-center justify-between gap-2 min-w-0 text-[11px] text-stone-500">
                  <span className="truncate">{normalizedStaffEmail}</span>
                  <button
                    type="button"
                    onClick={() => void handleSwitchStaffAccount()}
                    className="font-semibold text-[var(--ds-accent-text)] hover:underline whitespace-nowrap cursor-pointer"
                  >
                    Switch account
                  </button>
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {(
                  [
                    {key: 'admin', label: 'Admin', Icon: ShieldCheck},
                    {key: 'counter', label: 'Counter', Icon: Store},
                    {key: 'waiter', label: 'Waiter', Icon: ClipboardList},
                    {key: 'rider', label: 'Rider', Icon: Bike},
                    ...(kitchenModeEnabled
                      ? [{key: 'kitchen' as const, label: 'Kitchen', Icon: ChefHat}]
                      : []),
                  ] as const
                ).map(({key, label, Icon}) => {
                  const locked = isStaffUserVerified && !staffAuthLoading && !allowedPortalSet.has(key);
                  return (
                    <button
                      key={key}
                      type="button"
                      data-testid={`staff-portal-tile-${key}`}
                      disabled={signingInGoogle}
                      onMouseEnter={() => prefetchPortalChunk(key as FastSessionPortal)}
                      onFocus={() => prefetchPortalChunk(key as FastSessionPortal)}
                      onClick={() => void handlePortalTileTap({key, label})}
                      className={`min-h-[48px] px-3 py-2.5 rounded-[var(--ds-radius-control)] border flex items-center justify-between gap-2 text-xs font-semibold transition cursor-pointer disabled:opacity-60 ${
                        locked
                          ? 'border-[var(--ds-border)] bg-stone-50 text-stone-500'
                          : 'border-[var(--ds-border)] bg-white text-stone-900 hover:border-amber-400'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <Icon className="w-4 h-4 shrink-0" />
                        <span className="truncate">{label}</span>
                      </span>
                      {locked && <Lock className="w-3.5 h-3.5 text-stone-400 shrink-0" />}
                    </button>
                  );
                })}
              </div>

              {portalAccessError && (
                <div
                  role="alert"
                  className="rounded-[var(--ds-radius-control)] border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 flex items-center gap-2"
                >
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                  <span>{portalAccessError.message}</span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* 10. Logout / Clear Local Profile */}
        <div className="p-4 sm:p-5">
          {!confirmClear ? (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="w-full min-h-[44px] rounded-2xl border border-rose-200 bg-rose-50/70 hover:bg-rose-100/80 text-rose-700 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition"
            >
              <LogOut className="w-4 h-4" />
              <span>Logout / Clear Local Profile</span>
            </button>
          ) : (
            <div className="rounded-2xl bg-rose-50 border border-rose-300 p-3.5 space-y-2.5">
              <p className="text-xs text-rose-800 font-semibold">
                Sign out and clear your saved profile, addresses, favorites, and local order history from this device?
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={clearing}
                  onClick={() => void handleConfirmClearProfile()}
                  className="flex-1 min-h-[40px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {clearing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                  <span>Confirm Clear Profile</span>
                </button>
                <button
                  type="button"
                  disabled={clearing}
                  onClick={() => setConfirmClear(false)}
                  className="px-4 min-h-[40px] rounded-xl bg-white border border-stone-200 text-stone-700 text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
