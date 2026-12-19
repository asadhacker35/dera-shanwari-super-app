import { escapeHtml, formatPkr } from './firebase.js';

export function renderDashboard(kpiEl, recentEl, orders) {
  const active = orders.filter((o) => !['completed', 'cancelled'].includes(o.status));
  const completed = orders.filter((o) => o.status === 'completed');
  const revenue = completed.reduce((s, o) => s + Math.round(Number(o.totalPkr || 0)), 0);
  const pending = orders.filter((o) => o.status === 'pending');

  kpiEl.innerHTML = `
    <div class="kpi-card"><div class="kpi-label">Total Orders</div><div class="kpi-value">${orders.length}</div></div>
    <div class="kpi-card"><div class="kpi-label">Pending Queue</div><div class="kpi-value">${pending.length}</div></div>
    <div class="kpi-card"><div class="kpi-label">Active Orders</div><div class="kpi-value">${active.length}</div></div>
    <div class="kpi-card"><div class="kpi-label">Completed Sales</div><div class="kpi-value">${formatPkr(revenue)}</div></div>
  `;

  const top = orders.slice(0, 12);
  if (top.length === 0) {
    recentEl.innerHTML = '<p class="muted small">No orders loaded yet.</p>';
    return;
  }
  recentEl.innerHTML = `
    <table>
      <thead><tr><th>Order</th><th>Type</th><th>Customer / Table</th><th>Status</th><th>Total</th></tr></thead>
      <tbody>
        ${top
          .map(
            (o) => `<tr>
              <td><strong>#${escapeHtml(o.orderNumber || o.id)}</strong></td>
              <td>${escapeHtml(o.orderType || '')}</td>
              <td>${escapeHtml(o.tableLabel || o.customerName || '-')}</td>
              <td><span class="badge">${escapeHtml(o.status || 'pending')}</span></td>
              <td>${formatPkr(o.totalPkr)}</td>
            </tr>`,
          )
          .join('')}
      </tbody>
    </table>
  `;
}
