import { escapeHtml, formatPkr } from './firebase.js';

function formatText(order, title, itemsOverride = null) {
  const items = Array.isArray(itemsOverride) ? itemsOverride : order.items || [];
  const lines = [
    `=== ${title} ===`,
    `Order: ${order.orderNumber || order.id}`,
    `Table: ${order.tableLabel || order.tableId || '-'}`,
    `Time:  ${new Date().toLocaleTimeString('en-PK')}`,
    '--------------------------------',
  ];
  items.forEach((it) => {
    lines.push(`${it.quantity || 1}x ${it.name || 'Item'}`);
  });
  if (order.notes) lines.push(`Note: ${order.notes}`);
  if (title.includes('BILL')) {
    lines.push('--------------------------------');
    lines.push(`TOTAL: ${formatPkr(order.totalPkr || 0)}`);
  }
  lines.push('--------------------------------\n\n');
  return lines.join('\n');
}

export function printWaiterSlip(order, title = 'KITCHEN KOT', itemsOverride = null) {
  const isAndroid = /android/i.test(navigator.userAgent || '');
  if (isAndroid) {
    const a = document.createElement('a');
    a.href = `rawbt:${encodeURIComponent(formatText(order, title, itemsOverride))}`;
    a.click();
    return;
  }
  const area = document.getElementById('print-area');
  if (!area) return;
  const items = Array.isArray(itemsOverride) ? itemsOverride : order.items || [];
  area.innerHTML = `
    <h2>${escapeHtml(title)}</h2>
    <div>Order: ${escapeHtml(order.orderNumber || order.id)}</div>
    <div>Table: ${escapeHtml(order.tableLabel || order.tableId || '-')}</div>
    <hr />
    ${items
      .map((it) => {
        const qty = Number(it.quantity) || 1;
        const unit = Number(it.unitPricePkr ?? it.pricePkr ?? 0);
        return `<div class="print-row"><span>${qty}x ${escapeHtml(it.name || 'Item')}</span><span>${escapeHtml(formatPkr(qty * unit))}</span></div>`;
      })
      .join('')}
    ${title.includes('BILL') ? `<hr /><div class="print-row"><strong>TOTAL</strong><strong>${escapeHtml(formatPkr(order.totalPkr || 0))}</strong></div>` : ''}
  `;
  window.print();
}
