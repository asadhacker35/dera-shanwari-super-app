import {
  doc,
  runTransaction,
  serverTimestamp,
  writeBatch,
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js';
import { db, escapeHtml, formatPkr, generateOrderNumber } from './firebase.js';
import { printKot } from './printing.js';

export function createPosController({ getState, showToast }) {
  let activeCategory = 'all';
  let searchQuery = '';
  let orderType = 'takeaway';
  let cart = [];

  const refs = {
    search: document.getElementById('pos-search'),
    cats: document.getElementById('pos-categories'),
    menuGrid: document.getElementById('pos-menu-grid'),
    tableWrap: document.getElementById('pos-table-wrap'),
    tableSelect: document.getElementById('pos-table-select'),
    custWrap: document.getElementById('pos-customer-fields'),
    custName: document.getElementById('pos-cust-name'),
    custPhone: document.getElementById('pos-cust-phone'),
    custAddress: document.getElementById('pos-cust-address'),
    cartList: document.getElementById('pos-cart-items'),
    subtotal: document.getElementById('pos-subtotal'),
    discount: document.getElementById('pos-discount'),
    total: document.getElementById('pos-total'),
    payment: document.getElementById('pos-payment'),
    submit: document.getElementById('pos-submit-btn'),
  };

  function renderCategories() {
    const items = getState().menuItems || [];
    const cats = ['all', ...new Set(items.map((i) => i.categoryName || i.categoryId || 'Menu').filter(Boolean))];
    refs.cats.innerHTML = cats
      .map(
        (cat) =>
          `<button type="button" class="cat-btn ${cat === activeCategory ? 'active' : ''}" data-pos-cat="${escapeHtml(cat)}">${escapeHtml(cat === 'all' ? 'All' : cat)}</button>`,
      )
      .join('');
  }

  function renderMenu() {
    const q = searchQuery.trim().toLowerCase();
    const items = (getState().menuItems || []).filter((item) => {
      if (item.available === false) return false;
      const cat = item.categoryName || item.categoryId || 'Menu';
      if (activeCategory !== 'all' && cat !== activeCategory) return false;
      if (q && !String(item.name || '').toLowerCase().includes(q)) return false;
      return true;
    });
    if (!items.length) {
      refs.menuGrid.innerHTML = '<div class="card muted small">No available menu items match your filter.</div>';
      return;
    }
    refs.menuGrid.innerHTML = items
      .map((item) => {
        const price = Number(item.pricePkr ?? item.price ?? 0);
        return `
          <button type="button" class="menu-item-btn" data-add-item="${escapeHtml(item.id)}">
            <strong>${escapeHtml(item.name || 'Item')}</strong>
            <span class="small muted">${escapeHtml(item.categoryName || item.categoryId || '')}</span>
            <strong style="color:var(--primary)">${escapeHtml(formatPkr(price))}</strong>
          </button>`;
      })
      .join('');
  }

  function renderTableOptions() {
    const tables = [...(getState().tables || [])].sort((a, b) =>
      String(a.number || '').localeCompare(String(b.number || ''), undefined, { numeric: true }),
    );
    refs.tableSelect.innerHTML =
      '<option value="">Choose table...</option>' +
      tables
        .map((t) => {
          const disabled = t.status === 'occupied' ? 'disabled' : '';
          const label = `Table ${t.number}${t.label ? ` (${t.label})` : ''} — ${t.status === 'occupied' ? 'Occupied' : 'Free'}`;
          return `<option value="${escapeHtml(t.id)}" ${disabled}>${escapeHtml(label)}</option>`;
        })
        .join('');
  }

  function calcTotals() {
    const subtotal = cart.reduce((sum, it) => sum + it.unitPricePkr * it.quantity, 0);
    const discount = Math.max(0, Math.min(subtotal, Math.round(Number(refs.discount.value) || 0)));
    return { subtotal, discount, total: subtotal - discount };
  }

  function renderCart() {
    if (!cart.length) {
      refs.cartList.innerHTML = '<div class="small muted">Tap menu items to add them to this ticket.</div>';
    } else {
      refs.cartList.innerHTML = cart
        .map(
          (it, idx) => `
          <div class="cart-row">
            <div>
              <strong>${escapeHtml(it.name)}</strong>
              <div class="small muted">${escapeHtml(formatPkr(it.unitPricePkr))} each</div>
            </div>
            <div class="qty-ctrl">
              <button type="button" class="btn btn-outline btn-sm" data-cart-dec="${idx}">-</button>
              <strong>${it.quantity}</strong>
              <button type="button" class="btn btn-outline btn-sm" data-cart-inc="${idx}">+</button>
            </div>
          </div>`,
        )
        .join('');
    }
    const { subtotal, total } = calcTotals();
    refs.subtotal.textContent = formatPkr(subtotal);
    refs.total.textContent = formatPkr(total);
  }

  function syncTypeUi() {
    document.querySelectorAll('[data-pos-type]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.posType === orderType);
    });
    refs.tableWrap.classList.toggle('hidden', orderType !== 'dine_in');
    refs.custWrap.classList.toggle('hidden', orderType === 'dine_in');
    refs.custAddress.classList.toggle('hidden', orderType !== 'delivery');
  }

  async function submitOrder() {
    if (!cart.length) {
      showToast('Add at least one item to place an order.');
      return;
    }
    const state = getState();
    const { subtotal, discount, total } = calcTotals();
    const orderNumber = generateOrderNumber('CTR');
    const orderId = `ord_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const now = new Date();
    const tableId = orderType === 'dine_in' ? refs.tableSelect.value : '';
    const tableDoc = (state.tables || []).find((t) => t.id === tableId);

    if (orderType === 'dine_in' && !tableDoc) {
      showToast('Select a free table for a dine-in order.');
      return;
    }
    if (orderType === 'delivery' && !refs.custAddress.value.trim()) {
      showToast('Enter delivery address.');
      return;
    }

    const paymentMethod = refs.payment.value || 'cash';
    const payload = {
      id: orderId,
      orderNumber,
      channel: 'counter_app',
      orderType,
      status: 'accepted',
      tableId: orderType === 'dine_in' ? tableDoc.id : null,
      tableLabel: orderType === 'dine_in' ? `Table ${tableDoc.number}` : null,
      customerName: refs.custName.value.trim() || (orderType === 'dine_in' ? `Table ${tableDoc.number}` : 'Walk-In'),
      customerPhone: refs.custPhone.value.trim() || null,
      deliveryAddress: orderType === 'delivery' ? refs.custAddress.value.trim() : null,
      items: cart.map((it) => ({
        itemId: it.itemId,
        name: it.name,
        quantity: it.quantity,
        unitPricePkr: it.unitPricePkr,
        pricePkr: it.unitPricePkr,
        lineTotalPkr: it.unitPricePkr * it.quantity,
      })),
      subtotalPkr: subtotal,
      discountPkr: discount,
      taxPkr: 0,
      deliveryFeePkr: 0,
      totalPkr: total,
      paidPkr: 0,
      remainingBalancePkr: total,
      paymentMethod,
      paymentStatus: 'unpaid',
      codCollectionStatus: orderType === 'delivery' && paymentMethod === 'cod' ? 'pending' : 'not_applicable',
      createdByUid: state.user?.uid || null,
      createdByRole: state.access?.role || 'counter',
      createdBy: state.access?.email || null,
      acceptedAt: now.toISOString(),
      acceptedBy: state.access?.email || null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    refs.submit.disabled = true;
    try {
      if (orderType === 'dine_in') {
        await runTransaction(db, async (tx) => {
          const tableRef = doc(db, 'tables', tableDoc.id);
          const snap = await tx.get(tableRef);
          if (!snap.exists()) throw new Error('Table no longer exists.');
          if (snap.data().status === 'occupied') throw new Error(`Table ${tableDoc.number} is already occupied.`);
          tx.set(doc(db, 'orders', orderId), payload);
          tx.update(tableRef, {
            status: 'occupied',
            activeOrderId: orderId,
            serverName: state.access?.name || 'Counter',
            updatedAt: serverTimestamp(),
          });
          tx.set(doc(db, 'publicOrderTracking', orderId), {
            id: orderId,
            orderNumber,
            orderType,
            status: 'accepted',
            paymentMethod,
            paymentStatus: 'unpaid',
            totalPkr: total,
            tableId: tableDoc.id,
            tableLabel: `Table ${tableDoc.number}`,
            updatedAt: serverTimestamp(),
          });
        });
      } else {
        const batch = writeBatch(db);
        batch.set(doc(db, 'orders', orderId), payload);
        batch.set(doc(db, 'publicOrderTracking', orderId), {
          id: orderId,
          orderNumber,
          orderType,
          status: 'accepted',
          paymentMethod,
          paymentStatus: 'unpaid',
          totalPkr: total,
          updatedAt: serverTimestamp(),
        });
        await batch.commit();
      }
      printKot(payload);
      cart = [];
      refs.discount.value = '0';
      refs.custName.value = '';
      refs.custPhone.value = '';
      refs.custAddress.value = '';
      renderCart();
      showToast(`Order ${orderNumber} placed!`);
    } catch (err) {
      showToast(`Failed: ${err?.message || 'Permission or network error'}`);
    } finally {
      refs.submit.disabled = false;
    }
  }

  refs.search.addEventListener('input', (e) => {
    searchQuery = e.target.value;
    renderMenu();
  });
  refs.cats.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pos-cat]');
    if (!btn) return;
    activeCategory = btn.dataset.posCat;
    renderCategories();
    renderMenu();
  });
  refs.menuGrid.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-add-item]');
    if (!btn) return;
    const item = (getState().menuItems || []).find((i) => i.id === btn.dataset.addItem);
    if (!item) return;
    const price = Number(item.pricePkr ?? item.price ?? 0);
    const existing = cart.find((c) => c.itemId === item.id);
    if (existing) existing.quantity += 1;
    else cart.push({ itemId: item.id, name: item.name || 'Item', unitPricePkr: price, quantity: 1 });
    renderCart();
  });
  refs.cartList.addEventListener('click', (e) => {
    const inc = e.target.closest('[data-cart-inc]');
    const dec = e.target.closest('[data-cart-dec]');
    if (inc) {
      cart[Number(inc.dataset.cartInc)].quantity += 1;
      renderCart();
    } else if (dec) {
      const idx = Number(dec.dataset.cartDec);
      cart[idx].quantity -= 1;
      if (cart[idx].quantity <= 0) cart.splice(idx, 1);
      renderCart();
    }
  });
  document.querySelectorAll('[data-pos-type]').forEach((btn) => {
    btn.addEventListener('click', () => {
      orderType = btn.dataset.posType;
      syncTypeUi();
    });
  });
  refs.discount.addEventListener('input', renderCart);
  refs.submit.addEventListener('click', submitOrder);

  return {
    refresh() {
      renderCategories();
      renderMenu();
      renderTableOptions();
      renderCart();
      syncTypeUi();
    },
  };
}
