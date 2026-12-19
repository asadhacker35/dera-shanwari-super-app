import { escapeHtml, formatPkr } from './firebase.js';

export function findTableOrder(table, orders) {
  if (table.activeOrderId) {
    const found = orders.find((o) => o.id === table.activeOrderId);
    if (found) return found;
  }
  return orders.find(
    (o) =>
      o.orderType === 'dine_in' &&
      o.tableId === table.id &&
      !['completed', 'cancelled'].includes(o.status),
  );
}

export function renderWaiterTables(container, tables, orders) {
  const sorted = [...tables].sort((a, b) =>
    String(a.number || '').localeCompare(String(b.number || ''), undefined, { numeric: true }),
  );
  if (!sorted.length) {
    container.innerHTML = '<div class="card muted small">No tables available.</div>';
    return;
  }
  container.innerHTML = sorted
    .map((t) => {
      const ord = findTableOrder(t, orders);
      const occupied = t.status === 'occupied' || Boolean(ord);
      return `
        <button type="button" class="table-card ${occupied ? 'occupied' : 'free'}" data-pick-table="${escapeHtml(t.id)}">
          <div class="table-card-head">
            <span class="table-num">T-${escapeHtml(t.number)}</span>
            <span class="status-chip ${occupied ? 'occupied' : 'free'}">${occupied ? 'Occupied' : 'Free'}</span>
          </div>
          <div class="small muted">${escapeHtml(t.seats || 4)} seats</div>
          ${ord ? `<strong>${escapeHtml(formatPkr(ord.totalPkr))}</strong>` : '<span class="small muted">Tap to open</span>'}
        </button>`;
    })
    .join('');
}
