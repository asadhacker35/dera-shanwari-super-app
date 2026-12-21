import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChefHat,
  Clock,
  FileText,
  History,
  Mic,
  MicOff,
  Printer,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  XCircle,
} from 'lucide-react';
import {auth} from '../firebase';
import {useAdminData} from '../context/AdminDataContext';
import {
  CommandIdempotencyGuard,
  evaluateAgentActionPlan,
  executeAgentPlan,
  getRoleCapabilities,
  isDeterministicFastPathEligible,
  parseLocalPosCommand,
  resolveActiveOrderForTable,
  type AgentPlan,
  type AiPosAction,
  type ExecutedActionReceipt,
  type PrinterStatusInfo,
} from '../lib/aiAgentEngine';
import {createFirestoreAgentStorage} from '../lib/aiAgentFirebase';
import {safeApiJsonFetch} from '../lib/apiClient';
import {formatKarachiTime, formatPkr, getKarachiDateKey} from '../lib/format';
import {
  computeDepartmentSalesBreakdown,
  computeTablePeriodStats,
  generateOperationsPdfReport,
} from '../lib/reports';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: {error?: string}) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface AiChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  interpretedIntent?: string;
  plan?: AgentPlan;
  executed?: ExecutedActionReceipt;
  undone?: boolean;
  resolved?: boolean;
}

const DEFAULT_OWNER_INSTRUCTIONS =
  'Always reply concisely in the operator language (Urdu, Roman Urdu, or English). Use live menu prices and table data only. Confirm before settling unpaid bills or removing items.';

const EXAMPLE_COMMANDS = [
  'Table 2, three guests, one zinger burger.',
  'Hello, table number 4 par do bande baithe hain. Ek zinger burger laga do aur kitchen ki parchi print kar do.',
  'Table number 2 ko free kar do.',
  'Table number 4 ka bill bana do aur print kar do.',
  'Table 4 mein do aur zinger burger add kar do.',
  'Table 4 ka status batao.',
  'Zinger burger ki price kya hai?',
  'Aaj ki total sale kitni hui?',
  'Rider Ali ko order assign kar do.',
  'Kitchen mein kaun se orders pending hain?',
];

export const AiAgentView: React.FC = () => {
  const {
    user,
    adminProfile,
    isOwner,
    isOnline,
    pendingSyncCount,
    serialPrinterConnected,
    serialPrinterName,
    bridgeOnline,
    connectDirectPrinter,
    orders,
    expenses,
    inventoryItems,
    stockMovements,
    attendance,
    riders,
    menuItems,
    tables,
    settings,
    aiActionLogs,
    businessCycle,
    safeSetDoc,
    assignRiderToOrder,
    executeDirectPrint,
    printOrderReceipts,
    pushToast,
  } = useAdminData();

  const [ownerInstructions, setOwnerInstructions] = useState(DEFAULT_OWNER_INSTRUCTIONS);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [voiceLang, setVoiceLang] = useState<'ur-PK' | 'en-US'>('ur-PK');
  const [ttsEnabled, setTtsEnabled] = useState(true);
  const [showAuditDrawer, setShowAuditDrawer] = useState(false);
  const [messages, setMessages] = useState<AiChatMessage[]>([]);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const idempotencyGuardRef = useRef<CommandIdempotencyGuard>(new CommandIdempotencyGuard(60_000));

  const effectiveRole = adminProfile?.role || (isOwner ? 'owner' : 'cashier');
  const roleCaps = useMemo(
    () => getRoleCapabilities(effectiveRole, isOwner),
    [effectiveRole, isOwner],
  );

  const printerStatus: PrinterStatusInfo = useMemo(() => {
    const directHardwareReady = serialPrinterConnected || bridgeOnline;
    const modeLabel = serialPrinterConnected
      ? `USB Connected (${serialPrinterName || 'Thermal'})`
      : bridgeOnline
        ? 'POS80 Bridge Online'
        : 'Not Connected (Manual Print)';
    return {
      serialConnected: serialPrinterConnected,
      serialName: serialPrinterName,
      bridgeOnline,
      directHardwareReady,
      modeLabel,
    };
  }, [serialPrinterConnected, serialPrinterName, bridgeOnline]);

  const storagePort = useMemo(
    () =>
      createFirestoreAgentStorage({
        printerStatus,
        ordersSnapshot: orders,
        safeSetDoc,
        assignRiderToOrder,
        executeDirectPrint,
        printOrderReceipts,
      }),
    [printerStatus, orders, safeSetDoc, assignRiderToOrder, executeDirectPrint, printOrderReceipts],
  );

  const todayKey = getKarachiDateKey();
  const weekCutoffKey = useMemo(
    () => getKarachiDateKey(new Date(Date.now() - 6 * 86_400_000)),
    [],
  );

  const todayTableStats = useMemo(
    () => computeTablePeriodStats(tables, orders, todayKey, todayKey),
    [tables, orders, todayKey],
  );
  const weekTableStats = useMemo(
    () => computeTablePeriodStats(tables, orders, weekCutoffKey, todayKey),
    [tables, orders, weekCutoffKey, todayKey],
  );

  const speakReply = useCallback(
    (text: string) => {
      if (!ttsEnabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      try {
        window.speechSynthesis.cancel();
        const short = text.replace(/[*#`]/g, '').slice(0, 220);
        const utterance = new SpeechSynthesisUtterance(short);
        utterance.lang = voiceLang;
        utterance.rate = 1.04;
        window.speechSynthesis.speak(utterance);
      } catch {
        // Ignore TTS synthesis errors cleanly
      }
    },
    [ttsEnabled, voiceLang],
  );

  const clearRecordTimer = useCallback(() => {
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    setRecordSeconds(0);
  }, []);

  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      clearRecordTimer();
    };
  }, [clearRecordTimer]);

  const transcribeAudioBlob = async (blob: Blob, mimeType: string) => {
    setTranscribing(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) {
        throw new Error('Sign in online to transcribe voice with the server.');
      }
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read recorded audio.'));
        reader.readAsDataURL(blob);
      });
      const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
      const res = await safeApiJsonFetch<{text: string}>('/api/ai/transcribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          audioBase64: base64,
          mimeType,
          languageHint: voiceLang,
        }),
      });
      if (!res.ok || !res.data?.text) {
        throw new Error(res.error || 'Could not understand audio. Please speak clearly and try again.');
      }
      const transcript = res.data.text.trim();
      setInput(transcript);
      pushToast('success', `Voice: "${transcript}"`);
      void sendCommand(transcript);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Voice transcription failed.');
    } finally {
      setTranscribing(false);
    }
  };

  const startBrowserSpeechFallback = () => {
    const SpeechRecCtor =
      (
        window as unknown as {
          SpeechRecognition?: new () => SpeechRecognitionLike;
          webkitSpeechRecognition?: new () => SpeechRecognitionLike;
        }
      ).SpeechRecognition ||
      (
        window as unknown as {
          webkitSpeechRecognition?: new () => SpeechRecognitionLike;
        }
      ).webkitSpeechRecognition;

    if (!SpeechRecCtor) {
      pushToast('warning', 'Microphone access is blocked or unsupported in this browser.');
      return;
    }

    try {
      const rec = new SpeechRecCtor();
      rec.lang = voiceLang;
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = (event) => {
        const transcript = event.results?.[0]?.[0]?.transcript?.trim();
        if (transcript) {
          setInput(transcript);
          pushToast('success', `Voice: "${transcript}"`);
          void sendCommand(transcript);
        }
      };
      rec.onerror = (ev) => {
        setListening(false);
        if (ev?.error === 'not-allowed') {
          pushToast('warning', 'Please allow Microphone permission in browser settings.');
        } else {
          pushToast('warning', `Voice error: ${ev?.error || 'try speaking again'}`);
        }
      };
      rec.onend = () => {
        setListening(false);
      };
      recognitionRef.current = rec;
      rec.start();
      setListening(true);
    } catch {
      setListening(false);
      pushToast('warning', 'Could not start microphone.');
    }
  };

  const toggleVoiceCommand = async () => {
    if (listening) {
      clearRecordTimer();
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
        setListening(false);
        return;
      }
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }

    if (typeof window !== 'undefined' && !window.isSecureContext) {
      pushToast('warning', 'Microphone requires HTTPS or localhost.');
      return;
    }

    const canRecord =
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getUserMedia) &&
      typeof MediaRecorder !== 'undefined' &&
      navigator.onLine &&
      Boolean(auth.currentUser);

    if (canRecord) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : MediaRecorder.isTypeSupported('audio/webm')
            ? 'audio/webm'
            : MediaRecorder.isTypeSupported('audio/mp4')
              ? 'audio/mp4'
              : '';
        const recorder = preferredMime
          ? new MediaRecorder(stream, {mimeType: preferredMime})
          : new MediaRecorder(stream);

        audioChunksRef.current = [];
        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            audioChunksRef.current.push(ev.data);
          }
        };
        recorder.onstop = () => {
          stream.getTracks().forEach((tr) => tr.stop());
          clearRecordTimer();
          setListening(false);
          const finalMime = recorder.mimeType || preferredMime || 'audio/webm';
          const blob = new Blob(audioChunksRef.current, {type: finalMime});
          if (blob.size > 200) {
            void transcribeAudioBlob(blob, finalMime);
          } else {
            pushToast('warning', 'Recording was too short. Speak clearly after tapping Mic.');
          }
        };

        mediaRecorderRef.current = recorder;
        recorder.start(250);
        setListening(true);
        setRecordSeconds(0);
        recordTimerRef.current = setInterval(() => {
          setRecordSeconds((s) => s + 1);
        }, 1000);
        return;
      } catch {
        // Fallback to browser SpeechRecognition
      }
    }

    startBrowserSpeechFallback();
  };

  const exportQuickPdf = (mode: 'daily' | 'weekly') => {
    if (!roleCaps.canViewSalesAndReports) {
      pushToast('error', `Permission denied: "${effectiveRole}" role cannot export sales reports.`);
      return;
    }
    const startKey = mode === 'daily' ? todayKey : weekCutoffKey;
    const filteredOrders = orders.filter((o) => {
      const dk = getKarachiDateKey(o.createdAt ?? '');
      return Boolean(dk) && dk >= startKey && dk <= todayKey;
    });
    const filteredExpenses = expenses.filter((e) => e.dateKey >= startKey && e.dateKey <= todayKey);
    const filteredAttendance = attendance.filter((a) => a.dateKey >= startKey && a.dateKey <= todayKey);

    const valid = filteredOrders.filter((o) => o.status !== 'cancelled');
    const costMap = new Map(menuItems.map((m) => [m.id, m.costPricePkr]));
    let cogs: number | null = valid.length > 0 ? 0 : null;
    if (cogs !== null) {
      for (const o of valid) {
        for (const li of o.items) {
          const c = costMap.get(li.itemId);
          if (typeof c !== 'number') {
            cogs = null;
            break;
          }
          cogs += c * li.quantity;
        }
        if (cogs === null) break;
      }
    }

    generateOperationsPdfReport({
      title: mode === 'daily' ? 'DAILY OPERATIONS & 4-DEPT REPORT' : 'WEEKLY OPERATIONS & 4-DEPT REPORT',
      periodLabel: mode === 'daily' ? todayKey : `${weekCutoffKey} to ${todayKey}`,
      settings,
      orders: filteredOrders,
      expenses: filteredExpenses,
      attendance: filteredAttendance,
      inventory: inventoryItems,
      movements: stockMovements,
      estimatedCogsPkr: cogs,
      menuItems,
      tableStats: mode === 'daily' ? todayTableStats : weekTableStats,
    });
    pushToast('success', `${mode === 'daily' ? 'Daily' : 'Weekly'} PDF report downloaded.`);
  };

  const runConfirmedPlan = async (
    messageId: string,
    overrideAction: AiPosAction,
    originalPrompt: string,
  ) => {
    setLoading(true);
    try {
      const evaluated = evaluateAgentActionPlan({
        action: overrideAction,
        rawPrompt: originalPrompt,
        actorUid: user?.uid || 'admin',
        role: effectiveRole,
        isOwner,
        confidence: 'high',
        requiresConfirmationFromModel: false,
        tables,
        orders,
        menuItems,
        riders,
        settings,
      });

      const readyPlan: AgentPlan =
        evaluated.status === 'needs_confirmation'
          ? {...evaluated, status: 'ready'}
          : evaluated;

      const executed = await executeAgentPlan(
        readyPlan,
        {
          plan: readyPlan,
          rawPrompt: originalPrompt,
          actorEmail: user?.email || adminProfile?.email || 'admin',
          actorRole: effectiveRole,
          settings,
          orders,
          tables,
          expenses,
          menuItems,
          inventoryItems,
          riders,
          businessCycle,
          printerStatus,
        },
        storagePort,
        idempotencyGuardRef.current,
      );

      const summaryReply = `${executed.title} — ${executed.subtitle}`;
      setMessages((prev) =>
        prev
          .map((m) => (m.id === messageId ? {...m, resolved: true} : m))
          .concat({
            id: `msg_${Date.now()}_res`,
            role: 'model',
            text: summaryReply,
            interpretedIntent: readyPlan.interpretedIntent,
            executed,
          }),
      );
      speakReply(summaryReply);
    } finally {
      setLoading(false);
    }
  };

  const cancelPendingPlan = (messageId: string) => {
    setMessages((prev) =>
      prev
        .map((m) => (m.id === messageId ? {...m, resolved: true} : m))
        .concat({
          id: `msg_${Date.now()}_cancel`,
          role: 'model',
          text: 'Action cancelled. No changes were made to tables or orders.',
        }),
    );
  };

  const handleUndo = async (messageId: string, receipt: ExecutedActionReceipt) => {
    if (!receipt.undo || loading) return;
    setLoading(true);
    try {
      const res = await storagePort.undoActionTx(
        receipt.undo,
        user?.email || adminProfile?.email || 'admin',
      );
      if (res.ok) {
        if (receipt.idempotencyKey) {
          idempotencyGuardRef.current.clear(receipt.idempotencyKey);
        }
        await storagePort.writeAuditLog({
          id: `ai_undo_${Date.now()}`,
          prompt: `UNDO: ${receipt.undo.label}`,
          intent: receipt.undo.kind,
          actionType: 'undo',
          responseSummary: res.message,
          orderId: receipt.order?.id,
          orderNumber: receipt.order?.orderNumber,
          resultStatus: 'undone',
          actorEmail: user?.email || adminProfile?.email || 'admin',
          actorRole: effectiveRole,
          createdAt: new Date().toISOString(),
        });
        setMessages((prev) =>
          prev
            .map((m) => (m.id === messageId ? {...m, undone: true} : m))
            .concat({
              id: `msg_${Date.now()}_undone`,
              role: 'model',
              text: `Undone safely: ${res.message}`,
            }),
        );
        pushToast('info', res.message);
        speakReply(res.message);
      } else {
        pushToast('warning', res.message);
      }
    } finally {
      setLoading(false);
    }
  };

  const sendCommand = async (rawPrompt: string) => {
    const prompt = rawPrompt.trim();
    if (!prompt || loading) return;

    setInput('');
    const userMsgId = `msg_${Date.now()}_u`;
    setMessages((prev) => [...prev, {id: userMsgId, role: 'user', text: prompt}]);
    setLoading(true);

    const localParsedAction = parseLocalPosCommand(prompt, menuItems, tables, orders);

    try {
      let aiReply = '';
      let interpretedIntent = '';
      let confidence: 'high' | 'medium' | 'low' = 'high';
      let requiresConfirmation = false;
      let confirmationPrompt: string | undefined;
      let chosenAction: AiPosAction | undefined;

      if (isDeterministicFastPathEligible(localParsedAction) && localParsedAction) {
        chosenAction = localParsedAction;
        interpretedIntent = `Fast-Path POS (${localParsedAction.type})`;
      } else {
        const token = await auth.currentUser?.getIdToken().catch(() => undefined);
        const validOrders = orders.filter((o) => o.status !== 'cancelled');
        const todayOrders = validOrders.filter((o) => getKarachiDateKey(o.createdAt ?? '') === todayKey);
        const weekOrders = validOrders.filter((o) => {
          const dk = getKarachiDateKey(o.createdAt ?? '');
          return Boolean(dk) && dk >= weekCutoffKey && dk <= todayKey;
        });
        const weekExpenses = expenses.filter((e) => e.dateKey >= weekCutoffKey && e.dateKey <= todayKey);
        const todayDeptSales = computeDepartmentSalesBreakdown(todayOrders, menuItems);

        if (token && navigator.onLine) {
          const menuCatalog = menuItems
            .filter((m) => m.available !== false)
            .map((m) => ({
              id: m.id,
              name: m.name,
              category: m.categoryName,
              pricePkr: m.pricePkr,
              ...(m.variants?.length
                ? {variants: m.variants.map((v) => ({name: v.name, pricePkr: v.pricePkr ?? m.pricePkr}))}
                : {}),
            }));

          const liveTables = tables.map((tb) => {
            const activeOrder = resolveActiveOrderForTable(tb, orders);
            return {
              tableNumber: tb.number,
              floor: tb.floorName,
              seats: tb.seats,
              status: activeOrder ? 'occupied' : tb.status,
              guestCount: activeOrder?.guestCount ?? tb.guestCount ?? 0,
              activeOrder: activeOrder
                ? {
                    id: activeOrder.id,
                    orderNumber: activeOrder.orderNumber,
                    status: activeOrder.status,
                    time: formatKarachiTime(activeOrder.createdAt),
                    items: activeOrder.items.map((li) => ({
                      itemId: li.itemId,
                      name: li.name,
                      qty: li.quantity,
                      unitPkr: li.unitPricePkr,
                      lineTotalPkr: li.lineTotalPkr,
                    })),
                    totalPkr: activeOrder.totalPkr,
                    paymentStatus: activeOrder.paymentStatus,
                  }
                : null,
            };
          });

          const contextSnapshot = {
            timezone: 'Asia/Karachi',
            todayKey,
            weekRange: `${weekCutoffKey} to ${todayKey}`,
            operatorRole: effectiveRole,
            printerConnected: printerStatus.directHardwareReady,
            printerMode: printerStatus.modeLabel,
            menuCatalog,
            liveTables,
            riders: riders.map((r) => ({
              id: r.id,
              name: r.name,
              phone: r.phone,
              status: r.status,
              isOnline: r.isOnline,
              activeOrderId: r.activeOrderId || null,
            })),
            activeQueue: orders
              .filter((o) => ['new', 'pending', 'accepted', 'preparing', 'ready', 'dispatched'].includes(o.status))
              .slice(0, 25)
              .map((o) => ({
                id: o.id,
                orderNumber: o.orderNumber,
                orderType: o.orderType,
                status: o.status,
                tableLabel: o.tableLabel,
                riderId: o.riderId || null,
                riderName: o.riderName || null,
                totalPkr: o.totalPkr,
                paymentStatus: o.paymentStatus,
                itemsSummary: o.items.map((i) => `${i.quantity}x ${i.name}`).join(', '),
                createdAt: formatKarachiTime(o.createdAt),
              })),
            ...(roleCaps.canViewSalesAndReports
              ? {
                  departmentSales: todayDeptSales.map((d) => ({
                    department: d.department,
                    totalQty: d.totalQty,
                    totalSalesPkr: d.totalSalesPkr,
                    sharePercent: d.sharePercent,
                  })),
                  totals: {
                    todayOrdersCount: todayOrders.length,
                    todayNetSalesPkr: todayOrders.reduce((s, o) => s + o.totalPkr, 0),
                    todayGuestsServed: todayTableStats.reduce((s, t) => s + t.guestsCount, 0),
                    todayExpensesPkr: expenses
                      .filter((e) => e.dateKey === todayKey)
                      .reduce((s, e) => s + e.amountPkr, 0),
                  },
                  weeklySummary: {
                    ordersCount: weekOrders.length,
                    netSalesPkr: weekOrders.reduce((s, o) => s + o.totalPkr, 0),
                    expensesPkr: weekExpenses.reduce((s, e) => s + e.amountPkr, 0),
                  },
                }
              : {}),
            lowStockItems: inventoryItems
              .filter((i) => i.currentStock <= i.minThreshold)
              .map((i) => ({name: i.name, current: i.currentStock, min: i.minThreshold, unit: i.unit})),
          };

          const result = await safeApiJsonFetch<{
            reply: string;
            interpretedIntent?: string;
            confidence?: 'high' | 'medium' | 'low';
            requiresConfirmation?: boolean;
            confirmationPrompt?: string;
            action?: AiPosAction;
          }>('/api/ai/manager', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              prompt,
              ownerInstructions,
              restaurantContext: contextSnapshot,
              history: messages.slice(-6).map((m) => ({role: m.role, text: m.text})),
            }),
          });

          if (result.ok && result.data) {
            aiReply = result.data.reply;
            interpretedIntent = result.data.interpretedIntent || '';
            confidence = result.data.confidence || 'high';
            requiresConfirmation = Boolean(result.data.requiresConfirmation);
            confirmationPrompt = result.data.confirmationPrompt;

            if (result.data.action && result.data.action.type && result.data.action.type !== 'none') {
              chosenAction = result.data.action;
            } else if (localParsedAction) {
              chosenAction = localParsedAction;
            }
          } else if (localParsedAction) {
            chosenAction = localParsedAction;
          } else {
            throw new Error(result.error || 'AI request failed');
          }
        } else if (localParsedAction) {
          chosenAction = localParsedAction;
        } else {
          throw new Error(
            'Offline or signed-out mode: use table, order, menu price, or report commands directly.',
          );
        }
      }

      const finalAction: AiPosAction = chosenAction || {type: 'none'};
      const plan = evaluateAgentActionPlan({
        action: finalAction,
        rawPrompt: prompt,
        actorUid: user?.uid || 'admin',
        role: effectiveRole,
        isOwner,
        confidence,
        requiresConfirmationFromModel: requiresConfirmation,
        confirmationPromptFromModel: confirmationPrompt,
        tables,
        orders,
        menuItems,
        riders,
        settings,
      });

      if (interpretedIntent && !plan.interpretedIntent) {
        plan.interpretedIntent = interpretedIntent;
      }

      if (plan.status === 'needs_confirmation' || plan.status === 'needs_clarification') {
        const modelText = plan.confirmationPrompt || plan.reason || aiReply || 'Confirmation required.';
        setMessages((prev) => [
          ...prev,
          {
            id: `msg_${Date.now()}_plan`,
            role: 'model',
            text: modelText,
            interpretedIntent: plan.interpretedIntent,
            plan,
          },
        ]);
        speakReply(modelText);
        return;
      }

      const executed = await executeAgentPlan(
        plan,
        {
          plan,
          rawPrompt: prompt,
          actorEmail: user?.email || adminProfile?.email || 'admin',
          actorRole: effectiveRole,
          settings,
          orders,
          tables,
          expenses,
          menuItems,
          inventoryItems,
          riders,
          businessCycle,
          printerStatus,
        },
        storagePort,
        idempotencyGuardRef.current,
      );

      const finalReply =
        executed.blocked || executed.denied || executed.duplicatePrevented
          ? `${executed.title}: ${executed.subtitle}`
          : finalAction.type === 'none'
            ? aiReply || 'No action required.'
            : `${executed.title} (${executed.subtitle})${
                typeof executed.totalPkr === 'number' ? ` · Total ${formatPkr(executed.totalPkr)}` : ''
              }`;

      setMessages((prev) => [
        ...prev,
        {
          id: `msg_${Date.now()}_m`,
          role: 'model',
          text: finalReply,
          interpretedIntent: plan.interpretedIntent,
          plan,
          executed,
        },
      ]);
      speakReply(finalReply);
      setTimeout(() => {
        chatEndRef.current?.scrollIntoView({behavior: 'smooth'});
      }, 80);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI Agent error.';
      pushToast('error', msg);
    } finally {
      setLoading(false);
    }
  };

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    void sendCommand(input);
  };

  const occupiedCount = tables.filter(
    (t) => Boolean(resolveActiveOrderForTable(t, orders)) || t.status === 'occupied',
  ).length;

  return (
    <div className="space-y-4">
      {/* Operational Status Bar */}
      <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-3 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/35 text-xs font-bold text-[#2563EB] dark:text-blue-300">
            <Bot className="w-4 h-4 shrink-0" />
            <span>Dera Shanwari AI Agent</span>
          </div>

          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#F8FAFC] dark:bg-slate-800 border border-[#E5E7EB] dark:border-slate-700 text-[11px] font-semibold text-[#344054] dark:text-slate-200">
            <ShieldCheck className="w-3.5 h-3.5 text-[#2563EB]" />
            Role: <strong className="uppercase">{effectiveRole}</strong>
          </span>

          <span
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-semibold ${
              isOnline
                ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-500/35 text-[#16A34A] dark:text-emerald-300'
                : 'bg-amber-50 dark:bg-amber-500/15 border-amber-200 dark:border-amber-500/35 text-[#D97706] dark:text-amber-300'
            }`}
          >
            {isOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            <span>{isOnline ? 'Firebase Live' : `Offline Queue (${pendingSyncCount})`}</span>
          </span>

          <button
            type="button"
            onClick={() => void connectDirectPrinter()}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer transition ${
              printerStatus.directHardwareReady
                ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-500/35 text-[#16A34A] dark:text-emerald-300'
                : 'bg-amber-50 dark:bg-amber-500/15 border-amber-200 dark:border-amber-500/35 text-[#D97706] dark:text-amber-300 hover:bg-amber-100'
            }`}
            title="Click to connect USB Serial or detect Local POS80 Bridge"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Printer: {printerStatus.modeLabel}</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const next = !ttsEnabled;
              setTtsEnabled(next);
              if (!next && typeof window !== 'undefined' && 'speechSynthesis' in window) {
                window.speechSynthesis.cancel();
              }
            }}
            className={`h-8 px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition ${
              ttsEnabled
                ? 'bg-blue-50 dark:bg-blue-500/15 border-blue-200 dark:border-blue-500/35 text-[#2563EB] dark:text-blue-300'
                : 'bg-[#F8FAFC] dark:bg-slate-800 border-[#E5E7EB] dark:border-slate-700 text-[#667085]'
            }`}
          >
            {ttsEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            <span>Voice Reply: {ttsEnabled ? 'ON' : 'Muted'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowAuditDrawer((v) => !v)}
            className="h-8 px-2.5 rounded-lg bg-[#F8FAFC] dark:bg-slate-800 hover:bg-slate-100 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition"
          >
            <History className="w-3.5 h-3.5 text-[#2563EB]" />
            <span>Audit Log ({aiActionLogs.length})</span>
          </button>
        </div>
      </div>

      {showAuditDrawer && (
        <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-bold uppercase tracking-wider text-[#344054] dark:text-slate-200 flex items-center gap-1.5">
              <History className="w-3.5 h-3.5 text-[#2563EB]" />
              <span>AI Operations Audit Timeline (Append-Only)</span>
            </h4>
            <button
              type="button"
              onClick={() => setShowAuditDrawer(false)}
              className="text-xs text-[#667085] hover:text-[#172033] cursor-pointer"
            >
              Close
            </button>
          </div>
          {aiActionLogs.length === 0 ? (
            <p className="text-xs text-[#667085] py-3">No AI action audit records logged yet.</p>
          ) : (
            <div className="max-h-60 overflow-y-auto divide-y divide-[#E5E7EB] dark:divide-slate-800 text-xs">
              {aiActionLogs.slice(0, 25).map((log) => (
                <div key={log.id} className="py-2 flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-0.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                          log.resultStatus === 'blocked' || log.resultStatus === 'denied'
                            ? 'bg-red-50 text-[#DC2626]'
                            : log.resultStatus === 'undone'
                              ? 'bg-amber-50 text-[#D97706]'
                              : 'bg-emerald-50 text-[#16A34A]'
                        }`}
                      >
                        {log.resultStatus || 'executed'}
                      </span>
                      <span className="font-semibold text-[#172033] dark:text-white truncate">
                        {log.intent || log.actionType || 'query'}
                      </span>
                      <span className="text-[11px] text-[#667085]">
                        by {log.actorEmail} ({log.actorRole || 'staff'})
                      </span>
                    </div>
                    <div className="text-[#344054] dark:text-slate-300 truncate">
                      Command: &ldquo;{log.prompt}&rdquo;
                    </div>
                    <div className="text-[11px] text-[#667085] dark:text-slate-400">
                      Result: {log.responseSummary}
                      {log.beforeState || log.afterState
                        ? ` · [${log.beforeState || '—'} → ${log.afterState || '—'}]`
                        : ''}
                    </div>
                  </div>
                  <span className="text-[10px] text-[#667085] whitespace-nowrap">
                    {formatKarachiTime(log.createdAt)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Left: Live Tables, Exports, Ready Commands */}
        <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-3.5 overflow-hidden">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[#172033] dark:text-white flex items-center gap-2 min-w-0">
              <Sparkles className="w-4 h-4 text-[#2563EB] shrink-0" />
              <span className="truncate">Live Floor &amp; Controls</span>
            </h3>
            <span className="text-[11px] font-bold text-[#2563EB] tabular-nums">
              {occupiedCount}/{tables.length} Busy
            </span>
          </div>

          <div className="rounded-lg bg-[#F8FAFC] dark:bg-slate-950/80 border border-[#E5E7EB] dark:border-slate-800 p-2.5 space-y-2">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {tables.map((tb) => {
                const active = resolveActiveOrderForTable(tb, orders);
                const isOcc = Boolean(active) || tb.status === 'occupied';
                return (
                  <button
                    key={tb.id}
                    type="button"
                    onClick={() =>
                      setInput(
                        isOcc
                          ? `Table ${tb.number} ka status batao`
                          : `Table number ${tb.number} par 2 bande baithe hain, ek zinger burger laga do aur kitchen ki parchi print kar do`,
                      )
                    }
                    className={`px-2 py-1 rounded-md text-[10px] font-bold whitespace-nowrap shrink-0 border cursor-pointer tabular-nums ${
                      isOcc
                        ? 'bg-red-50 dark:bg-rose-500/20 border-red-200 dark:border-rose-400/50 text-[#DC2626] dark:text-rose-200'
                        : 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-400/35 text-[#16A34A] dark:text-emerald-200'
                    }`}
                  >
                    T{tb.number} {isOcc ? `· ${formatPkr(active?.totalPkr || 0)}` : '· Free'}
                  </button>
                );
              })}
            </div>
          </div>

          {roleCaps.canViewSalesAndReports && (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => exportQuickPdf('daily')}
                className="h-8 px-3 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer transition"
              >
                <FileText className="w-3.5 h-3.5 shrink-0" />
                <span>Daily PDF</span>
              </button>
              <button
                type="button"
                onClick={() => exportQuickPdf('weekly')}
                className="h-8 px-3 rounded-lg bg-[#16A34A] hover:bg-emerald-700 text-white font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer transition"
              >
                <FileText className="w-3.5 h-3.5 shrink-0" />
                <span>Weekly PDF</span>
              </button>
            </div>
          )}

          <div className="space-y-1.5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#667085] dark:text-slate-400">
              Voice &amp; Text Quick Commands
            </div>
            <div className="max-h-72 overflow-y-auto space-y-1.5 pe-0.5">
              {EXAMPLE_COMMANDS.map((cmd) => (
                <button
                  key={cmd}
                  type="button"
                  onClick={() => setInput(cmd)}
                  className="w-full text-left px-2.5 py-2 rounded-lg bg-[#F8FAFC] dark:bg-slate-950/90 hover:bg-blue-50/70 dark:hover:bg-slate-800 border border-[#E5E7EB] dark:border-slate-800 hover:border-blue-300 text-[11px] text-[#172033] dark:text-blue-200 cursor-pointer leading-snug break-words transition"
                >
                  {cmd}
                </button>
              ))}
            </div>
          </div>

          <details className="text-xs text-[#667085] dark:text-slate-400">
            <summary className="cursor-pointer font-semibold text-[#344054] dark:text-slate-300 hover:text-[#172033]">
              Agent Operating Instructions
            </summary>
            <textarea
              rows={3}
              value={ownerInstructions}
              onChange={(e) => setOwnerInstructions(e.target.value)}
              className="mt-2 w-full px-3 py-2 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-xs text-[#172033] dark:text-white"
            />
          </details>
        </div>

        {/* Right: AI Command Workspace */}
        <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-4 flex flex-col h-[580px] sm:h-[620px] overflow-hidden">
          <div className="flex-1 overflow-y-auto space-y-3 pe-1">
            {messages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center px-4 space-y-3">
                <div className="w-14 h-14 rounded-2xl bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/35 text-[#2563EB] dark:text-blue-300 flex items-center justify-center">
                  <Bot className="w-7 h-7" />
                </div>
                <div className="space-y-1 max-w-md">
                  <div className="text-sm font-bold text-[#172033] dark:text-white">
                    Urdu, Roman Urdu &amp; English POS Operations Agent
                  </div>
                  <p className="text-xs text-[#667085] dark:text-slate-400 leading-relaxed">
                    Mic daba kar bolein ya command likhein. Clear POS, table, bill, aur kitchen commands instantly execute hoti hain, aur general management queries Gemini AI se handle hoti hain.
                  </p>
                </div>
              </div>
            ) : (
              messages.map((m) => (
                <div
                  key={m.id}
                  className={`rounded-xl p-3.5 text-xs leading-relaxed space-y-2.5 border ${
                    m.role === 'user'
                      ? 'bg-blue-50 dark:bg-blue-500/15 border-blue-200 dark:border-blue-500/30 text-[#172033] dark:text-white ms-6 sm:ms-12'
                      : 'bg-[#F8FAFC] dark:bg-slate-950/60 border-[#E5E7EB] dark:border-slate-800 text-[#172033] dark:text-slate-200 me-2 sm:me-10'
                  }`}
                >
                  {m.interpretedIntent && m.role === 'model' && (
                    <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-[#2563EB] dark:text-blue-300">
                      <Clock className="w-3 h-3" />
                      <span>Intent: {m.interpretedIntent}</span>
                    </div>
                  )}

                  <div className="whitespace-pre-wrap break-words">{m.text}</div>

                  {/* Interactive Preview / Confirmation / Disambiguation Card */}
                  {m.plan &&
                    (m.plan.status === 'needs_confirmation' ||
                      m.plan.status === 'needs_clarification') &&
                    !m.resolved && (
                      <div className="rounded-xl bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-500/40 p-3 space-y-2.5">
                        <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#D97706] uppercase">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          <span>
                            {m.plan.status === 'needs_clarification'
                              ? 'Select Option to Continue'
                              : 'Confirm Action Before Saving'}
                          </span>
                        </div>

                        {m.plan.matchedLines.length > 0 && (
                          <ul className="space-y-0.5 text-[11px] text-[#344054] dark:text-slate-300">
                            {m.plan.matchedLines.map((li) => (
                              <li key={li.lineId}>
                                • {li.quantity}x {li.name} — {formatPkr(li.lineTotalPkr)}
                              </li>
                            ))}
                          </ul>
                        )}

                        {m.plan.clarificationChoices && m.plan.clarificationChoices.length > 0 ? (
                          <div className="flex flex-wrap gap-1.5">
                            {m.plan.clarificationChoices.map((ch, i) => (
                              <button
                                key={i}
                                type="button"
                                disabled={loading}
                                onClick={() =>
                                  void runConfirmedPlan(m.id, ch.patchedAction, ch.label)
                                }
                                className="px-2.5 py-1.5 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-[11px] font-semibold cursor-pointer transition text-left"
                              >
                                <div>{ch.label}</div>
                                {ch.sublabel && (
                                  <div className="text-[10px] text-blue-100">{ch.sublabel}</div>
                                )}
                              </button>
                            ))}
                            <button
                              type="button"
                              onClick={() => cancelPendingPlan(m.id)}
                              className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-[#344054] text-[11px] font-semibold cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={loading}
                              onClick={() =>
                                void runConfirmedPlan(m.id, m.plan!.action, m.text)
                              }
                              className="h-8 px-3 rounded-lg bg-[#16A34A] hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Confirm &amp; Execute</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => cancelPendingPlan(m.id)}
                              className="h-8 px-3 rounded-lg bg-slate-100 hover:bg-slate-200 text-[#344054] text-xs font-semibold cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                  {/* Executed / Blocked / Denied Receipt Card */}
                  {m.executed && (
                    <div
                      className={`rounded-xl bg-white dark:bg-slate-900 border p-3 space-y-2 ${
                        m.executed.blocked || m.executed.denied
                          ? 'border-red-200 dark:border-rose-500/40'
                          : 'border-emerald-200 dark:border-emerald-500/35'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                            m.executed.blocked || m.executed.denied
                              ? 'bg-red-50 text-[#DC2626]'
                              : m.executed.duplicatePrevented
                                ? 'bg-amber-50 text-[#D97706]'
                                : 'bg-emerald-50 text-[#16A34A]'
                          }`}
                        >
                          {m.executed.blocked || m.executed.denied ? (
                            <XCircle className="w-3 h-3" />
                          ) : (
                            <CheckCircle2 className="w-3 h-3" />
                          )}
                          {m.executed.badge}
                        </span>
                        {typeof m.executed.totalPkr === 'number' && (
                          <span className="text-xs font-bold font-mono text-[#2563EB] dark:text-blue-400 tabular-nums">
                            {formatPkr(m.executed.totalPkr)}
                          </span>
                        )}
                      </div>

                      <div>
                        <div className="text-xs font-bold text-[#172033] dark:text-white">
                          {m.executed.title}
                        </div>
                        <div className="text-[11px] text-[#667085] dark:text-slate-400">
                          {m.executed.subtitle}
                        </div>
                      </div>

                      {m.executed.itemsSummary.length > 0 && (
                        <ul className="space-y-0.5 text-[11px] text-[#344054] dark:text-slate-300 border-t border-[#E5E7EB] dark:border-slate-800 pt-2">
                          {m.executed.itemsSummary.map((line, i) => (
                            <li key={i} className="break-words">
                              • {line}
                            </li>
                          ))}
                        </ul>
                      )}

                      {m.executed.printOutcome && (
                        <div
                          className={`text-[11px] rounded-lg px-2.5 py-1.5 border ${
                            m.executed.printOutcome.printerConnected
                              ? 'bg-emerald-50 border-emerald-200 text-[#16A34A]'
                              : 'bg-amber-50 border-amber-200 text-[#D97706]'
                          }`}
                        >
                          Print Status: {m.executed.printOutcome.message}
                        </div>
                      )}

                      {m.plan?.status === 'blocked' || m.executed.blocked ? (
                        m.plan?.clarificationChoices &&
                        m.plan.clarificationChoices.length > 0 &&
                        !m.resolved ? (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {m.plan.clarificationChoices.map((ch, idx) => (
                              <button
                                key={idx}
                                type="button"
                                onClick={() =>
                                  void runConfirmedPlan(m.id, ch.patchedAction, ch.label)
                                }
                                className="h-8 px-3 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                              >
                                {ch.label}
                              </button>
                            ))}
                          </div>
                        ) : null
                      ) : null}

                      <div className="flex flex-wrap gap-2 pt-1">
                        {m.executed.order && (
                          <>
                            <button
                              type="button"
                              onClick={() => void printOrderReceipts(m.executed!.order!, 'kitchen')}
                              className="h-8 px-2.5 rounded-lg bg-blue-50 dark:bg-blue-500/15 hover:bg-blue-100 border border-blue-200 dark:border-blue-500/35 text-[#2563EB] dark:text-blue-200 font-semibold text-[11px] inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <ChefHat className="w-3.5 h-3.5 shrink-0" />
                              <span>Kitchen Parchi</span>
                            </button>
                            {roleCaps.canPrintCustomerBill && (
                              <button
                                type="button"
                                onClick={() => void printOrderReceipts(m.executed!.order!, 'customer')}
                                className="h-8 px-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 hover:bg-emerald-100 border border-emerald-200 dark:border-emerald-500/35 text-[#16A34A] dark:text-emerald-200 font-semibold text-[11px] inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                <Printer className="w-3.5 h-3.5 shrink-0" />
                                <span>Customer Bill</span>
                              </button>
                            )}
                          </>
                        )}

                        {m.executed.undo && !m.undone && !m.executed.duplicatePrevented && (
                          <button
                            type="button"
                            onClick={() => void handleUndo(m.id, m.executed!)}
                            className="h-8 px-2.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200 text-[#D97706] font-semibold text-[11px] inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                            <span>Undo</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              ))
            )}
            <div ref={chatEndRef} />
          </div>

          {/* Voice + Text Command Bar */}
          <form onSubmit={handleSend} className="pt-3 mt-3 border-t border-[#E5E7EB] dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between gap-2 text-[11px] text-[#667085] dark:text-slate-400">
              <span className={listening ? 'text-[#DC2626] font-bold' : transcribing ? 'text-[#2563EB] font-bold' : ''}>
                {listening
                  ? `Listening 0:${String(recordSeconds).padStart(2, '0')} — Tap red Mic to send`
                  : transcribing
                    ? 'Transcribing voice command...'
                    : 'Tap Mic to speak or type command below'}
              </span>
              <button
                type="button"
                onClick={() => setVoiceLang((v) => (v === 'ur-PK' ? 'en-US' : 'ur-PK'))}
                className="px-2 py-0.5 rounded-md bg-[#F8FAFC] dark:bg-slate-800 border border-[#E5E7EB] dark:border-slate-700 text-[#2563EB] dark:text-blue-300 font-semibold cursor-pointer shrink-0"
              >
                Mic Lang: {voiceLang === 'ur-PK' ? 'Urdu / Mix' : 'English'}
              </button>
            </div>
            <div className="flex gap-2 items-center">
              <button
                type="button"
                disabled={transcribing || loading}
                onClick={() => void toggleVoiceCommand()}
                title={listening ? 'Stop & send voice command' : 'Record voice command'}
                className={`w-11 h-11 rounded-xl border flex items-center justify-center shrink-0 cursor-pointer transition disabled:opacity-50 ${
                  listening
                    ? 'bg-[#DC2626] text-white border-[#DC2626] animate-pulse'
                    : 'bg-blue-50 dark:bg-slate-800 hover:bg-blue-100 text-[#2563EB] dark:text-blue-300 border-blue-200 dark:border-slate-700'
                }`}
              >
                {listening ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
              </button>
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="e.g. Table 2, three guests, one zinger burger"
                className="flex-1 min-w-0 h-11 px-3.5 rounded-xl bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-xs text-[#172033] dark:text-white focus:border-[#2563EB] focus:outline-none"
              />
              <button
                type="submit"
                disabled={loading || transcribing || !input.trim()}
                className="h-11 px-4 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 transition"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{loading ? '...' : 'Run'}</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
