import { doc, runTransaction, serverTimestamp } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js';
import { db, escapeHtml, formatPkr } from './firebase.js';
import { printBill, printKot } from './printing.js';

export function createTablesController({ getState, showToast }) {
  const summaryEl = document.getElementById('tables-summary');
  const stripEl = document.getElementById('occupied-strip');
  const gridEl = document.getElementById('tables-grid');
  const badgeEl = document.getElementById('badge-tables');

  const modalEl = document.getElementById('table-modal');
  const modalTitle = document.getElementById('table-modal-title');
  const modalSub = document.getElementById('table-modal-sub');
  const modalBody = document.getElementById('table-modal-body');
  const modalActions = document.getElementById('table-modal-actions');

  const addonModal = document.getElementById('addon-modal');
  const addonSearch = document.getElementById('addon-search');
  const addonList = document.getElementById('addon-menu-list');
  const addonTotalLabel = document.getElementById('addon-total-label');
  const addonSaveBtn = document.getElementById('addon-save-btn');

  let activeTableId = null;
  let activeOrderId = null;
  let addonCart = {};

  function findTableOrder(table, orders) {
    if (table.activeOrderId) {
      const exact = orders.find((o) => o.id === table.activeOrderId);
      if (exact) return exact;
    }
    return orders.find(
      (o) =>
        o.orderType === 'dine_in' &&
        o.tableId === table.id &&
        !['completed', 'cancelled'].includes(o.status),
    );
  }

  function render() {
    const state = getState();
    const tables = [...(state.tables || [])].sort((a, b) =>
      String(a.number || '').localeCompare(String(b.number || ''), undefined, { numeric: true }),
    );
    const orders = state.orders || [];
    const occupiedTables = tables.filter((t) => t.status === 'occupied' || findTableOrder(t, orders));
    const freeCount = Math.max(0, tables.length - occupiedTables.length);

    badgeEl.textContent = String(occupiedTables.length);
    badgeEl.classList.toggle('hidden', occupiedTables.length === 0);

    summaryEl.innerHTML = `
      <span class="status-chip occupied">Occupied: ${occupiedTables.length}</span>
      <span class="status-chip free">Free: ${freeCount}</span>
    `;

    // Occupied Tables Strip: individual per-table Bump button ONLY (no "Bump All")
    if (!occupiedTables.length) {
      stripEl.classList.add('hidden');
      stripEl.innerHTML = '';
    } else {
      stripEl.classList.remove('hidden');
      stripEl.innerHTML = occupiedTables
        .map((t) => {
          const order = findTableOrder(t, orders);
          return `
            <div class="occupied-pill">
              <div style="cursor:pointer" data-open-table="${escapeHtml(t.id)}">
                <strong>Table ${escapeHtml(t.number)}</strong>
                <div class="small muted">${escapeHtml(order ? formatPkr(order.totalPkr) : 'Active')}</div>
              </div>
              ${
                order
                  ? `<button type="button" class="btn btn-warning btn-sm" data-bump-order="${escapeHtml(order.id)}" data-bump-table="${escapeHtml(t.id)}">Bump</button>`
                  : ''
              }
            </div>`;
        })
        .join('');
    }

    if (!tables.length) {
      gridEl.innerHTML = '<div class="card muted small">No tables configured in Firestore yet.</div>';
      return;
    }

    gridEl.innerHTML = tables
      .map((t) => {
        const order = findTableOrder(t, orders);
        const isOccupied = t.status === 'occupied' || Boolean(order);
        return `
          <button type="button" class="table-card ${isOccupied ? 'occupied' : 'free'}" data-open-table="${escapeHtml(t.id)}">
            <div class="table-card-head">
              <span class="table-num">T-${escapeHtml(t.number)}</span>
              <span class="status-chip ${isOccupied ? 'occupied' : 'free'}">${isOccupied ? 'Occupied' : 'Free'}</span>
            </div>
            <div class="small muted">${escapeHtml(t.floorName || 'Main Hall')} · ${escapeHtml(t.seats || 4)} seats</div>
            ${
              order
                ? `<div><strong>${escapeHtml(formatPkr(order.totalPkr))}</strong><div class="small muted">${escapeHtml((order.items || []).length)} items · #${escapeHtml(order.orderNumber)}</div></div>`
                : '<div class="small muted">Tap to manage</div>'
            }
          </button>`;
      })
      .join('');
  }

  function openTableModal(tableId) {
    const state = getState();
    const table = (state.tables || []).find((t) => t.id === tableId);
    if (!table) return;
    activeTableId = table.id;
    const order = findTableOrder(table, state.orders || []);
    activeOrderId = order?.id || null;

    modalTitle.textContent = `Table ${table.number}${table.label ? ` — ${table.label}` : ''}`;
    modalSub.textContent = order
      ? `Order #${order.orderNumber} · Status: ${order.status}`
      : `Status: ${table.status || 'free'} · ${table.seats || 4} seats`;

    if (!order) {
      modalBody.innerHTML = '<p class="muted small">No active bill on this table. Use New Order (Dine-In) to open a ticket.</p>';
      modalActions.innerHTML = `<button type="button" class="btn btn-outline" data-close-modal="table-modal">Close</button>`;
    } else {
      const items = Array.isArray(order.items) ? order.items : [];
      modalBody.innerHTML = `
        <table>
          <thead><tr><th>Item</th><th>Qty</th><th>Total</th></tr></thead>
          <tbody>
            ${items
              .map((it) => {
                const qty = Number(it.quantity) || 1;
                const unit = Number(it.unitPricePkr ?? it.pricePkr ?? it.price ?? 0);
                return `<tr><td>${escapeHtml(it.name || 'Item')}</td><td>${qty}</td><td>${escapeHtml(formatPkr(qty * unit))}</td></tr>`;
              })
              .join('')}
          </tbody>
        </table>
        <div class="total-line grand"><span>Total Due</span><strong>${escapeHtml(formatPkr(order.totalPkr))}</strong></div>
        ${order.bumpedIncomplete ? '<div class="alert alert-danger">Marked bumped incomplete — still requires cash settlement before clearing.</div>' : ''}
      `;
      modalActions.innerHTML = `
        <div class="inline-actions">
          <button type="button" class="btn btn-outline btn-sm" data-modal-action="addon">+ Add Items</button>
          <button type="button" class="btn btn-outline btn-sm" data-modal-action="kot">Kitchen KOT</button>
          <button type="button" class="btn btn-outline btn-sm" data-modal-action="bill">Print Bill</button>
          <button type="button" class="btn btn-warning btn-sm" data-modal-action="bump">Bump</button>
        </div>
        <button type="button" class="btn btn-success btn-sm" data-modal-action="settle">Paid &amp; Clear Table</button>
      `;
    }
    modalEl.classList.remove('hidden');
  }

  async function bumpTableOrder(orderId, tableId) {
    const state = getState();
    try {
      await runTransaction(db, async (tx) => {
        const orderRef = doc(db, 'orders', orderId);
        const snap = await tx.get(orderRef);
        if (!snap.exists()) throw new Error('Order not found.');
        tx.update(orderRef, {
          bumpedIncomplete: true,
          operationalState: 'BUMPED_INCOMPLETE',
          bumpedAt: serverTimestamp(),
          bumpedBy: state.access?.email || 'counter',
          bumpedRole: state.access?.role || 'counter',
          updatedAt: serverTimestamp(),
        });
      });
      showToast(`Table bumped (${tableId}).`);
    } catch (err) {
      showToast(`Bump failed: ${err?.message || 'Permission error'}`);
    }
  }

  async function settleAndClearTable(orderId, tableId) {
    const state = getState();
    try {
      await runTransaction(db, async (tx) => {
        const orderRef = doc(db, 'orders', orderId);
        const tableRef = doc(db, 'tables', tableId);
        const oSnap = await tx.get(orderRef);
        if (!oSnap.exists()) throw new Error('Order not found.');
        const ord = oSnap.data();
        const total = Number(ord.totalPkr) || 0;
        tx.update(orderRef, {
          status: 'completed',
          operationalState: 'COMPLETED',
          paymentStatus: 'paid',
          paidPkr: total,
          remainingBalancePkr: 0,
          completedAt: serverTimestamp(),
          completedBy: state.access?.email || 'counter',
          updatedAt: serverTimestamp(),
        });
        tx.update(tableRef, {
          status: 'free',
          activeOrderId: '',
          updatedAt: serverTimestamp(),
        });
        tx.set(
          doc(db, 'publicOrderTracking', orderId),
          {
            id: orderId,
            orderNumber: ord.orderNumber || orderId,
            orderType: 'dine_in',
            status: 'completed',
            paymentMethod: ord.paymentMethod || 'Cash',
            paymentStatus: 'paid',
            paidPkr: total,
            remainingBalancePkr: 0,
            totalPkr: total,
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        );
      });
      modalEl.classList.add('hidden');
      showToast('Bill settled and table cleared!');
    } catch (err) {
      showToast(`Settlement failed: ${err?.message || 'Permission error'}`);
    }
  }

  function renderAddonMenu() {
    const q = addonSearch.value.trim().toLowerCase();
    const items = (getState().menuItems || []).filter(
      (i) => i.available !== false && (!q || String(i.name || '').toLowerCase().includes(q)),
    );
    addonList.innerHTML = items
      .map((item) => {
        const price = Number(item.pricePkr ?? item.price ?? 0);
        const qty = addonCart[item.id] || 0;
        return `
          <div class="rider-card">
            <strong>${escapeHtml(item.name || 'Item')}</strong>
            <div class="small muted">${escapeHtml(formatPkr(price))}</div>
            <div class="qty-ctrl">
              <button type="button" class="btn btn-outline btn-sm" data-addon-dec="${escapeHtml(item.id)}">-</button>
              <strong>${qty}</strong>
              <button type="button" class="btn btn-primary btn-sm" data-addon-inc="${escapeHtml(item.id)}">+</button>
            </div>
          </div>`;
      })
      .join('');
    let sum = 0;
    Object.entries(addonCart).forEach(([id, qty]) => {
      const it = (getState().menuItems || []).find((m) => m.id === id);
      if (it) sum += Number(it.pricePkr ?? it.price ?? 0) * qty;
    });
    addonTotalLabel.textContent = `Add-on: ${formatPkr(sum)}`;
  }

  async function saveAddons() {
    const entries = Object.entries(addonCart).filter(([, q]) => q > 0);
    if (!entries.length || !activeOrderId) {
      showToast('Select at least one add-on item.');
      return;
    }
    const state = getState();
    const newItems = entries.map(([id, qty]) => {
      const it = state.menuItems.find((m) => m.id === id);
      const unit = Number(it?.pricePkr ?? it?.price ?? 0);
      return { itemId: id, name: it?.name || 'Item', quantity: qty, unitPricePkr: unit, pricePkr: unit, lineTotalPkr: unit * qty };
    });
    addonSaveBtn.disabled = true;
    try {
      let updatedOrder = null;
      await runTransaction(db, async (tx) => {
        const ref = doc(db, 'orders', activeOrderId);
        const snap = await tx.get(ref);
        if (!snap.exists()) throw new Error('Order not found.');
        const cur = snap.data();
        const merged = [...(cur.items || []), ...newItems];
        const subtotal = merged.reduce((s, it) => s + (Number(it.quantity) || 1) * Number(it.unitPricePkr ?? it.pricePkr ?? 0), 0);
        const discount = Number(cur.discountPkr) || 0;
        const tax = Number(cur.taxPkr) || 0;
        const delivery = Number(cur.deliveryFeePkr) || 0;
        const total = Math.max(0, subtotal - discount + tax + delivery);
        const paid = Number(cur.paidPkr) || 0;
        tx.update(ref, {
          items: merged,
          subtotalPkr: subtotal,
          totalPkr: total,
          remainingBalancePkr: Math.max(0, total - paid),
          lastAddOnId: `addon_${Date.now()}`,
          lastAddOnAt: serverTimestamp(),
          lastAddOnItems: newItems,
          updatedAt: serverTimestamp(),
        });
        updatedOrder = { ...cur, items: merged, totalPkr: total };
      });
      if (updatedOrder) printKot(updatedOrder, newItems);
      addonCart = {};
      addonModal.classList.add('hidden');
      showToast('Add-on items added and KOT ready!');
      if (activeTableId) openTableModal(activeTableId);
    } catch (err) {
      showToast(`Add-on failed: ${err?.message || 'Permission error'}`);
    } finally {
      addonSaveBtn.disabled = false;
    }
  }

  stripEl.addEventListener('click', (e) => {
    const bump = e.target.closest('[data-bump-order]');
    if (bump) {
      bumpTableOrder(bump.dataset.bumpOrder, bump.dataset.bumpTable);
      return;
    }
    const open = e.target.closest('[data-open-table]');
    if (open) openTableModal(open.dataset.openTable);
  });
  gridEl.addEventListener('click', (e) => {
    const open = e.target.closest('[data-open-table]');
    if (open) openTableModal(open.dataset.openTable);
  });
  modalActions.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-modal-action]');
    if (!btn || !activeOrderId) return;
    const order = (getState().orders || []).find((o) => o.id === activeOrderId);
    if (!order) return;
    const act = btn.dataset.modalAction;
    if (act === 'kot') printKot(order);
    else if (act === 'bill') printBill(order);
    else if (act === 'bump') bumpTableOrder(activeOrderId, activeTableId);
    else if (act === 'settle') settleAndClearTable(activeOrderId, activeTableId);
    else if (act === 'addon') {
      addonCart = {};
      addonSearch.value = '';
      renderAddonMenu();
      addonModal.classList.remove('hidden');
    }
  });
  addonSearch.addEventListener('input', renderAddonMenu);
  addonList.addEventListener('click', (e) => {
    const inc = e.target.closest('[data-addon-inc]');
    const dec = e.target.closest('[data-addon-dec]');
    if (inc) {
      const id = inc.dataset.addonInc;
      addonCart[id] = (addonCart[id] || 0) + 1;
      renderAddonMenu();
    } else if (dec) {
      const id = dec.dataset.addonDec;
      addonCart[id] = Math.max(0, (addonCart[id] || 0) - 1);
      if (addonCart[id] === 0) delete addonCart[id];
      renderAddonMenu();
    }
  });
  addonSaveBtn.addEventListener('click', saveAddons);

  return { render };
}
