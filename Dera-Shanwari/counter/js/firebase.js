import { initializeApp, getApp, getApps } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-app.js';
import { getAuth, browserLocalPersistence, setPersistence } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js';
import { initializeFirestore, getFirestore, memoryLocalCache } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js';

export const FIREBASE_CONFIG = {
  projectId: 'gen-lang-client-0720723059',
  appId: '1:1062585678016:web:0287b16466c046ec4a1525',
  apiKey: 'AIzaSyA-iOJ7Sx0pENh5EKh3gPSYEnibjIGVdnA',
  authDomain: 'gen-lang-client-0720723059.firebaseapp.com',
  storageBucket: 'gen-lang-client-0720723059.firebasestorage.app',
  messagingSenderId: '1062585678016',
};

export const FIRESTORE_DATABASE_ID = 'ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693';
export const SUPER_ADMIN_EMAIL = 'derashanwariresturantfastfood@gmail.com';
export const COUNTER_ROLES = ['manager', 'counter', 'cashier', 'kitchen'];

export const app = getApps().length > 0 ? getApp() : initializeApp(FIREBASE_CONFIG);
export const db = (() => {
  try {
    return initializeFirestore(app, { localCache: memoryLocalCache() }, FIRESTORE_DATABASE_ID);
  } catch {
    return getFirestore(app, FIRESTORE_DATABASE_ID);
  }
})();
export const auth = getAuth(app);
export const authPersistenceReady = setPersistence(auth, browserLocalPersistence).catch(() => {});

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatPkr(amount) {
  return `Rs ${Math.round(Number(amount) || 0).toLocaleString('en-PK')}`;
}

export function buildGoogleMapsUrl(lat, lng) {
  if (typeof lat !== 'number' || typeof lng !== 'number') return '';
  return `https://www.google.com/maps?q=${encodeURIComponent(`${lat},${lng}`)}`;
}

export function generateOrderNumber(prefix = 'DS') {
  const stamp = Date.now().toString(36).toUpperCase().slice(-5);
  const rand = Math.floor(10 + Math.random() * 89);
  return `${prefix}-${stamp}${rand}`;
}
