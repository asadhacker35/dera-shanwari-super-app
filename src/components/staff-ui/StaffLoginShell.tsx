/**
 * Minimal unified sign-in screen for internal Dera Shanwari apps.
 * Displays only logo, app name, ONE Google sign-in button, and optional error text.
 * Demo button is strictly gated behind dev / VITE_ENABLE_DEMO=true.
 */

import React from 'react';
import {ArrowLeft, LogIn, Play} from 'lucide-react';
import {ThemeSegmentedControl} from '../../design/theme';
import {isDemoEnabled} from '../../lib/orderFlowHardening';
import {StaffActionButton} from './StaffDesignSystem';

export type InternalStaffPortal = 'admin' | 'counter' | 'waiter' | 'rider';

export interface StaffLoginShellProps {
  portal: InternalStaffPortal;
  title: string;
  subtitle?: string;
  logoSrc: string;
  logoFallbackSrc?: string;
  roleSummaryTitle?: string;
  roleSummaryText?: string;
  signInLabel?: string;
  signInDisabled?: boolean;
  signInLoading?: boolean;
  onSignIn: () => void;
  onRedirectSignIn?: () => void;
  redirectLabel?: string;
  onExploreDemo?: () => void;
  demoLabel?: string;
  demoDescription?: string;
  onBackToCustomer?: () => void;
  extraAlerts?: React.ReactNode;
  secondaryActions?: React.ReactNode;
  footerNote?: string;
}

function isWebViewBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /;\s*wv\)|WebView|Android.*Version\/[\d.]+/i.test(navigator.userAgent || '');
}

export const StaffLoginShell: React.FC<StaffLoginShellProps> = ({
  portal,
  title,
  logoSrc,
  logoFallbackSrc,
  signInLabel = 'Sign in with Google',
  signInDisabled = false,
  signInLoading = false,
  onSignIn,
  onRedirectSignIn,
  onExploreDemo,
  demoLabel = 'Try demo',
  onBackToCustomer,
  extraAlerts,
}) => {
  const showDemo = Boolean(onExploreDemo) && isDemoEnabled();
  const handlePrimarySignIn = () => {
    // Auto-fallback to redirect sign-in inside Android WebViews where popups fail
    if (isWebViewBrowser() && onRedirectSignIn) {
      onRedirectSignIn();
      return;
    }
    onSignIn();
  };

  return (
    <div className="staff-portal-root min-h-screen bg-[var(--ds-bg)] text-[var(--ds-text)] flex flex-col justify-between p-4 sm:p-6">
      <div className="w-full max-w-sm mx-auto flex items-center justify-between gap-3 pt-1">
        {onBackToCustomer ? (
          <button
            type="button"
            onClick={onBackToCustomer}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-2 rounded-[var(--ds-radius-control)] text-xs font-medium text-[var(--ds-text-muted)] hover:text-[var(--ds-text)] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" />
            <span>Menu</span>
          </button>
        ) : (
          <span className="text-xs font-medium text-[var(--ds-text-muted)]">Dera Shanwari</span>
        )}
        <ThemeSegmentedControl />
      </div>

      <main className="w-full max-w-sm mx-auto my-auto py-8">
        <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-[var(--ds-radius-card)] p-6 sm:p-7 space-y-6 text-center">
          <div className="flex flex-col items-center gap-3">
            <img
              src={logoSrc}
              alt={title}
              referrerPolicy={logoSrc.startsWith('http') ? 'no-referrer' : undefined}
              onError={(e) => {
                const target = e.currentTarget;
                if (logoFallbackSrc && !target.dataset.fallbackUsed) {
                  target.dataset.fallbackUsed = '1';
                  target.src = logoFallbackSrc;
                }
              }}
              className="w-16 h-16 rounded-[var(--ds-radius-card)] object-cover border border-[var(--ds-border)] bg-[var(--ds-surface-elevated)]"
            />
            <h1 className="text-xl font-semibold tracking-tight text-[var(--ds-text)]">
              {title}
            </h1>
          </div>

          {extraAlerts && <div className="text-left space-y-2">{extraAlerts}</div>}

          <div className="space-y-2.5">
            <StaffActionButton
              variant="primary"
              size="lg"
              fullWidth
              disabled={signInDisabled}
              loading={signInLoading}
              onClick={handlePrimarySignIn}
              data-testid={`${portal}-google-signin-btn`}
            >
              {!signInLoading && <LogIn className="w-4 h-4 shrink-0" aria-hidden="true" />}
              <span>{signInLabel}</span>
            </StaffActionButton>

            {showDemo && onExploreDemo && (
              <StaffActionButton
                variant="secondary"
                size="md"
                fullWidth
                onClick={onExploreDemo}
                data-testid={`${portal}-explore-demo-btn`}
              >
                <Play className="w-4 h-4 shrink-0 text-[var(--ds-accent-text)]" aria-hidden="true" />
                <span>{demoLabel}</span>
              </StaffActionButton>
            )}
          </div>
        </div>
      </main>

      <div className="h-6" />
    </div>
  );
};
