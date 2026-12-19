import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  updateDoc,
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js';
import { db, escapeHtml, formatPkr } from './firebase.js';

export function subscribeOrders(onUpdate, onError) {
  const q = query(collection(db, 'orders'), orderBy('createdAt', 'desc'), limit(200));
  return onSnapshot(
    q,
    (snap) => onUpdate(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
    (err) => onError && onError(err),
  );
}

export async function updateOrderStatus(orderId, status, actorEmail) {
  const nowIso = new Date().toISOString();
  await updateDoc(doc(db, 'orders', orderId), { status, updatedBy: actorEmail, updatedAt: nowIso });
  await updateDoc(doc(db, 'publicOrderTracking', orderId), { status, updatedAt: nowIso }).catch(() => {});
}

export async function deleteOrderByAdmin(orderId) {
  await deleteDoc(doc(db, 'orders', orderId));
  await deleteDoc(doc(db, 'publicOrderTracking', orderId)).catch(() => {});
}

export function renderOrdersTable(container, orders, search, statusFilter, { onStatus, onDelete }) {
  const q = String(search || '').trim().toLowerCase();
  const filtered = orders.filter((o) => {
    if (statusFilter !== 'all' && o.status !== statusFilter) return false;
    if (!q) return true;
    return (
      String(o.orderNumber || '').toLowerCase().includes(q) ||
      String(o.customerName || '').toLowerCase().includes(q) ||
      String(o.tableLabel || '').toLowerCase().includes(q)
    );
  });

  if (filtered.length === 0) {
    container.innerHTML = '<p class="muted small">No orders match this filter.</p>';
    return;
  }

  container.innerHTML = `
    <table>
      <thead><tr><th>Order #</th><th>Channel</th><th>Customer / Table</th><th>Payment</th><th>Total</th><th>Status</th><th>Actions</th></tr></thead>
      <tbody>
        ${filtered
          .map(
            (o) => `<tr>
              <td><strong>#${escapeHtml(o.orderNumber || o.id)}</strong></td>
              <td>${escapeHtml(o.channel || '')}</td>
              <td>${escapeHtml(o.tableLabel || o.customerName || '-')}</td>
              <td>${escapeHtml(o.paymentMethod || '')} (${escapeHtml(o.paymentStatus || '')})</td>
              <td>${formatPkr(o.totalPkr)}</td>
              <td>
                <select class="input" data-order-status="${escapeHtml(o.id)}">
                  ${['pending', 'accepted', 'preparing', 'ready', 'dispatched', 'delivered', 'completed', 'cancelled']
                    .map((s) => `<option value="${s}" ${o.status === s ? 'selected' : ''}>${s}</option>`)
                    .join('')}
                </select>
              </td>
              <td><button type="button" class="btn btn-danger btn-sm" data-delete-order="${escapeHtml(o.id)}">Delete</button></td>
            </tr>`,
          )
          .join('')}
      </tbody>
    </table>
  `;

  container.querySelectorAll('[data-order-status]').forEach((sel) => {
    sel.addEventListener('change', () => onStatus(sel.dataset.orderStatus, sel.value));
  });
  container.querySelectorAll('[data-delete-order]').forEach((btn) => {
    btn.addEventListener('click', () => onDelete(btn.dataset.deleteOrder));
  });
}
