import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js';
import { auth, authPersistenceReady, SUPER_ADMIN_EMAIL } from './firebase.js';

const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt: 'select_account' });

export function isSuperAdminUser(user) {
  return Boolean(
    user &&
      user.emailVerified &&
      String(user.email || '').trim().toLowerCase() === SUPER_ADMIN_EMAIL,
  );
}

export function watchAdminAuth(onChange) {
  return onAuthStateChanged(auth, (user) => {
    onChange(user, isSuperAdminUser(user));
  });
}

export async function loginAdminGoogle() {
  await authPersistenceReady;
  const res = await signInWithPopup(auth, provider);
  if (!isSuperAdminUser(res.user)) {
    const deniedEmail = res.user?.email || 'unknown account';
    await signOut(auth);
    throw new Error(`Access Denied: ${deniedEmail} is not the Master Super Admin account.`);
  }
  return res.user;
}

export async function logoutAdmin() {
  await signOut(auth);
}
