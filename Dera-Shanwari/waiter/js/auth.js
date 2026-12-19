import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js';
import { doc, getDoc } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js';
import { auth, db, authPersistenceReady, SUPER_ADMIN_EMAIL } from './firebase.js';

const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt: 'select_account' });

export async function verifyWaiterAccess(user) {
  if (!user || !user.emailVerified) {
    return { allowed: false, reason: 'Verified Google account required.' };
  }
  const email = String(user.email || '').trim().toLowerCase();
  if (email === SUPER_ADMIN_EMAIL) {
    return { allowed: true, role: 'super_admin', email, name: user.displayName || 'Super Admin' };
  }

  // Check authorizedEmails first
  try {
    const emailSnap = await getDoc(doc(db, 'authorizedEmails', email));
    if (emailSnap.exists()) {
      const data = emailSnap.data() || {};
      const roles = Array.isArray(data.roles)
        ? data.roles.map((r) => String(r).toLowerCase())
        : data.role
          ? [String(data.role).toLowerCase()]
          : [];
      if (data.active === true && !data.revokedAt && roles.includes('waiter')) {
        return { allowed: true, role: 'waiter', email, name: data.name || user.displayName || email };
      }
    }
  } catch {}

  // Fallback: approved waiter profile in waiters/{uid}
  const waiterSnap = await getDoc(doc(db, 'waiters', user.uid));
  if (waiterSnap.exists() && waiterSnap.data()?.status === 'approved') {
    return { allowed: true, role: 'waiter', email, name: waiterSnap.data()?.name || user.displayName || email };
  }

  return { allowed: false, reason: `${email} is not approved as a Waiter.` };
}

export function watchWaiterAuth(onChange) {
  return onAuthStateChanged(auth, async (user) => {
    if (!user) {
      onChange(null, { allowed: false });
      return;
    }
    try {
      const access = await verifyWaiterAccess(user);
      onChange(user, access);
    } catch (err) {
      onChange(user, { allowed: false, reason: err?.message || 'Permission check failed.' });
    }
  });
}

export async function loginWaiterGoogle() {
  await authPersistenceReady;
  const res = await signInWithPopup(auth, provider);
  const access = await verifyWaiterAccess(res.user);
  if (!access.allowed) {
    await signOut(auth);
    throw new Error(access.reason || 'Access denied.');
  }
  return { user: res.user, access };
}

export async function logoutWaiter() {
  await signOut(auth);
}
