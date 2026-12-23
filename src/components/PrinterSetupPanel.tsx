import React, {useState} from 'react';
import {Bluetooth, CheckCircle2, Printer, Usb, Wifi} from 'lucide-react';
import {
  dispatchRawBtTestPrint,
  getPaperWidthSetting,
  getPrinterConnectionMode,
  getRawBtTransportSetting,
  getWifiPrinterConfig,
  setPaperWidthSetting,
  setPrinterConnectionMode,
  setRawBtTransportSetting,
  setWifiPrinterConfig,
  type PrinterConnectionMode,
  type RawBtAvailabilityStatus,
  type RawBtTransportMode,
  type WifiPrinterConfig,
} from '../lib/rawbtPrint';
import type {RestaurantSettings} from '../types';

export interface PrinterSetupPanelProps {
  settings: RestaurantSettings;
  appLabel: string;
  idToken?: string;
  rawbtStatus?: RawBtAvailabilityStatus | null;
  paperWidth?: '58mm' | '80mm';
  onPaperWidthChange?: (width: '58mm' | '80mm') => void;
  connectionMode?: 'rawbt' | 'wifi_lan_tcp' | 'browser';
  onConnectionModeChange?: (mode: 'rawbt' | 'wifi_lan_tcp' | 'browser') => void;
  rawbtTransport?: RawBtTransportMode;
  onRawbtTransportChange?: (mode: RawBtTransportMode) => void;
  onToast?: (type: 'success' | 'error' | 'info', message: string) => void;
}

const CHANNEL_OPTIONS: readonly {
  id: 'rawbt' | 'wifi_lan_tcp' | 'browser';
  label: string;
  hint: string;
}[] = [
  {id: 'rawbt', label: 'RawBT', hint: 'Recommended (Android)'},
  {id: 'wifi_lan_tcp', label: 'Wi-Fi LAN', hint: 'Server port 9100'},
  {id: 'browser', label: 'Browser', hint: 'Fallback only'},
];

function sanitizeUserMessage(raw?: string): string {
  const txt = String(raw || '').trim();
  if (!txt) return 'Check that the printer is powered on and connected.';
  return txt.split('\n')[0].slice(0, 180);
}

export const PrinterSetupPanel: React.FC<PrinterSetupPanelProps> = ({
  settings,
  appLabel,
  idToken,
  rawbtStatus,
  paperWidth: controlledWidth,
  onPaperWidthChange,
  connectionMode: controlledMode,
  onConnectionModeChange,
  rawbtTransport: controlledTransport,
  onRawbtTransportChange,
  onToast,
}) => {
  const [localWidth, setLocalWidth] = useState<'58mm' | '80mm'>(() => getPaperWidthSetting());
  const [localMode, setLocalMode] = useState<'rawbt' | 'wifi_lan_tcp' | 'browser'>(() => {
    const saved = getPrinterConnectionMode();
    if (saved === 'wifi_lan_tcp' || saved === 'browser') return saved;
    return 'rawbt';
  });
  const [localTransport, setLocalTransport] = useState<RawBtTransportMode>(() =>
    getRawBtTransportSetting(),
  );
  const [wifiCfg, setWifiCfg] = useState<WifiPrinterConfig>(() => getWifiPrinterConfig());
  const [wifiSavedMsg, setWifiSavedMsg] = useState('');
  const [testing, setTesting] = useState(false);
  const [lastResult, setLastResult] = useState<{ok: boolean; text: string} | null>(null);

  const activeWidth = controlledWidth ?? localWidth;
  const activeMode = controlledMode ?? localMode;
  const activeTransport = controlledTransport ?? localTransport;

  const handleSelectMode = (mode: 'rawbt' | 'wifi_lan_tcp' | 'browser') => {
    setLocalMode(mode);
    setPrinterConnectionMode(mode as PrinterConnectionMode);
    onConnectionModeChange?.(mode);
    setLastResult(null);
  };

  const handleSelectWidth = (width: '58mm' | '80mm') => {
    setLocalWidth(width);
    setPaperWidthSetting(width);
    onPaperWidthChange?.(width);
  };

  const handleSelectTransport = (transport: RawBtTransportMode) => {
    setLocalTransport(transport);
    setRawBtTransportSetting(transport);
    onRawbtTransportChange?.(transport);
  };

  const handleSaveWifi = () => {
    const cleanHost = wifiCfg.host.trim() || '192.168.1.100';
    const cleanPort = Number.isInteger(Number(wifiCfg.port)) && Number(wifiCfg.port) > 0
      ? Number(wifiCfg.port)
      : 9100;
    const next = {host: cleanHost, port: cleanPort};
    setWifiCfg(next);
    setWifiPrinterConfig(next);
    setWifiSavedMsg(`Saved ${cleanHost}:${cleanPort}`);
    onToast?.('success', `Wi-Fi printer saved (${cleanHost}:${cleanPort}).`);
    window.setTimeout(() => setWifiSavedMsg(''), 2500);
  };

  const handleTestPrint = async () => {
    setTesting(true);
    setLastResult(null);
    try {
      const res = await dispatchRawBtTestPrint({
        paperWidth: activeWidth,
        settings,
        appLabel,
        connectionMode: activeMode,
        wifiConfig: activeMode === 'wifi_lan_tcp' ? wifiCfg : undefined,
        idToken,
      });
      if (res.ok) {
        const msg =
          res.honestStatus === 'sent_to_rawbt' && activeMode === 'rawbt'
            ? 'sent_to_rawbt — confirm paper slip on printer.'
            : `${res.honestStatus || 'sent_to_rawbt'} — ${sanitizeUserMessage(res.message)}`;
        setLastResult({ok: true, text: msg});
        onToast?.('success', msg);
      } else {
        const msg = `failed — ${sanitizeUserMessage(res.message)}`;
        setLastResult({ok: false, text: msg});
        onToast?.('error', msg);
      }
    } catch (err) {
      const msg = `failed — ${sanitizeUserMessage(
        err instanceof Error ? err.message : 'Check printer power and connection.',
      )}`;
      setLastResult({ok: false, text: msg});
      onToast?.('error', msg);
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="space-y-4 text-xs text-[var(--ds-text)]">
      {/* Print Channel Selector */}
      <div className="space-y-1.5">
        <div className="text-[11px] font-semibold text-[var(--ds-text-muted)]">
          Print Channel
        </div>
        <div className="grid grid-cols-3 gap-1.5 p-1 rounded-[var(--ds-radius-control)] bg-[var(--ds-surface-elevated)] border border-[var(--ds-border)]">
          {CHANNEL_OPTIONS.map((opt) => {
            const active = activeMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                data-testid={`print-channel-${opt.id}`}
                onClick={() => handleSelectMode(opt.id)}
                className={`py-2 px-1.5 rounded-md text-center cursor-pointer transition ${
                  active
                    ? 'bg-[var(--ds-primary)] text-[var(--ds-primary-text)] font-semibold'
                    : 'text-[var(--ds-text-muted)] hover:text-[var(--ds-text)] font-medium'
                }`}
              >
                <div className="text-[11px] leading-tight whitespace-nowrap">{opt.label}</div>
                <div className={`text-[10px] leading-tight mt-0.5 truncate ${active ? 'opacity-85' : 'opacity-70'}`}>
                  {opt.hint}
                </div>
              </button>
            );
          })}
        </div>
        {rawbtStatus && activeMode === 'rawbt' && (
          <p
            className={`text-[11px] ${
              rawbtStatus.rawbtInstalled ? 'text-[var(--ds-success)]' : 'text-[var(--ds-text-muted)]'
            }`}
          >
            {sanitizeUserMessage(rawbtStatus.summary)}
          </p>
        )}
      </div>

      {/* Paper Width (strictly 58mm & 80mm only) */}
      <div className="space-y-1.5">
        <div className="text-[11px] font-semibold text-[var(--ds-text-muted)]">
          Paper Width
        </div>
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-[var(--ds-radius-control)] bg-[var(--ds-surface-elevated)] border border-[var(--ds-border)]">
          {(['58mm', '80mm'] as const).map((w) => {
            const active = activeWidth === w;
            return (
              <button
                key={w}
                type="button"
                data-testid={`paper-width-${w}`}
                onClick={() => handleSelectWidth(w)}
                className={`py-2 rounded-md text-xs font-semibold cursor-pointer transition ${
                  active
                    ? 'bg-[var(--ds-primary)] text-[var(--ds-primary-text)]'
                    : 'text-[var(--ds-text-muted)] hover:text-[var(--ds-text)]'
                }`}
              >
                {w} Roll
              </button>
            );
          })}
        </div>
      </div>

      {/* RawBT Transport Sub-mode */}
      {activeMode === 'rawbt' && (
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold text-[var(--ds-text-muted)]">
            RawBT Transport
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {(['auto', 'bluetooth', 'wifi'] as RawBtTransportMode[]).map((t) => {
              const active = activeTransport === t;
              return (
                <button
                  key={t}
                  type="button"
                  onClick={() => handleSelectTransport(t)}
                  className={`py-2 rounded-[var(--ds-radius-control)] border text-[11px] font-semibold capitalize cursor-pointer transition ${
                    active
                      ? 'bg-[var(--ds-accent)] border-[var(--ds-accent)] text-[var(--ds-accent-ink)]'
                      : 'bg-[var(--ds-surface)] border-[var(--ds-border)] text-[var(--ds-text-muted)] hover:text-[var(--ds-text)]'
                  }`}
                >
                  {t}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Wi-Fi LAN IP & Port Config */}
      {(activeMode === 'wifi_lan_tcp' || (activeMode === 'rawbt' && activeTransport === 'wifi')) && (
        <div className="rounded-[var(--ds-radius-card)] border border-[var(--ds-border)] bg-[var(--ds-surface-elevated)] p-3 space-y-2">
          <div className="text-[11px] font-semibold text-[var(--ds-text)]">
            Thermal Printer LAN IP &amp; Port
          </div>
          <div className="grid grid-cols-3 gap-2">
            <input
              type="text"
              value={wifiCfg.host}
              onChange={(e) => setWifiCfg((prev) => ({...prev, host: e.target.value}))}
              placeholder="192.168.1.50"
              className="col-span-2 h-9 px-2.5 rounded-[var(--ds-radius-control)] bg-[var(--ds-surface)] border border-[var(--ds-border)] text-xs font-mono text-[var(--ds-text)] outline-none"
            />
            <input
              type="number"
              min={1}
              max={65535}
              value={wifiCfg.port}
              onChange={(e) => setWifiCfg((prev) => ({...prev, port: Number(e.target.value) || 9100}))}
              placeholder="9100"
              className="h-9 px-2.5 rounded-[var(--ds-radius-control)] bg-[var(--ds-surface)] border border-[var(--ds-border)] text-xs font-mono text-[var(--ds-text)] outline-none"
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleSaveWifi}
              className="h-8 px-3 rounded-[var(--ds-radius-control)] border border-[var(--ds-border)] bg-[var(--ds-surface)] text-[11px] font-semibold text-[var(--ds-text)] hover:border-[var(--ds-accent)] cursor-pointer"
            >
              Save IP &amp; Port
            </button>
            {wifiSavedMsg && (
              <span className="text-[11px] font-medium text-[var(--ds-success)]">
                {wifiSavedMsg}
              </span>
            )}
          </div>
        </div>
      )}

      {/* 3-Card RawBT Setup Checklist */}
      <div className="space-y-1.5">
        <div className="text-[11px] font-semibold text-[var(--ds-text-muted)]">
          RawBT Setup Checklist
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <div className="rounded-[var(--ds-radius-card)] border border-[var(--ds-border)] bg-[var(--ds-surface-elevated)] p-2.5 space-y-1">
            <div className="flex items-center gap-1.5 font-semibold text-[11px]">
              <Bluetooth className="w-3.5 h-3.5 shrink-0 text-[var(--ds-accent-text)]" />
              <span>Bluetooth</span>
            </div>
            <p className="text-[11px] leading-snug text-[var(--ds-text-muted)]">
              Pair in Android → select in RawBT → Test Print
            </p>
          </div>
          <div className="rounded-[var(--ds-radius-card)] border border-[var(--ds-border)] bg-[var(--ds-surface-elevated)] p-2.5 space-y-1">
            <div className="flex items-center gap-1.5 font-semibold text-[11px]">
              <Usb className="w-3.5 h-3.5 shrink-0 text-[var(--ds-accent-text)]" />
              <span>USB OTG</span>
            </div>
            <p className="text-[11px] leading-snug text-[var(--ds-text-muted)]">
              Cable → allow permission → select in RawBT → Test Print
            </p>
          </div>
          <div className="rounded-[var(--ds-radius-card)] border border-[var(--ds-border)] bg-[var(--ds-surface-elevated)] p-2.5 space-y-1">
            <div className="flex items-center gap-1.5 font-semibold text-[11px]">
              <Wifi className="w-3.5 h-3.5 shrink-0 text-[var(--ds-accent-text)]" />
              <span>Wi-Fi Thermal</span>
            </div>
            <p className="text-[11px] leading-snug text-[var(--ds-text-muted)]">
              Same network → static IP → RawBT network printer OR server TCP port 9100
            </p>
          </div>
        </div>
      </div>

      {/* Single Primary Test Print Button */}
      <button
        type="button"
        data-testid="printer-test-print-btn"
        disabled={testing}
        onClick={() => void handleTestPrint()}
        className="w-full h-11 rounded-[var(--ds-radius-control)] bg-[var(--ds-accent)] text-[var(--ds-accent-ink)] font-semibold text-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 transition hover:opacity-95"
      >
        <Printer className="w-4 h-4 shrink-0" />
        <span>{testing ? 'Sending test slip...' : `Test Print (${activeWidth})`}</span>
      </button>

      {lastResult && (
        <div
          role="status"
          className={`rounded-[var(--ds-radius-control)] border px-3 py-2 text-[11px] flex items-start gap-2 ${
            lastResult.ok
              ? 'border-[var(--ds-success)]/40 bg-[var(--ds-success-bg)] text-[var(--ds-success)]'
              : 'border-[var(--ds-danger)]/40 bg-[var(--ds-danger-bg)] text-[var(--ds-danger)]'
          }`}
        >
          {lastResult.ok && <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />}
          <span>{lastResult.text}</span>
        </div>
      )}
    </div>
  );
};
