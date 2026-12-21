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

const LIVE_ADMIN_URL = 'https://gen-lang-client-0720723059-d0609.web.app/?mode=admin';
const FIREBASE_AUTH_SETTINGS_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/settings`;

export const LoginScreen: React.FC<{
  onBackToCustomer?: () => void;
  onExploreDemo?: () => void;
}> = ({onBackToCustomer, onExploreDemo}) => {
  const {
    signInWithGoogle,
    signInWithGoogleRedirect,
    authError,
    isOwner,
    user,
    logout,
    settings,
  } = useAdminData();
  const logoSrc = safeExternalUrl(settings.logoUrl);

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
    void reportUnauthorizedAccessAttempt({
      user,
      portal: 'admin',
      reason: `Unauthorized Gmail (${user.email}) attempted to enter the Admin Portal.`,
      source: 'admin_login_screen',
    });
  }, [user, isOwner]);

  const copyValue = async (val: string, label: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedText(label);
      setTimeout(() => setCopiedText((c) => (c === label ? null : c)), 2500);
    } catch {
      // ignore clipboard errors
    }
  };

  const showUnauthorizedCard = !envInfo.isFile && domainAuthorized === false;

  const extraAlerts = (
    <div className="space-y-2.5">
      {envInfo.isFile && (
        <div className="rounded-lg border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 p-3.5 text-xs text-amber-900 dark:text-amber-100 space-y-2.5">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-300 shrink-0 mt-0.5" />
            <div className="space-y-1 leading-relaxed">
              <p className="font-semibold">Local file preview detected (file://)</p>
              <p>
                Google Sign-In cannot run from a local folder path. Open the live hosted Admin
                website or try Explore Demo below.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <a
              href={LIVE_ADMIN_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-amber-600 text-white font-semibold hover:bg-amber-700 transition"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Open Live Admin</span>
            </a>
            <button
              type="button"
              onClick={() => void copyValue(LIVE_ADMIN_URL, 'live-url')}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-amber-300 dark:border-amber-500/40 bg-white dark:bg-slate-900 text-amber-800 dark:text-amber-200 font-medium hover:bg-amber-100 dark:hover:bg-amber-500/15 transition cursor-pointer"
            >
              {copiedText === 'live-url' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedText === 'live-url' ? 'Copied' : 'Copy Live URL'}</span>
            </button>
          </div>
        </div>
      )}

      {showUnauthorizedCard && (
        <div className="rounded-lg border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 p-3.5 text-xs text-amber-900 dark:text-amber-100 space-y-2.5">
          <div className="flex items-start gap-2">
            <Globe className="w-4 h-4 text-amber-600 dark:text-amber-300 shrink-0 mt-0.5" />
            <div className="space-y-1 leading-relaxed">
              <p className="font-semibold">Domain not yet authorized in Firebase</p>
              <p>
                Add{' '}
                <code className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-amber-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 font-mono">
                  {envInfo.hostname}
                </code>{' '}
                in Firebase Console → Authentication → Settings → Authorized domains.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void copyValue(envInfo.hostname, 'domain')}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-amber-600 text-white font-semibold hover:bg-amber-700 transition cursor-pointer"
            >
              {copiedText === 'domain' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedText === 'domain' ? 'Domain Copied' : `Copy ${envInfo.hostname}`}</span>
            </button>
            <a
              href={FIREBASE_AUTH_SETTINGS_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-amber-300 dark:border-amber-500/40 bg-white dark:bg-slate-900 text-amber-900 dark:text-amber-100 font-medium hover:bg-amber-100 transition"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Firebase Auth Settings</span>
            </a>
          </div>
        </div>
      )}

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
    </div>
  );

  return (
    <StaffLoginShell
      portal="admin"
      title="Dera Shanwari Admin"
      subtitle="Restaurant Management ERP · دیره شنوار"
      logoSrc={logoSrc || './branding/admin/admin-logo.svg'}
      logoFallbackSrc="./branding/admin/admin-icon-192.png"
      roleSummaryTitle="Master Super Admin Access"
      roleSummaryText={`Locked exclusively to the authorized Super Admin account (${SUPER_ADMIN_EMAIL}). Sign in with Google to manage operations, or explore the isolated Admin demo.`}
      signInLabel={user && !isOwner ? 'Sign in with Super Admin Google Account' : 'Sign in with Google'}
      signInDisabled={envInfo.isFile}
      onSignIn={() => void signInWithGoogle()}
      onRedirectSignIn={!envInfo.isFile ? () => void signInWithGoogleRedirect() : undefined}
      redirectLabel="Redirect Login (Mobile / WebView Backup)"
      onExploreDemo={() => onExploreDemo?.()}
      demoLabel="Explore Demo"
      demoDescription="Preview Admin order monitoring, tables, riders, staff permissions, and reports with isolated sample data."
      onBackToCustomer={onBackToCustomer}
      extraAlerts={extraAlerts}
      footerNote={`Firebase Project: ${firebaseConfig.projectId}`}
    />
  );
};
