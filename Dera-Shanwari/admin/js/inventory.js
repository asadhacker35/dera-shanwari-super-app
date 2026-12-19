import {
  collection,
  doc,
  onSnapshot,
  updateDoc,
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js';
import { db, escapeHtml, formatPkr } from './firebase.js';

export function subscribeMenuInventory(onUpdate) {
  return onSnapshot(collection(db, 'menuItems'), (snap) => {
    onUpdate(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
  });
}

export async function toggleMenuAvailability(itemId, available) {
  await updateDoc(doc(db, 'menuItems', itemId), { available: Boolean(available) });
}

export function renderInventoryTable(container, items, onToggle) {
  if (!items || items.length === 0) {
    container.innerHTML = '<p class="muted small">No menu items found.</p>';
    return;
  }
  container.innerHTML = `
    <table>
      <thead><tr><th>Item</th><th>Category</th><th>Price</th><th>Availability</th><th>Toggle</th></tr></thead>
      <tbody>
        ${items
          .map((i) => {
            const avail = i.available !== false;
            return `<tr>
              <td><strong>${escapeHtml(i.name || i.id)}</strong></td>
              <td>${escapeHtml(i.categoryName || '-')}</td>
              <td>${formatPkr(i.pricePkr ?? i.price ?? 0)}</td>
              <td><span class="badge ${avail ? 'badge-ok' : 'badge-danger'}">${avail ? 'Available' : 'Out of Stock'}</span></td>
              <td><button type="button" class="btn btn-outline btn-sm" data-toggle-item="${escapeHtml(i.id)}" data-next="${avail ? '0' : '1'}">${avail ? 'Mark Out' : 'Mark Available'}</button></td>
            </tr>`;
          })
          .join('')}
      </tbody>
    </table>
  `;
  container.querySelectorAll('[data-toggle-item]').forEach((btn) => {
    btn.addEventListener('click', () => onToggle(btn.dataset.toggleItem, btn.dataset.next === '1'));
  });
}
