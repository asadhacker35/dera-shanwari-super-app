import { doc, serverTimestamp, writeBatch } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js';
import { buildGoogleMapsUrl, db, escapeHtml, formatPkr } from './firebase.js';
import { printBill, printKot } from './printing.js';

const STATUS_FLOW = ['pending', 'accepted', 'preparing', 'ready', 'dispatched', 'delivered', 'completed'];

export function createOrdersController({ getState, showToast, onAssignRider }) {
  const listEl = document.getElementById('orders-list');
  const filterEl = document.getElementById('orders-status-filter');
  const badgeEl = document.getElementById('badge-orders');
  const historyList = document.getElementById('history-list');
  const historySearch = document.getElementById('history-search');

  async function advanceOrderStatus(order, nextStatus) {
    const state = getState();
    try {
      const batch = writeBatch(db);
      const patch = {
        status: nextStatus,
        updatedBy: state.access?.email || 'counter',
        updatedAt: serverTimestamp(),
      };
      if (nextStatus === 'accepted') {
        patch.acceptedAt = serverTimestamp();
        patch.acceptedBy = state.access?.email || 'counter';
      } else if (nextStatus === 'ready') {
        patch.readyAt = serverTimestamp();
        patch.readyBy = state.access?.email || 'counter';
      } else if (nextStatus === 'dispatched') {
        patch.dispatchedAt = serverTimestamp();
      } else if (nextStatus === 'delivered') {
        patch.deliveredAt = serverTimestamp();
      } else if (nextStatus === 'completed') {
        patch.completedAt = serverTimestamp();
        patch.completedBy = state.access?.email || 'counter';
        patch.paymentStatus = 'paid';
        patch.paidPkr = Number(order.totalPkr) || 0;
        patch.remainingBalancePkr = 0;
      }
      batch.update(doc(db, 'orders', order.id), patch);
      const nextPaymentStatus = nextStatus === 'completed' ? 'paid' : (order.paymentStatus || 'unpaid');
      batch.set(
        doc(db, 'publicOrderTracking', order.id),
        {
          id: order.id,
          orderNumber: order.orderNumber || order.id,
          orderType: order.orderType || 'delivery',
          status: nextStatus,
          paymentMethod: order.paymentMethod || 'Cash on Delivery',
          paymentStatus: nextPaymentStatus,
          totalPkr: Number(order.totalPkr) || 0,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
      await batch.commit();
      showToast(`Order #${order.orderNumber} → ${nextStatus.toUpperCase()}`);
    } catch (err) {
      showToast(`Status update failed: ${err?.message || 'Permission error'}`);
    }
  }

  function renderQueue() {
    const state = getState();
    const filter = filterEl.value;
    // STRICT ISOLATION: Dine-in table orders stay strictly in Tables, NEVER here.
    const nonTableActive = (state.orders || []).filter(
      (o) => o.orderType !== 'dine_in' && !['completed', 'cancelled'].includes(o.status),
    );
    badgeEl.textContent = String(nonTableActive.length);
    badgeEl.classList.toggle('hidden', nonTableActive.length === 0);

    const visible =
      filter === 'active' ? nonTableActive : nonTableActive.filter((o) => o.status === filter);
    const approvedRiders = (state.riders || []).filter((r) => r.status === 'approved');

    if (!visible.length) {
      listEl.innerHTML = '<div class="card muted small">No non-table orders in this queue.</div>';
      return;
    }

    listEl.innerHTML = visible
      .map((order) => {
        const idx = STATUS_FLOW.indexOf(order.status);
        const nextStatus = idx >= 0 && idx < STATUS_FLOW.length - 1 ? STATUS_FLOW[idx + 1] : null;
        const mapsUrl = buildGoogleMapsUrl(order.deliveryLat, order.deliveryLng);
        return `
          <article class="order-card">
            <div class="order-card-head">
              <div>
                <strong>#${escapeHtml(order.orderNumber || order.id)}</strong>
                <div class="small muted">${escapeHtml(String(order.orderType || '').toUpperCase())} · ${escapeHtml(order.customerName || 'Guest')}</div>
                ${order.customerPhone ? `<div class="small muted">${escapeHtml(order.customerPhone)}</div>` : ''}
                ${order.deliveryAddress ? `<div class="small muted">${escapeHtml(order.deliveryAddress)}</div>` : ''}
                ${mapsUrl ? `<a class="small" style="color:var(--info)" href="${escapeHtml(mapsUrl)}" target="_blank" rel="noopener">Open Maps Pin</a>` : ''}
              </div>
              <span class="status-chip ${escapeHtml(order.status)}">${escapeHtml(order.status)}</span>
            </div>
            <ul class="order-items">
              ${(order.items || []).map((it) => `<li>${escapeHtml(it.quantity || 1)}x ${escapeHtml(it.name || 'Item')}</li>`).join('')}
            </ul>
            <div class="total-line">
              <span class="small muted">${escapeHtml(String(order.paymentMethod || 'cash').toUpperCase())}</span>
              <strong>${escapeHtml(formatPkr(order.totalPkr))}</strong>
            </div>
            ${
              order.orderType === 'delivery'
                ? `<div class="inline-actions">
                     <select class="input" data-rider-select="${escapeHtml(order.id)}">
                       <option value="">${order.riderName ? `Assigned: ${escapeHtml(order.riderName)}` : 'Select approved rider...'}</option>
                       ${approvedRiders
                         .map(
                           (r) =>
                             `<option value="${escapeHtml(r.id)}" ${order.riderId === r.id ? 'selected' : ''}>${escapeHtml(r.name)}${r.isOnline ? ' (Online)' : ''}</option>`,
                         )
                         .join('')}
                     </select>
                     <button type="button" class="btn btn-info btn-sm" data-assign-btn="${escapeHtml(order.id)}">Assign</button>
                   </div>`
                : ''
            }
            <div class="inline-actions">
              ${nextStatus ? `<button type="button" class="btn btn-primary btn-sm" data-next-order="${escapeHtml(order.id)}" data-next-status="${escapeHtml(nextStatus)}">Mark ${escapeHtml(nextStatus)}</button>` : ''}
              <button type="button" class="btn btn-outline btn-sm" data-kot-order="${escapeHtml(order.id)}">KOT</button>
              <button type="button" class="btn btn-outline btn-sm" data-bill-order="${escapeHtml(order.id)}">Bill</button>
            </div>
          </article>`;
      })
      .join('');
  }

  function renderHistory() {
    const q = historySearch.value.trim().toLowerCase();
    const rows = (getState().orders || []).filter((o) => {
      if (!['completed', 'cancelled'].includes(o.status)) return false;
      if (!q) return true;
      return `${o.orderNumber} ${o.customerName} ${o.tableLabel}`.toLowerCase().includes(q);
    });
    if (!rows.length) {
      historyList.innerHTML = '<div class="muted small">No completed or cancelled orders yet.</div>';
      return;
    }
    historyList.innerHTML = `
      <table>
        <thead><tr><th>Order #</th><th>Type</th><th>Guest / Table</th><th>Status</th><th>Total</th><th>Print</th></tr></thead>
        <tbody>
          ${rows
            .slice(0, 100)
            .map(
              (o) => `
              <tr>
                <td>#${escapeHtml(o.orderNumber || o.id)}</td>
                <td>${escapeHtml(o.orderType)}</td>
                <td>${escapeHtml(o.tableLabel || o.customerName || '-')}</td>
                <td><span class="status-chip ${escapeHtml(o.status)}">${escapeHtml(o.status)}</span></td>
                <td>${escapeHtml(formatPkr(o.totalPkr))}</td>
                <td><button type="button" class="btn btn-outline btn-sm" data-hist-bill="${escapeHtml(o.id)}">Bill</button></td>
              </tr>`,
            )
            .join('')}
        </tbody>
      </table>`;
  }

  listEl.addEventListener('click', (e) => {
    const nextBtn = e.target.closest('[data-next-order]');
    const kotBtn = e.target.closest('[data-kot-order]');
    const billBtn = e.target.closest('[data-bill-order]');
    const assignBtn = e.target.closest('[data-assign-btn]');
    const orders = getState().orders || [];
    if (nextBtn) {
      const order = orders.find((o) => o.id === nextBtn.dataset.nextOrder);
      if (order) advanceOrderStatus(order, nextBtn.dataset.nextStatus);
    } else if (kotBtn) {
      const order = orders.find((o) => o.id === kotBtn.dataset.kotOrder);
      if (order) printKot(order);
    } else if (billBtn) {
      const order = orders.find((o) => o.id === billBtn.dataset.billOrder);
      if (order) printBill(order);
    } else if (assignBtn) {
      const orderId = assignBtn.dataset.assignBtn;
      const sel = listEl.querySelector(`[data-rider-select="${orderId}"]`);
      const riderId = sel?.value || '';
      if (!riderId) {
        showToast('Choose an approved rider first.');
        return;
      }
      onAssignRider(orderId, riderId);
    }
  });
  historyList.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-hist-bill]');
    if (!btn) return;
    const order = (getState().orders || []).find((o) => o.id === btn.dataset.histBill);
    if (order) printBill(order);
  });
  filterEl.addEventListener('change', renderQueue);
  historySearch.addEventListener('input', renderHistory);

  return {
    render() {
      renderQueue();
      renderHistory();
    },
  };
}
