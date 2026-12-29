/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React, {Suspense, lazy, useEffect, useState} from 'react';
import {ErrorBoundary} from './components/ErrorBoundary';
import {LanguageToggle} from './components/LanguageToggle';
import {applyLanguageToDocument, readStoredLanguage} from './lib/i18n';
import {OfflineBanner, Skeleton} from './design';
import {applyRoleManifest, type ManifestRole} from './lib/roleManifest';
import {prefetchPortalOnIdle} from './lib/portalPrefetch';
import {readLastUsedPortal, saveLastUsedPortal} from './lib/fastAuthSession';
import {isTestMode, setTestMode} from './lib/testMode';
import type {AdminTab, PortalKey} from './types';

// Lazy-loaded portals for fast initial load & isolated chunks (< 500 kB entry)
const CustomerApp = lazy(() =>
  import('./components/CustomerApp').then((m) => ({default: m.CustomerApp})),
);
const CounterApp = lazy(() =>
  import('./components/CounterApp').then((m) => ({default: m.CounterApp})),
);
const WaiterApp = lazy(() =>
  import('./components/WaiterApp').then((m) => ({default: m.WaiterApp})),
);
const RiderApp = lazy(() =>
  import('./components/RiderApp').then((m) => ({default: m.RiderApp})),
);
const KitchenDisplayView = lazy(() =>
  import('./components/KitchenDisplayView').then((m) => ({default: m.KitchenDisplayView})),
);
const AdminDataProvider = lazy(() =>
  import('./context/AdminDataContext').then((m) => ({default: m.AdminDataProvider})),
);
const AdminAppShell = lazy(() => import('./components/AdminPortalShell'));


type AppMode = PortalKey | 'kitchen';
type EnvAppMode = AppMode | 'dual';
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
            : import.meta.env.VITE_APP_MODE === 'kitchen'
              ? 'kitchen'
              : 'dual';

function detectInitialMode(): AppMode {
  if (ENV_APP_MODE !== 'dual') return ENV_APP_MODE;
  try {
    const params = new URLSearchParams(window.location.search);
    const modeParam = (params.get('mode') || params.get('app') || '').toLowerCase();
    const path = window.location.pathname.replace(/\/+$/, '').toLowerCase();
    if (modeParam === 'kitchen' || path === '/kitchen' || path.endsWith('/kitchen')) {
      return 'kitchen';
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
    // Never redirect a customer scanning a Dine-In table QR code
    const hasTableQrParam = Boolean(params.get('tableId') || params.get('table'));
    if (!hasTableQrParam) {
      const lastPortal = readLastUsedPortal();
      if (lastPortal && lastPortal !== 'customer') {
        return lastPortal;
      }
    }
  } catch {
    // ignore URL parsing errors
  }
  return 'customer';
}


const PortalLoadingFallback: React.FC<{label?: string}> = ({label = 'Loading Dera Shanwari...'}) => (
  <div className="min-h-screen bg-[var(--ds-bg)] text-[var(--ds-text)] flex flex-col items-center justify-center p-6">
    <div className="w-full max-w-sm space-y-4">
      <div className="text-center space-y-1">
        <p className="text-xs font-medium text-[var(--ds-accent-text)]">Dera Shanwari</p>
        <p className="text-sm font-medium text-[var(--ds-text-muted)]">{label}</p>
      </div>
      <div className="rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface)] p-5 space-y-3">
        <Skeleton className="h-5 w-2/3" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-11 w-full rounded-lg" />
      </div>
    </div>
  </div>
);


const TestModeBanner: React.FC = () => {
  if (!isTestMode()) return null;
  return (
    <div role="alert" className="sticky top-0 z-[90] flex flex-wrap items-center justify-center gap-2 bg-amber-400 px-3 py-2 text-center text-sm font-bold text-black">
      <span>TEST MODE · Lock is off · ٹیسٹ موڈ، تالا بند ہے</span>
      <button type="button" onClick={() => setTestMode(false)} className="min-h-[36px] rounded-lg bg-black px-3 text-white cursor-pointer">
        Turn lock on · تالا لگائیں
      </button>
    </div>
  );
};

export type {AdminTab};

export default function App() {
  const [appMode, setAppMode] = useState<AppMode>(() => detectInitialMode());
  const [customerSettingsSignal, setCustomerSettingsSignal] = useState(0);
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
        if (ENV_APP_MODE === 'dual' && data.mode && ['admin', 'counter', 'waiter', 'rider', 'kitchen', 'customer'].includes(data.mode)) {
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
    const activeDisplayMode = appMode as ManifestRole;
    applyRoleManifest(activeDisplayMode, '');
    // Team G: har portal mein wahi yaad rakhi hui language, Urdu par RTL.
    applyLanguageToDocument(readStoredLanguage());
    if (activeDisplayMode !== 'customer') {
      saveLastUsedPortal(activeDisplayMode);
    }
  }, [appMode]);

  useEffect(() => {
    const last = readLastUsedPortal();
    if (last && last !== 'customer') {
      prefetchPortalOnIdle(last);
    }
    // Keep address bar aligned & seed a Customer base entry so mobile Back returns to Customer website
    if (ENV_APP_MODE === 'dual' && appMode !== 'customer') {
      try {
        const baseUrl = new URL(window.location.href);
        const cleanedBasePath = baseUrl.pathname.replace(
          /\/(?:admin|counter|waiter|rider|kitchen|delivery|table|order|customer|menu)\/?$/i,
          '/',
        );
        baseUrl.pathname = cleanedBasePath.endsWith('/') ? cleanedBasePath : `${cleanedBasePath}/`;
        baseUrl.searchParams.delete('mode');
        baseUrl.searchParams.delete('app');
        baseUrl.searchParams.delete('demo');

        const portalUrl = new URL(window.location.href);
        portalUrl.pathname = baseUrl.pathname;
        portalUrl.searchParams.set('mode', appMode);
        portalUrl.searchParams.delete('app');
        portalUrl.searchParams.delete('demo');

        const existingState = window.history.state as {mode?: AppMode; backToCustomerSeeded?: boolean} | null;
        if (!existingState?.backToCustomerSeeded) {
          window.history.replaceState({mode: 'customer', backToCustomerSeeded: true}, '', baseUrl.pathname + baseUrl.search);
          window.history.pushState({mode: appMode, backToCustomerSeeded: true}, '', portalUrl.pathname + portalUrl.search);
        }
      } catch {
        // ignore URL errors
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      const state = event.state as {mode?: AppMode} | null;
      if (state?.mode === 'customer') {
        setAppMode('customer');
        saveLastUsedPortal('customer');
        return;
      }
      if (state?.mode && ['admin', 'counter', 'waiter', 'rider', 'kitchen'].includes(state.mode)) {
        setAppMode(state.mode);
        return;
      }
      setAppMode(detectInitialMode());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const syncBrowserUrl = (nextMode: AppMode) => {
    try {
      const url = new URL(window.location.href);
      const cleanedPath = url.pathname.replace(
        /\/(?:admin|counter|waiter|rider|kitchen|delivery|table|order|customer|menu)\/?$/i,
        '/',
      );
      url.pathname = cleanedPath.endsWith('/') ? cleanedPath : `${cleanedPath}/`;
      url.searchParams.delete('app');
      url.searchParams.delete('demo');
      if (nextMode === 'customer') {
        url.searchParams.delete('mode');
      } else {
        url.searchParams.set('mode', nextMode);
      }
      window.history.pushState({mode: nextMode}, '', url.pathname + url.search);
    } catch {
      // ignore history errors
    }
  };

  const switchMode = (nextMode: AppMode) => {
    if (ENV_APP_MODE !== 'dual') return;
    setAppMode(nextMode);
    saveLastUsedPortal(nextMode);
    syncBrowserUrl(nextMode);
  };

  const exitToStaffPortalSettings = () => {
    if (ENV_APP_MODE === 'dual') {
      setAppMode('customer');
      setCustomerSettingsSignal((n) => n + 1);
      saveLastUsedPortal('customer');
      syncBrowserUrl('customer');
      return;
    }
    // Standalone portal build: redirect to configured Customer storefront Staff Portal Settings if set
    const customerUrl = (import.meta.env.VITE_CUSTOMER_WEB_URL || '').trim();
    if (customerUrl) {
      window.location.href = customerUrl;
    } else {
      setAppMode('customer');
      setCustomerSettingsSignal((n) => n + 1);
    }
  };

  const quotaBanner = gmpQuotaExceeded ? (
    <div
      role="alert"
      className="sticky top-0 z-50 bg-[var(--ds-warning-bg)] border-b border-[var(--ds-border)] text-[var(--ds-warning)] px-3 py-2 text-xs font-medium flex flex-wrap items-center justify-between gap-2"
    >
      <span>
        Google Maps usage limit reached. Direct Google Maps navigation links remain active.
      </span>
      <button
        type="button"
        onClick={() => setGmpQuotaExceeded(false)}
        className="min-h-[32px] px-2.5 rounded-lg bg-[var(--ds-surface)] border border-[var(--ds-border)] text-[var(--ds-text)] font-medium cursor-pointer"
      >
        Dismiss
      </button>
    </div>
  ) : null;


  if (appMode === 'kitchen') {
    return (
      <ErrorBoundary>
        <LanguageToggle portal="kitchen" floating />
        <OfflineBanner />
      <TestModeBanner />
        <Suspense fallback={<PortalLoadingFallback label="Opening kitchen screen..." />}>
          <AdminDataProvider disableAutoPrint portal="kitchen">
            <KitchenDisplayView
              onBackToCustomer={ENV_APP_MODE === 'dual' ? exitToStaffPortalSettings : undefined}
              onSwitchPortal={ENV_APP_MODE === 'dual' ? (portal) => switchMode(portal) : undefined}
            />
          </AdminDataProvider>
        </Suspense>
      </ErrorBoundary>
    );
  }

  if (appMode === 'rider') {
    return (
      <ErrorBoundary>
        <LanguageToggle portal="rider" floating />
        <OfflineBanner />
      <TestModeBanner />
        {quotaBanner}
        <Suspense fallback={<PortalLoadingFallback label="Opening Rider app..." />}>
          <RiderApp
            onBackToCustomer={ENV_APP_MODE === 'dual' ? exitToStaffPortalSettings : undefined}
            onOpenCustomerMenu={ENV_APP_MODE === 'dual' ? exitToStaffPortalSettings : undefined}
            onSwitchPortal={ENV_APP_MODE === 'dual' ? (portal) => switchMode(portal) : undefined}
          />
        </Suspense>
      </ErrorBoundary>
    );
  }

  if (appMode === 'counter') {
    return (
      <ErrorBoundary>
        <LanguageToggle portal="counter" floating />
        <OfflineBanner />
      <TestModeBanner />
        {quotaBanner}
        <Suspense fallback={<PortalLoadingFallback label="Opening Counter POS..." />}>
          <AdminDataProvider disableAutoPrint portal="counter">
            <CounterApp
              onOpenCustomerMenu={ENV_APP_MODE === 'dual' ? exitToStaffPortalSettings : undefined}
              onSwitchPortal={ENV_APP_MODE === 'dual' ? (portal) => switchMode(portal) : undefined}
            />
          </AdminDataProvider>
        </Suspense>
      </ErrorBoundary>
    );
  }

  if (appMode === 'waiter') {
    return (
      <ErrorBoundary>
        <LanguageToggle portal="waiter" floating />
        <OfflineBanner />
      <TestModeBanner />
        {quotaBanner}
        <Suspense fallback={<PortalLoadingFallback label="Opening Waiter terminal..." />}>
          <AdminDataProvider disableAutoPrint portal="waiter">
            <WaiterApp
              onBackToCustomer={ENV_APP_MODE === 'dual' ? exitToStaffPortalSettings : undefined}
              onOpenCustomerMenu={ENV_APP_MODE === 'dual' ? exitToStaffPortalSettings : undefined}
              onSwitchPortal={ENV_APP_MODE === 'dual' ? (portal) => switchMode(portal) : undefined}
            />
          </AdminDataProvider>
        </Suspense>
      </ErrorBoundary>
    );
  }

  if (appMode === 'customer') {
    return (
      <ErrorBoundary>
        <LanguageToggle portal="customer" floating />
        <OfflineBanner />
      <TestModeBanner />
        {quotaBanner}
        <Suspense fallback={<PortalLoadingFallback label="Loading menu..." />}>
          <CustomerApp
            onOpenPortal={(portal) => switchMode(portal)}
            openSettingsSignal={customerSettingsSignal}
          />
        </Suspense>
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <LanguageToggle portal="admin" floating />
      <OfflineBanner />
      <TestModeBanner />
      {quotaBanner}
      <Suspense fallback={<PortalLoadingFallback label="Opening Admin Center..." />}>
        <AdminDataProvider disableAutoPrint portal="admin">
          <AdminAppShell
            onOpenCustomerStorefront={ENV_APP_MODE === 'dual' ? exitToStaffPortalSettings : undefined}
            onOpenCounterApp={ENV_APP_MODE === 'dual' ? () => switchMode('counter') : undefined}
            onOpenRiderApp={ENV_APP_MODE === 'dual' ? () => switchMode('rider') : undefined}
            onSwitchPortal={ENV_APP_MODE === 'dual' ? (portal) => switchMode(portal) : undefined}
          />
        </AdminDataProvider>
      </Suspense>
    </ErrorBoundary>
  );
}
