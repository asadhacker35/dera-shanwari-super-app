import { doc, getDoc, setDoc } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js';
import { db } from './firebase.js';

export async function loadSettings() {
  const snap = await getDoc(doc(db, 'publicSettings', 'default'));
  return snap.exists() ? snap.data() : {};
}

export async function saveSettings(patch) {
  const nowIso = new Date().toISOString();
  await Promise.all([
    setDoc(doc(db, 'publicSettings', 'default'), { ...patch, updatedAt: nowIso }, { merge: true }),
    setDoc(doc(db, 'restaurantSettings', 'default'), { ...patch, updatedAt: nowIso }, { merge: true }),
  ]);
}
