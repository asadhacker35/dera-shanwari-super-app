import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js';
import { doc, getDoc } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js';
import { auth, db, authPersistenceReady, SUPER_ADMIN_EMAIL, COUNTER_ROLES } from './firebase.js';

const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt: 'select_account' });

export function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

export async function verifyCounterAccess(user) {
  if (!user || !user.emailVerified) {
    return { allowed: false, role: null, reason: 'Verified Google account required.' };
  }
  const email = normalizeEmail(user.email);
  if (email === SUPER_ADMIN_EMAIL) {
    return { allowed: true, role: 'super_admin', email, name: user.displayName || 'Super Admin' };
  }
  const snap = await getDoc(doc(db, 'authorizedEmails', email));
  if (!snap.exists()) {
    return { allowed: false, role: null, reason: `${email} is not authorized for the Counter Portal.` };
  }
  const data = snap.data() || {};
  if (data.active !== true || data.revokedAt) {
    return { allowed: false, role: null, reason: `${email} access is inactive or revoked.` };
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
  return { allowed: true, role: matched, email, name: data.name || user.displayName || email };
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
