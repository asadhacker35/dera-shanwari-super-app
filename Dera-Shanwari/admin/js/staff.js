import {
  collection,
  doc,
  onSnapshot,
  setDoc,
  updateDoc,
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js';
import { db, escapeHtml } from './firebase.js';

export function subscribeAuthorizedStaff(onUpdate, onError) {
  return onSnapshot(
    collection(db, 'authorizedEmails'),
    (snap) => onUpdate(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
    (err) => onError && onError(err),
  );
}

export async function grantStaffAccess({ email, name, roles, canManageOffers, canReleaseTables, actorEmail }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes('@')) throw new Error('Enter a valid Gmail address.');
  if (!roles || roles.length === 0) throw new Error('Select at least one role.');
  const nowIso = new Date().toISOString();
  await setDoc(
    doc(db, 'authorizedEmails', cleanEmail),
    {
      email: cleanEmail,
      name: String(name || cleanEmail).trim().slice(0, 120),
      role: roles[0],
      roles,
      canManageOffers: Boolean(canManageOffers),
      canReleaseTables: Boolean(canReleaseTables),
      status: 'active',
      active: true,
      grantedBy: actorEmail,
      updatedAt: nowIso,
      createdAt: nowIso,
    },
    { merge: true },
  );
}

export async function setStaffStatus(emailKey, status) {
  await updateDoc(doc(db, 'authorizedEmails', emailKey), {
    status,
    active: status === 'active',
    updatedAt: new Date().toISOString(),
  });
}

export function renderStaffTable(container, staff, onStatusChange) {
  if (!staff || staff.length === 0) {
    container.innerHTML = '<p class="muted small">No staff accounts authorized yet.</p>';
    return;
  }
  container.innerHTML = `
    <table>
      <thead><tr><th>Email</th><th>Name</th><th>Roles</th><th>Flags</th><th>Status</th><th>Actions</th></tr></thead>
      <tbody>
        ${staff
          .map((s) => {
            const roles = Array.isArray(s.roles) && s.roles.length ? s.roles : [s.role || 'counter'];
            const isActive = s.active !== false && s.status === 'active';
            return `<tr>
              <td><strong>${escapeHtml(s.email || s.id)}</strong></td>
              <td>${escapeHtml(s.name || '-')}</td>
              <td>${roles.map((r) => `<span class="badge">${escapeHtml(r)}</span>`).join(' ')}</td>
              <td class="small muted">${s.canManageOffers ? 'Offers ' : ''}${s.canReleaseTables ? 'ReleaseTables' : ''}</td>
              <td><span class="badge ${isActive ? 'badge-ok' : 'badge-danger'}">${escapeHtml(s.status || 'active')}</span></td>
              <td class="inline-actions">
                ${isActive ? `<button type="button" class="btn btn-outline btn-sm" data-staff-status="suspended" data-email="${escapeHtml(s.id)}">Suspend</button>` : `<button type="button" class="btn btn-primary btn-sm" data-staff-status="active" data-email="${escapeHtml(s.id)}">Reactivate</button>`}
                <button type="button" class="btn btn-danger btn-sm" data-staff-status="revoked" data-email="${escapeHtml(s.id)}">Revoke</button>
              </td>
            </tr>`;
          })
          .join('')}
      </tbody>
    </table>
  `;

  container.querySelectorAll('[data-staff-status]').forEach((btn) => {
    btn.addEventListener('click', () => onStatusChange(btn.dataset.email, btn.dataset.staffStatus));
  });
}
