import React, {useEffect, useMemo, useState} from 'react';
import {AlertTriangle, Bell, CheckCircle2, Clock, Printer, RefreshCw, Truck} from 'lucide-react';
import {useAdminData} from '../context/AdminDataContext';
import {downloadPrintBridgeScript} from '../lib/apiClient';
import {formatKarachiTime, toSafeDate} from '../lib/format';
import {checkLocalPrintBridge, formatReceiptText, sendToLocalPrintBridge, triggerSystemPrintWindow} from '../lib/printer';
import type {OrderRecord, PrintJob} from '../types';

export const KdsAndPrintView: React.FC = () => {
  const {
    user,
    orders,
    riders,
    printJobs,
    settings,
    safeSetDoc,
    safeUpdateDoc,
    dismissKitchenAlarm,
    assignRiderToOrder,
    printOrderReceipts,
    enableSystemNotifications,
    pushToast,
  } = useAdminData();
  const [now, setNow] = useState(() => Date.now());
  const [riderPickByOrder, setRiderPickByOrder] = useState<Record<string, string>>({});
  const [bridgeStatus, setBridgeStatus] = useState<{checked: boolean; online: boolean; printer?: string; error?: string}>({
    checked: false,
    online: false,
  });

  const approvedRiders = useMemo(() => riders.filter((r) => r.status === 'approved'), [riders]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const kitchenOrders = useMemo(
    () =>
      orders.filter((o) =>
        ['pending', 'accepted', 'preparing', 'ready'].includes(o.status),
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

  const handleStartPreparing = async (order: OrderRecord) => {
    const nowIso = new Date().toISOString();
    await safeUpdateDoc('orders', order.id, {
      status: 'preparing',
      preparationStartedAt: order.preparationStartedAt || nowIso,
      preparationTargetMinutes: settings.prepTargetMinutes || 20,
      updatedAt: nowIso,
    });
    await safeSetDoc(`orders/${order.id}/events`, `evt_${Date.now()}`, {
      action: 'kds_start_preparing',
      fromStatus: order.status,
      toStatus: 'preparing',
      actorEmail: user?.email || 'kitchen',
      createdAt: nowIso,
    });
  };

  const handleMarkReady = async (order: OrderRecord) => {
    const nowIso = new Date().toISOString();
    await safeUpdateDoc('orders', order.id, {
      status: 'ready',
      readyAt: nowIso,
      updatedAt: nowIso,
    });
    dismissKitchenAlarm(order.id);
    await safeSetDoc(`orders/${order.id}/events`, `evt_${Date.now()}`, {
      action: 'kds_ready',
      fromStatus: order.status,
      toStatus: 'ready',
      actorEmail: user?.email || 'kitchen',
      createdAt: nowIso,
    });
    pushToast('success', `${order.orderNumber} marked Ready!`);
  };

  const handleReprintKitchenTicket = async (order: OrderRecord) => {
    const text = formatReceiptText(order, settings, 'kitchen_ticket', true);
    const jobId = `pj_${order.id}_kot_${Date.now()}`;
    const job: PrintJob = {
      id: jobId,
      idempotencyKey: `${order.id}:kot:${Date.now()}`,
      orderId: order.id,
      orderNumber: order.orderNumber,
      jobType: 'kitchen_ticket',
      paperWidth: settings.printerPaperWidth || '80mm',
      printerTarget: 'POS80 Printer USB',
      status: 'queued',
      isDuplicate: true,
      payloadText: text,
      attempts: 0,
      createdAt: new Date().toISOString(),
    };
    await safeSetDoc('printJobs', jobId, job as unknown as Record<string, unknown>);
    triggerSystemPrintWindow(text, settings.printerPaperWidth || '80mm', `${order.orderNumber}-KOT`);
  };

  const retryPrintJob = async (job: PrintJob) => {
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
    triggerSystemPrintWindow(job.payloadText, job.paperWidth, job.orderNumber);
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
                          {order.orderType.replace('_', ' ')}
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

                {/* Action Footer */}
                <div className="space-y-2 pt-2.5 border-t border-[#E5E7EB] dark:border-slate-800">
                  <div className="flex flex-wrap gap-1.5">
                    {(order.status === 'pending' || order.status === 'accepted') && (
                      <>
                        <button
                          type="button"
                          onClick={() => void printOrderReceipts(order, 'both')}
                          className="flex-1 h-8 px-2.5 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer transition"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>Print &amp; Prepare</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleStartPreparing(order)}
                          className="h-8 px-2.5 rounded-lg bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/40 text-[#2563EB] dark:text-blue-300 font-semibold text-xs cursor-pointer transition"
                        >
                          Start Prep
                        </button>
                      </>
                    )}
                    {order.status === 'preparing' && (
                      <button
                        type="button"
                        onClick={() => handleMarkReady(order)}
                        className="flex-1 h-8 px-3 rounded-lg bg-[#16A34A] hover:bg-emerald-700 text-white font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer transition"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Mark Ready</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleReprintKitchenTicket(order)}
                      className="h-8 px-2.5 rounded-lg bg-[#F8FAFC] dark:bg-slate-800 border border-[#E5E7EB] dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold text-[#344054] dark:text-slate-200 cursor-pointer transition"
                    >
                      Print KOT
                    </button>
                  </div>

                  {/* Ready Delivery Order -> Instant Rider Assignment */}
                  {order.status === 'ready' && order.orderType === 'delivery' && (
                    <div className="rounded-lg bg-white dark:bg-slate-950/90 border border-emerald-200 dark:border-emerald-500/40 p-2.5 space-y-2">
                      <div className="text-[11px] font-bold text-[#16A34A] dark:text-emerald-300 flex items-center gap-1.5">
                        <Truck className="w-3.5 h-3.5" />
                        <span>Ready — Assign Delivery Rider</span>
                      </div>
                      <div className="flex gap-1.5">
                        <select
                          value={riderPickByOrder[order.id] || order.riderId || ''}
                          onChange={(e) =>
                            setRiderPickByOrder((prev) => ({...prev, [order.id]: e.target.value}))
                          }
                          className="flex-1 min-w-0 h-8 px-2 rounded-lg bg-[#F8FAFC] dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-700 text-xs text-[#172033] dark:text-white"
                        >
                          <option value="">Select Approved Rider...</option>
                          {approvedRiders.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.name} ({r.phone}) · {r.isOnline ? 'Online' : 'Offline'}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={async () => {
                            const pickedId = riderPickByOrder[order.id] || order.riderId || '';
                            const rider = approvedRiders.find((r) => r.id === pickedId);
                            if (!rider) {
                              pushToast('warning', 'Please select a rider first.');
                              return;
                            }
                            await assignRiderToOrder(order, rider);
                          }}
                          className="h-8 px-3 rounded-lg bg-[#16A34A] hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer shrink-0 transition"
                        >
                          Dispatch
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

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
                      <button
                        type="button"
                        onClick={() => retryPrintJob(job)}
                        className="h-7 px-2.5 rounded-lg bg-[#F8FAFC] dark:bg-slate-800 border border-[#E5E7EB] dark:border-slate-700 hover:bg-slate-100 text-[#2563EB] dark:text-blue-300 font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Retry</span>
                      </button>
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
