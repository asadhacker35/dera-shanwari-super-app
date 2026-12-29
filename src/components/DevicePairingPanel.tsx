import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Ban, Check, QrCode, RefreshCw, ShieldCheck} from 'lucide-react';
import {auth} from '../firebase';
import {
  adminCreatePairingCode,
  adminListPairedDevices,
  adminSetDeviceStatus,
  counterConnectDevice,
  formatPairingCode,
  isQrScanSupported,
  pairingStatusLabel,
  parsePairingQrPayload,
  readLocalPairingState,
  verifyPairingWithServer,
  type LocalPairingState,
  type PairedDeviceRecord,
  type PairingCodeInfo,
} from '../lib/devicePairing';
import {generateQrDataUrl} from '../lib/qrHelper';
import {useAppLanguage} from '../hooks/useAppLanguage';
import {pickText} from '../lib/i18n';

/**
 * Counter device pairing panel (27 Dec 2026).
 * Admin hissa: code banao, QR dikhao, device approve ya band karo.
 * Counter hissa: QR scan ya code likh kar connect karo, haalat dekho.
 * Glassy halka look: translucent card, kinara, blur sirf modal header par
 * (CounterApp ka modal), yahan har card par blur nahi, kamzor phone tez rahe.
 * Paisa hisaab yahan bilkul nahi, total sale sirf Admin reports mein hai.
 */

async function getPairingToken(): Promise<string | null> {
  let user = auth.currentUser;
  if (!user) {
    await Promise.race([
      auth.authStateReady(),
      new Promise((resolve) => setTimeout(resolve, 2500)),
    ]).catch(() => {});
    user = auth.currentUser;
  }
  if (!user) return null;
  return user.getIdToken().catch(() => null);
}

const cardClass =
  'rounded-2xl border border-[var(--ds-border)] bg-[var(--ds-surface)]/80 p-4 space-y-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.35)]';
const primaryBtnClass =
  'min-h-[44px] px-4 rounded-xl bg-[var(--ds-accent)] text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';
const ghostBtnClass =
  'min-h-[44px] px-4 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface)] text-[var(--ds-text)] text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';
const inputClass =
  'w-full min-h-[48px] rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface)] px-3 text-base font-bold text-[var(--ds-text)] outline-none focus:border-[var(--ds-accent)]';

function statusChipClass(status: PairedDeviceRecord['status'] | 'unpaired'): string {
  if (status === 'approved') return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';
  if (status === 'pending') return 'bg-amber-500/15 text-amber-800 dark:text-amber-300';
  if (status === 'revoked') return 'bg-red-500/15 text-red-700 dark:text-red-300';
  return 'bg-slate-500/15 text-slate-700 dark:text-slate-300';
}

function minutesLeft(expiresAt: string): number {
  return Math.max(0, Math.ceil((Date.parse(expiresAt) - Date.now()) / 60_000));
}

/* ---------------- Admin hissa ---------------- */

export const AdminDevicePairingPanel: React.FC<{storeName?: string}> = ({storeName}) => {
  const {language} = useAppLanguage();
  const [codeInfo, setCodeInfo] = useState<PairingCodeInfo | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [devices, setDevices] = useState<PairedDeviceRecord[]>([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const loadDevices = useCallback(async () => {
    const result = await adminListPairedDevices(getPairingToken);
    if (result.ok) {
      setDevices(result.devices);
      setError('');
    } else {
      setError(result.error || 'The device list could not be loaded.');
    }
  }, []);

  useEffect(() => {
    void loadDevices();
  }, [loadDevices]);

  const makeCode = async () => {
    setBusy('code');
    setError('');
    setMessage('');
    const result = await adminCreatePairingCode(getPairingToken, storeName);
    setBusy('');
    if (!result.ok || !result.info) {
      setError(result.error || 'The pairing code could not be created.');
      return;
    }
    setCodeInfo(result.info);
    setQrDataUrl(await generateQrDataUrl(result.info.qrPayload).catch(() => ''));
    setMessage('Scan this QR from the counter tablet or type the code. The code works once, for 10 minutes.');
  };

  const setStatus = async (device: PairedDeviceRecord, action: 'approve' | 'revoke') => {
    if (
      action === 'revoke' &&
      !window.confirm(
        `Block ${device.deviceName}? Sync from this device will stop. Cached orders will stay safe.`,
      )
    ) {
      return;
    }
    setBusy(`${action}:${device.deviceId}`);
    setError('');
    const result = await adminSetDeviceStatus(getPairingToken, device.deviceId, action);
    setBusy('');
    if (!result.ok) {
      setError(result.error || 'The device status could not be changed.');
      return;
    }
    setMessage(
      action === 'approve'
        ? `${device.deviceName} is approved. Sync is open.`
        : `${device.deviceName} is blocked. Sync is stopped.`,
    );
    await loadDevices();
  };

  return (
    <div className="space-y-4">
      <div className={cardClass}>
        <div className="flex items-center gap-2">
          <QrCode className="w-5 h-5 text-[var(--ds-accent-text)]" />
          <h3 className="text-base font-extrabold text-[var(--ds-text)]">Counter Tablet Pairing</h3>
        </div>
        <p className="text-sm text-[var(--ds-text-muted)]">
{pickText(
            language,
            'To connect a new Counter tablet, create a code. On the tablet, open Device Pairing from the More menu in the Counter app, scan the QR or type the code, then approve it here. Without approval that device will not sync, and orders keep saving in the cache.',
            'نیا کاؤنٹر ٹیبلیٹ جوڑنے کے لیے کوڈ بنائیں۔ ٹیبلیٹ پر کاؤنٹر ایپ کے مزید مینو سے ڈیوائس پیئرنگ کھولیں، کیو آر اسکین کریں یا کوڈ لکھیں، پھر یہاں سے منظور کریں۔ منظوری کے بغیر اس ڈیوائس کی ہم آہنگی نہیں ہوگی، اور آرڈر کیش میں محفوظ ہوتے رہیں گے۔',
          )}
        </p>
        <button type="button" className={primaryBtnClass} onClick={() => void makeCode()} disabled={busy === 'code'}>
          <QrCode className="w-4 h-4" />
          {busy === 'code' ? 'Creating code...' : 'Create pairing code'}
        </button>
        {codeInfo && (
          <div className="flex flex-col sm:flex-row items-center gap-4 rounded-xl border border-[var(--ds-border)] bg-white p-4">
            {qrDataUrl ? (
              <img src={qrDataUrl} alt="Pairing QR code" className="w-44 h-44 shrink-0" />
            ) : (
              <div className="w-44 h-44 shrink-0 flex items-center justify-center text-sm font-bold text-slate-500">
                {pickText(language, 'QR could not be made, type the code', 'کیو آر نہیں بن سکا، کوڈ لکھیں')}
              </div>
            )}
            <div className="text-center sm:text-left space-y-1">
              <div className="text-sm font-bold text-slate-500">{codeInfo.storeName}</div>
              <div className="text-3xl font-extrabold tracking-[0.2em] text-slate-900">
                {formatPairingCode(codeInfo.code)}
              </div>
              <div className="text-sm font-semibold text-slate-500">
                {pickText(language, `${minutesLeft(codeInfo.expiresAt)} minutes left, works once`, `${minutesLeft(codeInfo.expiresAt)} منٹ باقی، ایک دفعہ استعمال ہوگا`)}
              </div>
            </div>
          </div>
        )}
        {message && <p className="text-sm font-semibold text-emerald-700 dark:text-emerald-300">{message}</p>}
        {error && <p className="text-sm font-semibold text-red-700 dark:text-red-300">{error}</p>}
      </div>

      <div className={cardClass}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-extrabold text-[var(--ds-text)]">
            Paired Devices ({devices.length})
          </h3>
          <button type="button" className={ghostBtnClass} onClick={() => void loadDevices()}>
            <RefreshCw className="w-4 h-4" /> Refresh
          </button>
        </div>
        {devices.length === 0 ? (
          <p className="text-sm text-[var(--ds-text-muted)]">
            {pickText(language, 'No device is paired yet. Create a code above to connect a Counter tablet.', 'ابھی کوئی ڈیوائس جوڑی نہیں گئی۔ اوپر سے کوڈ بنا کر کاؤنٹر ٹیبلیٹ جوڑیں۔')}
          </p>
        ) : (
          <ul className="space-y-2">
            {devices.map((device) => (
              <li
                key={device.deviceId}
                className="rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface)] p-3 space-y-2"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-sm font-extrabold text-[var(--ds-text)]">{device.deviceName}</span>
                  <span className={`px-2 py-1 rounded-md text-xs font-extrabold ${statusChipClass(device.status)}`}>
                    {pairingStatusLabel(device.status)}
                  </span>
                </div>
                <div className="text-xs font-semibold text-[var(--ds-text-muted)]">
                  {device.storeName} · Pair {new Date(device.pairedAt).toLocaleString()}
                  {device.pairedByEmail ? ` · ${device.pairedByEmail}` : ''}
                  {device.lastSeenAt
                    ? ` · ${pickText(language, 'Last sync check', 'آخری ہم آہنگی جانچ')} ${new Date(device.lastSeenAt).toLocaleString()}`
                    : ''}
                </div>
                <div className="flex gap-2 flex-wrap">
                  {device.status !== 'approved' && (
                    <button
                      type="button"
                      className={primaryBtnClass}
                      disabled={busy === `approve:${device.deviceId}`}
                      onClick={() => void setStatus(device, 'approve')}
                    >
                      <Check className="w-4 h-4" /> {pickText(language, 'Approve', 'منظور کریں')}
                    </button>
                  )}
                  {device.status !== 'revoked' && (
                    <button
                      type="button"
                      className={ghostBtnClass}
                      disabled={busy === `revoke:${device.deviceId}`}
                      onClick={() => void setStatus(device, 'revoke')}
                    >
                      <Ban className="w-4 h-4" /> {pickText(language, 'Block device', 'ڈیوائس بند کریں')}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};

/* ---------------- Counter hissa ---------------- */

interface BarcodeDetectorLike {
  detect: (source: CanvasImageSource) => Promise<Array<{rawValue?: string}>>;
}

export const CounterDevicePairingPanel: React.FC<{
  onStateChange?: (state: LocalPairingState) => void;
}> = ({onStateChange}) => {
  const {language} = useAppLanguage();
  const [local, setLocal] = useState<LocalPairingState>(() => readLocalPairingState());
  const [deviceName, setDeviceName] = useState(local.deviceName || 'Counter Tablet 1');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);

  const applyState = useCallback(
    (state: LocalPairingState) => {
      setLocal(state);
      onStateChange?.(state);
    },
    [onStateChange],
  );

  const refresh = useCallback(async () => {
    const result = await verifyPairingWithServer(getPairingToken);
    applyState(result.state);
    if (!result.ok && result.error) setError(result.error);
  }, [applyState]);

  useEffect(() => {
    void refresh();
    return () => stopScan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const connectWithCode = useCallback(
    async (rawCode: string) => {
      setBusy(true);
      setError('');
      setMessage('');
      const result = await counterConnectDevice(getPairingToken, {
        code: rawCode,
        deviceName,
      });
      setBusy(false);
      if (!result.ok || !result.state) {
        setError(result.error || 'Could not connect. Check the code and try again.');
        return;
      }
      applyState(result.state);
      setCode('');
      setMessage(
        'Device connected. Sync will open after Admin approval. Until then, orders keep saving in the cache.',
      );
    },
    [applyState, deviceName],
  );

  function stopScan() {
    if (scanTimerRef.current) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setScanning(false);
  }

  const startScan = async () => {
    setError('');
    if (!isQrScanSupported()) {
      setError('QR scanning is not available in this browser. Type the code below to connect.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {facingMode: 'environment'},
        audio: false,
      });
      streamRef.current = stream;
      setScanning(true);
      // Video element aglay render mein aayega, phir stream lagao.
      window.setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
      }, 50);
      const Detector = (
        window as unknown as {
          BarcodeDetector: new (opts: {formats: string[]}) => BarcodeDetectorLike;
        }
      ).BarcodeDetector;
      const detector = new Detector({formats: ['qr_code']});
      scanTimerRef.current = window.setInterval(() => {
        const video = videoRef.current;
        if (!video || video.readyState < 2) return;
        void detector
          .detect(video)
          .then((results) => {
            const raw = results?.[0]?.rawValue || '';
            const parsed = raw ? parsePairingQrPayload(raw) : null;
            if (parsed) {
              stopScan();
              void connectWithCode(parsed.code);
            }
          })
          .catch(() => {});
      }, 350);
    } catch {
      stopScan();
      setError('The camera could not open. Allow camera access or type the code below to connect.');
    }
  };

  return (
    <div className="space-y-4">
      <div className={cardClass}>
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-[var(--ds-accent-text)]" />
            <h3 className="text-base font-extrabold text-[var(--ds-text)]">Device Pairing</h3>
          </div>
          <span className={`px-2 py-1 rounded-md text-xs font-extrabold ${statusChipClass(local.status)}`}>
            {pairingStatusLabel(local.status)}
          </span>
        </div>
        {local.status !== 'unpaired' && (
          <p className="text-sm font-semibold text-[var(--ds-text-muted)]">
            {local.deviceName} · {local.storeName}
            {local.status === 'approved'
              ? ' · Offline orders will sync automatically.'
              : local.status === 'pending'
                ? ' · Sync opens after Admin approval. Orders are safe in the cache.'
                : ' · Sync is stopped. Orders are safe in the cache. Ask the Admin for a new code to reconnect.'}
          </p>
        )}
        {local.status === 'unpaired' && (
          <p className="text-sm text-[var(--ds-text-muted)]">
            Get a pairing code from the Admin, scan the QR or type the code. Ordering keeps
            working without pairing. Pairing confirms the device identity and stops sync from a blocked device.
          </p>
        )}

        <label className="block space-y-1">
          <span className="text-sm font-bold text-[var(--ds-text)]">{pickText(language, 'Device name', 'ڈیوائس کا نام')}</span>
          <input
            className={inputClass}
            value={deviceName}
            onChange={(e) => setDeviceName(e.target.value)}
            placeholder="Counter Tablet 1"
            maxLength={60}
          />
        </label>

        {scanning ? (
          <div className="space-y-2">
            <video ref={videoRef} className="w-full rounded-xl border border-[var(--ds-border)]" muted playsInline />
            <button type="button" className={ghostBtnClass} onClick={stopScan}>
              {pickText(language, 'Stop scanning', 'اسکین بند کریں')}
            </button>
          </div>
        ) : (
          <button type="button" className={primaryBtnClass} onClick={() => void startScan()} disabled={busy}>
            <QrCode className="w-4 h-4" /> {pickText(language, 'Scan QR', 'کیو آر اسکین کریں')}
          </button>
        )}
        {!isQrScanSupported() && (
          <p className="text-sm font-semibold text-[var(--ds-text-muted)]">
            {pickText(language, 'QR scanning is not available in this browser. Type the code instead.', 'اس براؤزر میں کیو آر اسکین نہیں ہے، کوڈ لکھنے کا راستہ استعمال کریں۔')}
          </p>
        )}

        <label className="block space-y-1">
          <span className="text-sm font-bold text-[var(--ds-text)]">{pickText(language, 'Or type the pairing code', 'یا پیئرنگ کوڈ لکھیں')}</span>
          <input
            className={`${inputClass} tracking-[0.25em] uppercase text-center`}
            value={code}
            onChange={(e) => setCode(formatPairingCode(e.target.value))}
            placeholder="XXXX-XXXX"
            autoCapitalize="characters"
            autoCorrect="off"
            maxLength={9}
          />
        </label>
        <div className="flex gap-2 flex-wrap">
          <button
            type="button"
            className={primaryBtnClass}
            disabled={busy || code.replace(/-/g, '').length < 8}
            onClick={() => void connectWithCode(code)}
          >
            {busy ? 'Connecting...' : 'Connect'}
          </button>
          <button type="button" className={ghostBtnClass} onClick={() => void refresh()}>
            <RefreshCw className="w-4 h-4" /> Check status
          </button>
        </div>
        {message && <p className="text-sm font-semibold text-emerald-700 dark:text-emerald-300">{message}</p>}
        {error && <p className="text-sm font-semibold text-red-700 dark:text-red-300">{error}</p>}
      </div>
    </div>
  );
};
