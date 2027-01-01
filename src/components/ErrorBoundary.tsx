import React from 'react';
import {formatStaffFriendlyError} from '../firebase';

interface State {
  hasError: boolean;
  message: string;
  details: string;
}

export class ErrorBoundary extends React.Component<{children: React.ReactNode}, State> {
  state: State = {hasError: false, message: '', details: ''};

  static getDerivedStateFromError(error: Error): State {
    const rawMsg = String(error?.message || error || '');
    const stack = String(error?.stack || '');
    return {
      hasError: true,
      message: formatStaffFriendlyError(error, 'An unexpected display error occurred. Please reload the app.'),
      details: [rawMsg, stack].filter(Boolean).join('\n\n').slice(0, 2000),
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    const rawMessage = String(error?.message || error || '');
    console.error('[DeraApp:ErrorBoundary]', {
      timestamp: new Date().toISOString(),
      message: rawMessage.slice(0, 320),
      componentStack: (info.componentStack || '').slice(0, 500),
    });

    const isRecoverableBundleMismatch =
      /Cannot read properties of null \(reading '(?:useState|useEffect|useContext|useRef|useMemo|useCallback)'\)/i.test(
        rawMessage,
      ) ||
      /Failed to fetch dynamically imported module|Importing a module script failed|ChunkLoadError/i.test(
        rawMessage,
      );

    if (isRecoverableBundleMismatch && typeof window !== 'undefined') {
      try {
        const guardKey = 'dera_eb_auto_reloaded_at';
        const lastAttempt = Number(sessionStorage.getItem(guardKey) || '0');
        if (!Number.isFinite(lastAttempt) || Date.now() - lastAttempt > 15_000) {
          sessionStorage.setItem(guardKey, String(Date.now()));
          window.location.reload();
          return;
        }
      } catch {
        // fall through to recovery UI if storage is blocked
      }
    }

    if (info.componentStack) {
      this.setState((prev) => ({
        details: `${prev.details}\n\nComponent Stack:\n${info.componentStack}`.slice(0, 3000),
      }));
    }
  }

  private handleResetCacheAndReload = async () => {
    try {
      sessionStorage.removeItem('dera_chunk_reloaded');
      sessionStorage.removeItem('dera_version_reloaded');
    } catch {
      // ignore storage errors
    }
    try {
      if (typeof localStorage !== 'undefined') {
        const staleKeys: string[] = [];
        for (let i = 0; i < localStorage.length; i += 1) {
          const k = localStorage.key(i);
          if (k && /^dera_.*(cache|snapshot|version)/i.test(k)) staleKeys.push(k);
        }
        staleKeys.forEach((k) => localStorage.removeItem(k));
      }
    } catch {
      // ignore storage errors
    }
    try {
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all((regs || []).map((r) => r.unregister().catch(() => false)));
      }
    } catch {
      // ignore SW errors
    }
    try {
      if (typeof window !== 'undefined' && window.caches && typeof window.caches.keys === 'function') {
        const keys = await window.caches.keys();
        await Promise.all((keys || []).map((k) => window.caches.delete(k).catch(() => false)));
      }
    } catch {
      // ignore cache errors
    }
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[var(--ds-bg)] text-[var(--ds-text)] flex items-center justify-center p-6">
          <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-2xl max-w-lg w-full p-6 space-y-4">
            <div className="space-y-1">
              <p className="text-xs font-medium text-[var(--ds-accent)]">Dera Shanwari Super App</p>
              <h1 className="text-lg font-semibold text-[var(--ds-text)]">Application Recovery</h1>
            </div>
            <p className="text-sm text-[var(--ds-text-muted)] break-words">{this.state.message}</p>
            {this.state.details && (
              <details className="rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-elevated)] px-3 py-2 text-xs">
                <summary className="cursor-pointer font-medium text-[var(--ds-text-muted)] select-none">
                  Details
                </summary>
                <pre className="mt-2 whitespace-pre-wrap break-words font-mono text-[11px] text-[var(--ds-text-muted)] max-h-48 overflow-auto">
                  {this.state.details}
                </pre>
              </details>
            )}
            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => this.setState({hasError: false, message: '', details: ''})}
                className="min-h-[44px] px-4 rounded-xl bg-[var(--ds-accent)] text-[#0A0A0B] font-semibold text-sm transition cursor-pointer hover:opacity-90"
              >
                Try Again
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="min-h-[44px] px-4 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-elevated)] text-[var(--ds-text)] font-medium text-sm transition cursor-pointer hover:border-[var(--ds-text-muted)]"
              >
                Reload App
              </button>
              <button
                type="button"
                onClick={() => void this.handleResetCacheAndReload()}
                className="min-h-[44px] px-4 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-elevated)] text-[var(--ds-text-muted)] font-medium text-sm transition cursor-pointer hover:border-[var(--ds-text-muted)]"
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
