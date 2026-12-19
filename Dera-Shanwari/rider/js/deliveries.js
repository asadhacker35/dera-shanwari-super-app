import { doc, serverTimestamp, updateDoc } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js';
import { buildGoogleMapsUrl, db, escapeHtml, formatPkr } from './firebase.js';

const NEXT_STEP = {
  assigned: { status: 'accepted', label: 'Accept Delivery', tsField: 'acceptedAt' },
  accepted: { status: 'arrived_restaurant', label: 'Arrived at Restaurant', tsField: 'arrivedRestaurantAt' },
  arrived_restaurant: { status: 'picked_up', label: 'Picked Up Order', tsField: 'pickedUpAt' },
  picked_up: { status: 'arrived_customer', label: 'Arrived at Customer', tsField: 'arrivedCustomerAt' },
  arrived_customer: { status: 'delivered', label: 'Mark Delivered', tsField: 'deliveredAt' },
};

const UNLOCKED_STATUSES = ['accepted', 'arrived_restaurant', 'picked_up', 'arrived_customer', 'delivered'];

export async function advanceAssignment(assignment, nextStatus, tsField, extra = {}) {
  const patch = {
    status: nextStatus,
    [tsField]: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...extra,
  };
  await updateDoc(doc(db, 'riderAssignments', assignment.id), patch);
}

export async function markCashCollected(assignment) {
  // STRICT RULE: Rider may set 'with_rider' or 'submitted_by_rider' — NEVER 'received_at_counter'.
  await updateDoc(doc(db, 'riderAssignments', assignment.id), {
    cashHandoverStatus: 'with_rider',
    collectedCashPkr: Number(assignment.totalPkr) || 0,
    cashCollectedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

export async function submitCashToCounter(assignment) {
  await updateDoc(doc(db, 'riderAssignments', assignment.id), {
    cashHandoverStatus: 'submitted_by_rider',
    cashSubmittedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

export async function toggleRiderOnline(uid, nextOnline) {
  await updateDoc(doc(db, 'riders', uid), {
    isOnline: Boolean(nextOnline),
    lastSeenAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

export function shareRiderGps(uid) {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('GPS not supported on this device.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          await updateDoc(doc(db, 'riders', uid), {
            isOnline: true,
            lastLat: Number(pos.coords.latitude),
            lastLng: Number(pos.coords.longitude),
            locationAccuracyMeters: Math.round(Number(pos.coords.accuracy) || 0),
            lastSeenAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          resolve(pos.coords);
        } catch (err) {
          reject(err);
        }
      },
      (err) => reject(new Error(err.message || 'Location permission denied.')),
      { enableHighAccuracy: true, timeout: 12000 },
    );
  });
}

export function renderActiveDeliveries(container, assignments) {
  const active = assignments.filter((a) => !['delivered', 'cancelled', 'declined'].includes(a.status));
  if (!active.length) {
    container.innerHTML = '<div class="card muted small">No active deliveries assigned to you right now.</div>';
    return;
  }
  container.innerHTML = active
    .map((a) => {
      const unlocked = UNLOCKED_STATUSES.includes(a.status);
      const step = NEXT_STEP[a.status];
      const mapsUrl = unlocked ? buildGoogleMapsUrl(a.deliveryLat, a.deliveryLng) : '';
      const isCod = a.paymentMethod === 'cod' || a.cashHandoverStatus === 'pending_collection' || a.cashHandoverStatus === 'with_rider';
      return `
        <article class="card">
          <div class="delivery-head">
            <div>
              <strong>Order #${escapeHtml(a.orderNumber || a.orderId)}</strong>
              <div class="small muted">${escapeHtml(a.itemsSummary || 'Food delivery order')}</div>
            </div>
            <span class="status-chip ${escapeHtml(a.status)}">${escapeHtml(a.status.replace(/_/g, ' '))}</span>
          </div>
          ${
            unlocked
              ? `<div>
                   <div><strong>${escapeHtml(a.customerName || 'Customer')}</strong></div>
                   <div class="small muted">${escapeHtml(a.customerPhone || 'No phone')}</div>
                   <div class="small">${escapeHtml(a.deliveryAddress || 'Address not provided')}</div>
                 </div>`
              : `<div class="privacy-box">Privacy protected: Accept this assignment to reveal customer phone, address, and map pin.</div>`
          }
          <div class="delivery-head">
            <span class="small muted">${escapeHtml(String(a.paymentMethod || 'cod').toUpperCase())}</span>
            <strong>${escapeHtml(formatPkr(a.totalPkr))}</strong>
          </div>
          <div class="inline-actions">
            ${step ? `<button type="button" class="btn btn-primary btn-sm" data-step-id="${escapeHtml(a.id)}" data-next-status="${escapeHtml(step.status)}" data-ts="${escapeHtml(step.tsField)}">${escapeHtml(step.label)}</button>` : ''}
            ${mapsUrl ? `<a class="btn btn-info btn-sm" href="${escapeHtml(mapsUrl)}" target="_blank" rel="noopener">Open Maps</a>` : ''}
            ${unlocked && a.customerPhone ? `<a class="btn btn-outline btn-sm" href="tel:${escapeHtml(a.customerPhone)}">Call</a>` : ''}
            ${unlocked && isCod && a.cashHandoverStatus === 'pending_collection' ? `<button type="button" class="btn btn-warning btn-sm" data-collect-id="${escapeHtml(a.id)}">Collected COD</button>` : ''}
          </div>
        </article>`;
    })
    .join('');
}
