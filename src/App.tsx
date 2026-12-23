/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React, {Suspense, lazy, useEffect, useState} from 'react';
import {ErrorBoundary} from './components/ErrorBoundary';
import {OfflineBanner, Skeleton} from './design';
import {isDemoEnabled} from './lib/orderFlowHardening';
import {applyRoleManifest, type ManifestRole} from './lib/roleManifest';
import {prefetchPortalOnIdle} from './lib/portalPrefetch';
import {readLastUsedPortal, saveLastUsedPortal} from './lib/fastAuthSession';
import type {InternalStaffPortal} from './components/staff-ui/StaffLoginShell';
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

// Isolated Demo Mode workspaces (loaded only in dev or VITE_ENABLE_DEMO=true)
const DemoAdminWorkspace = lazy(() =>
  import('./components/demo/DemoAdminWorkspace').then((m) => ({default: m.DemoAdminWorkspace})),
);
const DemoCounterWorkspace = lazy(() =>
  import('./components/demo/DemoCounterWorkspace').then((m) => ({default: m.DemoCounterWorkspace})),
);
const DemoWaiterWorkspace = lazy(() =>
  import('./components/demo/DemoWaiterWorkspace').then((m) => ({default: m.DemoWaiterWorkspace})),
);
const DemoRiderWorkspace = lazy(() =>
  import('./components/demo/DemoRiderWorkspace').then((m) => ({default: m.DemoRiderWorkspace})),
);

const DEMO_ALLOWED = isDemoEnabled();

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

function detectInitialDemoPortal(initialMode: AppMode): InternalStaffPortal | null {
  if (!DEMO_ALLOWED || initialMode === 'customer' || initialMode === 'kitchen') return null;
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('demo') === '1' || params.get('demo') === 'true') {
      return initialMode;
    }
  } catch {
    // ignore URL parsing errors
  }
  return null;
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

export type {AdminTab};

export default function App() {
  const [appMode, setAppMode] = useState<AppMode>(() => detectInitialMode());
  const [demoPortal, setDemoPortal] = useState<InternalStaffPortal | null>(() =>
    detectInitialDemoPortal(detectInitialMode()),
  );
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
          setDemoPortal(null);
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
    const activeDisplayMode = (demoPortal || appMode) as ManifestRole;
    const suffix = demoPortal ? ' (Demo)' : '';
    applyRoleManifest(activeDisplayMode, suffix);
    if (activeDisplayMode === 'customer') {
      document.documentElement.dir = 'ltr';
      document.documentElement.lang = 'en';
    } else {
      saveLastUsedPortal(activeDisplayMode);
    }
  }, [appMode, demoPortal]);

  useEffect(() => {
    const last = readLastUsedPortal();
    if (last && last !== 'customer') {
      prefetchPortalOnIdle(last);
    }
    // Keep address bar aligned when a staff portal was restored from localStorage
    if (ENV_APP_MODE === 'dual' && appMode !== 'customer') {
      try {
        const url = new URL(window.location.href);
        if (!url.searchParams.get('mode') && !url.searchParams.get('app')) {
          const path = url.pathname.replace(/\/+$/, '').toLowerCase();
          const alreadyHasPath =
            path.endsWith('/admin') ||
            path.endsWith('/counter') ||
            path.endsWith('/waiter') ||
            path.endsWith('/rider') ||
            path.endsWith('/kitchen') ||
            path.endsWith('/delivery') ||
            path.endsWith('/table');
          if (!alreadyHasPath) {
            url.searchParams.set('mode', appMode);
            window.history.replaceState({mode: appMode, demo: Boolean(demoPortal)}, '', url.pathname + url.search);
          }
        }
      } catch {
        // ignore URL errors
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const nextMode = detectInitialMode();
      setAppMode(nextMode);
      setDemoPortal(detectInitialDemoPortal(nextMode));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const syncBrowserUrl = (nextMode: AppMode, isDemo: boolean) => {
    try {
      const url = new URL(window.location.href);
      const cleanedPath = url.pathname.replace(
        /\/(?:admin|counter|waiter|rider|kitchen|delivery|table|order|customer|menu)\/?$/i,
        '/',
      );
      url.pathname = cleanedPath.endsWith('/') ? cleanedPath : `${cleanedPath}/`;
      if (nextMode === 'customer') {
        url.searchParams.delete('mode');
        url.searchParams.delete('app');
        url.searchParams.delete('demo');
      } else {
        url.searchParams.set('mode', nextMode);
        url.searchParams.delete('app');
        if (isDemo && DEMO_ALLOWED) url.searchParams.set('demo', '1');
        else url.searchParams.delete('demo');
      }
      window.history.pushState({mode: nextMode, demo: isDemo}, '', url.pathname + url.search);
    } catch {
      // ignore history errors
    }
  };

  const switchMode = (nextMode: AppMode) => {
    if (ENV_APP_MODE !== 'dual') return;
    setDemoPortal(null);
    setAppMode(nextMode);
    saveLastUsedPortal(nextMode);
    syncBrowserUrl(nextMode, false);
  };

  const enterDemoPortal = (portal: InternalStaffPortal) => {
    if (!DEMO_ALLOWED) return;
    setDemoPortal(portal);
    if (ENV_APP_MODE === 'dual') {
      setAppMode(portal);
      syncBrowserUrl(portal, true);
    }
  };

  const exitDemoPortal = () => {
    const targetMode: AppMode = demoPortal || appMode;
    setDemoPortal(null);
    if (ENV_APP_MODE === 'dual') {
      syncBrowserUrl(targetMode, false);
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

  // Isolated Demo Mode workspaces (strictly gated behind DEV / VITE_ENABLE_DEMO=true)
  if (DEMO_ALLOWED && demoPortal) {
    return (
      <ErrorBoundary>
        <OfflineBanner />
        <Suspense fallback={<PortalLoadingFallback label="Opening demo workspace..." />}>
          {demoPortal === 'admin' && (
            <DemoAdminWorkspace onSwitchPortal={enterDemoPortal} onExitDemo={exitDemoPortal} />
          )}
          {demoPortal === 'counter' && (
            <DemoCounterWorkspace onSwitchPortal={enterDemoPortal} onExitDemo={exitDemoPortal} />
          )}
          {demoPortal === 'waiter' && (
            <DemoWaiterWorkspace onSwitchPortal={enterDemoPortal} onExitDemo={exitDemoPortal} />
          )}
          {demoPortal === 'rider' && (
            <DemoRiderWorkspace onSwitchPortal={enterDemoPortal} onExitDemo={exitDemoPortal} />
          )}
        </Suspense>
      </ErrorBoundary>
    );
  }

  if (appMode === 'kitchen') {
    return (
      <ErrorBoundary>
        <OfflineBanner />
        <Suspense fallback={<PortalLoadingFallback label="Opening kitchen screen..." />}>
          <AdminDataProvider disableAutoPrint>
            <KitchenDisplayView
              onBackToCustomer={ENV_APP_MODE === 'dual' ? () => switchMode('customer') : undefined}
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
        <OfflineBanner />
        {quotaBanner}
        <Suspense fallback={<PortalLoadingFallback label="Opening Rider app..." />}>
          <RiderApp
            onExploreDemo={() => enterDemoPortal('rider')}
            onBackToCustomer={ENV_APP_MODE === 'dual' ? () => switchMode('customer') : undefined}
            onSwitchPortal={ENV_APP_MODE === 'dual' ? (portal) => switchMode(portal) : undefined}
          />
        </Suspense>
      </ErrorBoundary>
    );
  }

  if (appMode === 'counter') {
    return (
      <ErrorBoundary>
        <OfflineBanner />
        {quotaBanner}
        <Suspense fallback={<PortalLoadingFallback label="Opening Counter POS..." />}>
          <AdminDataProvider disableAutoPrint>
            <CounterApp
              onExploreDemo={() => enterDemoPortal('counter')}
              onOpenCustomerMenu={ENV_APP_MODE === 'dual' ? () => switchMode('customer') : undefined}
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
        <OfflineBanner />
        {quotaBanner}
        <Suspense fallback={<PortalLoadingFallback label="Opening Waiter terminal..." />}>
          <AdminDataProvider disableAutoPrint>
            <WaiterApp
              onExploreDemo={() => enterDemoPortal('waiter')}
              onBackToCustomer={ENV_APP_MODE === 'dual' ? () => switchMode('customer') : undefined}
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
        <OfflineBanner />
        {quotaBanner}
        <Suspense fallback={<PortalLoadingFallback label="Loading menu..." />}>
          <CustomerApp
            onOpenAdminPortal={ENV_APP_MODE === 'dual' ? () => switchMode('admin') : undefined}
            onOpenPortal={ENV_APP_MODE === 'dual' ? (portal) => switchMode(portal) : undefined}
          />
        </Suspense>
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <OfflineBanner />
      {quotaBanner}
      <Suspense fallback={<PortalLoadingFallback label="Opening Admin Center..." />}>
        <AdminDataProvider disableAutoPrint>
          <AdminAppShell
            onOpenCustomerStorefront={ENV_APP_MODE === 'dual' ? () => switchMode('customer') : undefined}
            onOpenRiderApp={ENV_APP_MODE === 'dual' ? () => switchMode('rider') : undefined}
            onOpenCounterApp={ENV_APP_MODE === 'dual' ? () => switchMode('counter') : undefined}
            onSwitchPortal={ENV_APP_MODE === 'dual' ? (portal) => switchMode(portal) : undefined}
            onExploreDemo={() => enterDemoPortal('admin')}
          />
        </AdminDataProvider>
      </Suspense>
    </ErrorBoundary>
  );
}
