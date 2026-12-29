/**
 * Minimal unified sign-in screen for internal Dera Shanwari apps.
 * Displays logo, app name, Google sign-in button, and optional alert/help content.
 */

import React from 'react';
import {LogIn} from 'lucide-react';
import {ThemeSegmentedControl} from '../../design/theme';
import {PortalExitButton} from '../PortalExitButton';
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
  onBackToCustomer?: () => void;
  extraAlerts?: React.ReactNode;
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
  onBackToCustomer,
  extraAlerts,
}) => {
  const handlePrimarySignIn = () => {
    // Auto-fallback to redirect sign-in inside Android WebViews where popups fail
    if (isWebViewBrowser() && onRedirectSignIn) {
      onRedirectSignIn();
      return;
    }
    onSignIn();
  };

  const isCounterPortal = portal === 'counter';

  return (
    <div
      className={`${
        isCounterPortal ? 'ds-counter-pos' : 'staff-portal-root ds-glass-canvas'
      } min-h-screen text-[var(--ds-text)] flex flex-col justify-between p-4 sm:p-6`}
    >
      <div className="w-full max-w-sm mx-auto flex items-center justify-between gap-3 pt-1">
        {onBackToCustomer ? (
          <PortalExitButton onClick={onBackToCustomer} compact />
        ) : (
          <span className="text-xs font-semibold text-[var(--ds-text-muted)]">Dera Shanwari</span>
        )}
        {!isCounterPortal && <ThemeSegmentedControl />}
      </div>

      <main className="w-full max-w-sm mx-auto my-auto py-8">
        <div className="ds-glass-card rounded-[20px] p-6 sm:p-7 space-y-6 text-center">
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

          <div>
            <StaffActionButton
              variant="primary"
              size="lg"
              fullWidth
              disabled={signInDisabled}
              loading={signInLoading}
              onClick={handlePrimarySignIn}
              className="min-h-[44px]"
              data-testid={`${portal}-google-signin-btn`}
            >
              {!signInLoading && <LogIn className="w-4 h-4 shrink-0" aria-hidden="true" />}
              <span>{signInLabel}</span>
            </StaffActionButton>
          </div>
        </div>
      </main>

      <div className="h-6" />
    </div>
  );
};
