import { escapeHtml, formatPkr } from './firebase.js';

export function renderRiderReports(kpiEl, historyEl, assignments) {
  const delivered = assignments.filter((a) => a.status === 'delivered');
  const pendingCod = delivered
    .filter((a) => ['with_rider', 'pending_collection'].includes(a.cashHandoverStatus))
    .reduce((sum, a) => sum + (Number(a.collectedCashPkr ?? a.totalPkr) || 0), 0);
  const submittedCod = delivered
    .filter((a) => a.cashHandoverStatus === 'submitted_by_rider')
    .reduce((sum, a) => sum + (Number(a.collectedCashPkr ?? a.totalPkr) || 0), 0);
  const confirmedCod = delivered
    .filter((a) => a.cashHandoverStatus === 'received_at_counter')
    .reduce((sum, a) => sum + (Number(a.cashConfirmedPkr ?? a.totalPkr) || 0), 0);

  kpiEl.innerHTML = `
    <div class="kpi-card"><span class="small muted">Delivered Orders</span><span class="kpi-val">${delivered.length}</span></div>
    <div class="kpi-card"><span class="small muted">Cash With Me</span><span class="kpi-val">${escapeHtml(formatPkr(pendingCod))}</span></div>
    <div class="kpi-card"><span class="small muted">Submitted (Awaiting Counter)</span><span class="kpi-val">${escapeHtml(formatPkr(submittedCod))}</span></div>
    <div class="kpi-card"><span class="small muted">Confirmed by Counter</span><span class="kpi-val">${escapeHtml(formatPkr(confirmedCod))}</span></div>
  `;

  if (!delivered.length) {
    historyEl.innerHTML = '<div class="muted small">No completed deliveries yet.</div>';
    return;
  }

  historyEl.innerHTML = `
    <table>
      <thead><tr><th>Order</th><th>Amount</th><th>COD Status</th><th>Action</th></tr></thead>
      <tbody>
        ${delivered
          .map(
            (a) => `
            <tr>
              <td>#${escapeHtml(a.orderNumber || a.orderId)}</td>
              <td>${escapeHtml(formatPkr(a.totalPkr))}</td>
              <td><span class="status-chip ${escapeHtml(a.cashHandoverStatus || '')}">${escapeHtml(a.cashHandoverStatus || 'n/a')}</span></td>
              <td>
                ${
                  a.cashHandoverStatus === 'with_rider' || a.cashHandoverStatus === 'pending_collection'
                    ? `<button type="button" class="btn btn-primary btn-sm" data-submit-cod="${escapeHtml(a.id)}">Submit to Counter</button>`
                    : '<span class="small muted">—</span>'
                }
              </td>
            </tr>`,
          )
          .join('')}
      </tbody>
    </table>`;
}
