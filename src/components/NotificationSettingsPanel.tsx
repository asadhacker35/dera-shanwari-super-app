import React, {useCallback, useEffect, useState} from 'react';
import {
  AlertTriangle,
  Bell,
  BellOff,
  CheckCircle2,
  RefreshCw,
  Send,
  ShieldAlert,
  Smartphone,
  XCircle,
} from 'lucide-react';
import {auth} from '../firebase';
import {formatKarachiTime} from '../lib/format';
import {requestSystemNotificationPermission} from '../lib/notifications';
import {
  fetchPortalPushStatus,
  sendPortalTestPush,
  setPortalPushEnabled,
  syncPortalPushRegistration,
  type ClientPushPortal,
  type PortalPushStatus,
} from '../lib/pushNotifications';

interface NotificationSettingsPanelProps {
  portal: ClientPushPortal;
  riderId?: string;
  theme?: 'light' | 'dark';
  onStatusChange?: (status: PortalPushStatus) => void;
}

const PORTAL_DESCRIPTIONS: Record<ClientPushPortal, string> = {
  admin: 'Owner Admin devices receive real FCM alerts for new orders and critical operational events.',
  counter: 'Counter devices receive instant order alerts when new Customer, WhatsApp, or Waiter orders arrive.',
  waiter: 'Waiter devices receive instant alerts for assigned floor and table updates.',
  rider: 'Get instant sound & phone alerts when a new delivery is assigned to you.',
  customer: 'Get instant updates when your order is accepted, prepared, and out for delivery.',
};

export const NotificationSettingsPanel: React.FC<NotificationSettingsPanelProps> = ({
  portal,
  riderId,
  theme = 'light',
  onStatusChange,
}) => {
  const [status, setStatus] = useState<PortalPushStatus | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{type: 'success' | 'error' | 'info'; message: string} | null>(null);

  const isDark = theme === 'dark';

  const getToken = useCallback(async (): Promise<string | null> => {
    const currentUser = auth.currentUser;
    if (!currentUser) return null;
    try {
      return await currentUser.getIdToken();
    } catch {
      return null;
    }
  }, []);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const idToken = await getToken();
      if (!idToken) {
        setStatus(null);
        return;
      }
      const next = await fetchPortalPushStatus({idToken, portal});
      setStatus(next);
      onStatusChange?.(next);
    } finally {
      setLoading(false);
    }
  }, [getToken, portal, onStatusChange]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleEnableAndRegister = async () => {
    setBusyAction('register');
    setFeedback(null);
    try {
      const idToken = await getToken();
      if (!idToken) {
        setFeedback({type: 'error', message: 'Sign in first to register this device for push notifications.'});
        return;
      }
      const perm = await requestSystemNotificationPermission();
      if (perm !== 'granted') {
        setFeedback({
          type: 'error',
          message:
            perm === 'denied'
              ? 'Permission is blocked. Open browser Site Settings or Android App Info -> Notifications to allow.'
              : 'Notification permission was not granted.',
        });
        await loadStatus();
        return;
      }
      const res = await syncPortalPushRegistration({
        idToken,
        portal,
        riderId,
        requestPermissionIfDefault: false,
        enabled: true,
      });
      if (res.ok && res.tokenRegistered) {
        setFeedback({
          type: res.fcmPushConfigured ? 'success' : 'info',
          message:
            portal === 'admin'
              ? res.fcmPushConfigured
                ? 'Device FCM token registered and ready for background push notifications.'
                : 'Device FCM token registered, waiting for push notification server credentials to be configured.'
              : 'Alerts enabled for this phone. Keep notifications allowed for instant delivery updates.',
        });
      } else {
        setFeedback({
          type: 'error',
          message:
            portal === 'admin'
              ? res.reason || 'Could not register FCM device token.'
              : 'In-app bell & sound alerts are active while the app is open. Ask the owner if you need closed-app alerts enabled.',
        });
      }
      await loadStatus();
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleEnabled = async () => {
    if (!status) return;
    setBusyAction('toggle');
    setFeedback(null);
    try {
      const idToken = await getToken();
      if (!idToken) return;
      const nextEnabled = !status.enabled;
      const res = await setPortalPushEnabled({idToken, portal, enabled: nextEnabled});
      if (!res.ok) {
        setFeedback({type: 'error', message: res.error || 'Failed updating notification preference.'});
      } else {
        setFeedback({
          type: 'info',
          message: nextEnabled
            ? 'Push notifications enabled for this device.'
            : 'Push notifications muted for this device.',
        });
      }
      await loadStatus();
    } finally {
      setBusyAction(null);
    }
  };

  const handleSendTestPush = async () => {
    setBusyAction('test');
    setFeedback(null);
    try {
      const idToken = await getToken();
      if (!idToken) return;
      const res = await sendPortalTestPush({idToken, portal});
      if (res.delivered) {
        setFeedback({
          type: 'success',
          message: `Real FCM test push delivered to ${res.sentCount} registered device(s).`,
        });
      } else {
        setFeedback({
          type: 'error',
          message: res.reason || `FCM push test failed (${res.deliveryMode}).`,
        });
      }
      await loadStatus();
    } finally {
      setBusyAction(null);
    }
  };

  const cardClass = isDark
    ? 'bg-slate-900/95 border border-slate-700/80 text-slate-100'
    : 'bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-slate-900 dark:text-slate-100';

  const rowClass = isDark
    ? 'bg-slate-800/75 border border-slate-700/70'
    : 'bg-stone-50 dark:bg-slate-800/60 border border-stone-200/80 dark:border-slate-700/70';

  const mutedText = isDark ? 'text-slate-400' : 'text-slate-500 dark:text-slate-400';

  const permBadge = (() => {
    const p = status?.permission || 'default';
    if (p === 'granted') return {label: 'Granted', tone: 'text-emerald-600 dark:text-emerald-400'};
    if (p === 'denied') return {label: 'Denied', tone: 'text-rose-600 dark:text-rose-400'};
    if (p === 'unsupported') return {label: 'Unsupported', tone: 'text-rose-600 dark:text-rose-400'};
    return {label: 'Not Requested', tone: 'text-amber-600 dark:text-amber-400'};
  })();

  const deliveryBadge = (() => {
    const s = status?.lastDeliveryStatus || 'none';
    if (s === 'succeeded') return {label: 'Succeeded', tone: 'text-emerald-600 dark:text-emerald-400'};
    if (s === 'failed') return {label: 'Failed', tone: 'text-rose-600 dark:text-rose-400'};
    return {label: 'No attempts yet', tone: mutedText};
  })();

  const isFriendlyPortal = portal !== 'admin';

  const backgroundPushReady = Boolean(
    status?.permission === 'granted' &&
      status?.vapidConfigured &&
      status?.tokenRegistered &&
      status?.enabled &&
      status?.fcmPushConfigured,
  );

  return (
    <div data-testid={`push-settings-${portal}`} className={`rounded-2xl p-4 sm:p-5 space-y-4 ${cardClass}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
              backgroundPushReady
                ? 'bg-emerald-500/15 text-emerald-500'
                : 'bg-amber-500/15 text-amber-500'
            }`}
          >
            {backgroundPushReady ? <Bell className="w-5 h-5" /> : <BellOff className="w-5 h-5" />}
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-extrabold tracking-tight">
              {isFriendlyPortal
                ? 'Order Alerts & Notifications'
                : `Push Notifications (FCM) · ${portal.charAt(0).toUpperCase() + portal.slice(1)}`}
            </h3>
            <p className={`text-xs mt-0.5 ${mutedText}`}>{PORTAL_DESCRIPTIONS[portal]}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadStatus()}
          disabled={loading || busyAction !== null}
          title="Refresh notification status"
          className={`p-2 rounded-xl border text-xs font-bold cursor-pointer transition ${
            isDark
              ? 'border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-200'
              : 'border-stone-200 dark:border-slate-700 bg-stone-50 dark:bg-slate-800 hover:bg-stone-100 dark:hover:bg-slate-700'
          }`}
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Honest Overall Readiness Banner */}
      <div
        className={`rounded-xl px-3.5 py-2.5 text-xs border flex items-start gap-2.5 ${
          backgroundPushReady
            ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-700 dark:text-emerald-200'
            : 'bg-amber-500/15 border-amber-400/40 text-amber-800 dark:text-amber-200'
        }`}
      >
        {backgroundPushReady ? (
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
        ) : (
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
        )}
        <div className="min-w-0">
          <p className="font-bold">
            {backgroundPushReady
              ? isFriendlyPortal
                ? 'Closed-app & instant alerts are ON for this phone.'
                : 'Real background FCM push is configured and active for this device.'
              : isFriendlyPortal
                ? 'Closed-app alerts are not enabled yet.'
                : 'Background / closed-app FCM push is NOT active on this device yet.'}
          </p>
          {!backgroundPushReady && !isFriendlyPortal && status?.reason && (
            <p className="mt-0.5 opacity-90">{status.reason}</p>
          )}
          <p className="mt-0.5 opacity-90">
            {isFriendlyPortal
              ? 'In-app bell & sound alerts work while the app is open. Ask the owner if you need closed-app alerts enabled.'
              : 'In-app sound/realtime alerts work only while open and are never counted as background push delivery.'}
          </p>
        </div>
      </div>

      {/* Honest Status Rows */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
        <div className={`rounded-xl p-3 ${rowClass}`}>
          <div className={`text-[11px] font-semibold ${mutedText}`}>
            {isFriendlyPortal ? 'Alert Status' : 'Browser / OS Permission'}
          </div>
          <div className={`font-extrabold mt-0.5 ${permBadge.tone}`}>{permBadge.label}</div>
        </div>

        <div className={`rounded-xl p-3 ${rowClass}`}>
          <div className={`text-[11px] font-semibold ${mutedText}`}>
            {isFriendlyPortal ? 'Phone Registration' : 'Device FCM Token'}
          </div>
          <div
            className={`font-extrabold mt-0.5 flex items-center gap-1.5 ${
              status?.tokenRegistered
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">
              {status?.tokenRegistered
                ? isFriendlyPortal
                  ? 'Registered on this phone'
                  : `Registered (${status.tokenPreview || 'active'})`
                : isFriendlyPortal
                  ? 'Not registered yet'
                  : status?.vapidConfigured === false
                    ? 'Not registered (VAPID key missing)'
                    : 'Not registered'}
            </span>
          </div>
        </div>

        <div className={`rounded-xl p-3 ${rowClass} flex items-center justify-between gap-2`}>
          <div>
            <div className={`text-[11px] font-semibold ${mutedText}`}>
              {isFriendlyPortal ? 'Sound & Alerts' : 'Notifications Enabled'}
            </div>
            <div className="font-extrabold mt-0.5">
              {status?.enabled ? 'Enabled' : 'Disabled / Muted'}
            </div>
          </div>
          <button
            type="button"
            disabled={!status?.tokenRegistered || busyAction !== null}
            onClick={() => void handleToggleEnabled()}
            className={`px-3 py-1.5 rounded-lg text-[11px] font-extrabold transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
              status?.enabled
                ? 'bg-emerald-600 text-white hover:bg-emerald-500'
                : isDark
                  ? 'bg-slate-700 text-slate-200 hover:bg-slate-600'
                  : 'bg-stone-200 dark:bg-slate-700 text-slate-800 dark:text-slate-100'
            }`}
          >
            {status?.enabled ? 'Mute' : 'Enable'}
          </button>
        </div>

        <div className={`rounded-xl p-3 ${rowClass}`}>
          <div className={`text-[11px] font-semibold ${mutedText}`}>
            {isFriendlyPortal ? 'Order Alert Service' : 'Backend FCM Server Key'}
          </div>
          <div
            className={`font-extrabold mt-0.5 flex items-center gap-1.5 ${
              status?.fcmPushConfigured
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {status?.fcmPushConfigured ? (
              <>
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>{isFriendlyPortal ? 'Ready' : 'Configured (FCM HTTP v1)'}</span>
              </>
            ) : (
              <>
                <XCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{isFriendlyPortal ? 'Pending owner setup' : 'Not configured on server'}</span>
              </>
            )}
          </div>
        </div>

        <div className={`rounded-xl p-3 sm:col-span-2 ${rowClass}`}>
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <div className={`text-[11px] font-semibold ${mutedText}`}>Last Push Delivery Attempt</div>
              <div className={`font-extrabold mt-0.5 ${deliveryBadge.tone}`}>
                {deliveryBadge.label}
                {status?.lastDeliveryAt ? ` · ${formatKarachiTime(status.lastDeliveryAt)}` : ''}
              </div>
            </div>
            {typeof status?.activeDeviceCount === 'number' && (
              <span className={`text-[11px] font-semibold ${mutedText}`}>
                Active devices for account: {status.activeDeviceCount}
              </span>
            )}
          </div>
          {status?.lastDeliveryError && (
            <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1 break-words">
              {status.lastDeliveryError}
            </p>
          )}
        </div>
      </div>

      {/* Android / Battery Optimization Note */}
      <div className={`text-[11px] flex items-start gap-2 ${mutedText}`}>
        <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-500" />
        <span>
          For closed-app &amp; lock-screen delivery on Android: install as PWA (Add to Home Screen), allow site
          notifications, and set Browser/App Battery usage to <strong>Unrestricted</strong>.
        </span>
      </div>

      {feedback && (
        <div
          className={`rounded-xl px-3 py-2 text-xs font-semibold border ${
            feedback.type === 'success'
              ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-700 dark:text-emerald-300'
              : feedback.type === 'error'
                ? 'bg-rose-500/15 border-rose-500/35 text-rose-700 dark:text-rose-300'
                : 'bg-sky-500/15 border-sky-500/35 text-sky-700 dark:text-sky-300'
          }`}
        >
          {feedback.message}
        </div>
      )}

      {/* Action Buttons */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busyAction !== null}
          onClick={() => void handleEnableAndRegister()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs cursor-pointer transition disabled:opacity-50"
        >
          <Bell className="w-3.5 h-3.5" />
          {busyAction === 'register'
            ? 'Enabling...'
            : status?.tokenRegistered
              ? isFriendlyPortal
                ? 'Refresh Alerts'
                : 'Refresh Device Token'
              : isFriendlyPortal
                ? 'Enable Alerts'
                : 'Enable & Register Device'}
        </button>

        {portal === 'admin' && (
          <button
            type="button"
            disabled={busyAction !== null || !status?.tokenRegistered}
            onClick={() => void handleSendTestPush()}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border font-extrabold text-xs cursor-pointer transition disabled:opacity-45 disabled:cursor-not-allowed ${
              isDark
                ? 'border-slate-600 bg-slate-800 hover:bg-slate-700 text-slate-100'
                : 'border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-stone-50 dark:hover:bg-slate-700'
            }`}
          >
            <Send className="w-3.5 h-3.5" />
            {busyAction === 'test' ? 'Sending Test...' : 'Send Real Test Push'}
          </button>
        )}
      </div>
    </div>
  );
};
