import { doc, runTransaction, serverTimestamp } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js';
import { db, escapeHtml, formatPkr } from './firebase.js';
import { printWaiterSlip } from './printing.js';
import { enqueueOfflineOrder, readOfflineQueue, writeOfflineQueue } from './offline.js';

export async function submitWaiterOrder({ table, existingOrder, cart, notes, state }) {
  const items = cart.map((it) => ({
    itemId: it.itemId,
    name: it.name,
    quantity: it.quantity,
    unitPricePkr: it.unitPricePkr,
    pricePkr: it.unitPricePkr,
    lineTotalPkr: it.unitPricePkr * it.quantity,
  }));

  if (!navigator.onLine) {
    enqueueOfflineOrder({
      mode: existingOrder ? 'addon' : 'new',
      tableId: table.id,
      tableNumber: table.number,
      existingOrderId: existingOrder?.id || null,
      items,
      notes,
      waiterName: state.access?.name || 'Waiter',
      waiterEmail: state.access?.email || null,
      waiterUid: state.user?.uid || null,
    });
    return { queued: true };
  }

  if (existingOrder) {
    let updatedOrder = null;
    await runTransaction(db, async (tx) => {
      const ref = doc(db, 'orders', existingOrder.id);
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error('Active order not found.');
      const cur = snap.data();
      const merged = [...(cur.items || []), ...items];
      const subtotal = merged.reduce((s, it) => s + (Number(it.quantity) || 1) * Number(it.unitPricePkr ?? it.pricePkr ?? 0), 0);
      const total = Math.max(0, subtotal - (Number(cur.discountPkr) || 0) + (Number(cur.taxPkr) || 0));
      tx.update(ref, {
        items: merged,
        subtotalPkr: subtotal,
        totalPkr: total,
        remainingBalancePkr: Math.max(0, total - (Number(cur.paidPkr) || 0)),
        lastAddOnId: `addon_${Date.now()}`,
        lastAddOnAt: serverTimestamp(),
        lastAddOnItems: items,
        updatedAt: serverTimestamp(),
      });
      updatedOrder = { ...cur, id: existingOrder.id, items: merged, totalPkr: total };
    });
    printWaiterSlip(updatedOrder, 'ADD-ON KOT', items);
    return { queued: false, order: updatedOrder };
  }

  const orderId = `ord_w_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const orderNumber = `W-${Date.now().toString(36).toUpperCase().slice(-5)}`;
  const subtotal = items.reduce((s, it) => s + it.lineTotalPkr, 0);
  const payload = {
    id: orderId,
    orderNumber,
    channel: 'waiter_app',
    orderType: 'dine_in',
    status: 'pending',
    tableId: table.id,
    tableLabel: `Table ${table.number}`,
    serverName: state.access?.name || 'Waiter',
    notes: notes || null,
    items,
    subtotalPkr: subtotal,
    discountPkr: 0,
    taxPkr: 0,
    deliveryFeePkr: 0,
    totalPkr: subtotal,
    paidPkr: 0,
    remainingBalancePkr: subtotal,
    paymentMethod: 'cash',
    paymentStatus: 'unpaid',
    createdByUid: state.user?.uid || null,
    createdByRole: 'waiter',
    createdBy: state.access?.email || null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  await runTransaction(db, async (tx) => {
    const tableRef = doc(db, 'tables', table.id);
    tx.set(doc(db, 'orders', orderId), payload);
    tx.update(tableRef, {
      status: 'occupied',
      activeOrderId: orderId,
      serverName: state.access?.name || 'Waiter',
      updatedAt: serverTimestamp(),
    });
  });

  printWaiterSlip(payload, 'KITCHEN KOT', items);
  return { queued: false, order: payload };
}

export async function flushOfflineWaiterQueue(state) {
  const queue = readOfflineQueue();
  if (!queue.length || !navigator.onLine) return 0;
  const remaining = [];
  let synced = 0;
  for (const job of queue) {
    try {
      await submitWaiterOrder({
        table: { id: job.tableId, number: job.tableNumber },
        existingOrder: job.mode === 'addon' && job.existingOrderId ? { id: job.existingOrderId } : null,
        cart: job.items.map((it) => ({ ...it })),
        notes: job.notes,
        state,
      });
      synced += 1;
    } catch {
      remaining.push(job);
    }
  }
  writeOfflineQueue(remaining);
  return synced;
}

export function renderWaiterHistory(container, orders, waiterUid) {
  const mine = orders.filter((o) => o.orderType === 'dine_in' && (!waiterUid || o.createdByUid === waiterUid || o.channel === 'waiter_app'));
  if (!mine.length) {
    container.innerHTML = '<div class="muted small">No dine-in orders recorded yet.</div>';
    return;
  }
  container.innerHTML = `
    <table>
      <thead><tr><th>Order</th><th>Table</th><th>Status</th><th>Total</th></tr></thead>
      <tbody>
        ${mine
          .slice(0, 60)
          .map(
            (o) => `
            <tr>
              <td>#${escapeHtml(o.orderNumber || o.id)}</td>
              <td>${escapeHtml(o.tableLabel || o.tableId || '-')}</td>
              <td><span class="status-chip ${escapeHtml(o.status)}">${escapeHtml(o.status)}</span></td>
              <td>${escapeHtml(formatPkr(o.totalPkr))}</td>
            </tr>`,
          )
          .join('')}
      </tbody>
    </table>`;
}
