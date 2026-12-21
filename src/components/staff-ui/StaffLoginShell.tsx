/**
 * Unified Sign-In Shell shared across all four internal Dera Shanwari apps:
 * Admin, Counter, Waiter, and Rider.
 *
 * Enforces ONE executive restaurant POS visual identity while preserving
 * each portal's existing Firebase Google Sign-In flow and exposing a clear
 * "Explore Demo" entry button directly below Sign-In.
 */

import React from 'react';
import {ArrowLeft, ExternalLink, LogIn, Play, RefreshCw, ShieldCheck} from 'lucide-react';
import {ThemeToggleButton} from '../../lib/theme';
import {StaffActionButton} from './StaffDesignSystem';

export type InternalStaffPortal = 'admin' | 'counter' | 'waiter' | 'rider';

export interface StaffLoginShellProps {
  portal: InternalStaffPortal;
  title: string;
  subtitle: string;
  logoSrc: string;
  logoFallbackSrc?: string;
  roleSummaryTitle: string;
  roleSummaryText: string;
  signInLabel: string;
  signInDisabled?: boolean;
  signInLoading?: boolean;
  onSignIn: () => void;
  onRedirectSignIn?: () => void;
  redirectLabel?: string;
  onExploreDemo: () => void;
  demoLabel?: string;
  demoDescription?: string;
  onBackToCustomer?: () => void;
  extraAlerts?: React.ReactNode;
  secondaryActions?: React.ReactNode;
  footerNote?: string;
}

const PORTAL_DISPLAY_NAME: Record<InternalStaffPortal, string> = {
  admin: 'Admin Portal',
  counter: 'Counter POS',
  waiter: 'Waiter Terminal',
  rider: 'Rider Delivery',
};

export const StaffLoginShell: React.FC<StaffLoginShellProps> = ({
  portal,
  title,
  subtitle,
  logoSrc,
  logoFallbackSrc,
  roleSummaryTitle,
  roleSummaryText,
  signInLabel,
  signInDisabled = false,
  signInLoading = false,
  onSignIn,
  onRedirectSignIn,
  redirectLabel = 'Redirect Sign-In',
  onExploreDemo,
  demoLabel = 'Explore Demo',
  demoDescription = 'Test realistic workflows with isolated sample data. Zero production changes.',
  onBackToCustomer,
  extraAlerts,
  secondaryActions,
  footerNote,
}) => {
  return (
    <div className="staff-portal-root min-h-screen bg-[#F4F6F9] dark:bg-[#0B1120] text-[#0F172A] dark:text-slate-100 flex flex-col justify-between p-4 sm:p-6">
      <div className="w-full max-w-md mx-auto flex items-center justify-between gap-3 pt-1">
        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span className="font-semibold text-slate-900 dark:text-white">Dera Shanwari</span>
          <span aria-hidden="true">·</span>
          <span>{PORTAL_DISPLAY_NAME[portal]}</span>
        </div>
        <ThemeToggleButton
          defaultMode="light"
          className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer transition-colors"
        />
      </div>

      <div className="w-full max-w-md mx-auto my-auto py-6">
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl shadow-[0_1px_3px_rgba(15,23,42,0.06)] p-5 sm:p-6 space-y-5">
          {/* Header Lockup */}
          <div className="flex items-center gap-3.5">
            <img
              src={logoSrc}
              alt={title}
              referrerPolicy="no-referrer"
              onError={(e) => {
                const target = e.currentTarget;
                if (logoFallbackSrc && !target.dataset.fallbackUsed) {
                  target.dataset.fallbackUsed = '1';
                  target.src = logoFallbackSrc;
                }
              }}
              className="w-12 h-12 rounded-xl object-cover border border-slate-200 dark:border-slate-700 bg-[#0F172A] shrink-0"
            />
            <div className="min-w-0">
              <h1 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white truncate">
                {title}
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                {subtitle}
              </p>
            </div>
          </div>

          {/* Role Access Summary */}
          <div className="rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-3.5 space-y-1 text-xs">
            <div className="flex items-center gap-2 text-teal-700 dark:text-teal-400 font-semibold">
              <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{roleSummaryTitle}</span>
            </div>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">{roleSummaryText}</p>
          </div>

          {/* Portal-specific warnings / errors / domain alerts */}
          {extraAlerts}

          {/* Primary Production Sign-In + Mandatory Explore Demo */}
          <div className="space-y-2.5">
            <StaffActionButton
              variant="primary"
              size="lg"
              fullWidth
              disabled={signInDisabled}
              loading={signInLoading}
              onClick={onSignIn}
              data-testid={`${portal}-google-signin-btn`}
            >
              {!signInLoading && <LogIn className="w-4 h-4 shrink-0" aria-hidden="true" />}
              <span>{signInLabel}</span>
            </StaffActionButton>

            <StaffActionButton
              variant="accent"
              size="lg"
              fullWidth
              onClick={onExploreDemo}
              data-testid={`${portal}-explore-demo-btn`}
            >
              <Play className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{demoLabel}</span>
            </StaffActionButton>

            <p className="text-[11px] text-slate-500 dark:text-slate-400 text-center leading-relaxed px-1">
              {demoDescription}
            </p>
          </div>

          {/* Backup Sign-In / Secondary Utilities */}
          {(onRedirectSignIn || secondaryActions) && (
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
              {onRedirectSignIn && (
                <StaffActionButton
                  variant="secondary"
                  size="sm"
                  fullWidth
                  disabled={signInDisabled || signInLoading}
                  onClick={onRedirectSignIn}
                >
                  <RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{redirectLabel}</span>
                </StaffActionButton>
              )}
              {secondaryActions}
            </div>
          )}

          {onBackToCustomer && (
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
              <StaffActionButton
                variant="ghost"
                size="sm"
                fullWidth
                onClick={onBackToCustomer}
              >
                <ArrowLeft className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Customer Ordering Website</span>
                <ExternalLink className="w-3 h-3 opacity-60 shrink-0" aria-hidden="true" />
              </StaffActionButton>
            </div>
          )}
        </div>
      </div>

      <footer className="w-full max-w-md mx-auto text-center pb-1">
        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          {footerNote || 'Dera Shanwari Restaurant Management Platform'}
        </p>
      </footer>
    </div>
  );
};
