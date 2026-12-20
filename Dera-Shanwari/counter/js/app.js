import { collection, onSnapshot } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js';
import { db } from './firebase.js';
import { loginCounterGoogle, logoutCounter, subscribeCounterPermission, watchCounterAuth } from './auth.js';
import { createPosController } from './pos.js';
import { createTablesController } from './tables.js';
import { createOrdersController } from './orders.js';
import { createRidersController } from './riders.js';

const state = {
  user: null,
  access: null,
  menuItems: [],
  tables: [],
  orders: [],
  riders: [],
  assignments: [],
};

let unsubs = [];
let permUnsub = null;
let toastTimer = null;

function showToast(message) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = message;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
}

const ridersCtrl = createRidersController({ getState: () => state, showToast });
const tablesCtrl = createTablesController({ getState: () => state, showToast });
const ordersCtrl = createOrdersController({
  getState: () => state,
  showToast,
  onAssignRider: (orderId, riderId) => ridersCtrl.assignRiderToOrder(orderId, riderId),
});
const posCtrl = createPosController({ getState: () => state, showToast });

function refreshAll() {
  tablesCtrl.render();
  ordersCtrl.render();
  ridersCtrl.render();
  posCtrl.refresh();
}

function stopListeners() {
  unsubs.forEach((fn) => {
    try {
      fn();
    } catch {}
  });
  unsubs = [];
}

function stopPermWatcher() {
  if (permUnsub) {
    try {
      permUnsub();
    } catch {}
    permUnsub = null;
  }
}

function startListeners() {
  stopListeners();
  const bind = (colName, key) => {
    unsubs.push(
      onSnapshot(
        collection(db, colName),
        (snap) => {
          state[key] = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          refreshAll();
        },
        (err) => showToast(`Sync warning (${colName}): ${err.code || err.message}`),
      ),
    );
  };
  bind('menuItems', 'menuItems');
  bind('tables', 'tables');
  bind('orders', 'orders');
  bind('riders', 'riders');
  bind('riderAssignments', 'assignments');
}

function switchTab(tab) {
  document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('.tab-view').forEach((v) => v.classList.toggle('active', v.dataset.view === tab));
}

document.querySelectorAll('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

document.addEventListener('click', (e) => {
  const close = e.target.closest('[data-close-modal]');
  if (close) {
    document.getElementById(close.dataset.closeModal)?.classList.add('hidden');
  }
});

document.getElementById('theme-toggle')?.addEventListener('click', () => {
  document.documentElement.classList.toggle('dark');
  localStorage.setItem('ds_counter_theme', document.documentElement.classList.contains('dark') ? 'dark' : 'light');
});
if (localStorage.getItem('ds_counter_theme') === 'light') {
  document.documentElement.classList.remove('dark');
}

const loginBtn = document.getElementById('google-login-btn');
const loginError = document.getElementById('login-error');
loginBtn?.addEventListener('click', async () => {
  loginError.classList.add('hidden');
  loginBtn.disabled = true;
  try {
    await loginCounterGoogle();
  } catch (err) {
    loginError.textContent = err?.message || 'Sign-in failed.';
    loginError.classList.remove('hidden');
  } finally {
    loginBtn.disabled = false;
  }
});

document.getElementById('signout-btn')?.addEventListener('click', async () => {
  stopPermWatcher();
  stopListeners();
  await logoutCounter();
});

watchCounterAuth((user, access) => {
  const loginScreen = document.getElementById('login-screen');
  const shell = document.getElementById('counter-shell');
  stopPermWatcher();
  if (!user || !access.allowed) {
    stopListeners();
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
  document.getElementById('counter-user-meta').textContent = `${access.name} · ${access.role.replace('_', ' ')}`;
  loginScreen.classList.add('hidden');
  shell.classList.remove('hidden');
  startListeners();
  permUnsub = subscribeCounterPermission(user, (nextAccess) => {
    if (!nextAccess.allowed) {
      stopPermWatcher();
      stopListeners();
      state.user = null;
      state.access = null;
      shell.classList.add('hidden');
      loginScreen.classList.remove('hidden');
      loginError.textContent = nextAccess.reason || 'Access revoked by Admin.';
      loginError.classList.remove('hidden');
      logoutCounter().catch(() => {});
      return;
    }
    state.access = nextAccess;
    document.getElementById('counter-user-meta').textContent = `${nextAccess.name} · ${nextAccess.role.replace('_', ' ')}`;
  });
});
