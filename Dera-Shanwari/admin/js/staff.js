import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  setDoc,
  updateDoc,
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js';
import { db, escapeHtml, SUPER_ADMIN_EMAIL } from './firebase.js';

export function subscribeAuthorizedStaff(onUpdate, onError) {
  return onSnapshot(
    collection(db, 'authorizedEmails'),
    (snap) => onUpdate(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
    (err) => onError && onError(err),
  );
}

export async function grantStaffAccess({
  email,
  name,
  roles,
  canManageOffers,
  canReleaseTables,
  permissions,
  actorEmail,
  existingRecord,
}) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes('@')) throw new Error('Enter a valid Gmail address.');
  if (!roles || roles.length === 0) throw new Error('Select at least one role.');
  const safeRoles =
    cleanEmail === SUPER_ADMIN_EMAIL
      ? ['owner']
      : roles.filter((r) => r !== 'owner');
  if (safeRoles.length === 0) throw new Error('Select at least one non-owner staff role.');

  const nowIso = new Date().toISOString();
  const payload = {
    id: cleanEmail,
    email: cleanEmail,
    name: String(name || cleanEmail).trim().slice(0, 120),
    role: safeRoles[0],
    roles: safeRoles,
    canManageOffers: Boolean(canManageOffers),
    canReleaseTables: Boolean(canReleaseTables),
    permissions: permissions && typeof permissions === 'object' ? { ...permissions } : {},
    status: 'active',
    active: true,
    createdBy: existingRecord?.createdBy || String(actorEmail || SUPER_ADMIN_EMAIL).trim().toLowerCase(),
    createdAt: existingRecord?.createdAt || nowIso,
    updatedAt: nowIso,
  };
  if (existingRecord?.uid) payload.uid = existingRecord.uid;

  await setDoc(doc(db, 'authorizedEmails', cleanEmail), payload, { merge: true });
}

export async function setStaffStatus(emailKey, status) {
  const cleanKey = String(emailKey || '').trim().toLowerCase();
  if (cleanKey === SUPER_ADMIN_EMAIL && status !== 'active') {
    throw new Error('The Master Super Admin account cannot be suspended or revoked.');
  }
  await updateDoc(doc(db, 'authorizedEmails', cleanKey), {
    status,
    active: status === 'active',
    updatedAt: new Date().toISOString(),
  });
}

export async function deleteStaffRecord(emailKey) {
  const cleanKey = String(emailKey || '').trim().toLowerCase();
  if (cleanKey === SUPER_ADMIN_EMAIL) {
    throw new Error('The Master Super Admin record cannot be deleted.');
  }
  await deleteDoc(doc(db, 'authorizedEmails', cleanKey));
}

export function renderStaffTable(container, staff, onStatusChange, onDelete, onEdit) {
  if (!staff || staff.length === 0) {
    container.innerHTML = '<p class="muted small">No staff accounts authorized yet.</p>';
    return;
  }
  container.innerHTML = `
    <table>
      <thead><tr><th>Email / UID</th><th>Name</th><th>Roles</th><th>Status</th><th>Actions</th></tr></thead>
      <tbody>
        ${staff
          .map((s) => {
            const roles = Array.isArray(s.roles) && s.roles.length ? s.roles : [s.role || 'counter'];
            const isActive = s.active === true && s.status === 'active';
            const isOwner = String(s.email || s.id).toLowerCase() === SUPER_ADMIN_EMAIL;
            const uidLabel = s.uid ? `UID: ${String(s.uid).slice(0, 10)}...` : 'UID binds on 1st login';
            return `<tr>
              <td>
                <strong>${escapeHtml(s.email || s.id)}</strong>
                <div class="small muted">${escapeHtml(uidLabel)}</div>
              </td>
              <td>${escapeHtml(s.name || '-')}</td>
              <td>${roles.map((r) => `<span class="badge">${escapeHtml(r)}</span>`).join(' ')}</td>
              <td><span class="badge ${isActive ? 'badge-ok' : 'badge-danger'}">${escapeHtml(s.status || 'active')}</span></td>
              <td class="inline-actions">
                ${
                  isOwner
                    ? '<span class="small muted">Protected Owner</span>'
                    : `<button type="button" class="btn btn-outline btn-sm" data-staff-edit="${escapeHtml(s.id)}">Edit</button>
                       ${isActive ? `<button type="button" class="btn btn-outline btn-sm" data-staff-status="suspended" data-email="${escapeHtml(s.id)}">Suspend</button>` : `<button type="button" class="btn btn-primary btn-sm" data-staff-status="active" data-email="${escapeHtml(s.id)}">Activate</button>`}
                       <button type="button" class="btn btn-danger btn-sm" data-staff-status="revoked" data-email="${escapeHtml(s.id)}">Revoke</button>
                       <button type="button" class="btn btn-outline btn-sm" data-staff-delete="${escapeHtml(s.id)}">Delete</button>`
                }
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
  container.querySelectorAll('[data-staff-delete]').forEach((btn) => {
    btn.addEventListener('click', () => onDelete && onDelete(btn.dataset.staffDelete));
  });
  container.querySelectorAll('[data-staff-edit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = staff.find((x) => x.id === btn.dataset.staffEdit);
      if (target && onEdit) onEdit(target);
    });
  });
}
