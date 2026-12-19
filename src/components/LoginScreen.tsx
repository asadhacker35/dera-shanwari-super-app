import React, {useEffect, useMemo, useState} from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  Globe,
  LogIn,
  LogOut,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {useAdminData} from '../context/AdminDataContext';
import {firebaseConfig, SUPER_ADMIN_EMAIL} from '../firebase';
import {safeExternalUrl} from '../lib/format';
import {reportUnauthorizedAccessAttempt} from '../lib/securityAlerts';

const LIVE_ADMIN_URL = 'https://ais-pre-inwdwjhhit7sx3rsiuijum-932750413110.asia-northeast1.run.app/?mode=admin';
const FIREBASE_AUTH_SETTINGS_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/settings`;

export const LoginScreen: React.FC<{onBackToCustomer?: () => void}> = ({onBackToCustomer}) => {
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

  return (
    <div className="min-h-screen bg-[#F5F7FA] dark:bg-[#0B1120] text-[#172033] dark:text-slate-100 flex items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-sm max-w-md w-full p-6 space-y-5">
        <div className="flex items-center gap-3.5">
          <img
            src={logoSrc || './branding/admin/admin-logo.svg'}
            alt="Dera Shanwari Admin"
            referrerPolicy="no-referrer"
            onError={(e) => {
              const target = e.currentTarget;
              if (!target.dataset.fallbackUsed) {
                target.dataset.fallbackUsed = '1';
                target.src = './branding/admin/admin-icon-192.png';
              }
            }}
            className="w-12 h-12 rounded-xl object-cover border border-[#E5E7EB] dark:border-slate-700 bg-slate-950 shrink-0"
          />
          <div className="min-w-0">
            <h1 className="text-lg font-bold tracking-tight text-[#172033] dark:text-white truncate">
              Dera Shanwari Admin
            </h1>
            <p className="text-xs text-[#667085] dark:text-slate-400 truncate">
              Restaurant Management ERP · دیره شنوار
            </p>
          </div>
        </div>

        <div className="rounded-lg bg-[#F8FAFC] dark:bg-slate-800/60 border border-[#E5E7EB] dark:border-slate-700/80 p-3.5 space-y-1.5 text-xs">
          <div className="flex items-center gap-2 text-[#2563EB] dark:text-blue-400 font-semibold">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>Master Super Admin Lock Active</span>
          </div>
          <p className="text-[#667085] dark:text-slate-300 leading-relaxed">
            Dera Shanwari Admin Portal is exclusively locked to the authorized Super Admin account ({SUPER_ADMIN_EMAIL}). Sign in with Google to verify identity and permissions.
          </p>
        </div>

        {envInfo.isFile && (
          <div className="rounded-lg border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 p-3.5 text-xs text-amber-900 dark:text-amber-100 space-y-2.5">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-300 shrink-0 mt-0.5" />
              <div className="space-y-1 leading-relaxed">
                <p className="font-semibold">Local file preview detected (file://)</p>
                <p>
                  Google Sign-In cannot run from a local folder path. Open the live hosted Admin website or deploy this folder to GitHub Pages.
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
                  <code className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-amber-200 dark:border-slate-700 text-[#172033] dark:text-blue-200 font-mono">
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
              <a
                href={LIVE_ADMIN_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-blue-200 dark:border-blue-500/40 bg-blue-50 dark:bg-blue-500/10 text-[#2563EB] dark:text-blue-300 font-medium hover:bg-blue-100 transition"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open Authorized Live App</span>
              </a>
            </div>
          </div>
        )}

        {user && !isOwner && (
          <div
            data-testid="admin-access-denied"
            className="rounded-lg border border-red-300 dark:border-rose-500/45 bg-red-50 dark:bg-rose-500/15 p-4 text-xs text-red-900 dark:text-rose-100 space-y-3"
          >
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="w-5 h-5 text-[#DC2626] dark:text-rose-400 shrink-0 mt-0.5" />
              <div className="space-y-1 min-w-0">
                <p className="font-bold text-sm text-[#B91C1C] dark:text-rose-200">
                  Access Denied — Super Admin Only
                </p>
                <p className="leading-relaxed">
                  Signed in as{' '}
                  <span className="font-mono font-semibold break-all">{user.email || 'Unknown account'}</span>.
                  Only the Master Super Admin (<span className="font-mono font-semibold">{SUPER_ADMIN_EMAIL}</span>) can access the Admin Portal.
                </p>
                {authError && (
                  <p className="leading-relaxed text-red-800 dark:text-rose-200/90 font-medium pt-0.5">
                    {authError}
                  </p>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={logout}
              className="w-full h-9 rounded-lg bg-[#DC2626] hover:bg-red-700 text-white font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out &amp; Switch Google Account</span>
            </button>
          </div>
        )}

        {!user && authError && (
          <div className="rounded-lg border border-red-200 dark:border-rose-500/35 bg-red-50 dark:bg-rose-500/10 p-3.5 text-xs text-red-800 dark:text-rose-200 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-[#DC2626] dark:text-rose-400 shrink-0 mt-0.5" />
            <div className="space-y-1.5">
              <p className="leading-relaxed font-medium">{authError}</p>
            </div>
          </div>
        )}

        <div className="space-y-2">
          <button
            type="button"
            onClick={signInWithGoogle}
            disabled={envInfo.isFile}
            className="w-full h-10 rounded-lg bg-[#2563EB] hover:bg-blue-700 disabled:opacity-45 disabled:cursor-not-allowed text-white font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer transition shadow-xs"
          >
            <LogIn className="w-4 h-4" />
            <span>{user && !isOwner ? 'Sign in with Super Admin Google Account' : 'Sign in with Google'}</span>
          </button>

          {!envInfo.isFile && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={signInWithGoogleRedirect}
                className="w-full h-9 rounded-lg border border-[#E5E7EB] dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700/80 text-[#172033] dark:text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Redirect Login</span>
              </button>
              <a
                href={envInfo.href}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full h-9 rounded-lg border border-[#E5E7EB] dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700/80 text-[#172033] dark:text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>{envInfo.isEmbedded ? 'Open in Chrome' : 'Open Full Tab'}</span>
              </a>
            </div>
          )}
        </div>

        {onBackToCustomer && (
          <button
            type="button"
            onClick={onBackToCustomer}
            className="w-full h-9 rounded-lg border border-[#E5E7EB] dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-700 text-[#172033] dark:text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Go to Customer Ordering Website</span>
          </button>
        )}

        <p className="text-[11px] text-[#667085] dark:text-slate-500 text-center">
          Firebase Project: <span className="font-mono">{firebaseConfig.projectId}</span>
        </p>
      </div>
    </div>
  );
};
