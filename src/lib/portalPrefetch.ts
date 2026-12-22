import type {FastSessionPortal} from './fastAuthSession';

const prefetched = new Set<string>();

export function prefetchPortalChunk(portal: FastSessionPortal | 'customer'): void {
  if (prefetched.has(portal)) return;
  prefetched.add(portal);
  try {
    switch (portal) {
      case 'admin':
        void import('../context/AdminDataContext');
        void import('../components/AdminPortalShell');
        break;
      case 'counter':
        void import('../context/AdminDataContext');
        void import('../components/CounterApp');
        break;
      case 'waiter':
        void import('../context/AdminDataContext');
        void import('../components/WaiterApp');
        break;
      case 'rider':
        void import('../components/RiderApp');
        break;
      case 'kitchen':
        void import('../context/AdminDataContext');
        void import('../components/KitchenDisplayView');
        break;
      case 'customer':
        void import('../components/CustomerApp');
        break;
      default:
        break;
    }
  } catch {
    // Ignore transient preload errors
  }
}

export function prefetchPortalOnIdle(portal: FastSessionPortal | 'customer'): void {
  if (typeof window === 'undefined') return;
  const win = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: {timeout: number}) => number;
  };
  if (typeof win.requestIdleCallback === 'function') {
    win.requestIdleCallback(() => prefetchPortalChunk(portal), {timeout: 2500});
  } else {
    window.setTimeout(() => prefetchPortalChunk(portal), 1200);
  }
}
