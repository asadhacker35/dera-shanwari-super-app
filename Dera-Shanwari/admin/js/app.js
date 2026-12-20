import { loginAdminGoogle, logoutAdmin, watchAdminAuth } from './auth.js';
import { renderDashboard } from './dashboard.js';
import { renderInventoryTable, subscribeMenuInventory, toggleMenuAvailability } from './inventory.js';
import { deleteOrderByAdmin, renderOrdersTable, subscribeOrders, updateOrderStatus } from './orders.js';
import { exportOrdersCsv, renderReports } from './reports.js';
import { loadSettings, saveSettings } from './settings.js';
import { deleteStaffRecord, grantStaffAccess, renderStaffTable, setStaffStatus, subscribeAuthorizedStaff } from './staff.js';

const $ = (id) => document.getElementById(id);
const state = { user: null, orders: [], staff: [], inventory: [], unsubs: [] };

function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add('hidden'), 3200);
}

function stopSubs() {
  state.unsubs.forEach((fn) => fn());
  state.unsubs = [];
}

function renderAll() {
  renderDashboard($('kpi-grid'), $('dashboard-recent-orders'), state.orders);
  renderOrdersTable(
    $('admin-orders-list'),
    state.orders,
    $('orders-search').value,
    $('orders-status-filter').value,
    {
      onStatus: async (id, st) => {
        try {
          await updateOrderStatus(id, st, state.user.email);
          toast(`Order updated to ${st}.`);
        } catch (err) {
          toast(err.message);
        }
      },
      onDelete: async (id) => {
        if (!window.confirm('Delete this order permanently?')) return;
        try {
          await deleteOrderByAdmin(id);
          toast('Order deleted.');
        } catch (err) {
          toast(err.message);
        }
      },
    },
  );
  renderStaffTable(
    $('staff-list'),
    state.staff,
    async (emailKey, status) => {
      try {
        await setStaffStatus(emailKey, status);
        toast(`Staff ${emailKey} set to ${status}.`);
      } catch (err) {
        toast(err.message);
      }
    },
    async (emailKey) => {
      try {
        await deleteStaffRecord(emailKey);
        toast(`Staff record ${emailKey} deleted.`);
      } catch (err) {
        toast(err.message);
      }
    },
    (entry) => {
      $('staff-email').value = entry.email || entry.id;
      $('staff-name').value = entry.name || '';
      const roles = Array.isArray(entry.roles) && entry.roles.length ? entry.roles : [entry.role || 'counter'];
      document.querySelectorAll('input[name="staffRole"]').forEach((el) => {
        el.checked = roles.includes(el.value);
      });
      $('staff-manage-offers').checked = Boolean(entry.canManageOffers);
      $('staff-release-tables').checked = Boolean(entry.canReleaseTables);
      const perms = entry.permissions || {};
      document.querySelectorAll('input[name="staffPerm"]').forEach((el) => {
        el.checked = perms[el.value] !== false;
      });
      $('staff-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
  );
  renderInventoryTable($('inventory-list'), state.inventory, async (id, next) => {
    try {
      await toggleMenuAvailability(id, next);
      toast('Menu availability updated.');
    } catch (err) {
      toast(err.message);
    }
  });
  renderReports($('reports-summary'), $('reports-breakdown'), state.orders);
}

function startDataStreams() {
  stopSubs();
  state.unsubs.push(subscribeOrders((list) => { state.orders = list; renderAll(); }, (err) => toast(err.message)));
  state.unsubs.push(subscribeAuthorizedStaff((list) => { state.staff = list; renderAll(); }, (err) => toast(err.message)));
  state.unsubs.push(subscribeMenuInventory((list) => { state.inventory = list; renderAll(); }));
  loadSettings().then((s) => {
    $('set-name').value = s.name || '';
    $('set-phone').value = s.phone || s.officialWhatsApp || '';
    $('set-address').value = s.address || '';
    $('set-delivery-fee').value = s.defaultDeliveryFeePkr ?? 150;
    $('set-tax-pct').value = s.taxPercent ?? 0;
    $('set-hours').value = s.openingHours || '';
  }).catch(() => {});
}

function bindEvents() {
  $('google-login-btn').addEventListener('click', async () => {
    $('login-error').classList.add('hidden');
    try {
      await loginAdminGoogle();
    } catch (err) {
      $('login-error').textContent = err.message;
      $('login-error').classList.remove('hidden');
    }
  });
  $('signout-btn').addEventListener('click', () => logoutAdmin());
  $('menu-toggle').addEventListener('click', () => $('sidebar').classList.toggle('open'));
  $('theme-toggle').addEventListener('click', () => document.documentElement.classList.toggle('dark'));

  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      document.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
      document.querySelectorAll('[data-view]').forEach((v) => v.classList.toggle('active', v.dataset.view === tab));
      $('page-title').textContent = btn.textContent;
      $('sidebar').classList.remove('open');
    });
  });

  $('orders-search').addEventListener('input', renderAll);
  $('orders-status-filter').addEventListener('change', renderAll);
  $('export-csv-btn').addEventListener('click', () => exportOrdersCsv(state.orders));

  $('staff-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = $('staff-email').value.trim().toLowerCase();
    const roles = Array.from(document.querySelectorAll('input[name="staffRole"]:checked')).map((el) => el.value);
    const permissions = {};
    document.querySelectorAll('input[name="staffPerm"]').forEach((el) => {
      permissions[el.value] = el.checked;
    });
    permissions.manageOffers = $('staff-manage-offers').checked;
    permissions.releaseTables = $('staff-release-tables').checked;
    const existingRecord = state.staff.find((s) => String(s.email || s.id).toLowerCase() === email);
    try {
      await grantStaffAccess({
        email,
        name: $('staff-name').value,
        roles,
        canManageOffers: $('staff-manage-offers').checked,
        canReleaseTables: $('staff-release-tables').checked,
        permissions,
        actorEmail: state.user.email,
        existingRecord,
      });
      $('staff-email').value = '';
      $('staff-name').value = '';
      toast('Staff access saved (effective immediately — no rules redeploy needed).');
    } catch (err) {
      toast(err.message);
    }
  });

  $('settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await saveSettings({
        name: $('set-name').value.trim(),
        phone: $('set-phone').value.trim(),
        officialWhatsApp: $('set-phone').value.trim(),
        address: $('set-address').value.trim(),
        defaultDeliveryFeePkr: Math.max(0, Math.round(Number($('set-delivery-fee').value || 0))),
        taxPercent: Math.max(0, Math.min(50, Number($('set-tax-pct').value || 0))),
        openingHours: $('set-hours').value.trim(),
      });
      toast('Settings saved to Firestore.');
    } catch (err) {
      toast(err.message);
    }
  });
}

bindEvents();
watchAdminAuth((user, allowed) => {
  state.user = user;
  if (allowed && user) {
    $('login-screen').classList.add('hidden');
    $('admin-shell').classList.remove('hidden');
    $('admin-user-email').textContent = user.email || '';
    startDataStreams();
  } else {
    stopSubs();
    $('admin-shell').classList.add('hidden');
    $('login-screen').classList.remove('hidden');
  }
});
