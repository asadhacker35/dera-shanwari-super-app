import React, {useEffect, useState} from 'react';
import {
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
  ExternalLink,
  FileText,
  History,
  Info,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  MapPin,
  MessageCircle,
  Phone,
  Plus,
  RotateCcw,
  Shield,
  ShieldCheck,
  Store,
  Trash2,
  Wallet,
  XCircle,
} from 'lucide-react';
import {
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import {collection, doc, getDoc, getDocs, limit, query, where} from 'firebase/firestore';
import {auth, db, googleProvider, isPrimaryOwnerEmail} from '../firebase';
import {AccentSwatchPicker} from '../design/theme';
import {ThemeToggleButton} from '../lib/theme';
import {buildIsolatedSessionUrl, generateSessionSlotId} from '../lib/multiSessionAuth';
import {recordOpsError} from '../lib/opsDiagnostics';
import {
  reverseGeocodeCoordinates,
  type LocalCustomerOrderSummary,
  type SavedCustomerAddress,
} from '../lib/customerStore';
import {formatKarachiTime, formatPkr, normalizePkPhone, toWhatsAppNumber} from '../lib/format';
import {requestCurrentLocation} from '../lib/locationSharing';
import {isValidStaffEmailFormat, normalizeAuthorizedEmailKey} from '../lib/orderStateMachine';
import {reportUnauthorizedAccessAttempt, type StaffPortalTarget} from '../lib/securityAlerts';
import {
  getAuthorizedPortals,
  hasPortalAccess,
  resolveEffectivePermissions,
  resolveEffectiveRoles,
  type GranularPermissionKey,
} from '../lib/staffRoles';
import {
  clearAllFastSessionMarkers,
  saveFastSessionMarker,
  type FastSessionPortal,
} from '../lib/fastAuthSession';
import {prefetchPortalChunk} from '../lib/portalPrefetch';
import {AboutDeveloperSection} from './AboutDeveloperSection';
import type {AuthorizedStaffEmail, PortalKey, RestaurantSettings, StaffRoleOption} from '../types';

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
  autoExpandStaffPortals?: boolean;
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
  autoExpandStaffPortals = false,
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
    null | 'addresses' | 'orders' | 'payment' | 'about' | 'contact' | 'privacy' | 'terms' | 'developer'
  >(null);
  const [staffExpanded, setStaffExpanded] = useState(Boolean(autoExpandStaffPortals));
  const staffPortalsRef = React.useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (autoExpandStaffPortals) {
      setStaffExpanded(true);
      window.setTimeout(() => {
        staffPortalsRef.current?.scrollIntoView({behavior: 'smooth', block: 'center'});
      }, 80);
    }
  }, [autoExpandStaffPortals]);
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

  const resolveStaffAccessFromFirestore = async (
    targetUser: FirebaseUser,
    emailLower: string,
  ): Promise<{
    authDoc: AuthorizedStaffEmail | null;
    waiterStatus: string | null;
    riderStatus: string | null;
  }> => {
    const [authSnap, wUidSnap, rUidSnap] = await Promise.all([
      getDoc(doc(db, 'authorizedEmails', emailLower)).catch(() => null),
      getDoc(doc(db, 'waiters', targetUser.uid)).catch(() => null),
      getDoc(doc(db, 'riders', targetUser.uid)).catch(() => null),
    ]);

    const authDoc: AuthorizedStaffEmail | null =
      authSnap && authSnap.exists()
        ? {
            id: authSnap.id,
            ...(authSnap.data() as Omit<AuthorizedStaffEmail, 'id'>),
            email: ((authSnap.data() as {email?: string}).email || emailLower).toLowerCase(),
          }
        : null;

    let waiterStatus: string | null =
      wUidSnap && wUidSnap.exists()
        ? String((wUidSnap.data() as {status?: string}).status || '').trim().toLowerCase() || null
        : null;
    let riderStatus: string | null =
      rUidSnap && rUidSnap.exists()
        ? String((rUidSnap.data() as {status?: string}).status || '').trim().toLowerCase() || null
        : null;

    const fallbackLookups: Promise<void>[] = [];
    if (waiterStatus !== 'approved' && waiterStatus !== 'active') {
      fallbackLookups.push(
        getDocs(query(collection(db, 'waiters'), where('email', '==', emailLower), limit(3)))
          .then((snap) => {
            for (const d of snap.docs) {
              const st = String((d.data() as {status?: string}).status || '').trim().toLowerCase();
              if (st === 'approved' || st === 'active') {
                waiterStatus = st;
                return;
              }
              if (!waiterStatus && st) waiterStatus = st;
            }
          })
          .catch(() => {}),
      );
    }
    if (riderStatus !== 'approved' && riderStatus !== 'active') {
      fallbackLookups.push(
        getDocs(query(collection(db, 'riders'), where('email', '==', emailLower), limit(3)))
          .then((snap) => {
            for (const d of snap.docs) {
              const st = String((d.data() as {status?: string}).status || '').trim().toLowerCase();
              if (st === 'approved' || st === 'active') {
                riderStatus = st;
                return;
              }
              if (!riderStatus && st) riderStatus = st;
            }
          })
          .catch(() => {}),
      );
    }
    if (fallbackLookups.length > 0) {
      await Promise.all(fallbackLookups);
    }

    return {authDoc, waiterStatus, riderStatus};
  };

  // Verify Staff Gmail authorization ONLY when Staff Portal section is expanded & user is Google-verified
  useEffect(() => {
    if (!staffExpanded || !googleUser || !googleUser.emailVerified || !googleUser.email) {
      setStaffAuthLoading(false);
      return;
    }
    const emailLower = normalizeAuthorizedEmailKey(googleUser.email);
    if (isPrimaryOwnerEmail(emailLower)) {
      setStaffAuthRecord(null);
      setLegacyWaiterStatus(null);
      setLegacyRiderStatus(null);
      setStaffAuthLoading(false);
      return;
    }
    if (!isOnline || !isValidStaffEmailFormat(emailLower)) {
      setStaffAuthLoading(false);
      return;
    }
    setStaffAuthLoading(true);
    let active = true;
    void resolveStaffAccessFromFirestore(googleUser, emailLower)
      .then(({authDoc, waiterStatus, riderStatus}) => {
        if (!active) return;
        setStaffAuthRecord(authDoc);
        setLegacyWaiterStatus(waiterStatus);
        setLegacyRiderStatus(riderStatus);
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
  const isWaiterProfileApproved = legacyWaiterStatus === 'approved' || legacyWaiterStatus === 'active';
  const isRiderProfileApproved = legacyRiderStatus === 'approved' || legacyRiderStatus === 'active';
  const allowedPortalSet = new Set<string>(
    isStaffUserVerified ? getAuthorizedPortals(staffAuthRecord, isOwnerVerified) : [],
  );
  if (isStaffUserVerified && isWaiterProfileApproved) allowedPortalSet.add('waiter');
  if (isStaffUserVerified && isRiderProfileApproved) allowedPortalSet.add('rider');
  if (
    isStaffUserVerified &&
    hasPortalAccess(staffAuthRecord, 'kitchen', isOwnerVerified)
  ) {
    allowedPortalSet.add('kitchen');
  }

  const effectiveRolesList: StaffRoleOption[] = (() => {
    if (isOwnerVerified) return ['owner'];
    const roleSet = new Set<StaffRoleOption>(resolveEffectiveRoles(staffAuthRecord));
    if (isWaiterProfileApproved) roleSet.add('waiter');
    if (isRiderProfileApproved) roleSet.add('rider');
    return Array.from(roleSet);
  })();

  const effectivePermissionsMap = isOwnerVerified
    ? resolveEffectivePermissions(null, true)
    : effectiveRolesList.length > 0
      ? resolveEffectivePermissions(
          staffAuthRecord
            ? {
                ...staffAuthRecord,
                active: true,
                status: 'active',
                roles: effectiveRolesList,
              }
            : {
                role: effectiveRolesList[0],
                roles: effectiveRolesList,
                active: true,
                status: 'active',
              },
          false,
        )
      : resolveEffectivePermissions(null, false);

  const permissionBadges: Array<{key: GranularPermissionKey; label: string}> = [
    {key: 'readOrders', label: 'Orders'},
    {key: 'managePos', label: 'POS'},
    {key: 'manageTables', label: 'Tables'},
    {key: 'releaseTables', label: 'Release Tables'},
    {key: 'assignRiders', label: 'Assign Riders'},
    {key: 'confirmCod', label: 'COD Collect'},
    {key: 'printReceipts', label: 'Print'},
    {key: 'manageOffers', label: 'Offers'},
    {key: 'manageMenu', label: 'Menu'},
    {key: 'viewReports', label: 'Reports'},
  ];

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
        let waiterSt: string | null = null;
        let riderSt: string | null = null;
        if (!ownerNow && isValidStaffEmailFormat(signedInEmail)) {
          const resolved = await resolveStaffAccessFromFirestore(res.user, signedInEmail);
          authDoc = resolved.authDoc;
          waiterSt = resolved.waiterStatus;
          riderSt = resolved.riderStatus;
          setStaffAuthRecord(authDoc);
          setLegacyWaiterStatus(waiterSt);
          setLegacyRiderStatus(riderSt);
        }
        const canEnter =
          hasPortalAccess(authDoc, tile.key, ownerNow) ||
          (tile.key === 'waiter' && (waiterSt === 'approved' || waiterSt === 'active')) ||
          (tile.key === 'rider' && (riderSt === 'approved' || riderSt === 'active'));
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
    if (isOnline && !isOwnerVerified && isValidStaffEmailFormat(normalizedStaffEmail) && googleUser) {
      const resolved = await resolveStaffAccessFromFirestore(googleUser, normalizedStaffEmail);
      setStaffAuthRecord(resolved.authDoc);
      setLegacyWaiterStatus(resolved.waiterStatus);
      setLegacyRiderStatus(resolved.riderStatus);
      const wOk = resolved.waiterStatus === 'approved' || resolved.waiterStatus === 'active';
      const rOk = resolved.riderStatus === 'approved' || resolved.riderStatus === 'active';
      canEnter =
        hasPortalAccess(resolved.authDoc, tile.key, false) ||
        (tile.key === 'waiter' && wOk) ||
        (tile.key === 'rider' && rOk);
      resolvedRole = resolved.authDoc?.role || (tile.key === 'rider' && rOk ? 'rider' : tile.key === 'waiter' && wOk ? 'waiter' : tile.key);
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
    <section className="max-w-2xl mx-auto space-y-3 pb-6">
      {/* Compact Clean Profile Card */}
      <div className="rounded-2xl bg-white border border-stone-200/80 p-4 shadow-xs">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {avatarUrl ? (
              <img
                src={avatarUrl}
                alt={displayName}
                referrerPolicy="no-referrer"
                className="w-11 h-11 rounded-full object-cover border border-stone-200 shrink-0"
              />
            ) : (
              <div className="w-11 h-11 rounded-full bg-stone-900 text-white font-bold text-sm flex items-center justify-center shrink-0">
                {initials}
              </div>
            )}
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-bold text-stone-950 truncate">
                {displayName}
              </h1>
              <p className="text-xs text-stone-500 truncate">
                {profile.phone || savedAddress?.phone || profile.email || googleUser?.email || 'Guest account'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setNameInput(profile.name || savedAddress?.name || googleUser?.displayName || '');
                setPhoneInput(profile.phone || savedAddress?.phone || '');
                setEmailInput(profile.email || googleUser?.email || '');
                setEditingProfile((v) => !v);
              }}
              className="px-3 py-1.5 rounded-lg border border-stone-200 bg-stone-50 hover:bg-stone-100 text-stone-800 text-xs font-semibold cursor-pointer transition"
            >
              Edit
            </button>
            {googleUser ? (
              <button
                type="button"
                onClick={() => void handleGoogleSignOut()}
                className="px-2.5 py-1.5 rounded-lg text-stone-500 hover:text-stone-900 hover:bg-stone-100 text-xs font-medium cursor-pointer transition"
              >
                Sign out
              </button>
            ) : (
              <button
                type="button"
                disabled={signingInGoogle || !isOnline}
                onClick={() => void handleGoogleSignIn()}
                className="px-3 py-1.5 rounded-lg bg-stone-950 hover:bg-stone-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 transition"
              >
                {signingInGoogle ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <LogIn className="w-3.5 h-3.5" />
                )}
                <span>Sign in</span>
              </button>
            )}
          </div>
        </div>

        {/* Adaptive Theme + Multi-Gmail Tab Row */}
        <div className="mt-3.5 pt-3 border-t border-[var(--ds-border)] flex flex-wrap items-center justify-between gap-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <ThemeToggleButton
              defaultMode="light"
              showLabel
              className="inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-2)] hover:border-[var(--ds-accent)] text-[var(--ds-text)] text-xs font-semibold cursor-pointer transition"
            />
            <AccentSwatchPicker compact />
          </div>
          <a
            href={buildIsolatedSessionUrl({
              baseHref: typeof window !== 'undefined' ? window.location.href : 'http://localhost:3000/',
              portal: 'customer',
              slot: generateSessionSlotId('c'),
            })}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="customer-open-separate-session"
            className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface-2)] hover:border-[var(--ds-accent)] text-[var(--ds-text)] font-medium transition"
          >
            <ExternalLink className="w-3.5 h-3.5 text-[var(--ds-accent-text)] shrink-0" />
            <span>Open Separate Gmail Tab</span>
          </a>
        </div>

        {/* Inline Edit Profile Form */}
        {editingProfile && (
          <form
            onSubmit={handleSaveProfile}
            className="mt-4 pt-3.5 border-t border-stone-100 grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs"
          >
            <div>
              <label className="text-[11px] font-semibold text-stone-600 block mb-1">Full Name *</label>
              <input
                type="text"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="Your full name"
                className="w-full min-h-[38px] px-3 rounded-xl bg-stone-50 border border-stone-200 text-stone-900 placeholder:text-stone-400 focus:outline-none focus:border-orange-500"
                required
              />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-stone-600 block mb-1">Mobile Number</label>
              <input
                type="tel"
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
                placeholder="03XXXXXXXXX"
                className="w-full min-h-[38px] px-3 rounded-xl bg-stone-50 border border-stone-200 text-stone-900 font-mono placeholder:text-stone-400 focus:outline-none focus:border-orange-500"
              />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-stone-600 block mb-1">Email</label>
              <input
                type="email"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="you@example.com"
                className="w-full min-h-[38px] px-3 rounded-xl bg-stone-50 border border-stone-200 text-stone-900 placeholder:text-stone-400 focus:outline-none focus:border-orange-500"
              />
            </div>
            <div className="sm:col-span-3 flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditingProfile(false)}
                className="px-3 py-1.5 rounded-lg bg-stone-100 text-stone-700 font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-3.5 py-1.5 rounded-lg bg-stone-950 hover:bg-stone-800 text-white font-semibold cursor-pointer"
              >
                Save
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Simple Minimalist Settings List */}
      <div className="rounded-2xl bg-white border border-stone-200/80 shadow-xs divide-y divide-stone-100 overflow-hidden">
        {/* 1. Saved Addresses */}
        <div>
          <button
            type="button"
            onClick={() => setOpenSection(openSection === 'addresses' ? null : 'addresses')}
            className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-stone-50 transition cursor-pointer"
          >
            <span className="flex items-center gap-3 min-w-0">
              <MapPin className="w-4 h-4 text-stone-500 shrink-0" />
              <span className="text-sm font-medium text-stone-900 truncate">Saved Addresses</span>
            </span>
            <span className="flex items-center gap-2 shrink-0">
              <span className="text-xs text-stone-400">
                {profile.savedAddresses.length > 0 ? `${profile.savedAddresses.length} saved` : 'None'}
              </span>
              {openSection === 'addresses' ? (
                <ChevronDown className="w-4 h-4 text-stone-400" />
              ) : (
                <ChevronRight className="w-4 h-4 text-stone-400" />
              )}
            </span>
          </button>

          {openSection === 'addresses' && (
            <div className="px-4 pb-4 pt-1 space-y-2.5 bg-stone-50/70">
              {profile.savedAddresses.map((entry) => (
                <div
                  key={entry.id}
                  className={`rounded-xl border p-3 space-y-1.5 ${
                    entry.isDefault
                      ? 'bg-white border-orange-400'
                      : 'bg-white border-stone-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-stone-900">{entry.label}</span>
                      {entry.isDefault && (
                        <span className="text-[10px] font-semibold text-orange-700">Default</span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      {!entry.isDefault && (
                        <button
                          type="button"
                          onClick={() => handleSetDefaultAddress(entry.id)}
                          className="px-2 py-1 rounded-md bg-stone-100 hover:bg-stone-200 text-stone-700 text-[11px] font-semibold cursor-pointer"
                        >
                          Default
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openEditAddressForm(entry)}
                        className="p-1 rounded-md text-stone-500 hover:bg-stone-100 cursor-pointer"
                        aria-label="Edit address"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteAddress(entry.id)}
                        className="p-1 rounded-md text-rose-600 hover:bg-rose-50 cursor-pointer"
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
                <div className="rounded-xl bg-white border border-stone-200 p-3 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-stone-900">
                      {editingAddressId ? 'Edit Address' : 'New Address'}
                    </span>
                    <div className="flex gap-1">
                      {(['Home', 'Office', 'Other'] as const).map((lbl) => (
                        <button
                          key={lbl}
                          type="button"
                          onClick={() => setAddrLabel(lbl)}
                          className={`px-2 py-0.5 rounded-md text-[11px] font-semibold cursor-pointer ${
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
                    className="w-full min-h-[36px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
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
                    className="w-full px-3 py-2 rounded-lg bg-stone-50 border border-stone-200 text-stone-900 focus:outline-none focus:border-orange-500"
                  />
                  <input
                    type="text"
                    value={addrInstructions}
                    onChange={(e) => setAddrInstructions(e.target.value)}
                    placeholder="Nearby landmark (optional)"
                    className="w-full min-h-[36px] px-3 rounded-lg bg-stone-50 border border-stone-200 text-stone-900 focus:outline-none focus:border-orange-500"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={handleSaveAddressEntry}
                      className="flex-1 min-h-[36px] rounded-lg bg-stone-950 text-white font-semibold cursor-pointer"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAddingAddress(false);
                        setEditingAddressId(null);
                      }}
                      className="px-3.5 min-h-[36px] rounded-lg bg-stone-100 text-stone-700 font-medium cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={openNewAddressForm}
                  className="w-full min-h-[38px] rounded-xl border border-dashed border-stone-300 bg-white hover:border-orange-400 text-stone-700 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Address</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* 2. Order History & Tracking */}
        <div>
          <button
            type="button"
            onClick={() => setOpenSection(openSection === 'orders' ? null : 'orders')}
            className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-stone-50 transition cursor-pointer"
          >
            <span className="flex items-center gap-3 min-w-0">
              <History className="w-4 h-4 text-stone-500 shrink-0" />
              <span className="text-sm font-medium text-stone-900 truncate">Order History</span>
            </span>
            <span className="flex items-center gap-2 shrink-0">
              <span className="text-xs text-stone-400 tabular-nums">
                {orderHistory.length > 0 ? orderHistory.length : 'None'}
              </span>
              {openSection === 'orders' ? (
                <ChevronDown className="w-4 h-4 text-stone-400" />
              ) : (
                <ChevronRight className="w-4 h-4 text-stone-400" />
              )}
            </span>
          </button>

          {openSection === 'orders' && (
            <div className="px-4 pb-4 pt-1 space-y-2 bg-stone-50/70">
              {orderHistory.length === 0 ? (
                <p className="text-xs text-stone-500 py-1.5">
                  Your orders will appear here for live tracking and quick reorder.
                </p>
              ) : (
                <>
                  {orderHistory.slice(0, 6).map((ord) => (
                    <div
                      key={ord.id}
                      className="rounded-xl bg-white border border-stone-200 p-3 flex flex-wrap items-center justify-between gap-2"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenOrderTracking(ord.id)}
                        className="text-left min-w-0 flex-1 cursor-pointer"
                      >
                        <div className="text-xs font-bold font-mono text-stone-950">
                          #{ord.orderNumber}
                        </div>
                        <div className="text-[11px] text-stone-500 truncate">
                          {ord.items.length} item(s) · {ord.status.toUpperCase()} · {formatKarachiTime(ord.createdAt)}
                        </div>
                      </button>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-xs font-bold text-stone-900 tabular-nums">
                          {formatPkr(ord.totalPkr)}
                        </span>
                        <button
                          type="button"
                          onClick={() => onOpenOrderTracking(ord.id)}
                          className="px-2.5 py-1 rounded-lg bg-stone-100 text-stone-800 text-[11px] font-semibold cursor-pointer"
                        >
                          Track
                        </button>
                        <button
                          type="button"
                          onClick={() => onReorder(ord)}
                          className="px-2.5 py-1 rounded-lg bg-stone-900 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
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
                    className="w-full min-h-[36px] rounded-xl bg-stone-950 text-white text-xs font-semibold cursor-pointer"
                  >
                    Open Live Order Tracker
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        {/* 3. Notifications */}
        <div className="px-4 py-3.5 flex items-center justify-between gap-3">
          <span className="flex items-center gap-3 min-w-0">
            <Bell className="w-4 h-4 text-stone-500 shrink-0" />
            <span className="text-sm font-medium text-stone-900 truncate">Notifications</span>
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={profile.notificationsEnabled}
            onClick={() => void handleToggleNotifications()}
            className={`w-10 h-6 rounded-full transition-colors p-0.5 flex items-center shrink-0 cursor-pointer ${
              profile.notificationsEnabled ? 'bg-emerald-600 justify-end' : 'bg-stone-300 justify-start'
            }`}
          >
            <span className="w-5 h-5 rounded-full bg-white shadow-xs block" />
          </button>
        </div>

        {/* 4. Payment Information */}
        <div>
          <button
            type="button"
            onClick={() => setOpenSection(openSection === 'payment' ? null : 'payment')}
            className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-stone-50 transition cursor-pointer"
          >
            <span className="flex items-center gap-3 min-w-0">
              <Wallet className="w-4 h-4 text-stone-500 shrink-0" />
              <span className="text-sm font-medium text-stone-900 truncate">Payment Method</span>
            </span>
            <span className="flex items-center gap-2 shrink-0">
              <span className="text-xs text-stone-400 truncate max-w-[120px]">{preferredPayment}</span>
              {openSection === 'payment' ? (
                <ChevronDown className="w-4 h-4 text-stone-400" />
              ) : (
                <ChevronRight className="w-4 h-4 text-stone-400" />
              )}
            </span>
          </button>

          {openSection === 'payment' && (
            <div className="px-4 pb-4 pt-1 space-y-2.5 bg-stone-50/70">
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
                      className={`min-h-[38px] px-3 py-1.5 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 cursor-pointer transition ${
                        active
                          ? 'bg-stone-950 text-white border-stone-950'
                          : 'bg-white border-stone-200 text-stone-700 hover:border-stone-400'
                      }`}
                    >
                      <span className="truncate">{method}</span>
                      {active && <Check className="w-3.5 h-3.5 shrink-0" />}
                    </button>
                  );
                })}
              </div>
              {(settings.easypaisaNumber || settings.jazzcashNumber) && (
                <div className="rounded-xl bg-white border border-stone-200 p-3 text-[11px] text-stone-600 space-y-1">
                  {settings.easypaisaNumber && (
                    <div>
                      <span className="font-semibold text-emerald-700">EasyPaisa:</span>{' '}
                      <span className="font-mono">{settings.easypaisaNumber}</span>{' '}
                      ({settings.easypaisaTitle || settings.name})
                    </div>
                  )}
                  {settings.jazzcashNumber && (
                    <div>
                      <span className="font-semibold text-rose-700">JazzCash:</span>{' '}
                      <span className="font-mono">{settings.jazzcashNumber}</span>{' '}
                      ({settings.jazzcashTitle || settings.name})
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* 5. About Restaurant */}
        <div>
          <button
            type="button"
            onClick={() => setOpenSection(openSection === 'about' ? null : 'about')}
            className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-stone-50 transition cursor-pointer"
          >
            <span className="flex items-center gap-3 min-w-0">
              <Info className="w-4 h-4 text-stone-500 shrink-0" />
              <span className="text-sm font-medium text-stone-900 truncate">About {settings.name || 'Dera Shanwari'}</span>
            </span>
            {openSection === 'about' ? (
              <ChevronDown className="w-4 h-4 text-stone-400 shrink-0" />
            ) : (
              <ChevronRight className="w-4 h-4 text-stone-400 shrink-0" />
            )}
          </button>

          {openSection === 'about' && (
            <div className="px-4 pb-4 pt-1 bg-stone-50/70">
              <div className="rounded-xl bg-white border border-stone-200 p-3.5 text-xs text-stone-600 space-y-2 leading-relaxed">
                <p className="font-bold text-stone-950 text-sm">
                  {settings.name || 'Dera Shanwari'} ({settings.urduName || 'ڈیرہ شنواری'})
                </p>
                <p>
                  Authentic Shanwari Karahi, charcoal BBQ, fresh tandoor naan, and fast food prepared fresh to order for dine-in, takeaway, and doorstep delivery.
                </p>
                <div className="flex items-center gap-2 text-stone-600 pt-1">
                  <Clock className="w-3.5 h-3.5 text-stone-500 shrink-0" />
                  <span>Hours: {settings.openingHours || '12:00 PM – 2:00 AM'}</span>
                </div>
                {settings.address && (
                  <div className="flex items-start gap-2 text-stone-600">
                    <Building2 className="w-3.5 h-3.5 text-stone-500 shrink-0 mt-0.5" />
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
            className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-stone-50 transition cursor-pointer"
          >
            <span className="flex items-center gap-3 min-w-0">
              <MessageCircle className="w-4 h-4 text-stone-500 shrink-0" />
              <span className="text-sm font-medium text-stone-900 truncate">Contact Us</span>
            </span>
            {openSection === 'contact' ? (
              <ChevronDown className="w-4 h-4 text-stone-400 shrink-0" />
            ) : (
              <ChevronRight className="w-4 h-4 text-stone-400 shrink-0" />
            )}
          </button>

          {openSection === 'contact' && (
            <div className="px-4 pb-4 pt-1 bg-stone-50/70">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {whatsappNum ? (
                  <a
                    href={`https://wa.me/${whatsappNum}?text=${encodeURIComponent(
                      'Assalam-o-Alaikum Dera Shanwari! I have a question about my order.',
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[38px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center justify-center gap-2"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>WhatsApp Support</span>
                  </a>
                ) : (
                  <div className="min-h-[38px] px-3.5 rounded-xl bg-stone-100 text-stone-500 text-xs font-medium flex items-center justify-center">
                    WhatsApp not configured
                  </div>
                )}
                {phoneNum ? (
                  <a
                    href={`tel:${normalizePkPhone(phoneNum)}`}
                    className="min-h-[38px] px-3.5 rounded-xl bg-stone-900 hover:bg-stone-800 text-white text-xs font-semibold flex items-center justify-center gap-2"
                  >
                    <Phone className="w-3.5 h-3.5" />
                    <span>Call {phoneNum}</span>
                  </a>
                ) : (
                  <div className="min-h-[38px] px-3.5 rounded-xl bg-stone-100 text-stone-500 text-xs font-medium flex items-center justify-center">
                    Phone not configured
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
            className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-stone-50 transition cursor-pointer"
          >
            <span className="flex items-center gap-3 min-w-0">
              <Shield className="w-4 h-4 text-stone-500 shrink-0" />
              <span className="text-sm font-medium text-stone-900 truncate">Privacy Policy</span>
            </span>
            {openSection === 'privacy' ? (
              <ChevronDown className="w-4 h-4 text-stone-400 shrink-0" />
            ) : (
              <ChevronRight className="w-4 h-4 text-stone-400 shrink-0" />
            )}
          </button>

          {openSection === 'privacy' && (
            <div className="px-4 pb-4 pt-1 bg-stone-50/70">
              <div className="rounded-xl bg-white border border-stone-200 p-3.5 text-xs text-stone-600 space-y-2 leading-relaxed">
                <p className="font-bold text-stone-900">Dera Shanwari Privacy Policy</p>
                <p>
                  We collect only the information needed to prepare and deliver your food: your name, phone number, delivery address, optional email, and optional GPS coordinates when you choose to share them.
                </p>
                <p>
                  Your profile, favorites, and recent orders are stored locally on your device for offline access and faster checkout. You can clear your local profile at any time from Settings.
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
            className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-stone-50 transition cursor-pointer"
          >
            <span className="flex items-center gap-3 min-w-0">
              <FileText className="w-4 h-4 text-stone-500 shrink-0" />
              <span className="text-sm font-medium text-stone-900 truncate">Terms &amp; Conditions</span>
            </span>
            {openSection === 'terms' ? (
              <ChevronDown className="w-4 h-4 text-stone-400 shrink-0" />
            ) : (
              <ChevronRight className="w-4 h-4 text-stone-400 shrink-0" />
            )}
          </button>

          {openSection === 'terms' && (
            <div className="px-4 pb-4 pt-1 bg-stone-50/70">
              <div className="rounded-xl bg-white border border-stone-200 p-3.5 text-xs text-stone-600 space-y-2 leading-relaxed">
                <p className="font-bold text-stone-900">Terms &amp; Conditions</p>
                <p>
                  1. All prices are in Pakistani Rupees (PKR). Menu availability and prices shown while offline are cached and confirmed when back online.
                </p>
                <p>
                  2. Daily Offers are valid strictly within their published start and expiry times while available.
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
          ref={staffPortalsRef}
          data-testid="customer-staff-portals-section"
          className="px-4 py-3.5 space-y-3"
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
            <span className="flex items-center gap-3">
              <Shield className="w-4 h-4 text-stone-500 shrink-0" />
              <span className="text-sm font-medium text-stone-900">Staff portals</span>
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
                <div className="rounded-xl border border-stone-200 bg-stone-50/80 px-3 py-2 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 min-w-0 text-[11px] text-stone-600">
                    <span className="truncate font-medium">{normalizedStaffEmail}</span>
                    <button
                      type="button"
                      onClick={() => void handleSwitchStaffAccount()}
                      className="font-semibold text-[var(--ds-accent-text)] hover:underline whitespace-nowrap cursor-pointer"
                    >
                      Switch account
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-[11px] text-stone-500">
                      {staffAuthLoading ? (
                        'Checking access...'
                      ) : effectiveRolesList.length > 0 ? (
                        <>
                          Role:{' '}
                          <strong className="text-stone-900 capitalize">
                            {effectiveRolesList.join(', ')}
                          </strong>
                        </>
                      ) : (
                        <strong className="text-rose-700">No role assigned</strong>
                      )}
                    </span>
                    {!staffAuthLoading && (
                      <span
                        className={`text-[10px] font-bold uppercase tracking-wide ${
                          allowedPortalSet.size > 0 ? 'text-emerald-700' : 'text-stone-500'
                        }`}
                      >
                        {allowedPortalSet.size > 0
                          ? `${allowedPortalSet.size} portal${allowedPortalSet.size > 1 ? 's' : ''} allowed`
                          : 'Access locked'}
                      </span>
                    )}
                  </div>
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
                  const allowed = isStaffUserVerified && !staffAuthLoading && allowedPortalSet.has(key);
                  const locked = isStaffUserVerified && !staffAuthLoading && !allowedPortalSet.has(key);
                  return (
                    <div
                      key={key}
                      className={`rounded-xl border transition ${
                        allowed
                          ? 'border-emerald-300 bg-emerald-50/70'
                          : locked
                            ? 'border-stone-200 bg-stone-50'
                            : 'border-stone-200 bg-white'
                      }`}
                    >
                      <button
                        type="button"
                        data-testid={`staff-portal-tile-${key}`}
                        disabled={signingInGoogle}
                        onMouseEnter={() => prefetchPortalChunk(key as FastSessionPortal)}
                        onFocus={() => prefetchPortalChunk(key as FastSessionPortal)}
                        onClick={() => void handlePortalTileTap({key, label})}
                        className={`w-full min-h-[44px] px-3 py-2 flex items-center justify-between gap-2 text-xs font-semibold cursor-pointer disabled:opacity-60 ${
                          allowed
                            ? 'text-emerald-950'
                            : locked
                              ? 'text-stone-400'
                              : 'text-stone-900'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <Icon className={`w-3.5 h-3.5 shrink-0 ${allowed ? 'text-emerald-700' : ''}`} />
                          <span className="truncate">{label}</span>
                        </span>
                        {allowed ? (
                          <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-emerald-700 shrink-0">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Open</span>
                          </span>
                        ) : locked ? (
                          <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-stone-400 shrink-0">
                            <Lock className="w-3 h-3" />
                            <span>Locked</span>
                          </span>
                        ) : null}
                      </button>
                      {allowed && (
                        <a
                          href={`/?mode=${key}`}
                          data-testid={`staff-portal-standalone-${key}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (googleUser) {
                              saveFastSessionMarker({
                                uid: googleUser.uid,
                                email: normalizedStaffEmail,
                                role: isOwnerVerified ? 'owner' : staffAuthRecord?.role || key,
                                portal: key as FastSessionPortal,
                              });
                            }
                          }}
                          className="flex items-center justify-center gap-1 border-t border-emerald-200/80 px-2 py-1.5 text-[10px] font-semibold text-emerald-800 hover:bg-emerald-100/70 rounded-b-xl transition"
                        >
                          <ExternalLink className="w-3 h-3 shrink-0" />
                          <span>Full screen / Install</span>
                        </a>
                      )}
                    </div>
                  );
                })}
              </div>

              {isStaffUserVerified && !staffAuthLoading && (
                <div
                  data-testid="staff-permissions-summary"
                  className="rounded-xl border border-stone-200 bg-white px-3 py-2.5 space-y-2"
                >
                  <p className="text-[11px] font-semibold text-stone-700">
                    Permissions for this Gmail
                  </p>
                  <div className="flex flex-wrap gap-x-3 gap-y-1.5">
                    {permissionBadges.map(({key, label}) => {
                      const isGranted = effectivePermissionsMap[key] === true;
                      return (
                        <span
                          key={key}
                          className={`inline-flex items-center gap-1 text-[11px] ${
                            isGranted ? 'text-emerald-700 font-semibold' : 'text-stone-400'
                          }`}
                        >
                          {isGranted ? (
                            <CheckCircle2 className="w-3 h-3 shrink-0" />
                          ) : (
                            <XCircle className="w-3 h-3 shrink-0" />
                          )}
                          <span>{label}</span>
                        </span>
                      );
                    })}
                  </div>
                </div>
              )}

              {portalAccessError && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 flex items-center gap-2"
                >
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                  <span>{portalAccessError.message}</span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* 10. Logout / Clear Local Profile */}
        <div>
          {!confirmClear ? (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="w-full px-4 py-3.5 text-left text-sm font-medium text-rose-600 hover:bg-rose-50/50 flex items-center gap-3 cursor-pointer transition"
            >
              <LogOut className="w-4 h-4 shrink-0" />
              <span>Logout / Clear Local Profile</span>
            </button>
          ) : (
            <div className="p-4 bg-rose-50/70 space-y-2.5">
              <p className="text-xs text-rose-800 font-medium">
                Sign out and clear your saved profile, addresses, favorites, and local order history from this device?
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={clearing}
                  onClick={() => void handleConfirmClearProfile()}
                  className="flex-1 min-h-[36px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {clearing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                  <span>Confirm Clear</span>
                </button>
                <button
                  type="button"
                  disabled={clearing}
                  onClick={() => setConfirmClear(false)}
                  className="px-4 min-h-[36px] rounded-xl bg-white border border-stone-200 text-stone-700 text-xs font-medium cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Subtle footer developer info link */}
      <div className="pt-2 text-center space-y-3" data-testid="customer-about-developer-section">
        <button
          type="button"
          data-testid="about-developer-toggle"
          aria-expanded={openSection === 'developer'}
          onClick={() => setOpenSection(openSection === 'developer' ? null : 'developer')}
          className="text-[11px] text-[var(--ds-text-muted)] hover:text-[var(--ds-text)] underline underline-offset-2 transition cursor-pointer"
        >
          Developer info
        </button>
        {openSection === 'developer' && (
          <div className="text-left">
            <AboutDeveloperSection
              initialLanguage={settings.language === 'ur' ? 'ur' : 'en'}
            />
          </div>
        )}
      </div>
    </section>
  );
};
