/**
 * React hook subscribing to the isolated connected Dera Shanwari Demo Store.
 * Synchronizes immediately across portal switches in the same tab AND across
 * multiple browser tabs on the same device via localStorage + BroadcastChannel.
 */

import {useCallback, useEffect, useState} from 'react';
import {
  DEMO_BROADCAST_CHANNEL,
  DEMO_STATE_EVENT,
  DEMO_STORAGE_KEY,
  loadDemoState,
  resetDemoStorage,
  saveDemoState,
  type DemoState,
} from '../lib/demoStore';
import type {StaffToastItem} from '../components/staff-ui/StaffDesignSystem';

export function useDemoStore() {
  const [state, setState] = useState<DemoState>(() => loadDemoState());
  const [toasts, setToasts] = useState<StaffToastItem[]>([]);

  const pushDemoToast = useCallback((type: StaffToastItem['type'], message: string) => {
    const id = `demo-toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [{id, type, message}, ...prev].slice(0, 4));
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3800);
  }, []);

  const dismissDemoToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  useEffect(() => {
    const onCustomEvent = (ev: Event) => {
      const next = (ev as CustomEvent<DemoState>).detail;
      if (next && next.version === 1) {
        setState(next);
      }
    };
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === DEMO_STORAGE_KEY && ev.newValue) {
        try {
          const parsed = JSON.parse(ev.newValue) as DemoState;
          if (parsed && parsed.version === 1) setState(parsed);
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener(DEMO_STATE_EVENT, onCustomEvent);
    window.addEventListener('storage', onStorage);

    let bc: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        bc = new BroadcastChannel(DEMO_BROADCAST_CHANNEL);
        bc.onmessage = (ev: MessageEvent) => {
          const data = ev.data as {type?: string; state?: DemoState} | undefined;
          if (data?.type === 'demo_state_update' && data.state?.version === 1) {
            setState(data.state);
          }
        };
      } catch {
        bc = null;
      }
    }

    return () => {
      window.removeEventListener(DEMO_STATE_EVENT, onCustomEvent);
      window.removeEventListener('storage', onStorage);
      if (bc) bc.close();
    };
  }, []);

  const updateState = useCallback((updater: (prev: DemoState) => DemoState) => {
    setState((prev) => {
      const next = updater(prev);
      saveDemoState(next);
      return next;
    });
  }, []);

  const resetDemo = useCallback(() => {
    const fresh = resetDemoStorage();
    setState(fresh);
    pushDemoToast('info', 'Demo environment reset to initial sample data.');
  }, [pushDemoToast]);

  return {
    state,
    updateState,
    resetDemo,
    toasts,
    pushDemoToast,
    dismissDemoToast,
  };
}
