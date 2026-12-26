import type {FastSessionPortal} from './fastAuthSession';

const prefetched = new Set<string>();

export function prefetchPortalChunk(portal: FastSessionPortal | 'customer'): void {
  if (prefetched.has(portal)) return;
  prefetched.add(portal);
  const swallow = (p: Promise<unknown>) => {
    void p.catch(() => {
      prefetched.delete(portal);
    });
  };
  try {
    switch (portal) {
      case 'admin':
        swallow(import('../context/AdminDataContext'));
        swallow(import('../components/AdminPortalShell'));
        break;
      case 'counter':
        swallow(import('../context/AdminDataContext'));
        swallow(import('../components/CounterApp'));
        break;
      case 'waiter':
        swallow(import('../context/AdminDataContext'));
        swallow(import('../components/WaiterApp'));
        break;
      case 'rider':
        swallow(import('../components/RiderApp'));
        break;
      case 'kitchen':
        swallow(import('../context/AdminDataContext'));
        swallow(import('../components/KitchenDisplayView'));
        break;
      case 'customer':
        swallow(import('../components/CustomerApp'));
        break;
      default:
        break;
    }
  } catch {
    prefetched.delete(portal);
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
