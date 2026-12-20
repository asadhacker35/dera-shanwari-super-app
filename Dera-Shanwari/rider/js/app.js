import { collection, onSnapshot, query, where } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js';
import { db } from './firebase.js';
import { loginRiderGoogle, logoutRider, subscribeRiderPermission, watchRiderAuth } from './auth.js';
import {
  advanceAssignment,
  markCashCollected,
  renderActiveDeliveries,
  shareRiderGps,
  submitCashToCounter,
  toggleRiderOnline,
} from './deliveries.js';
import { renderRiderReports } from './reports.js';

const state = {
  user: null,
  access: null,
  assignments: [],
  isOnline: false,
};

let unsub = null;
let permUnsub = null;
let toastTimer = null;

function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3000);
}

function renderAll() {
  renderActiveDeliveries(document.getElementById('deliveries-list'), state.assignments);
  renderRiderReports(
    document.getElementById('rider-kpi-grid'),
    document.getElementById('rider-history-list'),
    state.assignments,
  );
  const toggleBtn = document.getElementById('online-toggle-btn');
  toggleBtn.textContent = state.isOnline ? 'Online (Tap to Pause)' : 'Go Online';
}

function stopListener() {
  if (unsub) {
    try {
      unsub();
    } catch {}
    unsub = null;
  }
}

function stopPermWatcher() {
  if (permUnsub) {
    try {
      permUnsub();
    } catch {}
    permUnsub = null;
  }
}

function startListener(uid) {
  stopListener();
  const q = query(collection(db, 'riderAssignments'), where('riderId', '==', uid));
  unsub = onSnapshot(
    q,
    (snap) => {
      state.assignments = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderAll();
    },
    (err) => showToast(`Sync warning: ${err.code || err.message}`),
  );
}

document.querySelectorAll('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tab = btn.dataset.tab;
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    document.querySelectorAll('.tab-view').forEach((v) => v.classList.toggle('active', v.dataset.view === tab));
  });
});

document.getElementById('deliveries-list').addEventListener('click', async (e) => {
  const stepBtn = e.target.closest('[data-step-id]');
  const collectBtn = e.target.closest('[data-collect-id]');
  try {
    if (stepBtn) {
      const a = state.assignments.find((x) => x.id === stepBtn.dataset.stepId);
      if (!a) return;
      await advanceAssignment(a, stepBtn.dataset.nextStatus, stepBtn.dataset.ts);
      showToast(`Status updated → ${stepBtn.dataset.nextStatus.replace(/_/g, ' ')}`);
    } else if (collectBtn) {
      const a = state.assignments.find((x) => x.id === collectBtn.dataset.collectId);
      if (!a) return;
      await markCashCollected(a);
      showToast('Cash marked as with rider.');
    }
  } catch (err) {
    showToast(`Action failed: ${err?.message || 'Permission error'}`);
  }
});

document.getElementById('rider-history-list').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-submit-cod]');
  if (!btn) return;
  const a = state.assignments.find((x) => x.id === btn.dataset.submitCod);
  if (!a) return;
  try {
    await submitCashToCounter(a);
    showToast('COD marked submitted to counter!');
  } catch (err) {
    showToast(`Submit failed: ${err?.message || 'Permission error'}`);
  }
});

document.getElementById('online-toggle-btn').addEventListener('click', async () => {
  if (!state.user) return;
  try {
    const next = !state.isOnline;
    await toggleRiderOnline(state.user.uid, next);
    state.isOnline = next;
    renderAll();
    showToast(next ? 'You are now Online.' : 'You are now Offline.');
  } catch (err) {
    showToast(`Status error: ${err?.message || 'Profile missing or permission denied'}`);
  }
});

document.getElementById('gps-share-btn').addEventListener('click', async () => {
  if (!state.user) return;
  try {
    await shareRiderGps(state.user.uid);
    state.isOnline = true;
    renderAll();
    showToast('GPS location shared!');
  } catch (err) {
    showToast(`GPS error: ${err?.message || 'Failed'}`);
  }
});

const loginBtn = document.getElementById('google-login-btn');
const loginError = document.getElementById('login-error');
loginBtn.addEventListener('click', async () => {
  loginError.classList.add('hidden');
  loginBtn.disabled = true;
  try {
    await loginRiderGoogle();
  } catch (err) {
    loginError.textContent = err?.message || 'Sign-in failed.';
    loginError.classList.remove('hidden');
  } finally {
    loginBtn.disabled = false;
  }
});
document.getElementById('signout-btn').addEventListener('click', async () => {
  stopPermWatcher();
  stopListener();
  await logoutRider();
});

watchRiderAuth((user, access) => {
  const loginScreen = document.getElementById('login-screen');
  const shell = document.getElementById('rider-shell');
  stopPermWatcher();
  if (!user || !access.allowed) {
    stopListener();
    state.user = null;
    state.access = null;
    shell.classList.add('hidden');
    loginScreen.classList.remove('hidden');
    if (user && access.reason) {
      loginError.textContent = access.reason;
      loginError.classList.remove('hidden');
    }
    return;
  }
  state.user = user;
  state.access = access;
  state.isOnline = Boolean(access.riderProfile?.isOnline);
  document.getElementById('rider-user-meta').textContent = `${access.name} · ${access.role}`;
  loginScreen.classList.add('hidden');
  shell.classList.remove('hidden');
  renderAll();
  startListener(user.uid);
  permUnsub = subscribeRiderPermission(user, access.riderProfile, (nextAccess) => {
    if (!nextAccess.allowed) {
      stopPermWatcher();
      stopListener();
      state.user = null;
      state.access = null;
      shell.classList.add('hidden');
      loginScreen.classList.remove('hidden');
      loginError.textContent = nextAccess.reason || 'Access revoked by Admin.';
      loginError.classList.remove('hidden');
      logoutRider().catch(() => {});
      return;
    }
    state.access = nextAccess;
    document.getElementById('rider-user-meta').textContent = `${nextAccess.name} · ${nextAccess.role}`;
  });
});
