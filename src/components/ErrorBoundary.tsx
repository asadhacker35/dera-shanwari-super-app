import React from 'react';
import {formatStaffFriendlyError} from '../firebase';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{children: React.ReactNode}, State> {
  state: State = {hasError: false, message: ''};

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: formatStaffFriendlyError(error, 'An unexpected display error occurred. Please reload the app.'),
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[DeraApp:ErrorBoundary]', {
      timestamp: new Date().toISOString(),
      message: String(error?.message || error || '').slice(0, 320),
      componentStack: (info.componentStack || '').slice(0, 500),
    });
  }

  private handleResetCacheAndReload = async () => {
    try {
      sessionStorage.removeItem('dera_chunk_reloaded');
    } catch {
      // ignore storage errors
    }
    try {
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister().catch(() => false)));
      }
    } catch {
      // ignore SW errors
    }
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k).catch(() => false)));
      }
    } catch {
      // ignore cache errors
    }
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F5F7FA] dark:bg-[#0B1120] text-[#172033] dark:text-slate-100 flex items-center justify-center p-6">
          <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 shadow-sm rounded-xl max-w-lg w-full p-6 space-y-4">
            <h1 className="text-lg font-bold text-[#DC2626] dark:text-rose-400">Application Recovery</h1>
            <p className="text-sm text-[#667085] dark:text-slate-300 break-words">{this.state.message}</p>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="h-9 px-4 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white font-semibold text-xs transition cursor-pointer"
              >
                Reload App
              </button>
              <button
                type="button"
                onClick={() => void this.handleResetCacheAndReload()}
                className="h-9 px-4 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-[#172033] dark:text-slate-200 font-semibold text-xs transition cursor-pointer"
              >
                Clear Cache &amp; Reload
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
