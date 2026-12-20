import { collection, onSnapshot, query, where } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js';
import { db, escapeHtml, formatPkr } from './firebase.js';
import { loginWaiterGoogle, logoutWaiter, subscribeWaiterPermission, watchWaiterAuth } from './auth.js';
import { findTableOrder, renderWaiterTables } from './tables.js';
import { flushOfflineWaiterQueue, renderWaiterHistory, submitWaiterOrder } from './orders.js';
import { readOfflineQueue } from './offline.js';
import { printWaiterSlip } from './printing.js';

const state = {
  user: null,
  access: null,
  tables: [],
  menuItems: [],
  orders: [],
  selectedTableId: null,
  cart: [],
};

let unsubs = [];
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

function updateOfflineBadge() {
  const count = readOfflineQueue().length;
  const badge = document.getElementById('offline-badge');
  badge.textContent = `Offline Queue: ${count}`;
  badge.classList.toggle('hidden', count === 0);
}

function switchTab(tab) {
  document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('.tab-view').forEach((v) => v.classList.toggle('active', v.dataset.view === tab));
}

function renderMenu() {
  const q = document.getElementById('menu-search').value.trim().toLowerCase();
  const items = state.menuItems.filter((i) => i.available !== false && (!q || String(i.name || '').toLowerCase().includes(q)));
  const grid = document.getElementById('waiter-menu-grid');
  grid.innerHTML = items.length
    ? items
        .map(
          (i) => `
          <button type="button" class="menu-item-btn" data-add-item="${escapeHtml(i.id)}">
            <strong>${escapeHtml(i.name || 'Item')}</strong>
            <span style="color:var(--primary);font-weight:700">${escapeHtml(formatPkr(i.pricePkr ?? i.price ?? 0))}</span>
          </button>`,
        )
        .join('')
    : '<div class="card muted small">No dishes found.</div>';
}

function renderTicket() {
  const table = state.tables.find((t) => t.id === state.selectedTableId);
  const existing = table ? findTableOrder(table, state.orders) : null;
  document.getElementById('selected-table-banner').textContent = table
    ? `Table ${table.number}${existing ? ` (Add-on to #${existing.orderNumber})` : ' (New Ticket)'}`
    : 'Select a table from the Tables tab';
  document.getElementById('ticket-title').textContent = existing ? `Add-On — Table ${table.number}` : table ? `New — Table ${table.number}` : 'Dine-In Ticket';
  document.getElementById('preview-bill-btn').classList.toggle('hidden', !existing);

  const list = document.getElementById('ticket-items');
  if (!state.cart.length) {
    list.innerHTML = '<div class="small muted">Tap menu items to add to this order.</div>';
  } else {
    list.innerHTML = state.cart
      .map(
        (it, idx) => `
        <div class="cart-row">
          <div><strong>${escapeHtml(it.name)}</strong><div class="small muted">${escapeHtml(formatPkr(it.unitPricePkr))}</div></div>
          <div class="qty-ctrl">
            <button type="button" class="btn btn-outline btn-sm" data-dec="${idx}">-</button>
            <strong>${it.quantity}</strong>
            <button type="button" class="btn btn-outline btn-sm" data-inc="${idx}">+</button>
          </div>
        </div>`,
      )
      .join('');
  }
  const sum = state.cart.reduce((s, it) => s + it.unitPricePkr * it.quantity, 0);
  document.getElementById('ticket-total').textContent = formatPkr(sum);
}

function refreshAll() {
  renderWaiterTables(document.getElementById('waiter-tables-grid'), state.tables, state.orders);
  renderMenu();
  renderTicket();
  renderWaiterHistory(document.getElementById('waiter-history-list'), state.orders, state.user?.uid);
  updateOfflineBadge();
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
  unsubs.push(
    onSnapshot(collection(db, 'tables'), (snap) => {
      state.tables = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      refreshAll();
    }),
  );
  unsubs.push(
    onSnapshot(collection(db, 'menuItems'), (snap) => {
      state.menuItems = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      refreshAll();
    }),
  );
  // Strictly query dine_in orders to satisfy Firestore waiter list rule
  unsubs.push(
    onSnapshot(query(collection(db, 'orders'), where('orderType', '==', 'dine_in')), (snap) => {
      state.orders = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      refreshAll();
    }),
  );
}

document.querySelectorAll('.nav-btn').forEach((btn) => btn.addEventListener('click', () => switchTab(btn.dataset.tab)));
document.getElementById('menu-search').addEventListener('input', renderMenu);
document.getElementById('waiter-tables-grid').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-pick-table]');
  if (!btn) return;
  state.selectedTableId = btn.dataset.pickTable;
  state.cart = [];
  refreshAll();
  switchTab('order');
});
document.getElementById('waiter-menu-grid').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-add-item]');
  if (!btn) return;
  const item = state.menuItems.find((i) => i.id === btn.dataset.addItem);
  if (!item) return;
  const price = Number(item.pricePkr ?? item.price ?? 0);
  const found = state.cart.find((c) => c.itemId === item.id);
  if (found) found.quantity += 1;
  else state.cart.push({ itemId: item.id, name: item.name || 'Item', unitPricePkr: price, quantity: 1 });
  renderTicket();
});
document.getElementById('ticket-items').addEventListener('click', (e) => {
  const inc = e.target.closest('[data-inc]');
  const dec = e.target.closest('[data-dec]');
  if (inc) state.cart[Number(inc.dataset.inc)].quantity += 1;
  if (dec) {
    const idx = Number(dec.dataset.dec);
    state.cart[idx].quantity -= 1;
    if (state.cart[idx].quantity <= 0) state.cart.splice(idx, 1);
  }
  renderTicket();
});
document.getElementById('preview-bill-btn').addEventListener('click', () => {
  const table = state.tables.find((t) => t.id === state.selectedTableId);
  const ord = table ? findTableOrder(table, state.orders) : null;
  if (ord) printWaiterSlip(ord, 'BILL PREVIEW');
});
document.getElementById('submit-order-btn').addEventListener('click', async () => {
  const table = state.tables.find((t) => t.id === state.selectedTableId);
  if (!table) {
    showToast('Select a table first.');
    return;
  }
  if (!state.cart.length) {
    showToast('Add at least one dish.');
    return;
  }
  const btn = document.getElementById('submit-order-btn');
  btn.disabled = true;
  try {
    const res = await submitWaiterOrder({
      table,
      existingOrder: findTableOrder(table, state.orders),
      cart: state.cart,
      notes: document.getElementById('ticket-notes').value.trim(),
      state,
    });
    state.cart = [];
    document.getElementById('ticket-notes').value = '';
    refreshAll();
    showToast(res.queued ? 'Saved offline — will auto-sync when online!' : 'Order sent to kitchen!');
  } catch (err) {
    showToast(`Failed: ${err?.message || 'Permission error'}`);
  } finally {
    btn.disabled = false;
  }
});

window.addEventListener('online', async () => {
  if (!state.user || !state.access?.allowed) return;
  const count = await flushOfflineWaiterQueue(state);
  if (count > 0) showToast(`Synced ${count} offline order(s)!`);
  updateOfflineBadge();
});

document.getElementById('theme-toggle').addEventListener('click', () => {
  document.documentElement.classList.toggle('dark');
});

const loginBtn = document.getElementById('google-login-btn');
const loginError = document.getElementById('login-error');
loginBtn.addEventListener('click', async () => {
  loginError.classList.add('hidden');
  loginBtn.disabled = true;
  try {
    await loginWaiterGoogle();
  } catch (err) {
    loginError.textContent = err?.message || 'Sign-in failed.';
    loginError.classList.remove('hidden');
  } finally {
    loginBtn.disabled = false;
  }
});
document.getElementById('signout-btn').addEventListener('click', async () => {
  stopPermWatcher();
  stopListeners();
  await logoutWaiter();
});

watchWaiterAuth((user, access) => {
  const loginScreen = document.getElementById('login-screen');
  const shell = document.getElementById('waiter-shell');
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
  document.getElementById('waiter-user-meta').textContent = `${access.name} · ${access.role}`;
  loginScreen.classList.add('hidden');
  shell.classList.remove('hidden');
  startListeners();
  permUnsub = subscribeWaiterPermission(user, (nextAccess) => {
    if (!nextAccess.allowed) {
      stopPermWatcher();
      stopListeners();
      state.user = null;
      state.access = null;
      shell.classList.add('hidden');
      loginScreen.classList.remove('hidden');
      loginError.textContent = nextAccess.reason || 'Access revoked by Admin.';
      loginError.classList.remove('hidden');
      logoutWaiter().catch(() => {});
      return;
    }
    state.access = nextAccess;
    document.getElementById('waiter-user-meta').textContent = `${nextAccess.name} · ${nextAccess.role}`;
  });
  flushOfflineWaiterQueue(state).then((c) => {
    if (c > 0) showToast(`Synced ${c} offline order(s)!`);
    updateOfflineBadge();
  });
});
