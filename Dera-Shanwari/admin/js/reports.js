import { escapeHtml, formatPkr } from './firebase.js';

export function renderReports(summaryEl, breakdownEl, orders) {
  const valid = orders.filter((o) => o.status !== 'cancelled');
  const totalSales = valid.reduce((s, o) => s + Math.round(Number(o.totalPkr || 0)), 0);
  const byMethod = new Map();
  const byType = new Map();

  for (const o of valid) {
    const m = o.paymentMethod || 'Cash';
    byMethod.set(m, (byMethod.get(m) || 0) + Math.round(Number(o.totalPkr || 0)));
    const t = o.orderType || 'dine_in';
    byType.set(t, (byType.get(t) || 0) + 1);
  }

  summaryEl.innerHTML = `
    <div class="kpi-card"><div class="kpi-label">Non-Cancelled Orders</div><div class="kpi-value">${valid.length}</div></div>
    <div class="kpi-card"><div class="kpi-label">Gross Order Value</div><div class="kpi-value">${formatPkr(totalSales)}</div></div>
    <div class="kpi-card"><div class="kpi-label">Dine-In / Takeaway / Delivery</div><div class="kpi-value small">${byType.get('dine_in') || 0} / ${byType.get('takeaway') || 0} / ${byType.get('delivery') || 0}</div></div>
  `;

  breakdownEl.innerHTML = `
    <h3>Sales by Payment Method</h3>
    <table>
      <thead><tr><th>Payment Method</th><th>Amount</th></tr></thead>
      <tbody>
        ${Array.from(byMethod.entries())
          .map(([k, v]) => `<tr><td>${escapeHtml(k)}</td><td><strong>${formatPkr(v)}</strong></td></tr>`)
          .join('')}
      </tbody>
    </table>
  `;
}

export function exportOrdersCsv(orders) {
  const rows = [
    ['OrderNumber', 'Type', 'Channel', 'Status', 'PaymentMethod', 'PaymentStatus', 'TotalPkr', 'CreatedAt'],
    ...orders.map((o) => [
      o.orderNumber || o.id,
      o.orderType || '',
      o.channel || '',
      o.status || '',
      o.paymentMethod || '',
      o.paymentStatus || '',
      Math.round(Number(o.totalPkr || 0)),
      o.createdAt || '',
    ]),
  ];
  const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `dera-shanwari-orders-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
