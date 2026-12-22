import type {AdminTab} from '../types';

export type AdminSectionId = 'home' | 'orders' | 'menu' | 'staff' | 'money' | 'settings';

export interface AdminSubTabItem {
  id: AdminTab;
  label: string;
}

export interface AdminSectionDef {
  id: AdminSectionId;
  label: string;
  defaultTab: AdminTab;
  subTabs: AdminSubTabItem[];
}

/**
 * Consolidated 6-section Admin navigation.
 * Preserves every legacy AdminTab ID so deep links & internal navigate() calls keep working.
 * Removes duplicate POS screen from Admin (Counter owns POS order entry).
 */
export const ADMIN_SECTIONS: AdminSectionDef[] = [
  {
    id: 'home',
    label: 'Home',
    defaultTab: 'dashboard',
    subTabs: [
      {id: 'dashboard', label: 'Overview'},
      {id: 'counter_monitor', label: 'Live view'},
    ],
  },
  {
    id: 'orders',
    label: 'Orders',
    defaultTab: 'orders',
    subTabs: [
      {id: 'orders', label: 'All orders'},
      {id: 'kds', label: 'Kitchen log'},
      {id: 'whatsapp_bot', label: 'WhatsApp'},
      {id: 'waiter', label: 'Tables'},
    ],
  },
  {
    id: 'menu',
    label: 'Menu',
    defaultTab: 'menu',
    subTabs: [
      {id: 'menu', label: 'Items'},
      {id: 'offers', label: 'Offers'},
      {id: 'inventory', label: 'Inventory'},
    ],
  },
  {
    id: 'staff',
    label: 'Staff',
    defaultTab: 'staff',
    subTabs: [
      {id: 'staff', label: 'Staff & attendance'},
      {id: 'waiters', label: 'Waiters'},
      {id: 'riders', label: 'Riders'},
      {id: 'access_control', label: 'Access'},
      {id: 'customers', label: 'Customers'},
    ],
  },
  {
    id: 'money',
    label: 'Money',
    defaultTab: 'finance',
    subTabs: [
      {id: 'finance', label: 'Cash & expenses'},
      {id: 'reports', label: 'Reports'},
      {id: 'departments', label: 'Departments'},
      {id: 'daily_reports', label: 'Daily reports'},
    ],
  },
  {
    id: 'settings',
    label: 'Settings',
    defaultTab: 'settings',
    subTabs: [
      {id: 'settings', label: 'Settings'},
      {id: 'ai_manager', label: 'Assistant'},
      {id: 'backend_health', label: 'Health'},
    ],
  },
];

const TAB_TO_SECTION: Record<AdminTab, AdminSectionId> = {
  dashboard: 'home',
  pos: 'home', // Removed duplicate POS — redirects to Home overview
  counter_monitor: 'home',
  orders: 'orders',
  kds: 'orders',
  whatsapp_bot: 'orders',
  waiter: 'orders',
  menu: 'menu',
  offers: 'menu',
  inventory: 'menu',
  staff: 'staff',
  waiters: 'staff',
  riders: 'staff',
  access_control: 'staff',
  customers: 'staff',
  finance: 'money',
  reports: 'money',
  departments: 'money',
  daily_reports: 'money',
  settings: 'settings',
  ai_manager: 'settings',
  backend_health: 'settings',
};

export function resolveAdminSection(tab: AdminTab): AdminSectionId {
  return TAB_TO_SECTION[tab] ?? 'home';
}

export function normalizeLegacyAdminTab(tab: AdminTab): AdminTab {
  if (tab === 'pos') return 'dashboard';
  return tab;
}

export function getAdminSectionDef(sectionId: AdminSectionId): AdminSectionDef {
  return ADMIN_SECTIONS.find((s) => s.id === sectionId) || ADMIN_SECTIONS[0];
}
