import { escapeHtml, formatPkr } from './firebase.js';

function padLine(left, right, width = 32) {
  const l = String(left || '');
  const r = String(right || '');
  const space = Math.max(1, width - l.length - r.length);
  return `${l}${' '.repeat(space)}${r}`;
}

export function buildKotText(order, itemsOverride = null) {
  const items = Array.isArray(itemsOverride) ? itemsOverride : order.items || [];
  const lines = [
    '=== KITCHEN KOT ===',
    `Order: ${order.orderNumber || order.id}`,
    `Type:  ${String(order.orderType || 'takeaway').toUpperCase()}`,
  ];
  if (order.tableLabel || order.tableId) {
    lines.push(`Table: ${order.tableLabel || order.tableId}`);
  }
  lines.push(`Time:  ${new Date().toLocaleTimeString('en-PK')}`);
  lines.push('--------------------------------');
  items.forEach((it) => {
    lines.push(`${it.quantity || 1}x ${it.name || 'Item'}`);
    if (it.notes) lines.push(`   Note: ${it.notes}`);
  });
  if (order.notes) {
    lines.push('--------------------------------');
    lines.push(`Order Note: ${order.notes}`);
  }
  lines.push('--------------------------------\n\n');
  return lines.join('\n');
}

export function buildBillText(order) {
  const items = Array.isArray(order.items) ? order.items : [];
  const lines = [
    '   DERA SHANWARI RESTAURANT',
    '--------------------------------',
    `Bill:  ${order.orderNumber || order.id}`,
    `Type:  ${String(order.orderType || 'takeaway').toUpperCase()}`,
  ];
  if (order.tableLabel || order.tableId) {
    lines.push(`Table: ${order.tableLabel || order.tableId}`);
  }
  if (order.customerName) lines.push(`Guest: ${order.customerName}`);
  lines.push(`Date:  ${new Date().toLocaleString('en-PK')}`);
  lines.push('--------------------------------');
  items.forEach((it) => {
    const qty = Number(it.quantity) || 1;
    const price = Number(it.unitPricePkr ?? it.pricePkr ?? it.price ?? 0);
    lines.push(padLine(`${qty}x ${it.name || 'Item'}`.slice(0, 22), Math.round(qty * price)));
  });
  lines.push('--------------------------------');
  lines.push(padLine('Subtotal', Math.round(Number(order.subtotalPkr ?? order.totalPkr) || 0)));
  if (Number(order.discountPkr) > 0) {
    lines.push(padLine('Discount', `-${Math.round(Number(order.discountPkr))}`));
  }
  if (Number(order.deliveryFeePkr) > 0) {
    lines.push(padLine('Delivery', Math.round(Number(order.deliveryFeePkr))));
  }
  lines.push(padLine('TOTAL PKR', Math.round(Number(order.totalPkr) || 0)));
  lines.push(`Payment: ${String(order.paymentMethod || 'cash').toUpperCase()}`);
  lines.push('--------------------------------');
  lines.push('   Thank you for dining!\n\n');
  return lines.join('\n');
}

export function openRawBtOrBrowserPrint(text, title, order, itemsOverride = null) {
  const isAndroid = /android/i.test(navigator.userAgent || '');
  if (isAndroid) {
    const encoded = encodeURIComponent(text);
    const link = document.createElement('a');
    link.href = `rawbt:${encoded}`;
    link.click();
    return;
  }

  const area = document.getElementById('print-area');
  if (!area) return;
  const items = Array.isArray(itemsOverride) ? itemsOverride : order?.items || [];
  area.innerHTML = `
    <h2>${escapeHtml(title)}</h2>
    <p style="text-align:center">Dera Shanwari Restaurant</p>
    <hr />
    <div><strong>Order:</strong> ${escapeHtml(order?.orderNumber || order?.id || '')}</div>
    <div><strong>Type:</strong> ${escapeHtml(String(order?.orderType || '').toUpperCase())}</div>
    ${order?.tableLabel ? `<div><strong>Table:</strong> ${escapeHtml(order.tableLabel)}</div>` : ''}
    <div><strong>Time:</strong> ${escapeHtml(new Date().toLocaleString('en-PK'))}</div>
    <hr />
    ${items
      .map((it) => {
        const qty = Number(it.quantity) || 1;
        const unit = Number(it.unitPricePkr ?? it.pricePkr ?? it.price ?? 0);
        return `<div class="print-row"><span>${qty}x ${escapeHtml(it.name || 'Item')}</span><span>${escapeHtml(formatPkr(qty * unit))}</span></div>`;
      })
      .join('')}
    ${
      title.includes('BILL')
        ? `<hr />
           <div class="print-row"><strong>TOTAL</strong><strong>${escapeHtml(formatPkr(order?.totalPkr || 0))}</strong></div>
           <div>Payment: ${escapeHtml(String(order?.paymentMethod || 'cash').toUpperCase())}</div>`
        : ''
    }
    <hr />
    <p style="text-align:center">Printed from Counter POS</p>
  `;
  window.print();
}

export function printKot(order, itemsOverride = null) {
  openRawBtOrBrowserPrint(buildKotText(order, itemsOverride), 'KITCHEN KOT', order, itemsOverride);
}

export function printBill(order) {
  openRawBtOrBrowserPrint(buildBillText(order), 'CUSTOMER BILL', order);
}
