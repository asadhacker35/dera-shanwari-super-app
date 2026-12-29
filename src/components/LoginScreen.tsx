import React, {useEffect, useMemo, useState} from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  Globe,
  LogOut,
  ShieldAlert,
} from 'lucide-react';
import {useAdminData} from '../context/AdminDataContext';
import {firebaseConfig, SUPER_ADMIN_EMAIL} from '../firebase';
import {safeExternalUrl} from '../lib/format';
import {reportUnauthorizedAccessAttempt} from '../lib/securityAlerts';
import {StaffActionButton} from './staff-ui/StaffDesignSystem';
import {StaffLoginShell} from './staff-ui/StaffLoginShell';
import {StaffApprovalPendingScreen} from './StaffApprovalPendingScreen';

const LIVE_ADMIN_URL = 'https://gen-lang-client-0720723059-d0609.web.app/?mode=admin';
const FIREBASE_AUTH_SETTINGS_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/settings`;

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
    settings,
    currentAuthRecord,
  } = useAdminData();
  const logoSrc = safeExternalUrl(settings.logoUrl) || './branding/admin/admin-icon-192.png';

  const envInfo = useMemo(() => {
    if (typeof window === 'undefined') {
      return {isFile: false, hostname: '', href: LIVE_ADMIN_URL, isEmbedded: false};
    }
    const proto = window.location.protocol;
    const isFile = proto !== 'http:' && proto !== 'https:';
    const ua = navigator.userAgent || '';
    let inIframe = false;
    try {
      inIframe = window.self !== window.top;
    } catch {
      inIframe = true;
    }
    const isWebView = /;\s*wv\)|WebView|Android.*Version\/[\d.]+/i.test(ua);
    return {
      isFile,
      hostname: window.location.hostname || '',
      href: isFile ? LIVE_ADMIN_URL : window.location.href,
      isEmbedded: inIframe || isWebView,
    };
  }, []);

  const [domainAuthorized, setDomainAuthorized] = useState<boolean | null>(
    envInfo.isFile ? false : null,
  );
  const [copiedText, setCopiedText] = useState<string | null>(null);

  useEffect(() => {
    if (envInfo.isFile || !envInfo.hostname) {
      setDomainAuthorized(false);
      return;
    }
    let cancelled = false;
    fetch(
      `https://www.googleapis.com/identitytoolkit/v3/relyingparty/getProjectConfig?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
    )
      .then(async (r) => {
        if (!r.ok || cancelled) return;
        const data = (await r.json()) as {authorizedDomains?: string[]};
        const list = (data.authorizedDomains || []).map((d) => d.toLowerCase());
        if (!cancelled && list.length > 0) {
          setDomainAuthorized(list.includes(envInfo.hostname.toLowerCase()));
        }
      })
      .catch(() => {
        // Leave null if offline
      });
    return () => {
      cancelled = true;
    };
  }, [envInfo.isFile, envInfo.hostname]);

  useEffect(() => {
    if (!user || isOwner || !user.emailVerified || !user.email) return;
    // Pending darkhwast asal approval flow hai, security alert nahi.
    if (currentAuthRecord?.status === 'pending') return;
    void reportUnauthorizedAccessAttempt({
      user,
      portal: 'admin',
      reason: `Unauthorized Gmail (${user.email}) attempted to enter the Admin Portal.`,
      source: 'admin_login_screen',
    });
  }, [user, isOwner, currentAuthRecord?.status]);

  const copyValue = async (val: string, label: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedText(label);
      setTimeout(() => setCopiedText((c) => (c === label ? null : c)), 2500);
    } catch {
      // ignore clipboard errors
    }
  };

  const [helpOpen, setHelpOpen] = useState(false);
  const showUnauthorizedCard = !envInfo.isFile && domainAuthorized === false;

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
                Access Denied — Super Admin Only
              </p>
              <p className="leading-relaxed">
                Signed in as{' '}
                <span className="font-mono font-semibold break-all">{user.email || 'Unknown account'}</span>.
                Only the Master Super Admin (<span className="font-mono font-semibold">{SUPER_ADMIN_EMAIL}</span>) can access the Admin Portal.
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

      <div className="rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface-elevated)] text-xs">
        <button
          type="button"
          onClick={() => setHelpOpen((v) => !v)}
          className="w-full min-h-[44px] px-3 py-2 flex items-center justify-between text-xs font-medium text-[var(--ds-text-muted)] hover:text-[var(--ds-text)] cursor-pointer"
        >
          <span>Need help signing in?</span>
          <span>{helpOpen ? 'Hide' : 'Show'}</span>
        </button>
          {helpOpen && (
            <div className="px-3 pb-3 pt-1 space-y-2.5 border-t border-[var(--ds-border)] text-[var(--ds-text-muted)]">
              {envInfo.isFile && (
                <div className="space-y-2">
                  <p className="font-semibold text-[var(--ds-text)]">Local file preview detected (file://)</p>
                  <p className="leading-relaxed">
                    Google Sign-In cannot run from a local folder path. Open the live hosted Admin website.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <a
                      href={LIVE_ADMIN_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 rounded-lg bg-[var(--ds-primary)] text-[var(--ds-primary-text)] font-semibold"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Open Live Admin</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => void copyValue(LIVE_ADMIN_URL, 'live-url')}
                      className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface)] text-[var(--ds-text)] font-medium cursor-pointer"
                    >
                      {copiedText === 'live-url' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedText === 'live-url' ? 'Copied' : 'Copy Live URL'}</span>
                    </button>
                  </div>
                </div>
              )}

              {showUnauthorizedCard && (
                <div className="space-y-2">
                  <div className="flex items-start gap-2">
                    <Globe className="w-4 h-4 text-[var(--ds-warning)] shrink-0 mt-0.5" />
                    <p className="leading-relaxed">
                      Add <code className="px-1 py-0.5 rounded bg-[var(--ds-surface)] border border-[var(--ds-border)] font-mono text-[var(--ds-text)]">{envInfo.hostname}</code> in Firebase Console → Authentication → Settings → Authorized domains.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void copyValue(envInfo.hostname, 'domain')}
                      className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface)] text-[var(--ds-text)] font-medium cursor-pointer"
                    >
                      {copiedText === 'domain' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedText === 'domain' ? 'Copied' : `Copy ${envInfo.hostname}`}</span>
                    </button>
                    <a
                      href={FIREBASE_AUTH_SETTINGS_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface)] text-[var(--ds-text)] font-medium"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Firebase Auth Settings</span>
                    </a>
                  </div>
                </div>
              )}

              {!envInfo.isFile && (
                <div className="space-y-1.5">
                  <p className="leading-relaxed">
                    Sign in with the owner Google account (<span className="font-mono text-[var(--ds-text)]">{SUPER_ADMIN_EMAIL}</span>). If the popup is blocked on mobile, use redirect sign-in below.
                  </p>
                  <button
                    type="button"
                    onClick={() => void signInWithGoogleRedirect()}
                    className="min-h-[44px] px-3.5 rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface)] text-[var(--ds-text)] font-medium cursor-pointer"
                  >
                    Use redirect sign-in
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
    </div>
  );

  // Naya Admin sign-in pending page par hi rahega jab tak Owner approve na kare.
  if (user && !isOwner && currentAuthRecord?.status === 'pending') {
    return (
      <StaffApprovalPendingScreen
        portal="admin"
        email={user.email}
        name={currentAuthRecord.name || user.displayName}
        onSignOut={() => void logout()}
      />
    );
  }
  if (
    user &&
    !isOwner &&
    (currentAuthRecord?.status === 'revoked' || currentAuthRecord?.status === 'suspended')
  ) {
    return (
      <StaffApprovalPendingScreen
        portal="admin"
        email={user.email}
        name={currentAuthRecord.name || user.displayName}
        rejected
        onSignOut={() => void logout()}
      />
    );
  }

  return (
    <StaffLoginShell
      portal="admin"
      title="Dera Shanwari Admin"
      logoSrc={logoSrc || './branding/admin/admin-logo.svg'}
      logoFallbackSrc="./branding/admin/admin-icon-192.png"
      signInLabel="Sign in with Google"
      signInDisabled={envInfo.isFile}
      onSignIn={() => void signInWithGoogle()}
      onRedirectSignIn={!envInfo.isFile ? () => void signInWithGoogleRedirect() : undefined}
      onBackToCustomer={onBackToCustomer}
      extraAlerts={extraAlerts}
    />
  );
};
