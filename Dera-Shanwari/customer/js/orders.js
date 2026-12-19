/**
 * Customer Order History & Live Tracking module.
 */
import { doc, onSnapshot } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js';
import { db, escapeHtml, formatPkr } from './firebase.js';

const HISTORY_KEY = 'ds_customer_orders_history_v1';

export function readOrderHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveOrderToHistory(summary) {
  const prev = readOrderHistory().filter((o) => o.id !== summary.id);
  const next = [summary, ...prev].slice(0, 30);
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function subscribeOrderTracking(orderId, customerUid, onUpdate) {
  if (!orderId || !customerUid) return () => {};
  return onSnapshot(
    doc(db, 'publicOrderTracking', orderId),
    (snap) => {
      if (snap.exists()) onUpdate({ id: snap.id, ...snap.data() });
    },
    () => {},
  );
}

export function renderTrackingCard(container, tracking) {
  if (!tracking) {
    container.classList.add('hidden');
    container.innerHTML = '';
    return;
  }
  container.classList.remove('hidden');
  container.innerHTML = `
    <div class="section-head">
      <h3>Live Tracking · #${escapeHtml(tracking.orderNumber || tracking.id)}</h3>
      <span class="badge badge-ok">${escapeHtml(String(tracking.status || 'pending').toUpperCase())}</span>
    </div>
    <p class="small muted">Type: ${escapeHtml(tracking.orderType || '')} · Payment: ${escapeHtml(tracking.paymentMethod || '')} (${escapeHtml(tracking.paymentStatus || '')})</p>
    <p class="small"><strong>Total: ${formatPkr(tracking.totalPkr)}</strong>${tracking.riderName ? ` · Rider: ${escapeHtml(tracking.riderName)}` : ''}</p>
  `;
}

export function renderOrderHistoryList(container, orders, onTrack) {
  if (!orders || orders.length === 0) {
    container.innerHTML = `<div class="empty-state">No orders placed on this device yet.</div>`;
    return;
  }
  container.innerHTML = orders
    .map(
      (o) => `
      <div class="card">
        <div class="section-head">
          <strong>#${escapeHtml(o.orderNumber || o.id)}</strong>
          <span class="badge ${o.pendingSync ? 'badge-warn' : 'badge-accent'}">${o.pendingSync ? 'Queued Offline' : escapeHtml(String(o.status || 'pending').toUpperCase())}</span>
        </div>
        <p class="small muted">${escapeHtml(o.orderType)} · ${escapeHtml(o.paymentMethod)} · ${formatPkr(o.totalPkr)}</p>
        <div class="inline-actions" style="margin-top:8px;">
          <button type="button" class="btn btn-outline btn-sm" data-track-order="${escapeHtml(o.id)}">Track Live</button>
        </div>
      </div>
    `,
    )
    .join('');

  container.querySelectorAll('[data-track-order]').forEach((btn) => {
    btn.addEventListener('click', () => onTrack(btn.dataset.trackOrder));
  });
}
