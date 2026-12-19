/**
 * Customer Website main controller (ES module).
 */
import { signInCustomerGoogle, signOutCustomer, watchCustomerAuth } from './auth.js';
import {
  addItemToCart,
  addOfferToCart,
  computeCartTotals,
  readCart,
  renderCartView,
  updateCartQty,
  writeCart,
} from './cart.js';
import {
  captureCurrentGps,
  flushCustomerOfflineQueue,
  readOfflineQueue,
  submitCustomerOrder,
} from './checkout.js';
import { escapeHtml } from './firebase.js';
import {
  loadPublicStoreSettings,
  readCachedCatalog,
  renderCategoryChips,
  renderMenuCards,
  renderOfferCards,
  subscribePublicMenu,
  writeCachedCatalog,
} from './menu.js';
import {
  readOrderHistory,
  renderOrderHistoryList,
  renderTrackingCard,
  saveOrderToHistory,
  subscribeOrderTracking,
} from './orders.js';

const cached = readCachedCatalog();
const state = {
  view: 'home',
  orderType: 'delivery',
  categoryId: 'all',
  search: '',
  settings: cached.settings || {},
  categories: cached.categories || [],
  items: cached.items || [],
  offers: cached.offers || [],
  cart: readCart(),
  history: readOrderHistory(),
  user: null,
  gps: null,
  activeTrackId: '',
  trackUnsub: null,
};

const $ = (id) => document.getElementById(id);

function showToast(msg) {
  const el = $('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.add('hidden'), 3200);
}

function setView(viewName) {
  state.view = viewName;
  document.querySelectorAll('[data-view]').forEach((el) => {
    el.classList.toggle('active', el.dataset.view === viewName);
  });
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.nav === viewName);
  });
  if (viewName === 'cart') renderCart();
  if (viewName === 'orders') renderOrders();
}

function setOrderType(type) {
  state.orderType = type;
  document.querySelectorAll('[data-order-type]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.orderType === type);
  });
  $('dinein-fields').classList.toggle('hidden', type !== 'dine_in');
  $('delivery-fields').classList.toggle('hidden', type !== 'delivery');
  renderCart();
}

function renderCatalog() {
  renderCategoryChips($('category-tabs'), state.categories, state.categoryId, (id) => {
    state.categoryId = id;
    renderCatalog();
  });
  renderOfferCards($('offers-section'), $('offers-grid'), state.offers, (offer) => {
    state.cart = addOfferToCart(state.cart, offer);
    writeCart(state.cart);
    renderCart();
    showToast(`Added deal: ${offer.title}`);
  });
  renderMenuCards($('menu-grid'), state.items, state.search, state.categoryId, (item) => {
    state.cart = addItemToCart(state.cart, item);
    writeCart(state.cart);
    renderCart();
    showToast(`Added ${item.name}`);
  });
}

function renderCart() {
  const totals = computeCartTotals(state.cart, state.orderType, state.settings);
  $('header-cart-count').textContent = String(totals.totalQty);
  $('nav-cart-count').textContent = String(totals.totalQty);
  renderCartView($('cart-items'), $('cart-totals'), state.cart, totals, (key, delta) => {
    state.cart = updateCartQty(state.cart, key, delta);
    writeCart(state.cart);
    renderCart();
  });
}

function renderOrders() {
  const qLen = readOfflineQueue().length;
  const badge = $('queued-count-badge');
  badge.classList.toggle('hidden', qLen === 0);
  badge.textContent = `${qLen} queued offline`;
  renderOrderHistoryList($('orders-history-list'), state.history, (orderId) => {
    startTracking(orderId);
  });
}

function startTracking(orderId) {
  state.activeTrackId = orderId;
  if (state.trackUnsub) state.trackUnsub();
  const uid = state.user?.uid || '';
  if (!uid) {
    showToast('Sign in or place an order first to track live updates.');
    return;
  }
  state.trackUnsub = subscribeOrderTracking(orderId, uid, (data) => {
    renderTrackingCard($('tracking-panel'), data);
  });
}

function updateNetworkBadge() {
  const el = $('net-badge');
  const online = navigator.onLine;
  el.textContent = online ? 'Online' : 'Offline';
  el.className = `status-dot ${online ? 'status-online' : 'status-offline'}`;
  if (online) {
    flushCustomerOfflineQueue()
      .then((count) => {
        if (count > 0) {
          showToast(`Synced ${count} offline order(s)!`);
          renderOrders();
        }
      })
      .catch(() => {});
  }
}

function initTheme() {
  const saved = localStorage.getItem('ds_theme_mode') || 'light';
  document.documentElement.classList.toggle('dark', saved === 'dark');
  $('theme-toggle').addEventListener('click', () => {
    const isDark = document.documentElement.classList.toggle('dark');
    localStorage.setItem('ds_theme_mode', isDark ? 'dark' : 'light');
  });
}

function initEvents() {
  document.querySelectorAll('[data-nav]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.preventDefault();
      setView(el.dataset.nav);
    });
  });
  document.querySelectorAll('[data-order-type]').forEach((btn) => {
    btn.addEventListener('click', () => setOrderType(btn.dataset.orderType));
  });
  $('menu-search').addEventListener('input', (e) => {
    state.search = e.target.value;
    renderCatalog();
  });
  $('payment-method').addEventListener('change', (e) => {
    const isDigital = ['EasyPaisa', 'JazzCash', 'Bank Transfer'].includes(e.target.value);
    $('digital-payment-fields').classList.toggle('hidden', !isDigital);
  });
  $('share-gps-btn').addEventListener('click', async () => {
    $('gps-status').textContent = 'Getting GPS location...';
    try {
      state.gps = await captureCurrentGps();
      $('gps-status').textContent = `Pinned (±${state.gps.accuracy}m)`;
      const link = $('gps-map-link');
      link.href = state.gps.mapUrl;
      link.classList.remove('hidden');
      $('clear-gps-btn').classList.remove('hidden');
    } catch (err) {
      $('gps-status').textContent = err.message;
    }
  });
  $('clear-gps-btn').addEventListener('click', () => {
    state.gps = null;
    $('gps-status').textContent = '';
    $('gps-map-link').classList.add('hidden');
    $('clear-gps-btn').classList.add('hidden');
  });

  const handleGoogleSignIn = async () => {
    try {
      await signInCustomerGoogle();
      showToast('Signed in with Google.');
    } catch (err) {
      showToast(err.message || 'Sign-in cancelled.');
    }
  };
  $('auth-btn').addEventListener('click', () => {
    if (state.user && !state.user.isAnonymous) setView('account');
    else void handleGoogleSignIn();
  });
  $('account-signin-btn').addEventListener('click', () => void handleGoogleSignIn());
  $('account-signout-btn').addEventListener('click', async () => {
    await signOutCustomer();
    showToast('Signed out.');
  });

  $('checkout-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('checkout-error');
    const btn = $('place-order-btn');
    errEl.classList.add('hidden');
    btn.disabled = true;
    btn.textContent = 'Submitting...';
    try {
      const totals = computeCartTotals(state.cart, state.orderType, state.settings);
      const result = await submitCustomerOrder({
        lines: state.cart,
        totals,
        orderType: state.orderType,
        customerName: $('cust-name').value,
        customerPhone: $('cust-phone').value,
        tableNumber: $('dinein-table').value,
        guestCount: $('dinein-guests').value,
        deliveryAddress: $('cust-address').value,
        gps: state.gps,
        paymentMethod: $('payment-method').value,
        transactionId: $('payment-tid').value,
        note: $('order-note').value,
      });
      state.history = saveOrderToHistory({
        id: result.orderDoc.id,
        orderNumber: result.orderDoc.orderNumber,
        orderType: result.orderDoc.orderType,
        paymentMethod: result.orderDoc.paymentMethod,
        totalPkr: result.orderDoc.totalPkr,
        status: 'pending',
        pendingSync: result.savedOffline,
        createdAt: result.orderDoc.createdAt,
      });
      state.cart = [];
      writeCart(state.cart);
      $('payment-tid').value = '';
      $('order-note').value = '';
      renderCart();
      setView('orders');
      if (!result.savedOffline) startTracking(result.orderDoc.id);
      showToast(
        result.savedOffline
          ? `Order ${result.orderDoc.orderNumber} saved offline & queued.`
          : `Order ${result.orderDoc.orderNumber} placed!`,
      );
    } catch (err) {
      errEl.textContent = err.message || 'Unable to submit order.';
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Place Order';
    }
  });

  window.addEventListener('online', updateNetworkBadge);
  window.addEventListener('offline', updateNetworkBadge);
}

async function init() {
  initTheme();
  initEvents();
  updateNetworkBadge();

  // Check QR table URL parameter (?table=5)
  const params = new URLSearchParams(window.location.search);
  const qrTable = params.get('table') || params.get('t');
  if (qrTable) {
    $('dinein-table').value = qrTable;
    setOrderType('dine_in');
  } else {
    setOrderType('delivery');
  }

  renderCatalog();
  renderCart();
  renderOrders();

  watchCustomerAuth((user) => {
    state.user = user;
    const isGoogle = Boolean(user && !user.isAnonymous);
    $('auth-btn').textContent = isGoogle ? 'Account' : 'Sign In';
    $('account-signout-btn').classList.toggle('hidden', !isGoogle);
    $('account-signin-btn').classList.toggle('hidden', isGoogle);
    $('account-summary').textContent = isGoogle
      ? `Signed in as ${user.displayName || user.email || 'Customer'}`
      : 'Ordering as guest (anonymous session created automatically on checkout).';
    if (state.activeTrackId && user?.uid) startTracking(state.activeTrackId);
  });

  const storeSettings = await loadPublicStoreSettings();
  if (storeSettings && Object.keys(storeSettings).length > 0) {
    state.settings = storeSettings;
    $('store-status-label').textContent = storeSettings.name || 'Restaurant & Fast Food';
    $('restaurant-info').innerHTML = `
      <div><strong>${escapeHtml(storeSettings.name || 'Dera Shanwari')}</strong></div>
      <div>${escapeHtml(storeSettings.address || '')}</div>
      <div>Phone: ${escapeHtml(storeSettings.phone || storeSettings.officialWhatsApp || '')}</div>
      <div>Hours: ${escapeHtml(storeSettings.openingHours || '')}</div>
    `;
    renderCart();
  }

  subscribePublicMenu({
    onCategories: (categories) => {
      state.categories = categories;
      writeCachedCatalog(state);
      renderCatalog();
    },
    onItems: (items) => {
      state.items = items;
      writeCachedCatalog(state);
      renderCatalog();
    },
    onOffers: (offers) => {
      state.offers = offers;
      writeCachedCatalog(state);
      renderCatalog();
    },
  });
}

void init();
