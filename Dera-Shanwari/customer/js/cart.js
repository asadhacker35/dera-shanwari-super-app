/**
 * Cart & pricing calculator module.
 * Ensures subtotalPkr - discountPkr + taxPkr + deliveryFeePkr === totalPkr
 * to match Firestore isValidCustomerWebOrder() security rules exactly.
 */
import { escapeHtml, formatPkr } from './firebase.js';

const CART_KEY = 'ds_customer_cart_v1';

export function readCart() {
  try {
    const raw = localStorage.getItem(CART_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function writeCart(lines) {
  try {
    localStorage.setItem(CART_KEY, JSON.stringify(lines));
  } catch {
    // ignore quota errors
  }
}

export function addItemToCart(lines, item) {
  const unitPrice = Math.max(0, Math.round(Number(item.pricePkr ?? item.price ?? 0)));
  const key = `item::${item.id}`;
  const existing = lines.find((l) => l.key === key);
  if (existing) {
    existing.quantity += 1;
    existing.lineTotalPkr = existing.unitPricePkr * existing.quantity;
    return [...lines];
  }
  return [
    ...lines,
    {
      key,
      lineId: `ln_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      itemId: String(item.id),
      name: String(item.name || 'Dish'),
      unitPricePkr: unitPrice,
      regularPricePkr: unitPrice,
      quantity: 1,
      lineTotalPkr: unitPrice,
      isOffer: false,
      source: 'customer_qr',
    },
  ];
}

export function addOfferToCart(lines, offer) {
  const regPrice = Math.max(0, Math.round(Number(offer.regularPricePkr || 0)));
  const discPrice = Math.max(0, Math.round(Number(offer.discountedPricePkr || regPrice)));
  const key = `offer::${offer.id}`;
  const existing = lines.find((l) => l.key === key);
  if (existing) {
    existing.quantity += 1;
    existing.lineTotalPkr = existing.unitPricePkr * existing.quantity;
    return [...lines];
  }
  return [
    ...lines,
    {
      key,
      lineId: `ln_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      itemId: String(offer.id),
      name: String(offer.title || 'Daily Offer'),
      unitPricePkr: discPrice,
      regularPricePkr: Math.max(regPrice, discPrice),
      quantity: 1,
      lineTotalPkr: discPrice,
      isOffer: true,
      source: 'customer_qr',
    },
  ];
}

export function updateCartQty(lines, key, delta) {
  return lines
    .map((l) => {
      if (l.key !== key) return l;
      const nextQty = l.quantity + delta;
      if (nextQty <= 0) return null;
      return { ...l, quantity: nextQty, lineTotalPkr: l.unitPricePkr * nextQty };
    })
    .filter(Boolean);
}

export function computeCartTotals(lines, orderType, settings = {}) {
  const netSubtotal = lines.reduce((sum, l) => sum + Math.round(l.lineTotalPkr || 0), 0);
  const discountPkr = lines.reduce((sum, l) => {
    if (!l.isOffer) return sum;
    const saved = Math.max(0, Math.round((l.regularPricePkr || l.unitPricePkr) - l.unitPricePkr));
    return sum + saved * l.quantity;
  }, 0);
  const grossSubtotalPkr = netSubtotal + discountPkr;
  const taxPercent = Number(settings.taxPercent || 0);
  const taxPkr = taxPercent > 0 ? Math.round((netSubtotal * taxPercent) / 100) : 0;
  const deliveryFeePkr =
    orderType === 'delivery' && lines.length > 0
      ? Math.max(0, Math.round(Number(settings.defaultDeliveryFeePkr ?? 150)))
      : 0;
  const totalPkr = grossSubtotalPkr - discountPkr + taxPkr + deliveryFeePkr;
  const totalQty = lines.reduce((sum, l) => sum + l.quantity, 0);

  return {
    grossSubtotalPkr,
    discountPkr,
    taxPkr,
    deliveryFeePkr,
    extraChargesPkr: 0,
    totalPkr,
    totalQty,
  };
}

export function renderCartView(itemsEl, totalsEl, lines, totals, onQtyChange) {
  if (lines.length === 0) {
    itemsEl.innerHTML = `<div class="empty-state">Your cart is empty. Add items from the menu.</div>`;
    totalsEl.innerHTML = '';
    return;
  }

  itemsEl.innerHTML = lines
    .map(
      (l) => `
      <div class="list-row">
        <div>
          <strong>${escapeHtml(l.name)}</strong>
          <div class="small muted">${formatPkr(l.unitPricePkr)} each${l.isOffer ? ' · Offer' : ''}</div>
        </div>
        <div class="qty-controls">
          <button type="button" class="btn btn-outline btn-sm" data-qty-dec="${escapeHtml(l.key)}">-</button>
          <strong>${l.quantity}</strong>
          <button type="button" class="btn btn-outline btn-sm" data-qty-inc="${escapeHtml(l.key)}">+</button>
        </div>
      </div>
    `,
    )
    .join('');

  itemsEl.querySelectorAll('[data-qty-dec]').forEach((btn) => {
    btn.addEventListener('click', () => onQtyChange(btn.dataset.qtyDec, -1));
  });
  itemsEl.querySelectorAll('[data-qty-inc]').forEach((btn) => {
    btn.addEventListener('click', () => onQtyChange(btn.dataset.qtyInc, 1));
  });

  totalsEl.innerHTML = `
    <div class="total-row"><span>Subtotal</span><span>${formatPkr(totals.grossSubtotalPkr)}</span></div>
    ${totals.discountPkr > 0 ? `<div class="total-row"><span>Offer Savings</span><span>-${formatPkr(totals.discountPkr)}</span></div>` : ''}
    ${totals.taxPkr > 0 ? `<div class="total-row"><span>Tax</span><span>${formatPkr(totals.taxPkr)}</span></div>` : ''}
    ${totals.deliveryFeePkr > 0 ? `<div class="total-row"><span>Delivery Fee</span><span>${formatPkr(totals.deliveryFeePkr)}</span></div>` : ''}
    <div class="total-row grand"><span>Total</span><span>${formatPkr(totals.totalPkr)}</span></div>
  `;
}
