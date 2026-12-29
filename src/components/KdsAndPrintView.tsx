import React, {useEffect, useMemo, useState} from 'react';
import {AlertTriangle, Bell, Bluetooth, Clock, Printer, RefreshCw, Usb, Wifi} from 'lucide-react';
import {useAdminData} from '../context/AdminDataContext';
import {auth} from '../firebase';
import {downloadPrintBridgeScript} from '../lib/apiClient';
import {formatKarachiTime, toSafeDate} from '../lib/format';
import {
  checkLocalPrintBridge,
  connectSerialPrinter,
  disconnectBluetoothPrinter,
  disconnectSerialPrinter,
  getBluetoothPrinterStatus,
  getSerialPrinterStatus,
  pairBluetoothPrinter,
  sendToLocalPrintBridge,
  triggerSystemPrintWindow,
  type PaperWidthOption,
  type PrinterConnectionMode,
} from '../lib/printer';
import {
  dispatchRawBtTestPrint,
  dispatchRawBtTextPrint,
  getExtendedPaperWidthSetting,
  getPrinterConnectionMode,
  getWifiPrinterConfig,
  setExtendedPaperWidthSetting,
  setPrinterConnectionMode,
  setWifiPrinterConfig,
} from '../lib/rawbtPrint';
import type { PrintJob} from '../types';

export const KdsAndPrintView: React.FC = () => {
  const {
    orders,
    printJobs,
    settings,
    safeUpdateDoc,
    enableSystemNotifications,
    pushToast,
  } = useAdminData();
  const [now, setNow] = useState(() => Date.now());
  const [bridgeStatus, setBridgeStatus] = useState<{checked: boolean; online: boolean; printer?: string; error?: string}>({
    checked: false,
    online: false,
  });

  const initialPaper = useMemo(() => getExtendedPaperWidthSetting(), []);
  const [paperWidth, setPaperWidth] = useState<PaperWidthOption>(initialPaper.paperWidth);
  const [customCols, setCustomCols] = useState<number>(initialPaper.customCols);
  const [connectionMode, setConnectionMode] = useState<PrinterConnectionMode>(() => getPrinterConnectionMode());
  const initialWifi = useMemo(() => getWifiPrinterConfig(), []);
  const [wifiHost, setWifiHost] = useState<string>(initialWifi.host);
  const [wifiPort, setWifiPort] = useState<number>(initialWifi.port);
  const [bleStatus, setBleStatus] = useState(() => getBluetoothPrinterStatus());
  const [serialStatus, setSerialStatus] = useState(() => getSerialPrinterStatus());
  const [testingPrint, setTestingPrint] = useState(false);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const handlePaperWidthChange = (nextWidth: PaperWidthOption) => {
    setPaperWidth(nextWidth);
    setExtendedPaperWidthSetting(nextWidth, customCols);
  };

  const handleCustomColsChange = (nextCols: number) => {
    const clamped = Math.min(64, Math.max(24, Math.round(nextCols || 32)));
    setCustomCols(clamped);
    setExtendedPaperWidthSetting(paperWidth, clamped);
  };

  const handleConnectionModeChange = (nextMode: PrinterConnectionMode) => {
    setConnectionMode(nextMode);
    setPrinterConnectionMode(nextMode);
  };

  const handleSaveWifiConfig = (nextHost: string, nextPort: number) => {
    setWifiHost(nextHost);
    setWifiPort(nextPort);
    setWifiPrinterConfig({host: nextHost, port: nextPort});
  };

  const handlePairBle = async () => {
    const res = await pairBluetoothPrinter();
    setBleStatus(getBluetoothPrinterStatus());
    if (res.ok) {
      pushToast('success', `Paired BLE printer: ${res.deviceName}`);
    } else {
      pushToast('error', res.error || 'BLE pairing failed');
    }
  };

  const handleDisconnectBle = () => {
    disconnectBluetoothPrinter();
    setBleStatus(getBluetoothPrinterStatus());
    pushToast('info', 'Bluetooth BLE printer disconnected.');
  };

  const handleConnectSerial = async () => {
    const res = await connectSerialPrinter();
    setSerialStatus(getSerialPrinterStatus());
    if (res.ok) {
      pushToast('success', `Connected USB Serial printer: ${res.name}`);
    } else {
      pushToast('error', res.error || 'USB Serial connection failed');
    }
  };

  const handleDisconnectSerial = async () => {
    await disconnectSerialPrinter();
    setSerialStatus(getSerialPrinterStatus());
    pushToast('info', 'USB Serial printer disconnected.');
  };

  const handleTestPrint = async () => {
    setTestingPrint(true);
    try {
      const idToken = await auth.currentUser?.getIdToken().catch(() => undefined);
      const res = await dispatchRawBtTestPrint({
        paperWidth,
        customCols: paperWidth === 'custom' ? customCols : undefined,
        settings,
        appLabel: 'Admin KDS / Print Console',
        connectionMode,
        wifiConfig: {host: wifiHost, port: wifiPort},
        idToken,
      });
      if (res.ok) {
        pushToast('success', res.message);
      } else {
        pushToast('error', res.message);
      }
    } finally {
      setTestingPrint(false);
    }
  };

  const kitchenOrders = useMemo(
    () =>
      orders.filter((o) =>
        ['new', 'pending', 'accepted', 'preparing', 'ready'].includes(o.status),
      ),
    [orders],
  );

  const printOversight = useMemo(() => {
    const failedCount = printJobs.filter((j) => j.status === 'failed').length;
    const unprintedActive = kitchenOrders.filter(
      (o) => !o.kitchenPrintCount && o.lastPrintStatus !== 'printed' && o.lastPrintStatus !== 'sent_to_rawbt',
    );
    return {
      totalJobs: printJobs.length,
      failedCount,
      unprintedActive,
    };
  }, [printJobs, kitchenOrders]);

  const checkBridge = async () => {
    const res = await checkLocalPrintBridge(settings.localBridgeUrl);
    setBridgeStatus({checked: true, ...res});
  };

  const requestBrowserNotifications = async () => {
    await enableSystemNotifications();
  };

  const retryPrintJob = async (job: PrintJob) => {
    // Print aik dafa hukum: printed/sent job dobara nahi chalega, warna
    // customer bill claim guard bypass karke duplicate nikal sakta hai.
    // Retry sirf failed ya queued (kagaz na nikla) job ke liye hai.
    if (job.status !== 'failed' && job.status !== 'queued') {
      pushToast('info', `${job.orderNumber} already printed. Retry is only for failed print jobs.`);
      return;
    }
    const idToken = await auth.currentUser?.getIdToken().catch(() => undefined);
    if (connectionMode !== 'browser') {
      const dispatchRes = await dispatchRawBtTextPrint({
        plainText: job.payloadText,
        paperWidth: job.paperWidth || paperWidth,
        customCols: job.customCols ?? (paperWidth === 'custom' ? customCols : undefined),
        title: job.orderNumber,
        jobId: job.id,
        settings,
        connectionMode,
        wifiConfig: {host: wifiHost, port: wifiPort},
        idToken,
      });
      await safeUpdateDoc('printJobs', job.id, {
        status: dispatchRes.honestStatus,
        channel: dispatchRes.channel,
        attempts: job.attempts + 1,
        ...(dispatchRes.lastError ? {lastError: dispatchRes.lastError} : {}),
      });
      if (dispatchRes.ok) {
        pushToast('success', dispatchRes.message);
      } else {
        pushToast('error', dispatchRes.message);
      }
      return;
    }

    if (settings.localBridgeUrl) {
      const res = await sendToLocalPrintBridge(settings.localBridgeUrl, job.id, job.payloadText);
      if (res.ok) {
        await safeUpdateDoc('printJobs', job.id, {status: 'printed', attempts: job.attempts + 1});
        pushToast('success', `Printed ${job.orderNumber}.`);
        return;
      }
      await safeUpdateDoc('printJobs', job.id, {
        status: 'failed',
        attempts: job.attempts + 1,
        lastError: res.error || 'Bridge offline',
      });
    }
    triggerSystemPrintWindow(job.payloadText, job.paperWidth, job.orderNumber, undefined, job.customCols);
  };

  const targetMinutes = settings.prepTargetMinutes || 20;

  return (
    <div className="space-y-4">
      {/* Compact KDS Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <h2 className="text-sm font-bold text-[#172033] dark:text-white flex items-center gap-2">
            <Clock className="w-4 h-4 text-[#2563EB]" />
            <span>Kitchen Queue ({kitchenOrders.length}) · {targetMinutes}-Min Target Timer</span>
          </h2>
          <p className="text-xs text-[#667085] dark:text-slate-400">
            Timers track live from server timestamp and survive refreshes. Keep this tab active and unmuted for audible alarms.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={requestBrowserNotifications}
            className="h-8 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-800 border border-[#E5E7EB] dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold text-[#172033] dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer transition"
          >
            <Bell className="w-3.5 h-3.5 text-[#2563EB]" />
            <span>Desktop Alerts</span>
          </button>
          <button
            type="button"
            onClick={checkBridge}
            className={`h-8 px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition ${
              bridgeStatus.checked
                ? bridgeStatus.online
                  ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-500/40 text-[#16A34A] dark:text-emerald-300'
                  : 'bg-red-50 dark:bg-rose-500/15 border-red-200 dark:border-rose-500/40 text-[#DC2626] dark:text-rose-300'
                : 'bg-[#F8FAFC] dark:bg-slate-800 border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-slate-200 hover:bg-slate-100'
            }`}
          >
            <Printer className="w-3.5 h-3.5" />
            <span>
              {bridgeStatus.checked
                ? bridgeStatus.online
                  ? `Bridge Online (${bridgeStatus.printer})`
                  : 'Bridge Offline'
                : 'Check Print Bridge'}
            </span>
          </button>
        </div>
      </div>

      {/* Kitchen Tickets Grid */}
      {kitchenOrders.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs py-14 text-center text-sm text-[#667085] dark:text-slate-400">
          Kitchen queue is clear. New orders from POS, Waiter App, WhatsApp, and Customer Web appear here automatically.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {kitchenOrders.map((order) => {
            const startedDate = toSafeDate(order.preparationStartedAt);
            const startedMs = startedDate ? startedDate.getTime() : null;
            const elapsedSec = startedMs ? Math.max(0, Math.floor((now - startedMs) / 1000)) : 0;
            const targetSec = (order.preparationTargetMinutes || targetMinutes) * 60;
            const remainingSec = targetSec - elapsedSec;
            const isOverdue = order.status === 'preparing' && startedMs !== null && remainingSec <= 0;

            const fmtSec = (s: number) => {
              const abs = Math.abs(s);
              const mm = String(Math.floor(abs / 60)).padStart(2, '0');
              const ss = String(abs % 60).padStart(2, '0');
              return `${mm}:${ss}`;
            };

            return (
              <div
                key={order.id}
                className={`rounded-xl p-4 flex flex-col justify-between gap-3.5 border shadow-xs transition ${
                  isOverdue
                    ? 'bg-red-50/60 dark:bg-rose-950/40 border-[#DC2626] dark:border-rose-500/70'
                    : order.status === 'ready'
                      ? 'bg-emerald-50/50 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-500/50'
                      : 'bg-white dark:bg-slate-900 border-[#E5E7EB] dark:border-slate-800'
                }`}
              >
                <div className="space-y-3">
                  {/* Ticket Header */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-base font-bold font-mono text-[#172033] dark:text-white">
                          {order.orderNumber}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-[#F5F7FA] dark:bg-slate-800 border border-[#E5E7EB] dark:border-slate-700 text-[10px] font-semibold uppercase text-[#344054] dark:text-slate-300">
                          {String(order.orderType || 'dine_in').replace(/_/g, ' ')}
                        </span>
                      </div>
                      <div className="text-xs text-[#667085] dark:text-slate-400 mt-0.5 truncate">
                        {order.tableLabel ? `${order.tableLabel} · ` : ''}
                        {order.channel} · {formatKarachiTime(order.createdAt)}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      {order.status === 'preparing' && startedMs ? (
                        <div
                          className={`font-mono text-sm font-bold tabular-nums px-2 py-0.5 rounded-md ${
                            isOverdue
                              ? 'bg-[#DC2626] text-white'
                              : 'bg-blue-50 dark:bg-blue-500/15 text-[#2563EB] dark:text-blue-300'
                          }`}
                        >
                          {isOverdue ? `+${fmtSec(remainingSec)}` : `${fmtSec(remainingSec)} left`}
                        </div>
                      ) : (
                        <span
                          className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                            order.status === 'ready'
                              ? 'bg-emerald-100 dark:bg-emerald-500/20 text-[#16A34A] dark:text-emerald-300'
                              : 'bg-amber-100 dark:bg-amber-500/20 text-[#D97706] dark:text-amber-300'
                          }`}
                        >
                          {order.status}
                        </span>
                      )}
                      <div className="text-[11px] text-[#667085] dark:text-slate-400 font-mono tabular-nums mt-0.5">
                        Elapsed {fmtSec(elapsedSec)}
                      </div>
                    </div>
                  </div>

                  {isOverdue && (
                    <div className="rounded-lg bg-red-100/90 dark:bg-rose-500/20 border border-red-200 dark:border-rose-400/40 px-2.5 py-1.5 text-xs font-semibold text-[#DC2626] dark:text-rose-200 flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>Overdue — exceeded {targetMinutes}-min prep target</span>
                    </div>
                  )}

                  {/* Line Items */}
                  <div className="space-y-1.5 border-t border-[#E5E7EB] dark:border-slate-800 pt-2.5">
                    {order.items.map((li) => (
                      <div key={li.lineId} className="text-xs text-[#172033] dark:text-slate-100 leading-snug">
                        <span className="font-bold font-mono text-[#2563EB] dark:text-blue-400 mr-1.5">
                          {li.quantity}×
                        </span>
                        <span className="font-medium">{li.name}</span>
                        {li.modifiers?.length ? (
                          <div className="text-[11px] text-[#2563EB] dark:text-blue-300 ps-5">
                            + {li.modifiers.map((m) => m.name).join(', ')}
                          </div>
                        ) : null}
                        {li.note && (
                          <div className="text-[11px] text-[#D97706] dark:text-amber-300 ps-5 font-medium">
                            Note: {li.note}
                          </div>
                        )}
                      </div>
                    ))}
                    {order.notes && (
                      <div className="text-[11px] text-[#D97706] dark:text-amber-300 pt-1 font-medium">
                        Order note: {order.notes}
                      </div>
                    )}
                  </div>
                </div>

                {/* Read-only Oversight Footer — Single-owner rule: actions live in Counter (or Kitchen mode) */}
                <div className="pt-2.5 border-t border-[var(--ds-border)] flex items-center justify-between gap-2 text-xs">
                  <span className="text-[var(--ds-text-muted)]">
                    {order.riderName
                      ? `Rider: ${order.riderName}`
                      : order.status === 'ready' && order.orderType === 'delivery'
                        ? 'Awaiting rider in Counter'
                        : 'Managed in Counter'}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Thermal Printer Configuration (Paper Width + Connection Mode) */}
      <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-[#172033] dark:text-white flex items-center gap-2">
              <Printer className="w-4 h-4 text-[#2563EB]" />
              <span>Thermal Printer Setup (ESC/POS)</span>
            </h3>
            <p className="text-[11px] text-[#667085] dark:text-slate-400">
              Configure paper width (56mm / 58mm / 80mm / Custom) and connection mode (RawBT, Bluetooth BLE, USB Serial, Wi-Fi LAN TCP).
            </p>
          </div>
          <button
            type="button"
            disabled={testingPrint}
            onClick={() => void handleTestPrint()}
            className="h-8 px-3 rounded-lg bg-[#2563EB] hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>{testingPrint ? 'Printing...' : 'Test Thermal Print'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          {/* Paper Width Selector */}
          <div className="rounded-lg bg-[#F8FAFC] dark:bg-slate-950/60 border border-[#E5E7EB] dark:border-slate-800 p-3 space-y-2">
            <div className="text-[11px] font-bold uppercase text-[#667085] dark:text-slate-400">
              Paper Width
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  {id: '56mm', label: '56mm (30 cols)'},
                  {id: '58mm', label: '58mm (32 cols)'},
                  {id: '80mm', label: '80mm (46 cols)'},
                  {id: 'custom', label: 'Custom'},
                ] as Array<{id: PaperWidthOption; label: string}>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handlePaperWidthChange(opt.id)}
                  className={`h-8 px-2.5 rounded-lg border text-xs font-semibold cursor-pointer transition ${
                    paperWidth === opt.id
                      ? 'bg-[#2563EB] border-[#2563EB] text-white'
                      : 'bg-white dark:bg-slate-900 border-[#E5E7EB] dark:border-slate-700 text-[#344054] dark:text-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {paperWidth === 'custom' && (
              <div className="flex items-center gap-2 pt-1">
                <label className="text-[11px] font-semibold text-[#344054] dark:text-slate-300">
                  Columns (24–64):
                </label>
                <input
                  type="number"
                  min={24}
                  max={64}
                  value={customCols}
                  onChange={(e) => handleCustomColsChange(Number(e.target.value))}
                  className="w-20 h-7 px-2 rounded-md bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-700 text-xs font-mono text-[#172033] dark:text-white"
                />
              </div>
            )}
          </div>

          {/* Connection Mode Selector */}
          <div className="rounded-lg bg-[#F8FAFC] dark:bg-slate-950/60 border border-[#E5E7EB] dark:border-slate-800 p-3 space-y-2">
            <div className="text-[11px] font-bold uppercase text-[#667085] dark:text-slate-400">
              Connection Mode
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  {id: 'rawbt', label: 'RawBT'},
                  {id: 'bluetooth_ble', label: 'Bluetooth BLE'},
                  {id: 'usb_serial', label: 'USB Serial'},
                  {id: 'wifi_lan_tcp', label: 'Wi-Fi LAN TCP'},
                ] as Array<{id: PrinterConnectionMode; label: string}>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleConnectionModeChange(opt.id)}
                  className={`h-8 px-2.5 rounded-lg border text-xs font-semibold cursor-pointer transition ${
                    connectionMode === opt.id
                      ? 'bg-[#2563EB] border-[#2563EB] text-white'
                      : 'bg-white dark:bg-slate-900 border-[#E5E7EB] dark:border-slate-700 text-[#344054] dark:text-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {connectionMode === 'bluetooth_ble' && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void handlePairBle()}
                  className="h-7 px-2.5 rounded-md bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/40 text-[#2563EB] dark:text-blue-300 font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Bluetooth className="w-3.5 h-3.5" />
                  <span>{bleStatus.connected ? `Paired: ${bleStatus.name}` : 'Pair BLE Printer'}</span>
                </button>
                {bleStatus.connected && (
                  <button
                    type="button"
                    onClick={handleDisconnectBle}
                    className="h-7 px-2 rounded-md border border-[#E5E7EB] dark:border-slate-700 text-[#667085] dark:text-slate-300 cursor-pointer"
                  >
                    Disconnect
                  </button>
                )}
              </div>
            )}

            {connectionMode === 'usb_serial' && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void handleConnectSerial()}
                  className="h-7 px-2.5 rounded-md bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/40 text-[#2563EB] dark:text-blue-300 font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Usb className="w-3.5 h-3.5" />
                  <span>{serialStatus.connected ? `Connected: ${serialStatus.name}` : 'Connect USB Printer'}</span>
                </button>
                {serialStatus.connected && (
                  <button
                    type="button"
                    onClick={() => void handleDisconnectSerial()}
                    className="h-7 px-2 rounded-md border border-[#E5E7EB] dark:border-slate-700 text-[#667085] dark:text-slate-300 cursor-pointer"
                  >
                    Disconnect
                  </button>
                )}
              </div>
            )}

            {connectionMode === 'wifi_lan_tcp' && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Wifi className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
                <input
                  type="text"
                  value={wifiHost}
                  onChange={(e) => handleSaveWifiConfig(e.target.value, wifiPort)}
                  placeholder="192.168.1.100"
                  className="w-36 h-7 px-2 rounded-md bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-700 text-xs font-mono text-[#172033] dark:text-white"
                />
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={wifiPort}
                  onChange={(e) => handleSaveWifiConfig(wifiHost, Number(e.target.value) || 9100)}
                  className="w-20 h-7 px-2 rounded-md bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-700 text-xs font-mono text-[#172033] dark:text-white"
                />
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Print Queue, Counter/Waiter Oversight & Retry Table */}
      <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-[#172033] dark:text-white">
              Thermal Print Oversight, RawBT Events &amp; Retry Queue
            </h3>
            <p className="text-[11px] text-[#667085] dark:text-slate-400">
              Tracks Counter, Waiter, and Admin thermal print events, duplicate guards, and unprinted active orders.
            </p>
          </div>
          <button
            type="button"
            onClick={downloadPrintBridgeScript}
            className="text-xs font-semibold text-[#2563EB] hover:underline cursor-pointer"
          >
            Download Windows/PC Local Print Bridge (.mjs)
          </button>
        </div>

        {/* 3-Card Print Oversight Summary */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          <div className="rounded-lg bg-[#F8FAFC] dark:bg-slate-950/60 border border-[#E5E7EB] dark:border-slate-800 p-2.5">
            <div className="text-[10px] font-bold uppercase text-[#667085] dark:text-slate-400">Logged Print Jobs</div>
            <div className="text-base font-mono font-bold text-[#172033] dark:text-white tabular-nums mt-0.5">
              {printOversight.totalJobs}
            </div>
          </div>
          <div
            className={`rounded-lg border p-2.5 ${
              printOversight.failedCount > 0
                ? 'bg-red-50 dark:bg-rose-500/15 border-red-200 dark:border-rose-500/40'
                : 'bg-[#F8FAFC] dark:bg-slate-950/60 border-[#E5E7EB] dark:border-slate-800'
            }`}
          >
            <div className="text-[10px] font-bold uppercase text-[#667085] dark:text-slate-400">Failed Prints</div>
            <div
              className={`text-base font-mono font-bold tabular-nums mt-0.5 ${
                printOversight.failedCount > 0 ? 'text-[#DC2626] dark:text-rose-300' : 'text-[#16A34A] dark:text-emerald-300'
              }`}
            >
              {printOversight.failedCount}
            </div>
          </div>
          <div
            className={`rounded-lg border p-2.5 ${
              printOversight.unprintedActive.length > 0
                ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-200 dark:border-amber-500/40'
                : 'bg-[#F8FAFC] dark:bg-slate-950/60 border-[#E5E7EB] dark:border-slate-800'
            }`}
          >
            <div className="text-[10px] font-bold uppercase text-[#667085] dark:text-slate-400">Active Unprinted Orders</div>
            <div
              className={`text-base font-mono font-bold tabular-nums mt-0.5 ${
                printOversight.unprintedActive.length > 0 ? 'text-[#D97706] dark:text-amber-300' : 'text-[#16A34A] dark:text-emerald-300'
              }`}
            >
              {printOversight.unprintedActive.length}
            </div>
          </div>
        </div>

        {printOversight.unprintedActive.length > 0 && (
          <div className="rounded-lg bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/35 px-3 py-2 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>Unprinted Kitchen Orders:</strong>{' '}
              {printOversight.unprintedActive.slice(0, 6).map((o) => o.orderNumber).join(', ')}
            </span>
          </div>
        )}

        {printJobs.length === 0 ? (
          <p className="text-xs text-[#667085] dark:text-slate-400">No print jobs queued yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-[11px] font-semibold uppercase tracking-wider text-[#667085] dark:text-slate-400 border-b border-[#E5E7EB] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-800/60">
                  <th className="py-2 px-3">Order</th>
                  <th className="py-2 px-3">Type</th>
                  <th className="py-2 px-3">Source / Rev</th>
                  <th className="py-2 px-3">Width</th>
                  <th className="py-2 px-3">Status</th>
                  <th className="py-2 px-3">Time</th>
                  <th className="py-2 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB] dark:divide-slate-800">
                {printJobs.slice(0, 20).map((job) => (
                  <tr key={job.id} className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40">
                    <td className="py-2 px-3 font-mono font-semibold text-[#172033] dark:text-white">
                      {job.orderNumber}
                    </td>
                    <td className="py-2 px-3 text-[#344054] dark:text-slate-300">
                      {job.jobType}{' '}
                      {job.isReprint ? (
                        <span className="px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-500/20 text-[#2563EB] dark:text-blue-200 text-[10px] font-bold">
                          REPRINT
                        </span>
                      ) : job.isDuplicate ? (
                        '(DUPLICATE)'
                      ) : null}
                    </td>
                    <td className="py-2 px-3 text-[#667085] dark:text-slate-300 capitalize">
                      {job.requestedByRole || 'admin'}
                      {typeof job.orderRevision === 'number' ? ` · rev ${job.orderRevision}` : ''}
                    </td>
                    <td className="py-2 px-3 text-[#667085] dark:text-slate-300">{job.paperWidth}</td>
                    <td className="py-2 px-3">
                      <span
                        className={
                          job.status === 'printed' || job.status === 'sent_to_rawbt'
                            ? 'text-[#16A34A] font-semibold'
                            : job.status === 'failed'
                              ? 'text-[#DC2626] font-semibold'
                              : 'text-[#D97706] font-semibold'
                        }
                      >
                        {job.status}
                      </span>
                      {job.lastError ? (
                        <span className="text-[#667085] dark:text-slate-400"> · {job.lastError}</span>
                      ) : null}
                    </td>
                    <td className="py-2 px-3 text-[#667085] dark:text-slate-400">
                      {formatKarachiTime(job.createdAt)}
                    </td>
                    <td className="py-2 px-3 text-right">
                      {job.status === 'failed' || job.status === 'queued' ? (
                        <button
                          type="button"
                          onClick={() => retryPrintJob(job)}
                          className="h-7 px-2.5 rounded-lg bg-[#F8FAFC] dark:bg-slate-800 border border-[#E5E7EB] dark:border-slate-700 hover:bg-slate-100 text-[#2563EB] dark:text-blue-300 font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>Retry</span>
                        </button>
                      ) : (
                        <span className="text-[var(--ds-text-muted)]">Printed</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
