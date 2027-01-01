import React, {useEffect, useMemo} from 'react';
import {
  AlertTriangle,
  LogOut,
  ShieldAlert,
} from 'lucide-react';
import {useAdminData} from '../context/AdminDataContext';
import {reportUnauthorizedAccessAttempt} from '../lib/securityAlerts';
import {StaffActionButton} from './staff-ui/StaffDesignSystem';
import {StaffLoginShell} from './staff-ui/StaffLoginShell';

export const LoginScreen: React.FC<{
  onBackToCustomer?: () => void;
}> = ({onBackToCustomer}) => {
  const {
    signInWithGoogle,
    signInWithGoogleRedirect,
    authError,
    isOwner,
    user,
    logout,
  } = useAdminData();

  const isFile = useMemo(() => {
    if (typeof window === 'undefined') return false;
    const proto = window.location.protocol;
    return proto !== 'http:' && proto !== 'https:';
  }, []);

  useEffect(() => {
    if (!user || isOwner || !user.emailVerified || !user.email) return;
    void reportUnauthorizedAccessAttempt({
      user,
      portal: 'admin',
      reason: `Unauthorized Gmail (${user.email}) attempted to enter the Admin Portal.`,
      source: 'admin_login_screen',
    });
  }, [user, isOwner]);

  const extraAlerts = (
    <div className="space-y-2.5">
      {user && !isOwner && (
        <div
          data-testid="admin-access-denied"
          className="rounded-lg border border-red-300 dark:border-red-500/45 bg-red-50 dark:bg-red-950/35 p-4 text-xs text-red-900 dark:text-red-100 space-y-3"
        >
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
            <div className="space-y-1 min-w-0">
              <p className="font-bold text-sm text-red-800 dark:text-red-200">
                Access Denied — Owner Only
              </p>
              <p className="leading-relaxed">
                Signed in as{' '}
                <span className="font-mono font-semibold break-all">{user.email || 'Unknown account'}</span>.
                Only the authorized Owner Google account can access the Admin Portal.
              </p>
              {authError && (
                <p className="leading-relaxed text-red-800 dark:text-red-200/90 font-medium pt-0.5">
                  {authError}
                </p>
              )}
            </div>
          </div>
          <StaffActionButton variant="danger" size="sm" fullWidth onClick={logout}>
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out &amp; Switch Google Account</span>
          </StaffActionButton>
        </div>
      )}

      {!user && authError && (
        <div className="rounded-lg border border-red-200 dark:border-red-500/35 bg-red-50 dark:bg-red-950/30 p-3.5 text-xs text-red-800 dark:text-red-200 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
          <p className="leading-relaxed font-medium">{authError}</p>
        </div>
      )}
    </div>
  );

  return (
    <StaffLoginShell
      portal="admin"
      title="Dera Shanwari Admin"
      logoSrc="./branding/admin/admin-logo.svg"
      logoFallbackSrc="./branding/admin/admin-icon-192.png"
      signInLabel="Sign in with Google"
      signInDisabled={isFile}
      onSignIn={() => void signInWithGoogle()}
      onRedirectSignIn={!isFile ? () => void signInWithGoogleRedirect() : undefined}
      onBackToCustomer={onBackToCustomer}
      extraAlerts={extraAlerts}
    />
  );
};
