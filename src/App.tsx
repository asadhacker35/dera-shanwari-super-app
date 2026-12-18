/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import {useEffect, useState} from 'react';
import {AdminLayout} from './components/AdminLayout';
import {CounterApp} from './components/CounterApp';
import {CustomerApp} from './components/CustomerApp';
import {CustomersView} from './components/CustomersView';
import {DailyReportsView} from './components/DailyReportsView';
import {DashboardView} from './components/DashboardView';
import {DepartmentSalesView} from './components/DepartmentSalesView';
import {ErrorBoundary} from './components/ErrorBoundary';
import {FinanceView} from './components/FinanceView';
import {InventoryView} from './components/InventoryView';
import {KdsAndPrintView} from './components/KdsAndPrintView';
import {LoginScreen} from './components/LoginScreen';
import {MenuAndMigrationView} from './components/MenuAndMigrationView';
import {OffersManagerView} from './components/OffersManagerView';
import {OperationsMonitoringView} from './components/OperationsMonitoringView';
import {OrdersView} from './components/OrdersView';
import {AiManagerView, ReportsView} from './components/ReportsAndAiView';
import {RiderApp} from './components/RiderApp';
import {SettingsView} from './components/SettingsView';
import {StaffAccessView} from './components/StaffAccessView';
import {StaffPortalGateway} from './components/StaffPortalGateway';
import {RidersView, StaffView} from './components/StaffAndRidersView';
import {WaiterApp} from './components/WaiterApp';
import {WaitersView} from './components/WaitersView';
import {WhatsAppOrderBotView} from './components/WhatsAppOrderBotView';
import {AdminDataProvider, useAdminData} from './context/AdminDataContext';
import type {AdminTab, PortalKey} from './types';

type AppMode = PortalKey | 'staff-portal';
type EnvAppMode = PortalKey | 'dual';
const ENV_APP_MODE: EnvAppMode =
  import.meta.env.VITE_APP_MODE === 'customer'
    ? 'customer'
    : import.meta.env.VITE_APP_MODE === 'admin'
      ? 'admin'
      : import.meta.env.VITE_APP_MODE === 'counter'
        ? 'counter'
        : import.meta.env.VITE_APP_MODE === 'waiter'
          ? 'waiter'
          : import.meta.env.VITE_APP_MODE === 'rider'
            ? 'rider'
            : 'dual';

function detectInitialMode(): AppMode {
  if (ENV_APP_MODE !== 'dual') return ENV_APP_MODE;
  try {
    const params = new URLSearchParams(window.location.search);
    const modeParam = (params.get('mode') || params.get('app') || '').toLowerCase();
    const path = window.location.pathname.replace(/\/+$/, '').toLowerCase();
    if (
      modeParam === 'staff-portal' ||
      modeParam === 'staff' ||
      path === '/staff-portal' ||
      path.endsWith('/staff-portal')
    ) {
      return 'staff-portal';
    }
    if (modeParam === 'counter' || path === '/counter' || path.endsWith('/counter')) {
      return 'counter';
    }
    if (
      modeParam === 'rider' ||
      path === '/rider' ||
      path === '/delivery' ||
      path.endsWith('/rider') ||
      path.endsWith('/delivery')
    ) {
      return 'rider';
    }
    if (
      modeParam === 'waiter' ||
      path === '/waiter' ||
      path === '/table' ||
      path.endsWith('/waiter') ||
      path.endsWith('/table')
    ) {
      return 'waiter';
    }
    if (
      modeParam === 'customer' ||
      path === '/order' ||
      path === '/customer' ||
      path === '/menu' ||
      path.endsWith('/order') ||
      path.endsWith('/customer') ||
      path.endsWith('/menu')
    ) {
      return 'customer';
    }
    if (modeParam === 'admin' || path === '/admin' || path.endsWith('/admin')) {
      return 'admin';
    }
  } catch {
    // ignore URL parsing errors
  }
  // Root URL always opens the public Customer App
  return 'customer';
}

function AdminAppShell({
  onOpenCustomerStorefront,
  onOpenRiderApp,
  onOpenCounterApp,
  onOpenWaiterApp,
}: {
  onOpenCustomerStorefront?: () => void;
  onOpenRiderApp?: () => void;
  onOpenCounterApp?: () => void;
  onOpenWaiterApp?: () => void;
}) {
  const {authReady, isAuthorizedAdmin, isOwner} = useAdminData();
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
    const onNotifOrderClick = (evt: Event) => {
      const detail = (evt as CustomEvent<{orderId?: string; mode?: string}>).detail;
      if (detail?.orderId && (!detail.mode || detail.mode === 'admin')) {
        setActiveTab('orders');
      }
    };
    window.addEventListener('dera-notification-order-click', onNotifOrderClick);
    return () => window.removeEventListener('dera-notification-order-click', onNotifOrderClick);
  }, []);

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F5F7FA] dark:bg-[#0B1120] text-[#172033] dark:text-slate-100 flex items-center justify-center p-5">
        <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs px-5 py-4 text-sm font-medium flex items-center gap-3">
          <span className="w-4 h-4 rounded-full border-2 border-[#2563EB] border-t-transparent animate-spin shrink-0" />
          <span>Verifying Super Admin authorization...</span>
        </div>
      </div>
    );
  }

  // Exclusive Super Admin Gate: ONLY verified Super Admin email may enter Admin App.
  // Any other Google user (Counter, Waiter, Rider, Manager, Accountant, Customer) receives Access Denied.
  if (!isOwner || !isAuthorizedAdmin) {
    return (
      <LoginScreen
        onBackToCustomer={onOpenCustomerStorefront}
        onOpenCounterApp={onOpenCounterApp}
        onOpenWaiterApp={onOpenWaiterApp}
        onOpenRiderApp={onOpenRiderApp}
      />
    );
  }

  const renderTab = () => {
    switch (activeTab) {
      case 'dashboard':
      case 'pos':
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
    >
      {renderTab()}
    </AdminLayout>
  );
}

export default function App() {
  const [appMode, setAppMode] = useState<AppMode>(() => detectInitialMode());
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState(false);

  useEffect(() => {
    const onQuotaExceeded = () => setGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const onSwMessage = (event: MessageEvent) => {
      const data = event.data as {type?: string; orderId?: string; mode?: AppMode} | undefined;
      if (data?.type === 'NOTIFICATION_ORDER_CLICK') {
        if (ENV_APP_MODE === 'dual' && data.mode && ['admin', 'rider', 'customer'].includes(data.mode)) {
          setAppMode(data.mode);
        }
        window.setTimeout(() => {
          window.dispatchEvent(
            new CustomEvent('dera-notification-order-click', {
              detail: {orderId: data.orderId, mode: data.mode},
            }),
          );
        }, 120);
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onSwMessage);
  }, []);

  useEffect(() => {
    document.title =
      appMode === 'customer'
        ? 'Dera Shanwari — Order Online'
        : appMode === 'counter'
          ? 'Dera Shanwari — Counter Operations App'
          : appMode === 'waiter'
            ? 'Dera Shanwari — Waiter Ordering App'
            : appMode === 'rider'
              ? 'Dera Shanwari — Rider Delivery App'
              : 'Dera Shanwari Admin';
    if (appMode === 'customer') {
      document.documentElement.dir = 'ltr';
      document.documentElement.lang = 'en';
    }
  }, [appMode]);

  useEffect(() => {
    const onPopState = () => {
      setAppMode(detectInitialMode());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const switchMode = (nextMode: AppMode) => {
    if (ENV_APP_MODE !== 'dual') return;
    setAppMode(nextMode);
    try {
      const rawBase = import.meta.env.BASE_URL || '/';
      const basePrefix = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
      const targetPath = nextMode === 'customer' ? basePrefix : `${basePrefix}${nextMode}`;
      const url = new URL(window.location.href);
      url.pathname = targetPath;
      url.searchParams.delete('mode');
      url.searchParams.delete('app');
      window.history.pushState({mode: nextMode}, '', url.pathname + url.search);
    } catch {
      // ignore history errors
    }
  };

  const quotaBanner = gmpQuotaExceeded ? (
    <div
      role="alert"
      className="sticky top-0 z-50 bg-amber-100 border-b border-amber-300 text-amber-950 px-3 py-2 text-xs font-medium flex flex-wrap items-center justify-between gap-2"
    >
      <span>
        This preview&apos;s Google Maps key has reached its usage limit. To keep running it, switch to your own Google Maps API key in Settings.{' '}
        <a
          href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
          target="_blank"
          rel="noopener noreferrer"
          className="underline font-bold text-amber-900"
        >
          Learn how to fix quota exceeded errors
        </a>
      </span>
      <button
        type="button"
        onClick={() => setGmpQuotaExceeded(false)}
        className="px-2 py-0.5 rounded-lg bg-amber-200 hover:bg-amber-300 text-amber-950 font-bold cursor-pointer"
      >
        Dismiss
      </button>
    </div>
  ) : null;

  if (appMode === 'staff-portal') {
    return (
      <ErrorBoundary>
        {quotaBanner}
        <AdminDataProvider disableAutoPrint>
          <StaffPortalGateway
            onSelectPortal={(portal) => switchMode(portal)}
            onBackToCustomer={ENV_APP_MODE === 'dual' ? () => switchMode('customer') : undefined}
          />
        </AdminDataProvider>
      </ErrorBoundary>
    );
  }

  if (appMode === 'rider') {
    return (
      <ErrorBoundary>
        {quotaBanner}
        <RiderApp />
      </ErrorBoundary>
    );
  }

  if (appMode === 'counter') {
    return (
      <ErrorBoundary>
        {quotaBanner}
        <AdminDataProvider disableAutoPrint>
          <CounterApp />
        </AdminDataProvider>
      </ErrorBoundary>
    );
  }

  if (appMode === 'waiter') {
    return (
      <ErrorBoundary>
        {quotaBanner}
        <AdminDataProvider disableAutoPrint>
          <WaiterApp />
        </AdminDataProvider>
      </ErrorBoundary>
    );
  }

  if (appMode === 'customer') {
    return (
      <ErrorBoundary>
        {quotaBanner}
        <CustomerApp
          onOpenAdminPortal={ENV_APP_MODE === 'dual' ? () => switchMode('admin') : undefined}
          onOpenPortal={ENV_APP_MODE === 'dual' ? (portal) => switchMode(portal) : undefined}
        />
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      {quotaBanner}
      <AdminDataProvider disableAutoPrint>
        <AdminAppShell
          onOpenCustomerStorefront={ENV_APP_MODE === 'dual' ? () => switchMode('customer') : undefined}
          onOpenRiderApp={ENV_APP_MODE === 'dual' ? () => switchMode('rider') : undefined}
          onOpenCounterApp={ENV_APP_MODE === 'dual' ? () => switchMode('counter') : undefined}
          onOpenWaiterApp={ENV_APP_MODE === 'dual' ? () => switchMode('waiter') : undefined}
        />
      </AdminDataProvider>
    </ErrorBoundary>
  );
}
