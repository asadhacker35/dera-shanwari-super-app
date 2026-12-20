import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js';
import { doc, getDoc, onSnapshot, updateDoc } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js';
import { auth, db, authPersistenceReady, SUPER_ADMIN_EMAIL, COUNTER_ROLES } from './firebase.js';

const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt: 'select_account' });

export function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function evaluateCounterDoc(data, email, user) {
  if (!data || data.active !== true || data.status !== 'active') {
    return { allowed: false, role: null, reason: `${email} access is ${data?.status || 'inactive'}.` };
  }
  if (data.uid && String(data.uid).trim() !== '' && data.uid !== user.uid) {
    return { allowed: false, role: null, reason: `${email} is bound to a different Firebase Auth UID.` };
  }
  const roles = Array.isArray(data.roles)
    ? data.roles.map((r) => String(r).toLowerCase())
    : data.role
      ? [String(data.role).toLowerCase()]
      : [];
  const matched = roles.find((r) => COUNTER_ROLES.includes(r));
  if (!matched) {
    return { allowed: false, role: null, reason: `${email} does not have Counter/Cashier/Manager/Kitchen role.` };
  }
  return {
    allowed: true,
    role: matched,
    roles,
    permissions: data.permissions && typeof data.permissions === 'object' ? data.permissions : {},
    email,
    name: data.name || user.displayName || email,
  };
}

export async function verifyCounterAccess(user) {
  if (!user || !user.emailVerified) {
    return { allowed: false, role: null, reason: 'Verified Google account required.' };
  }
  const email = normalizeEmail(user.email);
  if (email === SUPER_ADMIN_EMAIL) {
    return { allowed: true, role: 'super_admin', roles: ['owner'], permissions: {}, email, name: user.displayName || 'Super Admin' };
  }
  const ref = doc(db, 'authorizedEmails', email);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    return { allowed: false, role: null, reason: `${email} is not authorized for the Counter Portal.` };
  }
  const data = snap.data() || {};
  const result = evaluateCounterDoc(data, email, user);
  if (result.allowed) {
    const nowIso = new Date().toISOString();
    updateDoc(ref, {
      uid: user.uid,
      photoUrl: user.photoURL || data.photoUrl || '',
      lastLoginAt: nowIso,
      lastActivityAt: nowIso,
      updatedAt: nowIso,
    }).catch(() => {});
  }
  return result;
}

export function subscribeCounterPermission(user, onUpdate) {
  const email = normalizeEmail(user?.email);
  if (!user || !email || email === SUPER_ADMIN_EMAIL) return () => {};
  return onSnapshot(
    doc(db, 'authorizedEmails', email),
    (snap) => {
      if (!snap.exists()) {
        onUpdate({ allowed: false, reason: `${email} authorization was removed by Admin.` });
        return;
      }
      onUpdate(evaluateCounterDoc(snap.data() || {}, email, user));
    },
    () => {
      onUpdate({ allowed: false, reason: 'Permission verification denied. Access revoked.' });
    },
  );
}

export function watchCounterAuth(onChange) {
  return onAuthStateChanged(auth, async (user) => {
    if (!user) {
      onChange(null, { allowed: false });
      return;
    }
    try {
      const access = await verifyCounterAccess(user);
      onChange(user, access);
    } catch (err) {
      onChange(user, { allowed: false, reason: err?.message || 'Permission check failed.' });
    }
  });
}

export async function loginCounterGoogle() {
  await authPersistenceReady;
  const res = await signInWithPopup(auth, provider);
  const access = await verifyCounterAccess(res.user);
  if (!access.allowed) {
    await signOut(auth);
    throw new Error(access.reason || 'Access denied.');
  }
  return { user: res.user, access };
}

export async function logoutCounter() {
  await signOut(auth);
}
