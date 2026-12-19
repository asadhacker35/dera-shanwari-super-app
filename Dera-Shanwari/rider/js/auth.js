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

export async function verifyRiderAccess(user) {
  if (!user || !user.emailVerified) {
    return { allowed: false, reason: 'Verified Google account required.' };
  }
  const email = String(user.email || '').trim().toLowerCase();
  if (email === SUPER_ADMIN_EMAIL) {
    return { allowed: true, role: 'super_admin', email, name: user.displayName || 'Super Admin', riderProfile: null };
  }

  let riderProfile = null;
  try {
    const rSnap = await getDoc(doc(db, 'riders', user.uid));
    if (rSnap.exists()) {
      riderProfile = { id: rSnap.id, ...rSnap.data() };
      if (riderProfile.status === 'approved') {
        return { allowed: true, role: 'rider', email, name: riderProfile.name || user.displayName || email, riderProfile };
      }
    }
  } catch {}

  try {
    const eSnap = await getDoc(doc(db, 'authorizedEmails', email));
    if (eSnap.exists()) {
      const data = eSnap.data() || {};
      const roles = Array.isArray(data.roles)
        ? data.roles.map((r) => String(r).toLowerCase())
        : data.role
          ? [String(data.role).toLowerCase()]
          : [];
      if (data.active === true && !data.revokedAt && roles.includes('rider')) {
        return { allowed: true, role: 'rider', email, name: data.name || user.displayName || email, riderProfile };
      }
    }
  } catch {}

  return { allowed: false, reason: `${email} is not approved as a Rider.` };
}

export function watchRiderAuth(onChange) {
  return onAuthStateChanged(auth, async (user) => {
    if (!user) {
      onChange(null, { allowed: false });
      return;
    }
    try {
      const access = await verifyRiderAccess(user);
      onChange(user, access);
    } catch (err) {
      onChange(user, { allowed: false, reason: err?.message || 'Permission check failed.' });
    }
  });
}

export async function loginRiderGoogle() {
  await authPersistenceReady;
  const res = await signInWithPopup(auth, provider);
  const access = await verifyRiderAccess(res.user);
  if (!access.allowed) {
    await signOut(auth);
    throw new Error(access.reason || 'Access denied.');
  }
  return { user: res.user, access };
}

export async function logoutRider() {
  await signOut(auth);
}
