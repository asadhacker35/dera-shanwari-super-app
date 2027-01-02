/**
 * Unified sign-in screen for internal Dera Shanwari apps:
 * - Admin Portal: ONLY Sign in with Google (strictly owner-locked).
 * - Staff Portals (Counter, Waiter, Kitchen, Rider): Admin-created custom Gmail + Password login
 *   supporting unlimited simultaneous devices & separate multi-login tabs.
 */

import React, {useMemo, useState} from 'react';
import {motion} from 'framer-motion';
import {ExternalLink, Eye, EyeOff, KeyRound, Loader2, LogIn, UserPlus} from 'lucide-react';
import {
  buildIsolatedSessionUrl,
  generateSessionSlotId,
  getActiveSessionFromWindow,
} from '../../lib/multiSessionAuth';
import {signInStaffWithPassword, type StaffPasswordPortal} from '../../lib/staffPasswordAuth';
import {ThemeToggleButton} from '../../lib/theme';

export type InternalStaffPortal = 'admin' | 'counter' | 'waiter' | 'rider';

export interface StaffLoginShellProps {
  portal: InternalStaffPortal;
  passwordPortal?: StaffPasswordPortal;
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
  passwordPortal,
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
  const isAdminPortal = portal === 'admin';
  const targetPasswordPortal: StaffPasswordPortal =
    passwordPortal || (portal === 'admin' ? 'counter' : portal);

  const activeSession = useMemo(() => getActiveSessionFromWindow(), []);
  const savedEmailStorageKey = useMemo(
    () => `dera_last_staff_email_v1:${activeSession.storageScope || portal}`,
    [activeSession.storageScope, portal],
  );
  const [email, setEmail] = useState(() => {
    try {
      return typeof localStorage !== 'undefined'
        ? localStorage.getItem(`dera_last_staff_email_v1:${activeSession.storageScope || portal}`) || ''
        : '';
    } catch {
      return '';
    }
  });
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [loginError, setLoginError] = useState('');
  const separateTabUrl = useMemo(() => {
    const href = typeof window !== 'undefined' ? window.location.href : 'http://localhost:3000/';
    return buildIsolatedSessionUrl({
      baseHref: href,
      portal,
      slot: generateSessionSlotId(portal.slice(0, 1)),
    });
  }, [portal]);

  const handleGoogleSignIn = () => {
    if (isWebViewBrowser() && onRedirectSignIn) {
      onRedirectSignIn();
      return;
    }
    onSignIn();
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    setSubmitting(true);
    try {
      const cleanedEmail = email.trim().toLowerCase();
      try {
        if (cleanedEmail && typeof localStorage !== 'undefined') {
          localStorage.setItem(savedEmailStorageKey, cleanedEmail);
        }
      } catch {
        // ignore storage errors
      }
      const res = await signInStaffWithPassword({
        email: cleanedEmail,
        password,
        portal: targetPasswordPortal,
      });
      if (!res.ok) {
        setLoginError(res.error);
      } else {
        // Hint Credential Management API so mobile browsers offer Save Password reliably
        try {
          const nav = navigator as Navigator & {
            credentials?: {store?: (cred: unknown) => Promise<unknown>};
          };
          const PasswordCred = (window as unknown as {
            PasswordCredential?: new (data: {id: string; password: string; name?: string}) => unknown;
          }).PasswordCredential;
          if (PasswordCred && nav.credentials?.store) {
            void nav.credentials
              .store(new PasswordCred({id: cleanedEmail, password, name: res.staff.name || cleanedEmail}))
              .catch(() => {});
          }
        } catch {
          // ignore unsupported browser API
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="staff-portal-root min-h-screen bg-[var(--ds-bg)] text-[var(--ds-text)] flex flex-col justify-between p-4 sm:p-6 transition-colors duration-200">
      {/* Minimal Top Bar: Brand + Single Day/Night Icon (Exit button intentionally tucked into footer) */}
      <div className="w-full max-w-md mx-auto flex items-center justify-between gap-3 pt-1">
        <span className="text-xs font-semibold tracking-wide text-[var(--ds-text-muted)]">
          Dera Shanwari
        </span>
        <ThemeToggleButton
          defaultMode="light"
          className="inline-flex items-center justify-center w-9 h-9 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-solid)] text-[var(--ds-text)] hover:border-[var(--ds-accent)] cursor-pointer shrink-0 transition"
        />
      </div>

      <main className="w-full max-w-md mx-auto my-auto py-8">
        <motion.div
          initial={{opacity: 0, y: 12, scale: 0.985}}
          animate={{opacity: 1, y: 0, scale: 1}}
          whileHover={{y: -3, scale: 1.008}}
          transition={{type: 'spring', stiffness: 280, damping: 24}}
          className="rounded-3xl border border-[var(--ds-border)] bg-[var(--ds-surface-solid)] p-6 sm:p-7 space-y-5 text-center shadow-sm hover:shadow-xl hover:shadow-black/10 dark:hover:shadow-black/40 transition-shadow duration-300"
        >
          <div className="flex flex-col items-center gap-3">
            <motion.img
              whileHover={{scale: 1.05}}
              transition={{type: 'spring', stiffness: 320, damping: 20}}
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
              className="w-16 h-16 rounded-2xl object-cover border border-[var(--ds-border)] bg-[var(--ds-surface-2)] shadow-xs"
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

          {isAdminPortal ? (
            /* ADMIN PORTAL: Strictly Sign in with Google ONLY */
            <div className="space-y-3 pt-1">
              <motion.button
                type="button"
                whileHover={{scale: 1.015, y: -1}}
                whileTap={{scale: 0.985}}
                transition={{type: 'spring', stiffness: 400, damping: 22}}
                disabled={signInDisabled || signInLoading}
                onClick={handleGoogleSignIn}
                data-testid="admin-google-signin-btn"
                className="w-full min-h-[48px] px-4 rounded-xl bg-[var(--ds-accent)] hover:bg-[var(--ds-accent-hover)] text-white font-semibold text-sm inline-flex items-center justify-center gap-2 shadow-sm hover:shadow-md cursor-pointer disabled:opacity-60 transition"
              >
                {signInLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                ) : (
                  <LogIn className="w-4 h-4 shrink-0" aria-hidden="true" />
                )}
                <span>{signInLabel}</span>
              </motion.button>
              <p className="text-[11px] text-[var(--ds-text-muted)]">
                Admin access is restricted to the Owner Google account only.
              </p>
            </div>
          ) : (
            /* STAFF PORTALS: Admin-Created Custom Gmail + Password Login */
            <form
              method="post"
              action="#"
              onSubmit={(e) => void handlePasswordSubmit(e)}
              className="space-y-3.5 text-left"
              data-testid={`${portal}-password-login-form`}
            >
              <div>
                <label
                  htmlFor={`${portal}-staff-email`}
                  className="text-xs font-semibold text-[var(--ds-text)] block mb-1"
                >
                  Staff Gmail / Email
                </label>
                <input
                  id={`${portal}-staff-email`}
                  name="email"
                  type="email"
                  required
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@gmail.com"
                  className="w-full h-11 px-3.5 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-elevated)] text-sm text-[var(--ds-text)] placeholder:text-[var(--ds-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ds-accent)]"
                />
              </div>

              <div>
                <label
                  htmlFor={`${portal}-staff-password`}
                  className="text-xs font-semibold text-[var(--ds-text)] block mb-1"
                >
                  Password
                </label>
                <div className="relative">
                  <input
                    id={`${portal}-staff-password`}
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password from Admin"
                    className="w-full h-11 pl-3.5 pr-10 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-elevated)] text-sm text-[var(--ds-text)] placeholder:text-[var(--ds-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ds-accent)]"
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[var(--ds-text-muted)] hover:text-[var(--ds-text)] cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {loginError && (
                <p
                  role="alert"
                  className="rounded-xl border border-[var(--ds-danger)]/40 bg-[var(--ds-danger-bg)] px-3 py-2 text-xs font-medium text-[var(--ds-danger)]"
                >
                  {loginError}
                </p>
              )}

              <motion.button
                type="submit"
                whileHover={{scale: 1.015, y: -1}}
                whileTap={{scale: 0.985}}
                transition={{type: 'spring', stiffness: 400, damping: 22}}
                disabled={submitting}
                data-testid={`${portal}-password-signin-btn`}
                className="w-full min-h-[48px] px-4 rounded-xl bg-[var(--ds-accent)] hover:bg-[var(--ds-accent-hover)] text-white font-semibold text-sm inline-flex items-center justify-center gap-2 shadow-sm hover:shadow-md cursor-pointer disabled:opacity-60 transition"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                ) : (
                  <KeyRound className="w-4 h-4 shrink-0" aria-hidden="true" />
                )}
                <span>{submitting ? 'Signing in...' : 'Sign in with Password'}</span>
              </motion.button>

              <p className="text-[11px] text-center text-[var(--ds-text-muted)] leading-relaxed">
                Use the Gmail &amp; password created for you in Admin. Multiple devices can stay signed in at the same time.
              </p>

              <a
                href={separateTabUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid={`${portal}-open-separate-session`}
                className="w-full min-h-[40px] px-3 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-2)] hover:border-[var(--ds-accent)] text-[var(--ds-text)] text-xs font-medium inline-flex items-center justify-center gap-1.5 transition"
              >
                <UserPlus className="w-3.5 h-3.5 text-[var(--ds-accent-text)] shrink-0" />
                <span>Open Separate Tab (Multi-Login)</span>
                <ExternalLink className="w-3 h-3 text-[var(--ds-text-muted)] shrink-0" />
              </a>
            </form>
          )}
        </motion.div>
      </main>

      {/* Quiet footer link so Exit is never accidentally tapped from the top bar */}
      <footer className="w-full max-w-md mx-auto pb-2 text-center">
        {onBackToCustomer ? (
          <button
            type="button"
            onClick={onBackToCustomer}
            className="text-[11px] font-medium text-[var(--ds-text-muted)] hover:text-[var(--ds-text)] underline-offset-4 hover:underline cursor-pointer transition"
          >
            Return to Customer Website
          </button>
        ) : (
          <span className="text-[11px] text-[var(--ds-text-muted)]">Dera Shanwari</span>
        )}
      </footer>
    </div>
  );
};
