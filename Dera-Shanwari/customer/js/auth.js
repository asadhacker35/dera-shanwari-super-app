/**
 * Customer Authentication module:
 * - Supports Google Sign-In for returning customers.
 * - Automatically signs in guests anonymously for Firestore-secured online ordering.
 */
import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInAnonymously,
  signInWithPopup,
  signOut,
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js';
import { auth, authPersistenceReady } from './firebase.js';

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export function watchCustomerAuth(callback) {
  return onAuthStateChanged(auth, (user) => {
    callback(user || null);
  });
}

export async function signInCustomerGoogle() {
  await authPersistenceReady;
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutCustomer() {
  await signOut(auth);
}

export async function ensureCustomerAuthUid() {
  await authPersistenceReady;
  if (typeof auth.authStateReady === 'function') {
    await auth.authStateReady();
  }
  let current = auth.currentUser;
  if (!current) {
    try {
      const cred = await signInAnonymously(auth);
      current = cred.user;
    } catch (err) {
      const code = err && typeof err === 'object' ? String(err.code || '') : '';
      if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') {
        throw new Error(
          'Guest checkout sign-in is disabled in Firebase Console. Enable Authentication -> Sign-in method -> Anonymous, or sign in with Google.',
        );
      }
      throw err;
    }
  }
  const actorEmail =
    current.emailVerified && current.email
      ? current.email.toLowerCase()
      : `customer:${current.uid}`;
  return { uid: current.uid, actorEmail, user: current };
}
