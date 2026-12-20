import { doc, runTransaction, serverTimestamp } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js';
import { db, escapeHtml, formatPkr } from './firebase.js';

export function createRidersController({ getState, showToast }) {
  const ridersEl = document.getElementById('riders-list');
  const codEl = document.getElementById('cod-handovers-list');

  async function assignRiderToOrder(orderId, riderId) {
    const state = getState();
    try {
      await runTransaction(db, async (tx) => {
        const orderRef = doc(db, 'orders', orderId);
        const riderRef = doc(db, 'riders', riderId);
        const assignRef = doc(db, 'riderAssignments', `assign_${orderId}`);

        const [orderSnap, riderSnap] = await Promise.all([tx.get(orderRef), tx.get(riderRef)]);
        if (!orderSnap.exists()) throw new Error('Order not found.');
        if (!riderSnap.exists()) throw new Error('Rider profile not found.');
        const rider = riderSnap.data();
        if (rider.status !== 'approved') throw new Error('Selected rider is not approved.');

        const order = orderSnap.data();
        if (order.orderType !== 'delivery') throw new Error('Only delivery orders can be assigned to a rider.');

        const itemsSummary = (order.items || [])
          .map((it) => `${it.quantity || 1}x ${it.name || 'Item'}`)
          .join(', ')
          .slice(0, 300);

        tx.set(
          assignRef,
          {
            id: `assign_${orderId}`,
            orderId,
            orderNumber: order.orderNumber || orderId,
            riderId,
            riderName: rider.name || 'Rider',
            riderPhone: rider.phone || null,
            customerName: order.customerName || 'Customer',
            customerPhone: order.customerPhone || null,
            deliveryAddress: order.deliveryAddress || null,
            deliveryLat: typeof order.deliveryLat === 'number' ? order.deliveryLat : null,
            deliveryLng: typeof order.deliveryLng === 'number' ? order.deliveryLng : null,
            itemsSummary,
            paymentMethod: order.paymentMethod || 'cod',
            paymentStatus: order.paymentStatus || 'unpaid',
            totalPkr: Number(order.totalPkr) || 0,
            status: 'assigned',
            cashHandoverStatus: order.paymentMethod === 'cod' ? 'pending_collection' : 'not_applicable',
            assignedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        );

        tx.update(orderRef, {
          riderId,
          riderName: rider.name || 'Rider',
          riderPhone: rider.phone || null,
          status: order.status === 'pending' || order.status === 'accepted' ? 'ready' : order.status,
          operationalState: 'ASSIGNED_TO_RIDER',
          updatedBy: state.access?.email || 'counter',
          updatedAt: serverTimestamp(),
        });

        tx.update(riderRef, {
          activeOrderId: orderId,
          updatedAt: serverTimestamp(),
        });

        tx.set(
          doc(db, 'publicOrderTracking', orderId),
          {
            id: orderId,
            orderNumber: order.orderNumber || orderId,
            orderType: 'delivery',
            status: order.status === 'pending' || order.status === 'accepted' ? 'ready' : order.status,
            paymentMethod: order.paymentMethod || 'Cash on Delivery',
            paymentStatus: order.paymentStatus || 'unpaid',
            totalPkr: Number(order.totalPkr) || 0,
            riderId,
            riderName: rider.name || 'Rider',
            riderPhone: rider.phone || null,
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        );
      });
      showToast('Rider assigned successfully!');
    } catch (err) {
      showToast(`Assign failed: ${err?.message || 'Permission error'}`);
    }
  }

  async function confirmCodHandover(assignmentId, orderId, receivedAmount) {
    const state = getState();
    try {
      await runTransaction(db, async (tx) => {
        const assignRef = doc(db, 'riderAssignments', assignmentId);
        const orderRef = doc(db, 'orders', orderId);
        const aSnap = await tx.get(assignRef);
        if (!aSnap.exists()) throw new Error('Assignment not found.');
        const assign = aSnap.data();
        const expected = Number(assign.totalPkr) || 0;
        const confirmed = Math.max(0, Math.round(Number(receivedAmount) || 0));
        const shortage = Math.max(0, expected - confirmed);

        tx.update(assignRef, {
          cashHandoverStatus: shortage > 0 ? 'disputed' : 'received_at_counter',
          cashConfirmedPkr: confirmed,
          cashShortagePkr: shortage,
          cashReceivedAtCounterAt: serverTimestamp(),
          cashReceivedByAdmin: state.access?.email || 'counter',
          updatedAt: serverTimestamp(),
        });

        tx.update(orderRef, {
          codCollectionStatus: shortage > 0 ? 'disputed' : 'received_at_counter',
          codConfirmedAmountPkr: confirmed,
          codShortagePkr: shortage,
          codHandedOverPkr: confirmed,
          paymentStatus: shortage > 0 ? 'partial' : 'paid',
          paidPkr: confirmed,
          remainingBalancePkr: shortage,
          status: shortage === 0 ? 'completed' : 'delivered',
          completedAt: shortage === 0 ? serverTimestamp() : null,
          updatedAt: serverTimestamp(),
        });
      });
      showToast('COD cash handover confirmed!');
    } catch (err) {
      showToast(`COD confirm failed: ${err?.message || 'Permission error'}`);
    }
  }

  function render() {
    const state = getState();
    const riders = state.riders || [];
    if (!riders.length) {
      ridersEl.innerHTML = '<div class="muted small">No rider profiles registered yet.</div>';
    } else {
      ridersEl.innerHTML = riders
        .map(
          (r) => `
          <div class="rider-card">
            <div class="table-card-head">
              <strong>${escapeHtml(r.name || 'Rider')}</strong>
              <span class="status-chip ${escapeHtml(r.status)}">${escapeHtml(r.status)}</span>
            </div>
            <div class="small muted">${escapeHtml(r.phone || 'No phone')} · ${escapeHtml(r.vehicleType || 'Bike')}</div>
            <div class="small">${r.isOnline ? 'Online' : 'Offline'}${r.activeOrderId ? ` · Order active` : ''}</div>
          </div>`,
        )
        .join('');
    }

    const pendingCod = (state.assignments || []).filter((a) =>
      ['with_rider', 'submitted_by_rider'].includes(a.cashHandoverStatus),
    );
    if (!pendingCod.length) {
      codEl.innerHTML = '<div class="muted small">No pending COD handovers right now.</div>';
      return;
    }
    codEl.innerHTML = `
      <table>
        <thead><tr><th>Order</th><th>Rider</th><th>Expected</th><th>Status</th><th>Confirm Received</th></tr></thead>
        <tbody>
          ${pendingCod
            .map(
              (a) => `
              <tr>
                <td>#${escapeHtml(a.orderNumber || a.orderId)}</td>
                <td>${escapeHtml(a.riderName || a.riderId)}</td>
                <td>${escapeHtml(formatPkr(a.totalPkr))}</td>
                <td><span class="status-chip occupied">${escapeHtml(a.cashHandoverStatus)}</span></td>
                <td>
                  <div class="inline-actions">
                    <input type="number" class="input tiny" data-cod-amt="${escapeHtml(a.id)}" value="${Math.round(Number(a.collectedCashPkr ?? a.totalPkr) || 0)}" />
                    <button type="button" class="btn btn-success btn-sm" data-cod-confirm="${escapeHtml(a.id)}" data-cod-order="${escapeHtml(a.orderId)}">Receive</button>
                  </div>
                </td>
              </tr>`,
            )
            .join('')}
        </tbody>
      </table>`;
  }

  codEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cod-confirm]');
    if (!btn) return;
    const assignId = btn.dataset.codConfirm;
    const amtInput = codEl.querySelector(`[data-cod-amt="${assignId}"]`);
    confirmCodHandover(assignId, btn.dataset.codOrder, amtInput?.value || 0);
  });

  return { render, assignRiderToOrder };
}
