import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Bot,
  CheckCircle2,
  ChefHat,
  CreditCard,
  Monitor,
  OctagonAlert,
  Play,
  Printer,
  RefreshCw,
  Sliders,
  Smartphone,
  Truck,
  Users,
  Wallet,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {useAdminData} from '../context/AdminDataContext';
import {auth} from '../firebase';
import {apiUrl} from '../lib/apiClient';
import {formatKarachiTime, formatPkr, toSafeDate} from '../lib/format';
import {resolveCounterBoardStage} from '../lib/orderStateMachine';
import {isTableCurrentlyOccupied} from '../lib/counterOperations';
import {
  AUTO_ACCEPT_PRESET_SECONDS,
  DEFAULT_AUTOMATION_SETTINGS,
  computeAcceptanceCountdown,
  computePrepRemainingSeconds,
  deriveAutomationPipelineState,
  normalizeCanonicalOrderSource,
  resolveOperationalMode,
  sanitizeAutomationSettings,
  type AutomationSettingsConfig,
  type PrepScheduleStrategy,
} from '../lib/onlineAutomation';
import type {AdminTab, OrderRecord} from '../types';

type MonitorSection = 'online_ai' | 'counter' | 'waiter' | 'rider' | 'kitchen_print' | 'payments';

interface OperationsMonitoringViewProps {
  initialSection?: MonitorSection;
  onNavigate?: (tab: AdminTab) => void;
}

function isCounterManagedOrder(o: OrderRecord): boolean {
  return (
    o.channel === 'counter_app' ||
    o.channel === 'pos_walkin' ||
    o.channel === 'phone_call' ||
    Boolean(o.acceptedBy) ||
    Boolean(o.completedBy)
  );
}

function isDeviceFresh(lastSeenAt?: string, maxMinutes = 5): boolean {
  const dt = toSafeDate(lastSeenAt);
  if (!dt) return false;
  return Date.now() - dt.getTime() <= maxMinutes * 60_000;
}

function minutesAgoLabel(iso?: string): string {
  const dt = toSafeDate(iso);
  if (!dt) return 'Never';
  const diffMin = Math.max(0, Math.floor((Date.now() - dt.getTime()) / 60_000));
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const hrs = Math.floor(diffMin / 60);
  return `${hrs}h ${diffMin % 60}m ago`;
}

export const OperationsMonitoringView: React.FC<OperationsMonitoringViewProps> = ({
  initialSection = 'online_ai',
  onNavigate,
}) => {
  const {
    orders,
    menuItems,
    tables,
    waiters,
    riders,
    riderAssignments,
    riderDevices,
    authorizedEmails,
    deviceSyncStates,
    printJobs,
    notifications,
    businessCycle,
    settings,
    isOwner,
    pushToast,
  } = useAdminData();

  const [section, setSection] = useState<MonitorSection>(initialSection);
  const [scope, setScope] = useState<'today' | 'all'>('today');
  const [expandedWaiter, setExpandedWaiter] = useState<string | null>(null);

  // Backend Online Automation Control Center state
  const [automationLoading, setAutomationLoading] = useState(false);
  const [automationSaving, setAutomationSaving] = useState(false);
  const [automationActionBusyId, setAutomationActionBusyId] = useState<string | null>(null);
  const [selectedRiderAssignMap, setSelectedRiderAssignMap] = useState<Record<string, string>>({});
  const [automationData, setAutomationData] = useState<{
    migration0005Ready: boolean;
    settings: AutomationSettingsConfig;
    onlineOrders: Record<string, unknown>[];
    localOrders: Record<string, unknown>[];
    logs: Array<{
      id: string;
      orderId?: string | null;
      orderNumber?: string | null;
      eventType: string;
      severity: string;
      exceptionCode?: string | null;
      message: string;
      createdAt: string;
    }>;
    summary?: {
      newOnline: number;
      pendingPaymentVerify: number;
      preparingOnline: number;
      readyAwaitingRider: number;
      onTheWay: number;
      completedToday: number;
      exceptionsCount: number;
      failedPrints: number;
      localActiveCount: number;
      onlineRidersCount: number;
    };
  } | null>(null);
  const [settingsDraft, setSettingsDraft] = useState<AutomationSettingsConfig>(
    () => ({...DEFAULT_AUTOMATION_SETTINGS}),
  );
  const [settingsDirty, setSettingsDirty] = useState(false);

  const fetchAutomationState = useCallback(async () => {
    const currentUser = auth.currentUser;
    if (!currentUser) return;
    setAutomationLoading(true);
    try {
      const token = await currentUser.getIdToken();
      const resp = await fetch(apiUrl('/api/automation/state'), {
        headers: {Authorization: `Bearer ${token}`},
      });
      const json = await resp.json().catch(() => ({}));
      if (resp.ok && json.ok) {
        const sanitized = sanitizeAutomationSettings(json.settings);
        setAutomationData({
          migration0005Ready: Boolean(json.migration0005Ready),
          settings: sanitized,
          onlineOrders: Array.isArray(json.onlineOrders) ? json.onlineOrders : [],
          localOrders: Array.isArray(json.localOrders) ? json.localOrders : [],
          logs: Array.isArray(json.logs) ? json.logs : [],
          summary: json.summary,
        });
        if (!settingsDirty) {
          setSettingsDraft(sanitized);
        }
      }
    } catch {
      // keep existing snapshot gracefully
    } finally {
      setAutomationLoading(false);
    }
  }, [settingsDirty]);

  useEffect(() => {
    if (section !== 'online_ai') return;
    void fetchAutomationState();
    const timer = window.setInterval(() => {
      void fetchAutomationState();
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [section, fetchAutomationState]);

  const handleRunAutomationNow = async () => {
    const currentUser = auth.currentUser;
    if (!currentUser) return;
    setAutomationLoading(true);
    try {
      const token = await currentUser.getIdToken();
      const resp = await fetch(apiUrl('/api/automation/run-now'), {
        method: 'POST',
        headers: {Authorization: `Bearer ${token}`},
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.ok) throw new Error(data.error || 'Cycle run failed.');
      pushToast('success', 'Online automation cycle executed.');
      await fetchAutomationState();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to trigger automation cycle.');
    } finally {
      setAutomationLoading(false);
    }
  };

  const handleSaveAutomationSettings = async (overrideCfg?: AutomationSettingsConfig) => {
    if (!isOwner) {
      pushToast('error', 'Only Super Admin can change AI automation controls.');
      return;
    }
    const currentUser = auth.currentUser;
    if (!currentUser) return;
    setAutomationSaving(true);
    try {
      const payload = overrideCfg || settingsDraft;
      const token = await currentUser.getIdToken();
      const resp = await fetch(apiUrl('/api/automation/settings'), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || 'Failed to save AI automation settings.');
      }
      setSettingsDirty(false);
      setSettingsDraft(sanitizeAutomationSettings(data.settings));
      pushToast(
        payload.emergencyStopAutomation ? 'warning' : 'success',
        payload.emergencyStopAutomation
          ? 'EMERGENCY STOP activated — online automation paused!'
          : 'AI automation controls saved.',
      );
      await fetchAutomationState();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setAutomationSaving(false);
    }
  };

  const handleAdminOverrideOrder = async (
    orderId: string,
    action:
      | 'accept_manual'
      | 'toggle_hold'
      | 'mark_ready_early'
      | 'extend_prep'
      | 'mark_delayed'
      | 'retry_print'
      | 'retry_rider'
      | 'assign_rider'
      | 'approve_payment'
      | 'reject_payment'
      | 'resolve_exception'
      | 'cancel_order',
    extra: Record<string, unknown> = {},
  ) => {
    const currentUser = auth.currentUser;
    if (!currentUser) return;
    setAutomationActionBusyId(orderId);
    try {
      const token = await currentUser.getIdToken();
      const resp = await fetch(
        apiUrl(`/api/automation/orders/${encodeURIComponent(orderId)}/override`),
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({action, ...extra}),
        },
      );
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || 'Order intervention failed.');
      }
      pushToast('success', `Action "${action.replace(/_/g, ' ')}" applied.`);
      await fetchAutomationState();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Intervention failed.');
    } finally {
      setAutomationActionBusyId(null);
    }
  };

  const cycleStartMs = useMemo(() => {
    return toSafeDate(businessCycle.effectiveStartIso)?.getTime() ?? 0;
  }, [businessCycle.effectiveStartIso]);

  const scopedOrders = useMemo(() => {
    if (scope === 'all') return orders;
    return orders.filter((o) => {
      const ms = toSafeDate(o.createdAt)?.getTime() ?? 0;
      return ms >= cycleStartMs;
    });
  }, [orders, scope, cycleStartMs]);

  // Counter App Metrics
  const counterMetrics = useMemo(() => {
    const counterCreated = scopedOrders.filter(
      (o) => o.channel === 'counter_app' || o.channel === 'pos_walkin' || o.channel === 'phone_call',
    );
    const counterManaged = scopedOrders.filter(isCounterManagedOrder);
    const byStage = {new: 0, preparing: 0, ready: 0, delivery: 0, completed: 0};
    let bumped = 0;
    let totalPkr = 0;
    const perStaff = new Map<
      string,
      {actor: string; created: number; accepted: number; completed: number; revenuePkr: number}
    >();

    const touchStaff = (email: string) => {
      const key = email.toLowerCase();
      if (!perStaff.has(key)) {
        perStaff.set(key, {actor: email, created: 0, accepted: 0, completed: 0, revenuePkr: 0});
      }
      return perStaff.get(key)!;
    };

    for (const o of scopedOrders) {
      const stage = resolveCounterBoardStage(o);
      if (stage !== 'exception') byStage[stage] += 1;
      if (o.bumpedIncomplete) bumped += 1;
      if (isCounterManagedOrder(o) && o.status !== 'cancelled') {
        totalPkr += Number(o.totalPkr) || 0;
      }
      if (
        (o.channel === 'counter_app' || o.channel === 'pos_walkin' || o.channel === 'phone_call') &&
        o.createdBy
      ) {
        const s = touchStaff(o.createdBy);
        s.created += 1;
        if (o.status !== 'cancelled') s.revenuePkr += Number(o.totalPkr) || 0;
      }
      if (o.acceptedBy) {
        touchStaff(o.acceptedBy).accepted += 1;
      }
      if (o.completedBy) {
        touchStaff(o.completedBy).completed += 1;
      }
    }

    const counterDevices = deviceSyncStates.filter((d) => d.appRole === 'counter');
    const counterStaffEmails = authorizedEmails.filter((e) => e.role === 'counter');
    const unprintedActive = scopedOrders.filter(
      (o) =>
        !['completed', 'cancelled'].includes(o.status) &&
        (!o.kitchenPrintCount || o.kitchenPrintCount === 0) &&
        o.lastPrintStatus !== 'printed',
    );
    const failedPrints = printJobs.filter((j) => j.status === 'failed');

    return {
      counterCreated,
      counterManaged,
      byStage,
      bumped,
      totalPkr,
      perStaff: Array.from(perStaff.values()).sort((a, b) => b.created + b.accepted - (a.created + a.accepted)),
      counterDevices,
      counterStaffEmails,
      unprintedActive,
      failedPrints,
    };
  }, [scopedOrders, deviceSyncStates, authorizedEmails, printJobs]);

  // Waiter App Metrics
  const waiterMetrics = useMemo(() => {
    const waiterOrders = scopedOrders.filter((o) => o.channel === 'waiter_app');
    const activeWaiterOrders = waiterOrders.filter(
      (o) => !['completed', 'cancelled'].includes(o.status),
    );
    const completedWaiterOrders = waiterOrders.filter((o) => o.status === 'completed');
    const pendingSyncWaiterOrders = waiterOrders.filter((o) => o.pendingSync);
    const totalPkr = waiterOrders
      .filter((o) => o.status !== 'cancelled')
      .reduce((s, o) => s + (Number(o.totalPkr) || 0), 0);

    const occupiedTables = tables.filter((t) => isTableCurrentlyOccupied(t, orders));
    const waiterDevices = deviceSyncStates.filter((d) => d.appRole === 'waiter');

    const perWaiter = new Map<
      string,
      {
        key: string;
        name: string;
        email: string;
        totalOrders: number;
        activeOrders: number;
        completedOrders: number;
        revenuePkr: number;
        activeTables: string[];
        orders: OrderRecord[];
      }
    >();

    for (const w of waiters) {
      const k = (w.email || w.name || w.id).toLowerCase();
      perWaiter.set(k, {
        key: k,
        name: w.name,
        email: w.email || '',
        totalOrders: 0,
        activeOrders: 0,
        completedOrders: 0,
        revenuePkr: 0,
        activeTables: [],
        orders: [],
      });
    }

    for (const o of waiterOrders) {
      const rawKey = (o.createdBy || o.serverName || 'Unknown Waiter').toLowerCase();
      if (!perWaiter.has(rawKey)) {
        perWaiter.set(rawKey, {
          key: rawKey,
          name: o.serverName || o.createdBy || 'Waiter',
          email: o.createdBy || '',
          totalOrders: 0,
          activeOrders: 0,
          completedOrders: 0,
          revenuePkr: 0,
          activeTables: [],
          orders: [],
        });
      }
      const entry = perWaiter.get(rawKey)!;
      entry.totalOrders += 1;
      entry.orders.push(o);
      if (o.status === 'completed') entry.completedOrders += 1;
      else if (o.status !== 'cancelled') entry.activeOrders += 1;
      if (o.status !== 'cancelled') entry.revenuePkr += Number(o.totalPkr) || 0;
      if (o.tableLabel && !['completed', 'cancelled'].includes(o.status) && !entry.activeTables.includes(o.tableLabel)) {
        entry.activeTables.push(o.tableLabel);
      }
    }

    return {
      waiterOrders,
      activeWaiterOrders,
      completedWaiterOrders,
      pendingSyncWaiterOrders,
      totalPkr,
      occupiedTables,
      waiterDevices,
      perWaiter: Array.from(perWaiter.values()).sort((a, b) => b.totalOrders - a.totalOrders),
    };
  }, [scopedOrders, orders, tables, deviceSyncStates, waiters]);

  // Rider & Push Metrics
  const riderMetrics = useMemo(() => {
    const activeAssignments = riderAssignments.filter((a) =>
      ['assigned', 'accepted', 'arrived_restaurant', 'picked_up', 'arrived_customer'].includes(a.status),
    );
    const codPendingHandover = riderAssignments.filter(
      (a) =>
        a.cashHandoverStatus === 'with_rider' ||
        a.cashHandoverStatus === 'submitted_by_rider' ||
        a.cashHandoverStatus === 'disputed',
    );
    const codCollectedTotal = codPendingHandover.reduce(
      (s, a) => s + (Number(a.collectedCashPkr ?? a.totalPkr) || 0),
      0,
    );
    const codDiscrepancies = riderAssignments.filter(
      (a) => a.cashHandoverStatus === 'disputed' || (Number(a.cashShortagePkr) || 0) > 0,
    );
    const riderPushLogs = notifications.filter(
      (n) => n.type === 'rider_assignment' || n.channel === 'rider_push' || Boolean(n.riderId),
    );
    const pushFcmCount = riderPushLogs.filter((n) => n.deliveryMode === 'fcm_push').length;
    const pushFallbackCount = riderPushLogs.filter((n) => n.deliveryMode === 'realtime_fallback').length;
    const pushFailedCount = riderPushLogs.filter((n) => n.status === 'failed').length;

    const perRiderDueMap = new Map<
      string,
      {
        riderId: string;
        riderName: string;
        totalDuePkr: number;
        orders: {orderNumber: string; amountPkr: number; status: string}[];
      }
    >();
    for (const a of codPendingHandover) {
      const key = a.riderId || a.riderName || 'rider';
      const amt = Math.round(Number(a.collectedCashPkr ?? a.totalPkr) || 0);
      const cur = perRiderDueMap.get(key) || {
        riderId: key,
        riderName: a.riderName || 'Rider',
        totalDuePkr: 0,
        orders: [],
      };
      cur.totalDuePkr += amt;
      cur.orders.push({
        orderNumber: a.orderNumber || a.orderId,
        amountPkr: amt,
        status: a.cashHandoverStatus || 'with_rider',
      });
      perRiderDueMap.set(key, cur);
    }

    return {
      onlineRiders: riders.filter((r) => r.isOnline).length,
      activeAssignments,
      codPendingHandover,
      codCollectedTotal,
      codDiscrepancies,
      perRiderCashDue: Array.from(perRiderDueMap.values()).sort((a, b) => b.totalDuePkr - a.totalDuePkr),
      riderPushLogs,
      pushFcmCount,
      pushFallbackCount,
      pushFailedCount,
    };
  }, [riders, riderAssignments, notifications]);

  // Kitchen & Printing Metrics
  const kitchenMetrics = useMemo(() => {
    const targetMin = settings.prepTargetMinutes || 20;
    const preparing = scopedOrders.filter((o) => o.status === 'preparing' || o.status === 'accepted');
    const ready = scopedOrders.filter((o) => o.status === 'ready');
    const overdue = preparing.filter((o) => {
      const startMs = toSafeDate(o.preparationStartedAt || o.createdAt)?.getTime() ?? Date.now();
      return (Date.now() - startMs) / 60_000 >= targetMin;
    });
    const failedPrintJobs = printJobs.filter((j) => j.status === 'failed');
    const printedJobs = printJobs.filter((j) => j.status === 'printed' || j.status === 'sent_to_rawbt' || j.status === 'sent');
    return {preparing, ready, overdue, failedPrintJobs, printedJobs};
  }, [scopedOrders, printJobs, settings.prepTargetMinutes]);

  // Payments, Cash & Udhaar Separation Metrics
  const paymentMetrics = useMemo(() => {
    let cashPkr = 0;
    let onlineVerifiedPkr = 0;
    let onlinePendingPkr = 0;
    let codTotalPkr = 0;
    let codHandedOverPkr = 0;
    let codPendingPkr = 0;
    let udhaarDuePkr = 0;
    let completedUdhaarDueCount = 0;
    let needsReviewCount = 0;
    const pendingVerifyOrders: OrderRecord[] = [];
    const udhaarOrders: OrderRecord[] = [];

    for (const o of scopedOrders) {
      if (o.status === 'cancelled') continue;
      if (o.needsAdminReview) needsReviewCount += 1;

      const amt = Math.round(Number(o.totalPkr) || 0);
      const creditMoved = Math.max(0, Math.round(Number(o.creditTransferredPkr) || 0));
      const paidNow = Math.max(
        0,
        Math.round(typeof o.paidPkr === 'number' ? o.paidPkr : o.paymentStatus === 'paid' ? amt : 0),
      );
      const unpaidRem = Math.max(
        0,
        Math.round(
          typeof o.remainingBalancePkr === 'number' ? o.remainingBalancePkr : amt - paidNow - creditMoved,
        ),
      );
      const method = (o.paymentMethod || 'Cash').toLowerCase();
      const isUdhaarMethod = method.includes('khata') || method.includes('udhaar') || method.includes('credit');
      const isCod = o.orderType === 'delivery' && !isUdhaarMethod && (method.includes('cash') || method.includes('cod'));
      const isOnline =
        method.includes('easypaisa') ||
        method.includes('jazzcash') ||
        method.includes('bank') ||
        method.includes('card') ||
        method.includes('online');

      // Keep Udhaar / Khata credit strictly separated from collected cash!
      if (creditMoved > 0 || (isUdhaarMethod && o.paymentStatus !== 'paid')) {
        const dueOnOrder = creditMoved > 0 ? creditMoved : Math.max(unpaidRem, amt - paidNow);
        udhaarDuePkr += dueOnOrder;
        udhaarOrders.push(o);
        if (o.status === 'completed' || o.operationalState === 'COMPLETED') {
          completedUdhaarDueCount += 1;
        }
        // Only count actually collected upfront cash portion toward Cash/Online
        if (paidNow > 0) {
          if (isOnline) onlineVerifiedPkr += paidNow;
          else cashPkr += paidNow;
        }
        continue;
      }

      if (isOnline) {
        if (o.paymentStatus === 'paid' || o.paymentVerificationStatus === 'verified') {
          onlineVerifiedPkr += amt;
        } else {
          onlinePendingPkr += amt;
          pendingVerifyOrders.push(o);
        }
      } else if (isCod) {
        codTotalPkr += amt;
        if (o.codCollectionStatus === 'received_at_counter' || o.paymentStatus === 'paid') {
          codHandedOverPkr += amt;
        } else {
          codPendingPkr += amt;
        }
      } else {
        cashPkr += o.paymentStatus === 'paid' ? amt : paidNow;
      }
    }

    return {
      cashPkr,
      onlineVerifiedPkr,
      onlinePendingPkr,
      codTotalPkr,
      codHandedOverPkr,
      codPendingPkr,
      udhaarDuePkr,
      completedUdhaarDueCount,
      needsReviewCount,
      pendingVerifyOrders,
      udhaarOrders,
    };
  }, [scopedOrders]);

  const dualModeMetrics = useMemo(() => {
    const backendOnline = automationData?.onlineOrders || [];
    const fallbackOnline = scopedOrders.filter((o) => resolveOperationalMode(o) === 'ONLINE_AUTOMATED');
    const onlineList = (backendOnline.length > 0 ? backendOnline : fallbackOnline) as Array<
      Record<string, unknown>
    >;
    const localList = scopedOrders.filter((o) => resolveOperationalMode(o) === 'LOCAL_HUMAN');
    const occupiedTablesList = tables.filter((t) => isTableCurrentlyOccupied(t, orders));
    return {
      onlineList,
      localList,
      occupiedTablesList,
      freeTablesCount: Math.max(0, tables.length - occupiedTablesList.length),
      exceptionsCount:
        automationData?.summary?.exceptionsCount ??
        onlineList.filter((o) => Boolean(o.automationException)).length,
    };
  }, [automationData, scopedOrders, tables, orders]);

  const tabs: {id: MonitorSection; label: string; icon: React.ReactNode; badge?: number}[] = [
    {
      id: 'online_ai',
      label: 'Online AI & Dual-Mode',
      icon: <Bot className="w-3.5 h-3.5" />,
      badge: dualModeMetrics.exceptionsCount || dualModeMetrics.onlineList.length || undefined,
    },
    {
      id: 'counter',
      label: 'Counter App',
      icon: <Monitor className="w-3.5 h-3.5" />,
      badge: counterMetrics.counterCreated.length,
    },
    {
      id: 'waiter',
      label: 'Waiter App',
      icon: <Users className="w-3.5 h-3.5" />,
      badge: waiterMetrics.waiterOrders.length,
    },
    {
      id: 'rider',
      label: 'Riders & Push',
      icon: <Truck className="w-3.5 h-3.5" />,
      badge: riderMetrics.activeAssignments.length || undefined,
    },
    {
      id: 'kitchen_print',
      label: 'Kitchen & Print',
      icon: <Printer className="w-3.5 h-3.5" />,
      badge: kitchenMetrics.failedPrintJobs.length || undefined,
    },
    {
      id: 'payments',
      label: 'Payments & Cash',
      icon: <Wallet className="w-3.5 h-3.5" />,
      badge: paymentMetrics.pendingVerifyOrders.length || undefined,
    },
  ];

  return (
    <div className="space-y-4">
      {/* Monitoring Mode Banner & Scope Switch */}
      <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl p-4 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#2563EB]" />
            <h2 className="text-base font-bold text-[#172033] dark:text-white">
              Live Operations Monitoring (Read-Only Oversight)
            </h2>
          </div>
          <p className="text-xs text-[#667085] dark:text-slate-400 mt-0.5">
            Track Counter App orders &amp; printing, Waiter App orders &amp; tables, Riders &amp; FCM push logs, and Cash/Online payments with zero operational conflict.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <div className="inline-flex rounded-lg border border-[#E5E7EB] dark:border-slate-700 p-0.5 bg-[#F8FAFC] dark:bg-slate-800 text-xs">
            <button
              type="button"
              onClick={() => setScope('today')}
              className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer transition ${
                scope === 'today'
                  ? 'bg-[#2563EB] text-white'
                  : 'text-[#667085] dark:text-slate-300'
              }`}
            >
              Today ({businessCycle.cycleLabel})
            </button>
            <button
              type="button"
              onClick={() => setScope('all')}
              className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer transition ${
                scope === 'all'
                  ? 'bg-[#2563EB] text-white'
                  : 'text-[#667085] dark:text-slate-300'
              }`}
            >
              All Loaded ({orders.length})
            </button>
          </div>
          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('orders')}
              className="h-8 px-3 rounded-lg bg-[#172033] hover:bg-slate-800 dark:bg-blue-600 text-white text-xs font-semibold cursor-pointer"
            >
              Inspect Orders
            </button>
          )}
        </div>
      </div>

      {/* Sub-Navigation Pills */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
        {tabs.map((tab) => {
          const active = section === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSection(tab.id)}
              className={`h-9 px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 border transition cursor-pointer ${
                active
                  ? 'bg-[#2563EB] text-white border-[#2563EB]'
                  : 'bg-white dark:bg-slate-900 border-[#E5E7EB] dark:border-slate-800 text-[#344054] dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {tab.badge !== undefined && (
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold tabular-nums ${
                    active ? 'bg-white/20 text-white' : 'bg-slate-100 dark:bg-slate-800 text-[#667085] dark:text-slate-300'
                  }`}
                >
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* SECTION 0: ONLINE AI CONTROL CENTER + LOCAL OPERATIONS DUAL-MODE DASHBOARD */}
      {section === 'online_ai' && (
        <div className="space-y-4">
          {automationData && !automationData.migration0005Ready && (
            <div className="rounded-xl border border-amber-400/50 bg-amber-50/90 dark:bg-amber-950/40 px-4 py-3 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <span className="font-extrabold">Migration 0005 Pending in Remote Supabase:</span>{' '}
                Backend automation is running safely with JSONB fallback, and persistent{' '}
                <code>automation_settings</code> / <code>automation_logs</code> /{' '}
                <code>rider_availability</code> tables will activate once you run{' '}
                <code>supabase/migrations/0005_master_ai_automation_ecosystem.sql</code> in Supabase SQL Editor.
              </div>
            </div>
          )}

          {settingsDraft.emergencyStopAutomation && (
            <div className="rounded-xl border-2 border-rose-500 bg-rose-50 dark:bg-rose-950/50 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-rose-800 dark:text-rose-200 text-xs font-extrabold">
                <OctagonAlert className="w-5 h-5 shrink-0 text-rose-600" />
                <span>
                  EMERGENCY STOP ACTIVE — Automated online acceptance, auto-ready, and auto-rider dispatch are paused.
                </span>
              </div>
              {isOwner && (
                <button
                  type="button"
                  disabled={automationSaving}
                  onClick={() =>
                    void handleSaveAutomationSettings({
                      ...settingsDraft,
                      emergencyStopAutomation: false,
                    })
                  }
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold cursor-pointer"
                >
                  Resume Online Automation
                </button>
              )}
            </div>
          )}

          {/* MODE 1: ONLINE AUTOMATION CONTROL CENTER */}
          <div className="rounded-2xl border border-white/60 dark:border-slate-700/70 bg-white/80 dark:bg-slate-900/80 backdrop-blur-md p-4 shadow-sm space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/70 dark:border-slate-800 pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded-md bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30 text-[10px] font-extrabold uppercase">
                    Mode 1 · ONLINE_AUTOMATED
                  </span>
                  <h3 className="text-sm font-extrabold text-[#172033] dark:text-white">
                    AI ORDER AUTOMATION CONTROL CENTER
                  </h3>
                </div>
                <p className="text-[11px] text-[#667085] dark:text-slate-400 mt-0.5">
                  Persistent backend scheduler governs CUSTOMER_WEBSITE, CUSTOMER_AI_CHATBOT, ONLINE_TAKEAWAY &amp; WHATSAPP_ORDER even when browsers close.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={automationLoading}
                  onClick={() => void handleRunAutomationNow()}
                  className="h-8 px-3 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>{automationLoading ? 'Running...' : 'Run Cycle Now'}</span>
                </button>
                {isOwner && (
                  <>
                    <button
                      type="button"
                      disabled={automationSaving}
                      onClick={() =>
                        void handleSaveAutomationSettings({
                          ...settingsDraft,
                          automationPaused: !settingsDraft.automationPaused,
                        })
                      }
                      className={`h-8 px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer border ${
                        settingsDraft.automationPaused
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-amber-500/15 text-amber-800 dark:text-amber-200 border-amber-500/40'
                      }`}
                    >
                      <span>
                        {settingsDraft.automationPaused ? 'Resume Auto' : 'Pause Auto'}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={automationSaving}
                      onClick={() =>
                        void handleSaveAutomationSettings({
                          ...settingsDraft,
                          emergencyStopAutomation: !settingsDraft.emergencyStopAutomation,
                        })
                      }
                      className={`h-8 px-3 rounded-lg text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer ${
                        settingsDraft.emergencyStopAutomation
                          ? 'bg-emerald-600 text-white'
                          : 'bg-rose-600 hover:bg-rose-500 text-white'
                      }`}
                    >
                      <OctagonAlert className="w-3.5 h-3.5" />
                      <span>
                        {settingsDraft.emergencyStopAutomation ? 'Resume AI' : 'Emergency Stop'}
                      </span>
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Mode 1 KPI Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
              {[
                {label: 'New Online', val: automationData?.summary?.newOnline ?? 0, tone: 'text-sky-600'},
                {
                  label: 'Payment Verify',
                  val: automationData?.summary?.pendingPaymentVerify ?? 0,
                  tone: 'text-amber-600',
                },
                {
                  label: 'Preparing AI',
                  val: automationData?.summary?.preparingOnline ?? 0,
                  tone: 'text-indigo-600',
                },
                {
                  label: 'Awaiting Rider',
                  val: automationData?.summary?.readyAwaitingRider ?? 0,
                  tone: 'text-[var(--ds-warning)]',
                },
                {
                  label: 'On The Way',
                  val: automationData?.summary?.onTheWay ?? 0,
                  tone: 'text-[var(--ds-accent-text)]',
                },
                {
                  label: 'Completed Today',
                  val: automationData?.summary?.completedToday ?? 0,
                  tone: 'text-emerald-600',
                },
                {
                  label: 'Exceptions / Print Err',
                  val:
                    (automationData?.summary?.exceptionsCount ?? 0) +
                    (automationData?.summary?.failedPrints ?? 0),
                  tone: 'text-rose-600',
                },
              ].map((kpi) => (
                <div
                  key={kpi.label}
                  className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white/75 dark:bg-slate-800/60 p-2.5"
                >
                  <div className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                    {kpi.label}
                  </div>
                  <div className={`text-lg font-black tabular-nums mt-0.5 ${kpi.tone}`}>{kpi.val}</div>
                </div>
              ))}
            </div>

            {/* Online Orders Live Pipeline & Admin Interventions */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-7 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                    Active &amp; Recent Online Automated Orders ({dualModeMetrics.onlineList.length})
                  </h4>
                  <button
                    type="button"
                    onClick={() => void fetchAutomationState()}
                    className="text-[11px] font-bold text-sky-600 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${automationLoading ? 'animate-spin' : ''}`} />
                    <span>Refresh</span>
                  </button>
                </div>

                <div className="space-y-2 max-h-[440px] overflow-y-auto pr-1">
                  {dualModeMetrics.onlineList.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center text-xs text-slate-500">
                      No online orders in queue right now. Orders from Customer Website, AI Chatbot, Online Takeaway &amp; WhatsApp appear here automatically.
                    </div>
                  ) : (
                    dualModeMetrics.onlineList.slice(0, 30).map((ord) => {
                      const oid = String(ord.id || '');
                      const ordNum = String(ord.orderNumber || oid.slice(0, 8));
                      const src = normalizeCanonicalOrderSource(
                        ord.orderSource || ord.channel,
                        ord.orderType,
                        ord.tableId,
                      );
                      const pipeline = deriveAutomationPipelineState(ord);
                      const exc = ord.automationException ? String(ord.automationException) : '';
                      const pVer = String(ord.paymentVerificationStatus || '').toLowerCase();
                      const pStat = String(ord.paymentStatus || '').toLowerCase();
                      const statusLower = String(ord.status || '').toLowerCase();
                      const prepTimer =
                        statusLower === 'preparing' || statusLower === 'accepted'
                          ? computePrepRemainingSeconds({
                              prepStartedAt: (ord.prepStartedAt || ord.preparationStartedAt) as string | undefined,
                              prepDueAt: ord.prepDueAt as string | undefined,
                              prepTargetMinutes: Number(ord.prepTargetMinutes ?? ord.preparationTargetMinutes) || undefined,
                              prepExtendedMinutes: Number(ord.prepExtendedMinutes) || 0,
                              config: settingsDraft,
                            })
                          : null;
                      const acceptTimer =
                        statusLower === 'new'
                          ? computeAcceptanceCountdown({
                              createdAt: ord.createdAt as string | undefined,
                              acceptanceDueAt: ord.acceptanceDueAt as string | undefined,
                              config: settingsDraft,
                            })
                          : null;
                      const pPrint = String(ord.printStatus || ord.lastPrintStatus || '').toLowerCase();
                      const isHeld = Boolean(ord.kitchenHold);
                      const busy = automationActionBusyId === oid;
                      const onlineApprovedRiders = riders.filter((r) => r.status === 'approved' && r.isOnline);
                      const chosenRiderId =
                        selectedRiderAssignMap[oid] ||
                        (onlineApprovedRiders[0] ? onlineApprovedRiders[0].uid || onlineApprovedRiders[0].id : '');

                      return (
                        <div
                          key={oid}
                          className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 p-3 space-y-2 text-xs"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono font-black text-slate-950 dark:text-white">
                                  #{ordNum}
                                </span>
                                <span className="px-1.5 py-0.5 rounded bg-sky-500/10 text-sky-700 dark:text-sky-300 text-[10px] font-bold">
                                  {src}
                                </span>
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-extrabold">
                                  {pipeline.replace(/_/g, ' ')}
                                </span>
                                {acceptTimer && (
                                  <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-800 dark:text-amber-200 text-[10px] font-extrabold tabular-nums">
                                    {acceptTimer.mode === 'manual'
                                      ? 'MANUAL ACCEPT'
                                      : `AUTO ${acceptTimer.remainingSeconds}s`}
                                  </span>
                                )}
                                {pPrint && (
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold uppercase ${
                                      pPrint === 'printed'
                                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                        : pPrint === 'failed'
                                          ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                          : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                                    }`}
                                  >
                                    PRINT: {pPrint}
                                  </span>
                                )}
                                {isHeld && (
                                  <span className="px-1.5 py-0.5 rounded bg-rose-600/20 text-rose-700 dark:text-rose-200 text-[10px] font-extrabold">
                                    HOLD
                                  </span>
                                )}
                                {String(ord.orderType || '') === 'delivery' && statusLower === 'ready' && !ord.riderId && (
                                  <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-900 dark:text-amber-200 text-[10px] font-extrabold">
                                    AWAITING RIDER
                                  </span>
                                )}
                                {exc && (
                                  <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-700 dark:text-rose-300 text-[10px] font-extrabold">
                                    {exc}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                {String(ord.customerName || 'Customer')} · {String(ord.paymentMethod || 'COD')} ·{' '}
                                <strong className="tabular-nums">{formatPkr(Number(ord.totalPkr) || 0)}</strong>
                                {ord.riderName ? ` · Rider: ${String(ord.riderName)}` : ''}
                                {prepTimer ? ` · Prep ~${Math.ceil(prepTimer.remainingSeconds / 60)}m left` : ''}
                              </div>
                            </div>
                          </div>

                          {!['completed', 'delivered', 'cancelled'].includes(statusLower) && (
                            <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-100 dark:border-slate-800">
                              {statusLower === 'new' && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleAdminOverrideOrder(oid, 'accept_manual')}
                                  className="px-2 py-1 rounded-lg bg-[#E64A19] text-white text-[10px] font-bold cursor-pointer"
                                >
                                  Accept Now
                                </button>
                              )}
                              {pStat !== 'paid' && pVer !== 'verified' && (
                                <>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleAdminOverrideOrder(oid, 'approve_payment')}
                                    className="px-2 py-1 rounded-lg bg-emerald-600 text-white text-[10px] font-bold cursor-pointer"
                                  >
                                    Approve Payment
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleAdminOverrideOrder(oid, 'reject_payment')}
                                    className="px-2 py-1 rounded-lg bg-rose-600 text-white text-[10px] font-bold cursor-pointer"
                                  >
                                    Reject Payment
                                  </button>
                                </>
                              )}
                              {(statusLower === 'accepted' || statusLower === 'preparing') && (
                                <>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleAdminOverrideOrder(oid, 'mark_ready_early')}
                                    className="px-2 py-1 rounded-lg bg-emerald-600/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-[10px] font-bold cursor-pointer"
                                  >
                                    Mark Ready Early
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      void handleAdminOverrideOrder(oid, 'extend_prep', {minutes: 10})
                                    }
                                    className="px-2 py-1 rounded-lg bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30 text-[10px] font-bold cursor-pointer"
                                  >
                                    +10m Prep
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  void handleAdminOverrideOrder(oid, 'toggle_hold', {
                                    hold: !isHeld,
                                    note: isHeld ? 'Hold cleared by Admin' : 'Manual hold by Admin',
                                  })
                                }
                                className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[10px] font-bold cursor-pointer"
                              >
                                {isHeld ? 'Resume Auto' : 'Hold'}
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleAdminOverrideOrder(oid, 'retry_print')}
                                className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[10px] font-bold cursor-pointer"
                              >
                                Retry KOT
                              </button>
                              {String(ord.orderType || '') === 'delivery' && !ord.riderId && (
                                <>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleAdminOverrideOrder(oid, 'retry_rider')}
                                    className="px-2 py-1 rounded-lg bg-sky-600 text-white text-[10px] font-bold cursor-pointer"
                                  >
                                    Auto Assign Rider
                                  </button>
                                  {onlineApprovedRiders.length > 0 && (
                                    <div className="inline-flex items-center gap-1">
                                      <select
                                        value={chosenRiderId}
                                        onChange={(e) =>
                                          setSelectedRiderAssignMap((prev) => ({
                                            ...prev,
                                            [oid]: e.target.value,
                                          }))
                                        }
                                        className="px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[10px]"
                                      >
                                        {onlineApprovedRiders.map((r) => (
                                          <option key={r.id} value={r.uid || r.id}>
                                            {r.name}
                                          </option>
                                        ))}
                                      </select>
                                      <button
                                        type="button"
                                        disabled={busy || !chosenRiderId}
                                        onClick={() =>
                                          void handleAdminOverrideOrder(oid, 'assign_rider', {
                                            riderId: chosenRiderId,
                                          })
                                        }
                                        className="px-2 py-1 rounded-lg bg-indigo-600 text-white text-[10px] font-bold cursor-pointer"
                                      >
                                        Assign
                                      </button>
                                    </div>
                                  )}
                                </>
                              )}
                              {exc && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleAdminOverrideOrder(oid, 'resolve_exception')}
                                  className="px-2 py-1 rounded-lg bg-slate-200 dark:bg-slate-700 text-[10px] font-bold cursor-pointer"
                                >
                                  Clear Hold
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Right Column: Audit Logs + Super Admin AI Settings */}
              <div className="lg:col-span-5 space-y-4">
                <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white/80 dark:bg-slate-900/80 p-3 space-y-2">
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                    Automation Audit Stream
                  </h4>
                  <div className="space-y-1.5 max-h-48 overflow-y-auto text-[11px]">
                    {(automationData?.logs || []).length === 0 ? (
                      <div className="text-slate-500 py-3 text-center">
                        Waiting for online automation events...
                      </div>
                    ) : (
                      (automationData?.logs || []).slice(0, 30).map((log) => (
                        <div
                          key={log.id}
                          className="rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/60 px-2.5 py-1.5"
                        >
                          <div className="flex items-center justify-between gap-2 font-bold">
                            <span
                              className={
                                log.severity === 'error'
                                  ? 'text-rose-600'
                                  : log.severity === 'warning'
                                    ? 'text-amber-600'
                                    : log.severity === 'success'
                                      ? 'text-emerald-600'
                                      : 'text-sky-600'
                              }
                            >
                              {log.orderNumber ? `#${log.orderNumber} · ` : ''}
                              {log.eventType}
                            </span>
                            <span className="text-[10px] text-slate-400">
                              {formatKarachiTime(log.createdAt)}
                            </span>
                          </div>
                          <div className="text-slate-700 dark:text-slate-300 leading-snug">
                            {log.message}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* Super Admin Automation Controls */}
                <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white/80 dark:bg-slate-900/80 p-3 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                      <Sliders className="w-3.5 h-3.5 text-sky-600" />
                      <span>Super Admin AI Controls</span>
                    </h4>
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800">
                      {isOwner ? 'Super Admin Unlocked' : 'Read-Only (Owner Only)'}
                    </span>
                  </div>

                  {/* Toggle Controls */}
                  <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                    {(
                      [
                        {key: 'customerAiEnabled', label: 'Customer AI'},
                        {key: 'counterAiEnabled', label: 'Counter AI'},
                        {key: 'autoAcceptEnabled', label: 'Auto Accept'},
                        {key: 'autoKitchenPrintEnabled', label: 'Auto KOT Queue'},
                        {key: 'silentPrintEnabled', label: 'Silent Print (Native)'},
                        {key: 'requireCodVerification', label: 'Verify COD Phone'},
                        {key: 'autoReadyEnabled', label: 'Auto Mark Ready'},
                        {key: 'autoRiderAssignEnabled', label: 'Auto Rider Assign'},
                      ] as const
                    ).map((item) => {
                      const val = Boolean(settingsDraft[item.key]);
                      return (
                        <button
                          key={item.key}
                          type="button"
                          disabled={!isOwner}
                          onClick={() => {
                            setSettingsDirty(true);
                            setSettingsDraft((prev) => ({
                              ...prev,
                              [item.key]: !prev[item.key],
                              ...(item.key === 'autoAcceptEnabled'
                                ? {autoAcceptMode: !prev.autoAcceptEnabled ? 'auto' : 'manual'}
                                : {}),
                            }));
                          }}
                          className={`px-2.5 py-1.5 rounded-lg border text-left font-bold flex items-center justify-between cursor-pointer disabled:opacity-60 ${
                            val
                              ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-800 dark:text-emerald-300'
                              : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-500'
                          }`}
                        >
                          <span className="truncate">{item.label}</span>
                          <span>{val ? 'ON' : 'OFF'}</span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Auto-Accept Countdown Presets (Seconds) */}
                  <div className="rounded-lg border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-2.5 space-y-1.5 text-[11px]">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-700 dark:text-slate-200">
                        Auto-Accept Countdown
                      </span>
                      <span className="font-mono font-extrabold text-sky-700 dark:text-sky-300">
                        {settingsDraft.autoAcceptMode === 'manual' || !settingsDraft.autoAcceptEnabled
                          ? 'Manual Mode'
                          : `${settingsDraft.autoAcceptSeconds}s`}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {AUTO_ACCEPT_PRESET_SECONDS.map((sec) => {
                        const active =
                          settingsDraft.autoAcceptMode === 'auto' &&
                          settingsDraft.autoAcceptEnabled &&
                          settingsDraft.autoAcceptSeconds === sec;
                        return (
                          <button
                            key={sec}
                            type="button"
                            disabled={!isOwner}
                            onClick={() => {
                              setSettingsDirty(true);
                              setSettingsDraft((prev) => ({
                                ...prev,
                                autoAcceptEnabled: true,
                                autoAcceptMode: 'auto',
                                autoAcceptSeconds: sec,
                                maxAcceptMinutes: Math.max(1, Math.ceil(sec / 60)),
                              }));
                            }}
                            className={`px-2.5 py-1 rounded-md border text-[10px] font-extrabold cursor-pointer disabled:opacity-60 ${
                              active
                                ? 'bg-sky-600 border-sky-600 text-white'
                                : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                            }`}
                          >
                            {sec}s
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        disabled={!isOwner}
                        onClick={() => {
                          setSettingsDirty(true);
                          setSettingsDraft((prev) => ({
                            ...prev,
                            autoAcceptEnabled: false,
                            autoAcceptMode: 'manual',
                          }));
                        }}
                        className={`px-2.5 py-1 rounded-md border text-[10px] font-extrabold cursor-pointer disabled:opacity-60 ${
                          settingsDraft.autoAcceptMode === 'manual' || !settingsDraft.autoAcceptEnabled
                            ? 'bg-slate-800 border-slate-800 text-white dark:bg-white dark:text-slate-900'
                            : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        Manual
                      </button>
                    </div>
                  </div>

                  {/* Kitchen Scheduling & Rider Dispatch Numbers */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                    <label className="space-y-0.5">
                      <span className="text-slate-500 block">Prep Min (m)</span>
                      <input
                        type="number"
                        min={5}
                        max={60}
                        disabled={!isOwner}
                        value={settingsDraft.prepMinMinutes}
                        onChange={(e) => {
                          setSettingsDirty(true);
                          setSettingsDraft((prev) => ({
                            ...prev,
                            prepMinMinutes: Number(e.target.value) || 15,
                          }));
                        }}
                        className="w-full px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-bold"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-slate-500 block">Prep Def (m)</span>
                      <input
                        type="number"
                        min={5}
                        max={90}
                        disabled={!isOwner}
                        value={settingsDraft.prepDefaultMinutes}
                        onChange={(e) => {
                          setSettingsDirty(true);
                          setSettingsDraft((prev) => ({
                            ...prev,
                            prepDefaultMinutes: Number(e.target.value) || 20,
                          }));
                        }}
                        className="w-full px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-bold"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-slate-500 block">Retry Rider (s)</span>
                      <input
                        type="number"
                        min={15}
                        max={300}
                        disabled={!isOwner}
                        value={settingsDraft.riderRetryIntervalSeconds}
                        onChange={(e) => {
                          setSettingsDirty(true);
                          setSettingsDraft((prev) => ({
                            ...prev,
                            riderRetryIntervalSeconds: Number(e.target.value) || 45,
                          }));
                        }}
                        className="w-full px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-bold"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-slate-500 block">Rider Cap</span>
                      <input
                        type="number"
                        min={1}
                        max={5}
                        disabled={!isOwner}
                        value={settingsDraft.riderMaxActiveOrders}
                        onChange={(e) => {
                          setSettingsDirty(true);
                          setSettingsDraft((prev) => ({
                            ...prev,
                            riderMaxActiveOrders: Math.max(1, Math.min(5, Number(e.target.value) || 1)),
                          }));
                        }}
                        className="w-full px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-bold"
                      />
                    </label>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    <label className="space-y-0.5">
                      <span className="text-slate-500 block">Kitchen Prep Strategy</span>
                      <select
                        disabled={!isOwner}
                        value={settingsDraft.prepScheduleStrategy}
                        onChange={(e) => {
                          setSettingsDirty(true);
                          setSettingsDraft((prev) => ({
                            ...prev,
                            prepScheduleStrategy: e.target.value as PrepScheduleStrategy,
                          }));
                        }}
                        className="w-full px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-bold"
                      >
                        <option value="parallel_max">Parallel Max (Longest Item)</option>
                        <option value="station_batch">Station Batch (+25% Overlap)</option>
                        <option value="sequential_buffer">Sequential Buffer (+35%)</option>
                      </select>
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-slate-500 block">Distance Weight (0.1–10)</span>
                      <input
                        type="number"
                        step="0.1"
                        min={0.1}
                        max={10}
                        disabled={!isOwner}
                        value={settingsDraft.riderDistanceWeight}
                        onChange={(e) => {
                          setSettingsDirty(true);
                          setSettingsDraft((prev) => ({
                            ...prev,
                            riderDistanceWeight: Math.max(0.1, Math.min(10, Number(e.target.value) || 1)),
                          }));
                        }}
                        className="w-full px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-bold"
                      />
                    </label>
                  </div>

                  {/* Per-Menu-Item & Variant Preparation Time Config */}
                  <div className="rounded-lg border border-slate-200/70 dark:border-slate-800 p-2.5 space-y-2 text-[11px]">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1">
                        <ChefHat className="w-3.5 h-3.5 text-amber-600" />
                        <span>Item &amp; Variant Prep Times (min)</span>
                      </span>
                      <span className="text-[10px] text-slate-500">
                        {Object.keys(settingsDraft.menuItemPrepTimes || {}).length} configured
                      </span>
                    </div>
                    <div className="max-h-44 overflow-y-auto space-y-1.5 pr-1">
                      {(menuItems || []).slice(0, 24).map((mi) => {
                        const existing = settingsDraft.menuItemPrepTimes?.[mi.id];
                        const baseMins = existing?.prepMinutes ?? settingsDraft.prepDefaultMinutes;
                        const station = existing?.station ?? 'main';
                        const variants = Array.isArray(mi.variants) ? mi.variants : [];
                        return (
                          <div
                            key={mi.id}
                            className="rounded-md bg-slate-50 dark:bg-slate-800/70 px-2 py-1.5 space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold truncate text-slate-800 dark:text-slate-100">
                                {mi.name}
                              </span>
                              <div className="flex items-center gap-1 shrink-0">
                                <input
                                  type="text"
                                  disabled={!isOwner}
                                  value={station}
                                  onChange={(e) => {
                                    setSettingsDirty(true);
                                    setSettingsDraft((prev) => ({
                                      ...prev,
                                      menuItemPrepTimes: {
                                        ...(prev.menuItemPrepTimes || {}),
                                        [mi.id]: {
                                          ...(prev.menuItemPrepTimes?.[mi.id] || {prepMinutes: baseMins}),
                                          station: e.target.value,
                                        },
                                      },
                                    }));
                                  }}
                                  placeholder="station"
                                  className="w-16 px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[10px]"
                                />
                                <input
                                  type="number"
                                  min={1}
                                  max={180}
                                  disabled={!isOwner}
                                  value={baseMins}
                                  onChange={(e) => {
                                    const nextM = Math.max(1, Math.min(180, Number(e.target.value) || settingsDraft.prepDefaultMinutes));
                                    setSettingsDirty(true);
                                    setSettingsDraft((prev) => ({
                                      ...prev,
                                      menuItemPrepTimes: {
                                        ...(prev.menuItemPrepTimes || {}),
                                        [mi.id]: {
                                          ...(prev.menuItemPrepTimes?.[mi.id] || {}),
                                          prepMinutes: nextM,
                                          station,
                                        },
                                      },
                                    }));
                                  }}
                                  className="w-12 px-1 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[10px] font-bold text-center"
                                />
                                <span className="text-[9px] text-slate-400">m</span>
                              </div>
                            </div>
                            {variants.length > 0 && (
                              <div className="flex flex-wrap gap-1 pt-0.5">
                                {variants.slice(0, 4).map((v) => {
                                  const vLabel = String(v.name || '').trim();
                                  if (!vLabel) return null;
                                  const vMins = existing?.variantPrepMinutes?.[vLabel] ?? baseMins;
                                  return (
                                    <label
                                      key={vLabel}
                                      className="inline-flex items-center gap-1 rounded bg-white dark:bg-slate-900 px-1.5 py-0.5 border border-slate-200 dark:border-slate-700 text-[9px]"
                                    >
                                      <span className="text-slate-500">{vLabel}:</span>
                                      <input
                                        type="number"
                                        min={1}
                                        max={180}
                                        disabled={!isOwner}
                                        value={vMins}
                                        onChange={(e) => {
                                          const nextVm = Math.max(1, Math.min(180, Number(e.target.value) || baseMins));
                                          setSettingsDirty(true);
                                          setSettingsDraft((prev) => {
                                            const cur = prev.menuItemPrepTimes?.[mi.id] || {
                                              prepMinutes: baseMins,
                                              station,
                                            };
                                            return {
                                              ...prev,
                                              menuItemPrepTimes: {
                                                ...(prev.menuItemPrepTimes || {}),
                                                [mi.id]: {
                                                  ...cur,
                                                  variantPrepMinutes: {
                                                    ...(cur.variantPrepMinutes || {}),
                                                    [vLabel]: nextVm,
                                                  },
                                                },
                                              },
                                            };
                                          });
                                        }}
                                        className="w-9 text-center font-bold bg-transparent outline-none"
                                      />
                                      <span>m</span>
                                    </label>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                      {(!menuItems || menuItems.length === 0) && (
                        <div className="text-[10px] text-slate-500">
                          Load menu items to configure dish-level &amp; variant preparation times.
                        </div>
                      )}
                    </div>
                  </div>

                  {isOwner && (
                    <button
                      type="button"
                      disabled={automationSaving}
                      onClick={() => void handleSaveAutomationSettings()}
                      className="w-full h-9 rounded-lg bg-[#172033] hover:bg-slate-800 dark:bg-sky-600 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
                    >
                      {automationSaving ? 'Saving...' : 'Save Super Admin AI Controls'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* MODE 2: LOCAL WALK-IN & DINE-IN OPERATIONS DASHBOARD */}
          <div className="rounded-2xl border border-white/60 dark:border-slate-700/70 bg-white/80 dark:bg-slate-900/80 backdrop-blur-md p-4 shadow-sm space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/70 dark:border-slate-800 pb-2.5">
              <div>
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30 text-[10px] font-extrabold uppercase">
                    Mode 2 · LOCAL_HUMAN (Online AI Isolated)
                  </span>
                  <h3 className="text-sm font-extrabold text-[#172033] dark:text-white">
                    Local Walk-In, Counter POS &amp; Dine-In Floor Operations
                  </h3>
                </div>
                <p className="text-[11px] text-[#667085] dark:text-slate-400 mt-0.5">
                  Strictly managed by Counter Staff &amp; Waiters — zero auto-accept, zero auto-close, zero delivery rider assignment.
                </p>
              </div>
              <div className="flex items-center gap-2 text-xs font-bold">
                <span className="px-2.5 py-1 rounded-lg bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
                  Free Tables: {dualModeMetrics.freeTablesCount}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-amber-500/10 text-amber-800 dark:text-amber-300">
                  Occupied: {dualModeMetrics.occupiedTablesList.length}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white/75 dark:bg-slate-800/40 p-3 space-y-2">
                <h4 className="font-extrabold text-slate-800 dark:text-white">
                  Occupied Restaurant Tables ({dualModeMetrics.occupiedTablesList.length})
                </h4>
                {dualModeMetrics.occupiedTablesList.length === 0 ? (
                  <p className="text-slate-500">All floor tables are currently free.</p>
                ) : (
                  <div className="grid grid-cols-2 gap-1.5">
                    {dualModeMetrics.occupiedTablesList.slice(0, 12).map((t) => (
                      <div
                        key={t.id}
                        className="rounded-lg border border-amber-300/60 bg-amber-50/70 dark:bg-amber-950/30 px-2.5 py-1.5"
                      >
                        <div className="font-extrabold">{t.label || `Table ${t.number}`}</div>
                        <div className="text-[10px] text-slate-600 dark:text-slate-300">
                          {t.guestCount || t.seats} guests · {t.serverName || 'Waiter/Counter'}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white/75 dark:bg-slate-800/40 p-3 space-y-2">
                <h4 className="font-extrabold text-slate-800 dark:text-white">
                  Recent Local Orders ({dualModeMetrics.localList.length})
                </h4>
                {dualModeMetrics.localList.length === 0 ? (
                  <p className="text-slate-500">No local walk-in or dine-in orders in current scope.</p>
                ) : (
                  <div className="space-y-1.5 max-h-40 overflow-y-auto">
                    {dualModeMetrics.localList.slice(0, 10).map((ord) => (
                      <div
                        key={ord.id}
                        className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 dark:bg-slate-800/70 px-2.5 py-1.5"
                      >
                        <div className="min-w-0 truncate">
                          <span className="font-mono font-bold">#{ord.orderNumber}</span>{' '}
                          <span className="text-[10px] text-slate-500">
                            {normalizeCanonicalOrderSource(ord.orderSource || ord.channel, ord.orderType, ord.tableId)}
                            {ord.tableLabel ? ` · ${ord.tableLabel}` : ''}
                          </span>
                        </div>
                        <div className="shrink-0 font-bold tabular-nums">
                          {ord.status.toUpperCase()} · {formatPkr(ord.totalPkr)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SECTION A: COUNTER APP MONITORING */}
      {section === 'counter' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            {[
              {label: 'Counter POS Orders', value: counterMetrics.counterCreated.length, tone: 'text-[#2563EB]'},
              {label: 'Total Managed Orders', value: counterMetrics.counterManaged.length, tone: 'text-[#172033] dark:text-white'},
              {label: 'NEW / PREPARING', value: `${counterMetrics.byStage.new} / ${counterMetrics.byStage.preparing}`, tone: 'text-[#D97706]'},
              {label: 'READY / DELIVERY', value: `${counterMetrics.byStage.ready} / ${counterMetrics.byStage.delivery}`, tone: 'text-indigo-600 dark:text-indigo-400'},
              {label: 'COMPLETED', value: counterMetrics.byStage.completed, tone: 'text-[#16A34A]'},
              {label: 'Counter Managed PKR', value: formatPkr(counterMetrics.totalPkr), tone: 'text-[#172033] dark:text-white'},
            ].map((k) => (
              <div
                key={k.label}
                className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl p-3 shadow-xs"
              >
                <div className="text-[11px] font-medium text-[#667085] dark:text-slate-400">{k.label}</div>
                <div className={`text-lg font-bold tabular-nums mt-0.5 ${k.tone}`}>{k.value}</div>
              </div>
            ))}
          </div>

          {/* Counter Devices & Active Staff */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl p-4 shadow-xs space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#172033] dark:text-white flex items-center gap-1.5">
                  <Smartphone className="w-4 h-4 text-[#2563EB]" />
                  <span>Active Counter Devices &amp; Sync Heartbeats</span>
                </h3>
                <span className="text-[11px] text-[#667085]">{counterMetrics.counterDevices.length} device(s)</span>
              </div>
              {counterMetrics.counterDevices.length === 0 ? (
                <div className="text-xs text-[#667085] py-4 text-center">
                  No Counter device heartbeats received yet. Open the Counter App to stream live sync status here.
                </div>
              ) : (
                <div className="space-y-2">
                  {counterMetrics.counterDevices.map((dev) => {
                    const fresh = dev.isOnline && isDeviceFresh(dev.lastSeenAt, 5);
                    return (
                      <div
                        key={dev.id}
                        className="p-2.5 rounded-lg border border-[#E5E7EB] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-800/50 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-[#172033] dark:text-white truncate">
                            {dev.userEmail || dev.userName || dev.deviceId}
                          </div>
                          <div className="text-[11px] text-[#667085] dark:text-slate-400">
                            Device: {dev.deviceId.slice(0, 14)} · Seen {minutesAgoLabel(dev.lastSeenAt)}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {dev.pendingOpsCount > 0 && (
                            <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-bold text-[10px]">
                              {dev.pendingOpsCount} pending sync
                            </span>
                          )}
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                              fresh
                                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                                : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {fresh ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
                            {fresh ? 'Online' : 'Offline'}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl p-4 shadow-xs space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                  Per-Staff Counter Activity
                </h3>
                <span className="text-[11px] text-[#667085]">
                  {counterMetrics.counterStaffEmails.length} authorized Counter Gmail(s)
                </span>
              </div>
              {counterMetrics.perStaff.length === 0 ? (
                <div className="text-xs text-[#667085] py-4 text-center">
                  No staff order activity in this period yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="text-left text-[10px] uppercase text-[#667085] border-b border-[#E5E7EB] dark:border-slate-800">
                        <th className="py-1.5">Staff Email</th>
                        <th className="py-1.5 text-right">Created</th>
                        <th className="py-1.5 text-right">Accepted</th>
                        <th className="py-1.5 text-right">Completed</th>
                        <th className="py-1.5 text-right">POS Sales</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E7EB] dark:divide-slate-800">
                      {counterMetrics.perStaff.map((row) => (
                        <tr key={row.actor}>
                          <td className="py-2 font-mono text-[11px] text-[#172033] dark:text-white truncate max-w-[180px]">
                            {row.actor}
                          </td>
                          <td className="py-2 text-right font-semibold tabular-nums">{row.created}</td>
                          <td className="py-2 text-right font-semibold tabular-nums text-[#2563EB]">{row.accepted}</td>
                          <td className="py-2 text-right font-semibold tabular-nums text-[#16A34A]">{row.completed}</td>
                          <td className="py-2 text-right font-mono font-bold tabular-nums">{formatPkr(row.revenuePkr)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          {/* Unprinted / Failed Print Alert */}
          {(counterMetrics.unprintedActive.length > 0 || counterMetrics.failedPrints.length > 0) && (
            <div className="bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-500/40 rounded-xl p-3.5 text-xs text-amber-900 dark:text-amber-100 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-[#D97706] shrink-0" />
                <span>
                  <strong>Printing Attention:</strong> {counterMetrics.unprintedActive.length} active order(s) have no logged KOT print yet;{' '}
                  {counterMetrics.failedPrints.length} failed print job(s) recorded.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSection('kitchen_print')}
                className="h-7 px-2.5 rounded-lg bg-[#D97706] text-white font-semibold cursor-pointer"
              >
                Inspect Print Logs
              </button>
            </div>
          )}
        </div>
      )}

      {/* SECTION B: WAITER APP MONITORING */}
      {section === 'waiter' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
            {[
              {label: 'Total Waiter Orders', value: waiterMetrics.waiterOrders.length, tone: 'text-[#2563EB]'},
              {label: 'Active Dine-In', value: waiterMetrics.activeWaiterOrders.length, tone: 'text-[#D97706]'},
              {label: 'Completed Waiter Orders', value: waiterMetrics.completedWaiterOrders.length, tone: 'text-[#16A34A]'},
              {label: 'Occupied Tables Now', value: `${waiterMetrics.occupiedTables.length} / ${tables.length}`, tone: 'text-[#172033] dark:text-white'},
              {label: 'Waiter Order Value', value: formatPkr(waiterMetrics.totalPkr), tone: 'text-[#172033] dark:text-white'},
            ].map((k) => (
              <div
                key={k.label}
                className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl p-3 shadow-xs"
              >
                <div className="text-[11px] font-medium text-[#667085] dark:text-slate-400">{k.label}</div>
                <div className={`text-lg font-bold tabular-nums mt-0.5 ${k.tone}`}>{k.value}</div>
              </div>
            ))}
          </div>

          {waiterMetrics.pendingSyncWaiterOrders.length > 0 && (
            <div className="bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-500/40 rounded-xl p-3 text-xs text-amber-900 dark:text-amber-100 flex items-center gap-2">
              <RefreshCw className="w-4 h-4 shrink-0" />
              <span>
                {waiterMetrics.pendingSyncWaiterOrders.length} Waiter order(s) have pending offline sync status.
              </span>
            </div>
          )}

          {/* Per-Waiter Breakdown */}
          <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
            <div className="p-3.5 border-b border-[#E5E7EB] dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                Waiter-by-Waiter Order Monitor
              </h3>
              <span className="text-[11px] text-[#667085]">
                {waiterMetrics.waiterDevices.filter((d) => d.isOnline && isDeviceFresh(d.lastSeenAt)).length} waiter device(s) online
              </span>
            </div>
            {waiterMetrics.perWaiter.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#667085]">
                No Waiter App orders recorded in this period yet.
              </div>
            ) : (
              <div className="divide-y divide-[#E5E7EB] dark:divide-slate-800">
                {waiterMetrics.perWaiter.map((w) => {
                  const isOpen = expandedWaiter === w.key;
                  const device = waiterMetrics.waiterDevices.find(
                    (d) =>
                      (d.userEmail && w.email && d.userEmail.toLowerCase() === w.email.toLowerCase()) ||
                      (d.userName && d.userName.toLowerCase() === w.name.toLowerCase()),
                  );
                  const online = device ? device.isOnline && isDeviceFresh(device.lastSeenAt, 5) : false;
                  return (
                    <div key={w.key} className="p-3.5 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-sm text-[#172033] dark:text-white">{w.name}</span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                                online
                                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                                  : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                              }`}
                            >
                              {online ? 'Online' : 'Offline'}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#667085] dark:text-slate-400">
                            {w.email || 'Waiter account'}
                            {w.activeTables.length > 0 ? ` · Active Tables: ${w.activeTables.join(', ')}` : ''}
                          </div>
                        </div>
                        <div className="flex items-center gap-4 text-xs">
                          <div className="text-right">
                            <div className="text-[10px] text-[#667085]">Total / Active / Done</div>
                            <div className="font-bold tabular-nums text-[#172033] dark:text-white">
                              {w.totalOrders} / <span className="text-[#D97706]">{w.activeOrders}</span> /{' '}
                              <span className="text-[#16A34A]">{w.completedOrders}</span>
                            </div>
                          </div>
                          <div className="text-right">
                            <div className="text-[10px] text-[#667085]">Sales Value</div>
                            <div className="font-mono font-bold text-[#172033] dark:text-white">
                              {formatPkr(w.revenuePkr)}
                            </div>
                          </div>
                          {w.orders.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setExpandedWaiter(isOpen ? null : w.key)}
                              className="h-7 px-2.5 rounded-lg border border-[#E5E7EB] dark:border-slate-700 text-[11px] font-semibold text-[#2563EB] cursor-pointer"
                            >
                              {isOpen ? 'Hide Orders' : 'View History'}
                            </button>
                          )}
                        </div>
                      </div>
                      {isOpen && (
                        <div className="pt-2 border-t border-[#E5E7EB] dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                          {w.orders.slice(0, 12).map((o) => (
                            <div
                              key={o.id}
                              className="p-2.5 rounded-lg bg-[#F8FAFC] dark:bg-slate-800/60 border border-[#E5E7EB] dark:border-slate-700 text-xs flex items-center justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <div className="font-mono font-bold text-[#172033] dark:text-white">
                                  {o.orderNumber} · {o.tableLabel || 'Table'}
                                </div>
                                <div className="text-[11px] text-[#667085]">
                                  {formatKarachiTime(o.createdAt)} · {o.items.length} item(s) · {o.status}
                                </div>
                              </div>
                              <div className="font-mono font-bold text-[#172033] dark:text-white shrink-0">
                                {formatPkr(o.totalPkr)}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SECTION C: RIDER & PUSH MONITORING */}
      {section === 'rider' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            {[
              {label: 'Online Riders', value: `${riderMetrics.onlineRiders} / ${riders.length}`, tone: 'text-[#16A34A]'},
              {label: 'Active Deliveries', value: riderMetrics.activeAssignments.length, tone: 'text-[#2563EB]'},
              {label: 'COD Pending Handover', value: formatPkr(riderMetrics.codCollectedTotal), tone: 'text-[#D97706]'},
              {label: 'COD Discrepancies', value: riderMetrics.codDiscrepancies.length, tone: 'text-[#DC2626]'},
              {label: 'Registered FCM Devices', value: riderDevices.filter((d) => d.active).length, tone: 'text-[#172033] dark:text-white'},
              {label: 'Push FCM / Fallback', value: `${riderMetrics.pushFcmCount} / ${riderMetrics.pushFallbackCount}`, tone: 'text-indigo-600 dark:text-indigo-400'},
            ].map((k) => (
              <div
                key={k.label}
                className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl p-3 shadow-xs"
              >
                <div className="text-[11px] font-medium text-[#667085] dark:text-slate-400">{k.label}</div>
                <div className={`text-lg font-bold tabular-nums mt-0.5 ${k.tone}`}>{k.value}</div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Live Rider Roster & GPS Freshness */}
            <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl p-4 shadow-xs space-y-2.5">
              <h3 className="text-sm font-bold text-[#172033] dark:text-white">Rider Roster, GPS Freshness &amp; Stage</h3>
              {riders.length === 0 ? (
                <div className="text-xs text-[#667085] py-4 text-center">No riders registered yet.</div>
              ) : (
                <div className="space-y-2 max-h-80 overflow-y-auto">
                  {riders.map((r) => {
                    const activeJob = riderMetrics.activeAssignments.find((a) => a.riderId === r.id || (r.uid && a.riderId === r.uid) || a.riderDocId === r.id || (r.email && a.riderEmail && a.riderEmail.toLowerCase() === r.email.toLowerCase()));
                    const deviceCount = riderDevices.filter((d) => (d.riderId === r.id || (r.uid && d.riderId === r.uid)) && d.active).length;
                    return (
                      <div
                        key={r.id}
                        className="p-2.5 rounded-lg border border-[#E5E7EB] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-800/50 text-xs flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-[#172033] dark:text-white flex items-center gap-1.5">
                            <span>{r.name}</span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                                r.isOnline
                                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                                  : 'bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
                              }`}
                            >
                              {r.isOnline ? 'Online' : 'Offline'}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#667085]">
                            GPS: {r.lastLat && r.lastLng ? `${minutesAgoLabel(r.lastSeenAt)}` : 'No GPS yet'} ·{' '}
                            {deviceCount > 0 ? `${deviceCount} Push Device(s)` : 'No FCM Token'}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          {activeJob ? (
                            <>
                              <div className="font-mono font-bold text-[#2563EB]">{activeJob.orderNumber}</div>
                              <div className="text-[10px] uppercase font-bold text-amber-700 dark:text-amber-300">
                                {String(activeJob.status || 'assigned').replace(/_/g, ' ')}
                              </div>
                            </>
                          ) : (
                            <span className="text-[11px] text-[#667085]">Idle</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Push Delivery Logs */}
            <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl p-4 shadow-xs space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#172033] dark:text-white flex items-center gap-1.5">
                  <Bell className="w-4 h-4 text-[#2563EB]" />
                  <span>Rider Push Notification Logs</span>
                </h3>
                {riderMetrics.pushFailedCount > 0 && (
                  <span className="text-[11px] font-bold text-[#DC2626]">
                    {riderMetrics.pushFailedCount} failed
                  </span>
                )}
              </div>
              {riderMetrics.riderPushLogs.length === 0 ? (
                <div className="text-xs text-[#667085] py-4 text-center">No rider push notifications logged yet.</div>
              ) : (
                <div className="space-y-2 max-h-80 overflow-y-auto">
                  {riderMetrics.riderPushLogs.slice(0, 25).map((n) => (
                    <div
                      key={n.id}
                      className="p-2.5 rounded-lg border border-[#E5E7EB] dark:border-slate-800 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#172033] dark:text-white truncate">{n.title}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase shrink-0 ${
                            n.deliveryMode === 'fcm_push' && n.status === 'sent'
                              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                              : n.status === 'failed'
                                ? 'bg-red-50 text-[#DC2626] dark:bg-rose-500/15 dark:text-rose-300'
                                : 'bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300'
                          }`}
                        >
                          {n.deliveryMode || n.status}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#667085] dark:text-slate-400">{n.message}</div>
                      {n.deliveryError && (
                        <div className="text-[10px] text-[#DC2626] dark:text-rose-300">Note: {n.deliveryError}</div>
                      )}
                      <div className="text-[10px] text-[#667085]">{formatKarachiTime(n.createdAt)}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Per-Rider COD Cash Due & Underlying Orders Breakdown */}
          <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl p-4 shadow-xs space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-[#172033] dark:text-white flex items-center gap-1.5">
                <Wallet className="w-4 h-4 text-[#D97706]" />
                <span>Per-Rider COD Cash Due &amp; Underlying Orders</span>
              </h3>
              {onNavigate && (
                <button
                  type="button"
                  onClick={() => onNavigate('riders')}
                  className="text-xs font-semibold text-[#2563EB] hover:underline cursor-pointer"
                >
                  Open Cash Handover Ledger →
                </button>
              )}
            </div>
            {riderMetrics.perRiderCashDue.length === 0 ? (
              <div className="text-xs text-[#667085] py-3 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-[#16A34A]" />
                <span>All delivered COD orders have been settled at Counter. Zero cash due with riders.</span>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {riderMetrics.perRiderCashDue.map((row) => (
                  <div
                    key={row.riderId}
                    className="rounded-xl border border-amber-200 dark:border-amber-500/35 bg-amber-50/40 dark:bg-amber-950/20 p-3 space-y-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-[#172033] dark:text-white">{row.riderName}</span>
                      <span className="font-mono font-extrabold text-[#D97706] dark:text-amber-300">
                        Due: {formatPkr(row.totalDuePkr)}
                      </span>
                    </div>
                    <div className="space-y-1 border-t border-amber-200/70 dark:border-amber-500/25 pt-1.5">
                      {row.orders.map((ord) => (
                        <div key={`${row.riderId}_${ord.orderNumber}`} className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-mono font-semibold text-[#344054] dark:text-slate-200">
                            #{ord.orderNumber}
                          </span>
                          <span className="text-[#667085] dark:text-slate-400 uppercase text-[10px]">
                            {String(ord.status || 'delivered').replace(/_/g, ' ')}
                          </span>
                          <span className="font-mono font-bold text-[#172033] dark:text-white">
                            {formatPkr(ord.amountPkr)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SECTION D: KITCHEN & PRINTING MONITORING */}
      {section === 'kitchen_print' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {[
              {label: 'In Kitchen (Preparing)', value: kitchenMetrics.preparing.length, tone: 'text-[#2563EB]'},
              {label: 'Ready for Pickup/Dispatch', value: kitchenMetrics.ready.length, tone: 'text-[#16A34A]'},
              {label: `Overdue (${settings.prepTargetMinutes || 20}m+)`, value: kitchenMetrics.overdue.length, tone: 'text-[#DC2626]'},
              {label: 'Failed Print Jobs', value: kitchenMetrics.failedPrintJobs.length, tone: 'text-[#D97706]'},
            ].map((k) => (
              <div
                key={k.label}
                className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl p-3 shadow-xs"
              >
                <div className="text-[11px] font-medium text-[#667085] dark:text-slate-400">{k.label}</div>
                <div className={`text-xl font-bold tabular-nums mt-0.5 ${k.tone}`}>{k.value}</div>
              </div>
            ))}
          </div>

          <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
            <div className="p-3.5 border-b border-[#E5E7EB] dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#172033] dark:text-white flex items-center gap-1.5">
                <Printer className="w-4 h-4 text-[#2563EB]" />
                <span>KOT &amp; Bill Print Job History</span>
              </h3>
              <span className="text-[11px] text-[#667085]">
                {kitchenMetrics.printedJobs.length} sent/printed · {kitchenMetrics.failedPrintJobs.length} failed
              </span>
            </div>
            {printJobs.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#667085]">No print jobs recorded yet.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-[11px] uppercase text-[#667085] border-b border-[#E5E7EB] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-800/60">
                      <th className="py-2 px-3">Order #</th>
                      <th className="py-2 px-3">Ticket Type</th>
                      <th className="py-2 px-3">Channel</th>
                      <th className="py-2 px-3">Requested By</th>
                      <th className="py-2 px-3">Status</th>
                      <th className="py-2 px-3 text-right">Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E7EB] dark:divide-slate-800">
                    {printJobs.slice(0, 40).map((job) => (
                      <tr key={job.id}>
                        <td className="py-2 px-3 font-mono font-bold text-[#172033] dark:text-white">
                          {job.orderNumber}
                          {job.isDuplicate && (
                            <span className="ms-1.5 text-[10px] font-sans px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[#667085]">
                              Reprint
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3 capitalize">{String(job.jobType || 'receipt').replace(/_/g, ' ')}</td>
                        <td className="py-2 px-3 uppercase text-[11px] text-[#667085]">{job.channel || job.printerTarget}</td>
                        <td className="py-2 px-3 text-[11px] text-[#667085] truncate max-w-[150px]">
                          {job.requestedByEmail || job.requestedByRole || 'counter'}
                        </td>
                        <td className="py-2 px-3">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                              job.status === 'failed'
                                ? 'bg-red-50 text-[#DC2626] dark:bg-rose-500/15 dark:text-rose-300'
                                : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                            }`}
                          >
                            {job.status}
                          </span>
                          {job.lastError && (
                            <div className="text-[10px] text-[#DC2626] mt-0.5">{job.lastError}</div>
                          )}
                        </td>
                        <td className="py-2 px-3 text-right text-[11px] text-[#667085] whitespace-nowrap">
                          {formatKarachiTime(job.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SECTION E: PAYMENTS & CASH MONITORING */}
      {section === 'payments' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            {[
              {label: 'Collected Cash (Counter)', value: formatPkr(paymentMetrics.cashPkr), tone: 'text-[#172033] dark:text-white'},
              {label: 'Online Paid (Verified)', value: formatPkr(paymentMetrics.onlineVerifiedPkr), tone: 'text-[#16A34A]'},
              {label: 'Online Pending Verify', value: formatPkr(paymentMetrics.onlinePendingPkr), tone: 'text-[#2563EB]'},
              {label: 'COD Received at Counter', value: formatPkr(paymentMetrics.codHandedOverPkr), tone: 'text-emerald-700 dark:text-emerald-300'},
              {label: 'COD Pending / With Rider', value: formatPkr(paymentMetrics.codPendingPkr), tone: 'text-[#D97706]'},
              {label: 'Udhaar / Khata Due (Sep.)', value: formatPkr(paymentMetrics.udhaarDuePkr), tone: 'text-[#DC2626]'},
            ].map((k) => (
              <div
                key={k.label}
                className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl p-3 shadow-xs"
              >
                <div className="text-[11px] font-medium text-[#667085] dark:text-slate-400">{k.label}</div>
                <div className={`text-lg font-bold font-mono tabular-nums mt-0.5 ${k.tone}`}>{k.value}</div>
              </div>
            ))}
          </div>

          {(paymentMetrics.completedUdhaarDueCount > 0 || paymentMetrics.needsReviewCount > 0) && (
            <div className="bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-500/35 rounded-xl p-3.5 text-xs flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5 text-rose-950 dark:text-rose-100">
                <div className="font-bold">
                  Udhaar &amp; Audit Separation Active
                </div>
                <div>
                  <strong>{paymentMetrics.completedUdhaarDueCount}</strong> order(s) marked{' '}
                  <strong>&ldquo;Completed — Udhaar Due&rdquo;</strong> ({formatPkr(paymentMetrics.udhaarDuePkr)} kept separate from cash drawer).{' '}
                  {paymentMetrics.needsReviewCount > 0 && (
                    <span>
                      <strong>{paymentMetrics.needsReviewCount}</strong> order(s) flagged in Admin Review Queue.
                    </span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {onNavigate && (
                  <>
                    <button
                      type="button"
                      onClick={() => onNavigate('customers')}
                      className="h-7 px-2.5 rounded-lg bg-[#DC2626] text-white font-semibold cursor-pointer"
                    >
                      Open Khata Ledger
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate('orders')}
                      className="h-7 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-500/40 text-[#DC2626] dark:text-rose-200 font-semibold cursor-pointer"
                    >
                      Review Orders
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl p-4 shadow-xs space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#172033] dark:text-white flex items-center gap-1.5">
                <CreditCard className="w-4 h-4 text-[#2563EB]" />
                <span>Online Payment Proofs Pending Verification ({paymentMetrics.pendingVerifyOrders.length})</span>
              </h3>
              {onNavigate && (
                <button
                  type="button"
                  onClick={() => onNavigate('orders')}
                  className="text-xs font-semibold text-[#2563EB] hover:underline cursor-pointer"
                >
                  Verify in Orders →
                </button>
              )}
            </div>
            {paymentMetrics.pendingVerifyOrders.length === 0 ? (
              <div className="text-xs text-[#667085] py-3 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-[#16A34A]" />
                <span>All online payments in this period are verified.</span>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {paymentMetrics.pendingVerifyOrders.map((o) => (
                  <div
                    key={o.id}
                    className="p-2.5 rounded-lg border border-blue-200 dark:border-blue-500/40 bg-blue-50/40 dark:bg-blue-500/10 text-xs flex items-center justify-between gap-2"
                  >
                    <div>
                      <div className="font-mono font-bold text-[#172033] dark:text-white">{o.orderNumber}</div>
                      <div className="text-[11px] text-[#667085]">
                        {o.paymentMethod} · Ref: {o.transactionId || 'No TID'}
                      </div>
                    </div>
                    <div className="font-mono font-bold text-[#2563EB]">{formatPkr(o.totalPkr)}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
