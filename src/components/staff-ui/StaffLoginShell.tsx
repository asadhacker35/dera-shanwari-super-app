/**
 * Minimal unified sign-in screen for internal Dera Shanwari apps.
 * Displays logo, app name, Google sign-in button, isolated multi-Gmail session link, and alerts.
 */

import React, {useMemo} from 'react';
import {ExternalLink, LogIn, UserPlus} from 'lucide-react';
import {ThemeSegmentedControl} from '../../design/theme';
import {
  buildIsolatedSessionUrl,
  generateSessionSlotId,
  getActiveSessionFromWindow,
} from '../../lib/multiSessionAuth';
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
  subtitle,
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
  const activeSession = useMemo(() => getActiveSessionFromWindow(), []);
  const separateTabUrl = useMemo(() => {
    const href = typeof window !== 'undefined' ? window.location.href : 'http://localhost:3000/';
    return buildIsolatedSessionUrl({
      baseHref: href,
      portal,
      slot: generateSessionSlotId(portal.slice(0, 1)),
    });
  }, [portal]);

  const handlePrimarySignIn = () => {
    if (isWebViewBrowser() && onRedirectSignIn) {
      onRedirectSignIn();
      return;
    }
    onSignIn();
  };

  return (
    <div className="staff-portal-root min-h-screen bg-[var(--ds-bg)] text-[var(--ds-text)] flex flex-col justify-between p-4 sm:p-6 transition-colors duration-200">
      <div className="w-full max-w-md mx-auto flex items-center justify-between gap-3 pt-1">
        {onBackToCustomer ? (
          <PortalExitButton onClick={onBackToCustomer} compact />
        ) : (
          <span className="text-xs font-semibold text-[var(--ds-text-muted)]">Dera Shanwari</span>
        )}
        <ThemeSegmentedControl />
      </div>

      <main className="w-full max-w-md mx-auto my-auto py-8">
        <div className="rounded-2xl border border-[var(--ds-border)] bg-[var(--ds-surface-solid)] p-6 sm:p-7 space-y-6 text-center shadow-sm">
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
              className="w-16 h-16 rounded-2xl object-cover border border-[var(--ds-border)] bg-[var(--ds-surface-2)]"
            />
            <div className="space-y-1">
              <h1 className="text-xl font-bold tracking-tight text-[var(--ds-text)] font-display">
                {title}
              </h1>
              {subtitle && (
                <p className="text-xs text-[var(--ds-text-muted)]">{subtitle}</p>
              )}
              <p className="text-[11px] font-mono text-[var(--ds-text-muted)]">
                Session: {activeSession.displayLabel}
              </p>
            </div>
          </div>

          {extraAlerts && <div className="text-left space-y-2">{extraAlerts}</div>}

          <div className="space-y-3">
            <StaffActionButton
              variant="primary"
              size="lg"
              fullWidth
              disabled={signInDisabled}
              loading={signInLoading}
              onClick={handlePrimarySignIn}
              className="min-h-[46px] !bg-[var(--ds-accent)] hover:!bg-[var(--ds-accent-hover)] !text-white !border-transparent font-semibold"
              data-testid={`${portal}-google-signin-btn`}
            >
              {!signInLoading && <LogIn className="w-4 h-4 shrink-0" aria-hidden="true" />}
              <span>{signInLabel}</span>
            </StaffActionButton>

            <a
              href={separateTabUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid={`${portal}-open-separate-session`}
              className="w-full min-h-[42px] px-3 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-2)] hover:border-[var(--ds-accent)] text-[var(--ds-text)] text-xs font-medium inline-flex items-center justify-center gap-1.5 transition"
            >
              <UserPlus className="w-3.5 h-3.5 text-[var(--ds-accent-text)] shrink-0" />
              <span>Open Separate Gmail Tab (Multi-Login)</span>
              <ExternalLink className="w-3 h-3 text-[var(--ds-text-muted)] shrink-0" />
            </a>
          </div>
        </div>
      </main>

      <div className="h-6" />
    </div>
  );
};
