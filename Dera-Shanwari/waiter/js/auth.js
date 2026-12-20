import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js';
import { doc, getDoc, onSnapshot, updateDoc } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js';
import { auth, db, authPersistenceReady, SUPER_ADMIN_EMAIL } from './firebase.js';

const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt: 'select_account' });

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function evaluateWaiterEmailDoc(data, email, user) {
  if (!data || data.active !== true || data.status !== 'active') {
    return { allowed: false, revoked: true, reason: `${email} access is ${data?.status || 'revoked'}.` };
  }
  if (data.uid && String(data.uid).trim() !== '' && data.uid !== user.uid) {
    return { allowed: false, revoked: true, reason: `${email} is bound to a different Firebase Auth UID.` };
  }
  const roles = Array.isArray(data.roles)
    ? data.roles.map((r) => String(r).toLowerCase())
    : data.role
      ? [String(data.role).toLowerCase()]
      : [];
  if (!roles.includes('waiter') && !roles.includes('manager')) {
    return { allowed: false, revoked: true, reason: `${email} does not hold the Waiter role.` };
  }
  return {
    allowed: true,
    role: roles.includes('waiter') ? 'waiter' : 'manager',
    email,
    name: data.name || user.displayName || email,
  };
}

export async function verifyWaiterAccess(user) {
  if (!user || !user.emailVerified) {
    return { allowed: false, reason: 'Verified Google account required.' };
  }
  const email = normalizeEmail(user.email);
  if (email === SUPER_ADMIN_EMAIL) {
    return { allowed: true, role: 'super_admin', email, name: user.displayName || 'Super Admin' };
  }

  try {
    const emailRef = doc(db, 'authorizedEmails', email);
    const emailSnap = await getDoc(emailRef);
    if (emailSnap.exists()) {
      const data = emailSnap.data() || {};
      const result = evaluateWaiterEmailDoc(data, email, user);
      if (!result.allowed) return result;
      const nowIso = new Date().toISOString();
      updateDoc(emailRef, {
        uid: user.uid,
        photoUrl: user.photoURL || data.photoUrl || '',
        lastLoginAt: nowIso,
        lastActivityAt: nowIso,
        updatedAt: nowIso,
      }).catch(() => {});
      return result;
    }
  } catch {}

  const waiterSnap = await getDoc(doc(db, 'waiters', user.uid));
  if (waiterSnap.exists() && waiterSnap.data()?.status === 'approved') {
    return { allowed: true, role: 'waiter', email, name: waiterSnap.data()?.name || user.displayName || email };
  }

  return { allowed: false, reason: `${email} is not approved as a Waiter.` };
}

export function subscribeWaiterPermission(user, onUpdate) {
  const email = normalizeEmail(user?.email);
  if (!user || !email || email === SUPER_ADMIN_EMAIL) return () => {};
  return onSnapshot(
    doc(db, 'authorizedEmails', email),
    (snap) => {
      if (!snap.exists()) return;
      onUpdate(evaluateWaiterEmailDoc(snap.data() || {}, email, user));
    },
    () => {
      onUpdate({ allowed: false, reason: 'Permission verification denied. Access revoked.' });
    },
  );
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
