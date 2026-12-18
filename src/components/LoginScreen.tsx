import React, {useEffect, useMemo, useState} from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  Globe,
  Lock,
  LogIn,
  LogOut,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {useAdminData} from '../context/AdminDataContext';
import {firebaseConfig, isSuperAdminEmail} from '../firebase';
import {safeExternalUrl} from '../lib/format';

const LIVE_ADMIN_URL = 'https://ais-pre-inwdwjhhit7sx3rsiuijum-932750413110.asia-northeast1.run.app/?mode=admin';
const FIREBASE_AUTH_SETTINGS_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/settings`;

export const LoginScreen: React.FC<{
  onBackToCustomer?: () => void;
  onOpenCounterApp?: () => void;
  onOpenWaiterApp?: () => void;
  onOpenRiderApp?: () => void;
}> = ({onBackToCustomer, onOpenCounterApp, onOpenWaiterApp, onOpenRiderApp}) => {
  const {
    signInWithGoogle,
    signInWithGoogleRedirect,
    authError,
    user,
    logout,
    settings,
    isCounterAuthorized,
    isApprovedWaiter,
    isRiderStaff,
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
  const isSignedInNonSuperAdmin = Boolean(user && user.emailVerified && !isSuperAdminEmail(user.email));
  const isSignedInClaimRejected = Boolean(user && user.emailVerified && isSuperAdminEmail(user.email) && authError);

  if (isSignedInNonSuperAdmin || isSignedInClaimRejected) {
    return (
      <div
        data-testid="admin-access-denied"
        className="min-h-screen bg-[#F5F7FA] dark:bg-[#0B1120] text-[#172033] dark:text-slate-100 flex items-center justify-center p-4"
      >
        <div className="bg-white dark:bg-slate-900 border border-red-200 dark:border-rose-500/40 rounded-xl shadow-sm max-w-md w-full p-6 space-y-5">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-xl bg-red-50 dark:bg-rose-500/15 border border-red-200 dark:border-rose-500/40 text-[#DC2626] dark:text-rose-400 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg font-bold tracking-tight text-[#DC2626] dark:text-rose-400">
                Access Denied — Super Admin Only
              </h1>
              <p className="text-xs text-[#667085] dark:text-slate-400 truncate">
                Dera Shanwari Admin Security Lock
              </p>
            </div>
          </div>

          <div
            role="alert"
            className="rounded-lg border border-red-200 dark:border-rose-500/35 bg-red-50 dark:bg-rose-500/10 p-3.5 text-xs text-red-900 dark:text-rose-100 space-y-2 leading-relaxed"
          >
            <p className="font-semibold">
              Signed-in account:{' '}
              <span className="font-mono break-all">{user?.email || 'Unknown Google account'}</span>
            </p>
            <p>
              {authError ||
                'Only the single authorized Super Admin account is permitted to enter the Dera Shanwari Admin Portal. Staff and Customer accounts are strictly blocked from Admin controls and reports.'}
            </p>
          </div>

          <div className="space-y-2">
            <button
              type="button"
              onClick={() => void logout()}
              className="w-full h-10 rounded-lg bg-[#DC2626] hover:bg-red-700 text-white font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer transition"
            >
              <LogOut className="w-4 h-4" />
              <span>Sign Out &amp; Switch Account</span>
            </button>

            {(isCounterAuthorized || isApprovedWaiter || isRiderStaff) && (
              <div className="pt-1 space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#667085] dark:text-slate-400">
                  Your Assigned Operational Portal
                </p>
                <div className="grid grid-cols-1 gap-2">
                  {isCounterAuthorized && onOpenCounterApp && (
                    <button
                      type="button"
                      onClick={onOpenCounterApp}
                      className="w-full h-9 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer transition"
                    >
                      Open Counter POS App
                    </button>
                  )}
                  {isApprovedWaiter && onOpenWaiterApp && (
                    <button
                      type="button"
                      onClick={onOpenWaiterApp}
                      className="w-full h-9 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer transition"
                    >
                      Open Waiter Ordering App
                    </button>
                  )}
                  {isRiderStaff && onOpenRiderApp && (
                    <button
                      type="button"
                      onClick={onOpenRiderApp}
                      className="w-full h-9 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer transition"
                    >
                      Open Rider Delivery App
                    </button>
                  )}
                </div>
              </div>
            )}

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
          </div>

          <p className="text-[11px] text-[#667085] dark:text-slate-500 text-center flex items-center justify-center gap-1.5">
            <Lock className="w-3 h-3" />
            <span>Protected by Server &amp; Firestore Super Admin Rules</span>
          </p>
        </div>
      </div>
    );
  }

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
            <span>Exclusive Super Admin Access</span>
          </div>
          <p className="text-[#667085] dark:text-slate-300 leading-relaxed">
            Restricted strictly to the single verified Super Admin Google account. Staff accounts (Counter, Waiter, Rider) must use their own portals.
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

        {authError && (
          <div className="rounded-lg border border-red-200 dark:border-rose-500/35 bg-red-50 dark:bg-rose-500/10 p-3.5 text-xs text-red-800 dark:text-rose-200 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-[#DC2626] dark:text-rose-400 shrink-0 mt-0.5" />
            <div className="space-y-1.5">
              <p className="leading-relaxed font-medium">{authError}</p>
              {user && (
                <button
                  type="button"
                  onClick={logout}
                  className="text-xs font-semibold text-[#DC2626] dark:text-rose-300 underline hover:opacity-80 cursor-pointer"
                >
                  Sign out ({user.email})
                </button>
              )}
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
            <span>Sign in as Super Admin (Google)</span>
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
