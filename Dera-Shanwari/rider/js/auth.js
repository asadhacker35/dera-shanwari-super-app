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

function evaluateRiderEmailDoc(data, email, user, riderProfile) {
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
  if (!roles.includes('rider') && !roles.includes('manager')) {
    return { allowed: false, revoked: true, reason: `${email} does not hold the Rider role.` };
  }
  return {
    allowed: true,
    role: roles.includes('rider') ? 'rider' : 'manager',
    email,
    name: data.name || riderProfile?.name || user.displayName || email,
    riderProfile,
  };
}

export async function verifyRiderAccess(user) {
  if (!user || !user.emailVerified) {
    return { allowed: false, reason: 'Verified Google account required.' };
  }
  const email = normalizeEmail(user.email);
  if (email === SUPER_ADMIN_EMAIL) {
    return { allowed: true, role: 'super_admin', email, name: user.displayName || 'Super Admin', riderProfile: null };
  }

  let riderProfile = null;
  try {
    const rSnap = await getDoc(doc(db, 'riders', user.uid));
    if (rSnap.exists()) {
      riderProfile = { id: rSnap.id, ...rSnap.data() };
    }
  } catch {}

  try {
    const emailRef = doc(db, 'authorizedEmails', email);
    const eSnap = await getDoc(emailRef);
    if (eSnap.exists()) {
      const data = eSnap.data() || {};
      const result = evaluateRiderEmailDoc(data, email, user, riderProfile);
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

  if (riderProfile && riderProfile.status === 'approved') {
    return { allowed: true, role: 'rider', email, name: riderProfile.name || user.displayName || email, riderProfile };
  }

  return { allowed: false, reason: `${email} is not approved as a Rider.` };
}

export function subscribeRiderPermission(user, riderProfile, onUpdate) {
  const email = normalizeEmail(user?.email);
  if (!user || !email || email === SUPER_ADMIN_EMAIL) return () => {};
  return onSnapshot(
    doc(db, 'authorizedEmails', email),
    (snap) => {
      if (!snap.exists()) return;
      onUpdate(evaluateRiderEmailDoc(snap.data() || {}, email, user, riderProfile));
    },
    () => {
      onUpdate({ allowed: false, reason: 'Permission verification denied. Access revoked.' });
    },
  );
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
