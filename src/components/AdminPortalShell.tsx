import React, {Suspense, lazy, useEffect, useState} from 'react';
import {AdminLayout} from './AdminLayout';
import {LoginScreen} from './LoginScreen';
import {StaffLoadingScreen} from './staff-ui/StaffDesignSystem';
import {Skeleton} from '../design';
import {auth} from '../firebase';
import {
  clearFastSessionMarker,
  readValidFastSessionMarker,
  saveFastSessionMarker,
} from '../lib/fastAuthSession';
import {useAdminData} from '../context/AdminDataContext';
import type {AdminTab} from '../types';

const DashboardView = lazy(() =>
  import('./DashboardView').then((m) => ({default: m.DashboardView})),
);
const OperationsMonitoringView = lazy(() =>
  import('./OperationsMonitoringView').then((m) => ({default: m.OperationsMonitoringView})),
);
const StaffAccessView = lazy(() =>
  import('./StaffAccessView').then((m) => ({default: m.StaffAccessView})),
);
const DepartmentSalesView = lazy(() =>
  import('./DepartmentSalesView').then((m) => ({default: m.DepartmentSalesView})),
);
const OrdersView = lazy(() =>
  import('./OrdersView').then((m) => ({default: m.OrdersView})),
);
const OffersManagerView = lazy(() =>
  import('./OffersManagerView').then((m) => ({default: m.OffersManagerView})),
);
const WhatsAppOrderBotView = lazy(() =>
  import('./WhatsAppOrderBotView').then((m) => ({default: m.WhatsAppOrderBotView})),
);
const KdsAndPrintView = lazy(() =>
  import('./KdsAndPrintView').then((m) => ({default: m.KdsAndPrintView})),
);
const MenuAndMigrationView = lazy(() =>
  import('./MenuAndMigrationView').then((m) => ({default: m.MenuAndMigrationView})),
);
const InventoryView = lazy(() =>
  import('./InventoryView').then((m) => ({default: m.InventoryView})),
);
const FinanceView = lazy(() =>
  import('./FinanceView').then((m) => ({default: m.FinanceView})),
);
const StaffView = lazy(() =>
  import('./StaffAndRidersView').then((m) => ({default: m.StaffView})),
);
const RidersView = lazy(() =>
  import('./StaffAndRidersView').then((m) => ({default: m.RidersView})),
);
const WaitersView = lazy(() =>
  import('./WaitersView').then((m) => ({default: m.WaitersView})),
);
const CustomersView = lazy(() =>
  import('./CustomersView').then((m) => ({default: m.CustomersView})),
);
const ReportsView = lazy(() =>
  import('./ReportsAndAiView').then((m) => ({default: m.ReportsView})),
);
const AiManagerView = lazy(() =>
  import('./ReportsAndAiView').then((m) => ({default: m.AiManagerView})),
);
const DailyReportsView = lazy(() =>
  import('./DailyReportsView').then((m) => ({default: m.DailyReportsView})),
);
const BackendHealthView = lazy(() =>
  import('./BackendHealthView').then((m) => ({default: m.BackendHealthView})),
);
const SettingsView = lazy(() =>
  import('./SettingsView').then((m) => ({default: m.SettingsView})),
);

const TabSkeleton: React.FC = () => (
  <div className="space-y-4 py-2">
    <Skeleton className="h-7 w-48" />
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      <Skeleton className="h-24 w-full rounded-2xl" />
      <Skeleton className="h-24 w-full rounded-2xl" />
      <Skeleton className="h-24 w-full rounded-2xl" />
      <Skeleton className="h-24 w-full rounded-2xl" />
    </div>
    <Skeleton className="h-64 w-full rounded-2xl" />
  </div>
);

export const AdminPortalShell: React.FC<{
  onOpenCustomerStorefront?: () => void;
  onOpenRiderApp?: () => void;
  onOpenCounterApp?: () => void;
  onSwitchPortal?: (portal: 'customer' | 'counter' | 'waiter' | 'rider' | 'kitchen' | 'admin') => void;
  onExploreDemo?: () => void;
}> = ({onOpenCustomerStorefront, onOpenRiderApp, onOpenCounterApp, onSwitchPortal, onExploreDemo}) => {
  const {authReady, isAuthorizedAdmin, user, adminProfile} = useAdminData();
  const [fastAdminOk] = useState<boolean>(() =>
    Boolean(auth.currentUser && readValidFastSessionMarker('admin', auth.currentUser.uid)),
  );
  const [activeTab, setActiveTab] = useState<AdminTab>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('orderId')) return 'orders';
    } catch {
      // ignore
    }
    return 'dashboard';
  });

  useEffect(() => {
    if (!authReady) return;
    if (isAuthorizedAdmin && user?.email) {
      saveFastSessionMarker({
        uid: user.uid,
        email: user.email,
        role: adminProfile?.role || 'owner',
        portal: 'admin',
      });
    } else {
      clearFastSessionMarker('admin');
    }
  }, [authReady, isAuthorizedAdmin, user?.uid, user?.email, adminProfile?.role]);

  useEffect(() => {
    const onNotifOrderClick = (evt: Event) => {
      const detail = (evt as CustomEvent<{orderId?: string; mode?: string}>).detail;
      if (detail?.orderId && (!detail.mode || detail.mode === 'admin')) {
        setActiveTab('orders');
      }
    };
    window.addEventListener('dera-notification-order-click', onNotifOrderClick);
    return () => window.removeEventListener('dera-notification-order-click', onNotifOrderClick);
  }, []);

  // Returning verified Admin sees real layout shell immediately while role re-verifies in background
  if (!authReady && fastAdminOk) {
    return (
      <AdminLayout
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onOpenCustomerStorefront={onOpenCustomerStorefront}
        onOpenRiderApp={onOpenRiderApp}
        onOpenCounterApp={onOpenCounterApp}
        onSwitchPortal={onSwitchPortal}
      >
        <TabSkeleton />
      </AdminLayout>
    );
  }

  if (!authReady) {
    return <StaffLoadingScreen label="Connecting to Dera Shanwari Admin..." />;
  }

  if (!isAuthorizedAdmin) {
    return (
      <LoginScreen onBackToCustomer={onOpenCustomerStorefront} onExploreDemo={onExploreDemo} />
    );
  }

  const renderTab = () => {
    const resolvedTab = activeTab === 'pos' ? 'dashboard' : activeTab;
    switch (resolvedTab) {
      case 'dashboard':
        return <DashboardView onNavigate={setActiveTab} />;
      case 'counter_monitor':
        return <OperationsMonitoringView onNavigate={setActiveTab} />;
      case 'access_control':
        return <StaffAccessView />;
      case 'departments':
        return <DepartmentSalesView />;
      case 'orders':
        return <OrdersView />;
      case 'offers':
        return <OffersManagerView />;
      case 'waiter':
        return <OperationsMonitoringView initialSection="waiter" onNavigate={setActiveTab} />;
      case 'whatsapp_bot':
        return <WhatsAppOrderBotView onNavigate={setActiveTab} />;
      case 'kds':
        return <KdsAndPrintView />;
      case 'menu':
        return <MenuAndMigrationView />;
      case 'inventory':
        return <InventoryView />;
      case 'finance':
        return <FinanceView />;
      case 'staff':
        return <StaffView />;
      case 'waiters':
        return <WaitersView onNavigate={setActiveTab} />;
      case 'riders':
        return <RidersView onOpenRiderApp={onOpenRiderApp} />;
      case 'customers':
        return <CustomersView />;
      case 'reports':
        return <ReportsView />;
      case 'daily_reports':
        return <DailyReportsView onNavigate={setActiveTab} />;
      case 'ai_manager':
        return <AiManagerView />;
      case 'backend_health':
        return <BackendHealthView />;
      case 'settings':
        return <SettingsView />;
      default:
        return <DashboardView onNavigate={setActiveTab} />;
    }
  };

  return (
    <AdminLayout
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      onOpenCustomerStorefront={onOpenCustomerStorefront}
      onOpenRiderApp={onOpenRiderApp}
      onOpenCounterApp={onOpenCounterApp}
      onSwitchPortal={onSwitchPortal}
    >
      <Suspense fallback={<TabSkeleton />}>{renderTab()}</Suspense>
    </AdminLayout>
  );
};

export default AdminPortalShell;
