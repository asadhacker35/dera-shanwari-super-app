import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bike,
  Bot,
  CheckCircle2,
  CreditCard,
  FileText,
  History,
  ImagePlus,
  Mic,
  MicOff,
  MoreVertical,
  Printer,
  Radio,
  RotateCcw,
  Send,
  Settings2,
  ShieldCheck,
  Sparkles,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  XCircle,
} from 'lucide-react';
import {auth, db} from '../firebase';
import {doc, onSnapshot, runTransaction} from 'firebase/firestore';
import {
  canAccessInventoryRecords,
  isOrderAlreadyDeducted,
  isOrderAlreadyReversed,
  mergeRecipeTraining,
  planCancelledOrderRecipeReversal,
  planOrderRecipeDeduction,
  type InventoryAddLine,
  type MenuRecipe,
  type MenuRecipesMapDoc,
} from '../lib/inventoryRecipeEngine';
import type {StockMovement} from '../types';
import {useAdminData} from '../context/AdminDataContext';
import {aiReplyLanguageInstruction, readStoredLanguage} from '../lib/i18n';
import {
  answerAdminDailyQuestion,
  answerRestaurantQuestionLocally,
  classifyRiderLiveStatuses,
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
import {resolveOpeningCashPkr} from '../lib/businessDay';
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

interface PaymentVerifyResult {
  provider: string;
  amountPkr: number;
  tid: string;
  senderName?: string;
  recipientAccount?: string;
  timestampText?: string;
  verdict: 'verified_match' | 'amount_mismatch' | 'unclear' | 'suspicious';
  confidence: 'high' | 'medium' | 'low';
  explanation: string;
  matchedOrderId?: string;
  matchedOrderNumber?: string;
}

interface AiChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  interpretedIntent?: string;
  plan?: AgentPlan;
  executed?: ExecutedActionReceipt;
  paymentCheck?: PaymentVerifyResult;
  screenshotPreview?: string;
  undone?: boolean;
  resolved?: boolean;
}

type AiSubScreen = 'chat' | 'live' | 'verify_payment' | 'commands' | 'reports' | 'audit' | 'settings';

const DEFAULT_OWNER_INSTRUCTIONS =
  'Reply concisely only in English or Urdu script, matching the selected app language. Never reply in Roman Urdu. You have full live access to restaurant visitors, sales, staff access, orders, riders, customers, expenses, tables, and menu. Always require confirmation before granting/removing access or deleting any record.';

const EXAMPLE_COMMANDS = [
  'Add 5000 opening cash to the drawer.',
  'How many visitors and total orders today?',
  'Give ali@gmail.com counter and rider access.',
  'Remove access for staff member ali@gmail.com.',
  'Table 2 has 3 guests. Add 1 zinger burger and print the kitchen ticket.',
  'Which rider is free and which rider is out on delivery?',
  'Show pending EasyPaisa and JazzCash payments.',
  'Add a gas bill expense of 3500.',
  'What is today total sale? Make the daily PDF report.',
  'Delete the record for order #1024.',
  'Delete all old expenses.',
  'Chicken Pizza uses 200 gram cheese and 50 ml ketchup. Remember this recipe.',
  'Add 5 kilo cheese to inventory.',
  'Show the daily low-stock purchase list.',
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
    cashSessions,
    inventoryItems,
    stockMovements,
    attendance,
    riders,
    waiters,
    customers,
    authorizedEmails,
    riderAssignments,
    menuItems,
    tables,
    settings,
    aiActionLogs,
    businessCycle,
    safeSetDoc,
    safeUpdateDoc,
    safeDeleteDoc,
    assignRiderToOrder,
    grantOrUpdateStaffEmail,
    deleteOrderWithCleanup,
    deleteRiderProfile,
    deleteCustomerRecord,
    refreshOrdersNow,
    executeDirectPrint,
    printOrderReceipts,
    pushToast,
  } = useAdminData();

  const [subScreen, setSubScreen] = useState<AiSubScreen>('chat');
  const [menuOpen, setMenuOpen] = useState(false);
  const [ownerInstructions, setOwnerInstructions] = useState(DEFAULT_OWNER_INSTRUCTIONS);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [verifyingImage, setVerifyingImage] = useState(false);
  const [selectedOrderForVerify, setSelectedOrderForVerify] = useState('');
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [voiceLang, setVoiceLang] = useState<'ur-PK' | 'en-US'>('ur-PK');
  const [ttsEnabled, setTtsEnabled] = useState(true);
  const [messages, setMessages] = useState<AiChatMessage[]>([]);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const idempotencyGuardRef = useRef<CommandIdempotencyGuard>(new CommandIdempotencyGuard(60_000));

  const effectiveRole = adminProfile?.role || (isOwner ? 'owner' : 'cashier');
  const roleCaps = useMemo(
    () => getRoleCapabilities(effectiveRole, isOwner),
    [effectiveRole, isOwner],
  );

  const printerStatus: PrinterStatusInfo = useMemo(() => {
    const directHardwareReady = serialPrinterConnected || bridgeOnline;
    const modeLabel = serialPrinterConnected
      ? `USB (${serialPrinterName || 'Thermal'})`
      : bridgeOnline
        ? 'POS80 Bridge'
        : 'Manual Print';
    return {
      serialConnected: serialPrinterConnected,
      serialName: serialPrinterName,
      bridgeOnline,
      directHardwareReady,
      modeLabel,
    };
  }, [serialPrinterConnected, serialPrinterName, bridgeOnline]);

  const storagePort = useMemo(
    () => ({
      ...createFirestoreAgentStorage({
        printerStatus,
        ordersSnapshot: orders,
        authorizedEmailsSnapshot: authorizedEmails,
        waitersSnapshot: waiters,
        ridersSnapshot: riders,
        cashSessionsSnapshot: cashSessions,
        safeSetDoc,
        safeUpdateDoc,
        safeDeleteDoc,
        assignRiderToOrder,
        grantOrUpdateStaffEmail,
        deleteOrderWithCleanup,
        deleteRiderProfile,
        deleteCustomerRecord,
        refreshOrdersNow,
        executeDirectPrint,
        printOrderReceipts,
      }),
      // Recipe training save: maujooda menuRecipes doc transaction mein
      // parh kar merge, purani recipe overwrite nahi hoti.
      saveMenuRecipeTx: async ({
        dish,
        lines,
        actorEmail,
      }: {
        dish: {id: string; name: string};
        lines: MenuRecipe['ingredients'];
        actorEmail: string;
      }) => {
        try {
          const nowIso = new Date().toISOString();
          const recipe = await runTransaction(db, async (tx) => {
            const ref = doc(db, 'restaurantSettings', 'menuRecipes');
            const snap = await tx.get(ref);
            const data = (snap.exists() ? snap.data() : {}) as Partial<MenuRecipesMapDoc>;
            const recipes = data.recipes && typeof data.recipes === 'object' ? data.recipes : {};
            const merged = mergeRecipeTraining(recipes[dish.id], dish, lines, actorEmail, nowIso);
            tx.set(ref, {
              recipes: {...recipes, [dish.id]: merged},
              updatedAt: nowIso,
              updatedBy: actorEmail,
            });
            return merged;
          });
          return {ok: true, recipe};
        } catch (err) {
          return {ok: false, error: err instanceof Error ? err.message : 'The recipe could not be saved.'};
        }
      },
      // Inventory add: movement ID pehle se ho to duplicate, stock fresh
      // parh kar delta lagta hai, purana snapshot overwrite nahi karta.
      addInventoryStockTx: async ({
        lines,
        movements,
        actorEmail,
      }: {
        lines: InventoryAddLine[];
        movements: StockMovement[];
        actorEmail: string;
      }) => {
        try {
          const nowIso = new Date().toISOString();
          let duplicate = false;
          await runTransaction(db, async (tx) => {
            const movementRefs = movements.map((m) => doc(db, 'stockMovements', m.id));
            const movementSnaps = await Promise.all(movementRefs.map((r) => tx.get(r)));
            if (movementSnaps.some((snap) => snap.exists())) {
              duplicate = true;
              return;
            }
            const deltaByItem = new Map<string, number>();
            for (const l of lines) {
              deltaByItem.set(l.inventoryItemId, (deltaByItem.get(l.inventoryItemId) || 0) + l.deltaInStockUnit);
            }
            const itemIds = Array.from(deltaByItem.keys());
            const itemRefs = itemIds.map((id) => doc(db, 'inventoryItems', id));
            const itemSnaps = await Promise.all(itemRefs.map((r) => tx.get(r)));
            for (let i = 0; i < itemIds.length; i += 1) {
              if (!itemSnaps[i].exists()) {
                throw new Error('The inventory item no longer exists, so nothing was added.');
              }
              const current = Number((itemSnaps[i].data() as {currentStock?: number}).currentStock) || 0;
              tx.update(itemRefs[i], {
                currentStock: Number((current + (deltaByItem.get(itemIds[i]) || 0)).toFixed(3)),
                updatedAt: nowIso,
              });
            }
            for (let i = 0; i < movements.length; i += 1) {
              tx.set(movementRefs[i], {...(movements[i] as unknown as Record<string, unknown>), actorEmail});
            }
          });
          return {ok: true, duplicate};
        } catch (err) {
          return {ok: false, error: err instanceof Error ? err.message : 'The inventory could not be added.'};
        }
      },
    }),
    [
      printerStatus,
      orders,
      authorizedEmails,
      waiters,
      riders,
      cashSessions,
      safeSetDoc,
      safeUpdateDoc,
      safeDeleteDoc,
      assignRiderToOrder,
      grantOrUpdateStaffEmail,
      deleteOrderWithCleanup,
      deleteRiderProfile,
      deleteCustomerRecord,
      refreshOrdersNow,
      executeDirectPrint,
      printOrderReceipts,
    ],
  );

  // Recipe minus automatic: order tayyar/complete ho to recipe quantity
  // inventory se aik dafa minus, cancel ho to aik dafa wapas. Sirf Admin
  // screen par chalta hai, Counter/Waiter ko record nahi milta. Unique
  // order ID marker aur deterministic movement ID duplicate rokta hai.
  const recipeAutoRef = useRef<Set<string>>(new Set());
  const [menuRecipes, setMenuRecipes] = useState<Record<string, MenuRecipe>>({});
  useEffect(() => {
    if (!canAccessInventoryRecords(effectiveRole, isOwner)) return;
    return onSnapshot(
      doc(db, 'restaurantSettings', 'menuRecipes'),
      (snap) => {
        const data = (snap.exists() ? snap.data() : {}) as Partial<MenuRecipesMapDoc>;
        if (data.recipes && typeof data.recipes === 'object') setMenuRecipes(data.recipes);
      },
      () => {},
    );
  }, [effectiveRole, isOwner]);

  useEffect(() => {
    if (!canAccessInventoryRecords(effectiveRole, isOwner)) return;
    if (Object.keys(menuRecipes).length === 0 || inventoryItems.length === 0) return;
    const actorEmail = user?.email || adminProfile?.email || 'admin';
    const nowIso = new Date().toISOString();
    const candidates = orders
      .filter((o) => {
        const st = String(o.status || '').toLowerCase();
        if (!['ready', 'dispatched', 'delivered', 'completed', 'cancelled', 'rejected'].includes(st)) return false;
        // Pehle se minus/wapas ho chuka order slot na khaye, warna 30 se
        // zyada order walay din purana actionable order reh jata tha.
        if (st === 'cancelled' || st === 'rejected') {
          return isOrderAlreadyDeducted(o.id, stockMovements) && !isOrderAlreadyReversed(o.id, stockMovements);
        }
        return !isOrderAlreadyDeducted(o.id, stockMovements);
      })
      .slice(0, 30);
    for (const order of candidates) {
      const key = `${order.id}:${order.status}`;
      if (recipeAutoRef.current.has(key)) continue;
      const status = String(order.status || '').toLowerCase();
      const plan =
        status === 'cancelled' || status === 'rejected'
          ? planCancelledOrderRecipeReversal({
              order,
              inventoryItems,
              stockMovements,
              actorEmail,
              nowIso,
            })
          : planOrderRecipeDeduction({
              order,
              recipes: menuRecipes,
              inventoryItems,
              stockMovements,
              actorEmail,
              nowIso,
            });
      if (plan.movements.length === 0) {
        // Recipe abhi train nahi, unit galat, ya reversal ka deduction
        // snapshot abhi nahi aaya: key band na karo, data badle to dobara
        // koshish hogi. Sirf duplicate pakka band hai.
        if (plan.status === 'duplicate_blocked') recipeAutoRef.current.add(key);
        continue;
      }
      recipeAutoRef.current.add(key);
      void (async () => {
        try {
          await runTransaction(db, async (tx) => {
            const movementRefs = plan.movements.map((m) => doc(db, 'stockMovements', m.id));
            const movementSnaps = await Promise.all(movementRefs.map((r) => tx.get(r)));
            if (movementSnaps.some((snap) => snap.exists())) {
              throw new Error('Recipe movement already exists.');
            }
            const itemRefs = plan.movements.map((m) => doc(db, 'inventoryItems', m.inventoryItemId));
            const itemSnaps = await Promise.all(itemRefs.map((r) => tx.get(r)));
            for (let i = 0; i < plan.movements.length; i += 1) {
              if (!itemSnaps[i].exists()) {
                throw new Error('Inventory item missing, recipe stock not changed.');
              }
              const current =
                Number((itemSnaps[i].data() as {currentStock?: number}).currentStock) || 0;
              tx.update(itemRefs[i], {
                currentStock: Number((current + plan.movements[i].quantityDelta).toFixed(3)),
                updatedAt: nowIso,
              });
              tx.set(
                movementRefs[i],
                plan.movements[i] as unknown as Record<string, unknown>,
              );
            }
          });
        } catch {
          recipeAutoRef.current.delete(key);
        }
      })();
    }
  }, [orders, menuRecipes, inventoryItems, stockMovements, effectiveRole, isOwner, user, adminProfile]);

  const todayKey = getKarachiDateKey();
  const weekCutoffKey = useMemo(
    () => getKarachiDateKey(new Date(Date.now() - 6 * 86_400_000)),
    [],
  );
  const monthCutoffKey = useMemo(
    () => getKarachiDateKey(new Date(Date.now() - 29 * 86_400_000)),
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
  const monthTableStats = useMemo(
    () => computeTablePeriodStats(tables, orders, monthCutoffKey, todayKey),
    [tables, orders, monthCutoffKey, todayKey],
  );

  const riderStatuses = useMemo(
    () => classifyRiderLiveStatuses(riders, orders),
    [riders, orders],
  );

  const pendingDigitalPayments = useMemo(
    () =>
      orders.filter((o) => {
        if (o.status === 'cancelled') return false;
        const pm = (o.paymentMethod || '').toLowerCase();
        const isDigital =
          pm.includes('easy') ||
          pm.includes('jazz') ||
          pm.includes('bank') ||
          Boolean(o.paymentProofDataUrl) ||
          Boolean(o.transactionId);
        return isDigital && (o.paymentStatus !== 'paid' || o.paymentVerificationStatus === 'pending_verification');
      }),
    [orders],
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

  const exportQuickPdf = useCallback(
    (mode: 'daily' | 'weekly' | 'monthly') => {
      if (!roleCaps.canViewSalesAndReports) {
        pushToast('error', `Permission denied: "${effectiveRole}" role cannot export sales reports.`);
        return;
      }
      const startKey =
        mode === 'monthly' ? monthCutoffKey : mode === 'weekly' ? weekCutoffKey : todayKey;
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

      const titleMap = {
        daily: 'DAILY OPERATIONS & 4-DEPT REPORT',
        weekly: 'WEEKLY OPERATIONS & 4-DEPT REPORT',
        monthly: 'MONTHLY OPERATIONS & 4-DEPT REPORT',
      };

      generateOperationsPdfReport({
        title: titleMap[mode],
        periodLabel: mode === 'daily' ? todayKey : `${startKey} to ${todayKey}`,
        settings,
        orders: filteredOrders,
        expenses: filteredExpenses,
        attendance: filteredAttendance,
        inventory: inventoryItems,
        movements: stockMovements,
        estimatedCogsPkr: cogs,
        menuItems,
        tableStats:
          mode === 'monthly'
            ? monthTableStats
            : mode === 'weekly'
              ? weekTableStats
              : todayTableStats,
      });
      pushToast('success', `${mode[0].toUpperCase() + mode.slice(1)} PDF report downloaded.`);
    },
    [
      roleCaps.canViewSalesAndReports,
      effectiveRole,
      monthCutoffKey,
      weekCutoffKey,
      todayKey,
      orders,
      expenses,
      attendance,
      menuItems,
      settings,
      inventoryItems,
      stockMovements,
      monthTableStats,
      weekTableStats,
      todayTableStats,
      pushToast,
    ],
  );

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
      rec.onend = () => setListening(false);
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
          audio: {echoCancellation: true, noiseSuppression: true, autoGainControl: true},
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
          if (ev.data && ev.data.size > 0) audioChunksRef.current.push(ev.data);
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
        recordTimerRef.current = setInterval(() => setRecordSeconds((s) => s + 1), 1000);
        return;
      } catch {
        // Fallback to Web Speech
      }
    }

    startBrowserSpeechFallback();
  };

  const handlePaymentScreenshotUpload = async (file: File, orderIdOverride?: string) => {
    if (!file) return;
    setVerifyingImage(true);
    setSubScreen('chat');
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read payment screenshot.'));
        reader.readAsDataURL(file);
      });
      const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
      const targetOrder =
        (orderIdOverride ? orders.find((o) => o.id === orderIdOverride) : undefined) ||
        (selectedOrderForVerify ? orders.find((o) => o.id === selectedOrderForVerify) : undefined) ||
        pendingDigitalPayments[0];

      setMessages((prev) => [
        ...prev,
        {
          id: `msg_${Date.now()}_img`,
          role: 'user',
          text: targetOrder
            ? `Verify payment screenshot for #${targetOrder.orderNumber} (${formatPkr(targetOrder.totalPkr)})`
            : 'Verify EasyPaisa / JazzCash / Bank payment screenshot',
          screenshotPreview: dataUrl,
        },
      ]);

      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Sign in online to verify payment screenshots with AI.');

      const res = await safeApiJsonFetch<PaymentVerifyResult>('/api/ai/verify-payment', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          imageBase64: base64,
          mimeType: file.type || 'image/jpeg',
          expectedAmountPkr: targetOrder?.totalPkr,
          expectedAccount:
            targetOrder?.paymentMethod?.toLowerCase().includes('jazz')
              ? settings.jazzcashNumber
              : settings.easypaisaNumber,
          orderNumber: targetOrder?.orderNumber,
        }),
      });

      if (!res.ok || !res.data) {
        throw new Error(res.error || 'Could not analyze screenshot.');
      }

      const check: PaymentVerifyResult = {
        ...res.data,
        matchedOrderId: targetOrder?.id,
        matchedOrderNumber: targetOrder?.orderNumber,
      };
      setMessages((prev) => [
        ...prev,
        {
          id: `msg_${Date.now()}_payres`,
          role: 'model',
          text: check.explanation,
          paymentCheck: check,
        },
      ]);
      speakReply(check.explanation);
      setTimeout(() => chatEndRef.current?.scrollIntoView({behavior: 'smooth'}), 80);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Payment screenshot verification failed.');
    } finally {
      setVerifyingImage(false);
    }
  };

  const runConfirmedPlan = async (
    messageId: string,
    overrideAction: AiPosAction,
    originalPrompt: string,
  ) => {
    setLoading(true);
    try {
      const evaluated = evaluateAgentActionPlan({
        action: {...overrideAction, confirmed: true},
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
        expenses,
        authorizedEmails,
        customers,
        settings,
        inventoryItems,
      });

      const readyPlan: AgentPlan =
        evaluated.status === 'needs_confirmation' ? {...evaluated, status: 'ready'} : evaluated;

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

      if (executed.pdfExportRequest) {
        exportQuickPdf(executed.pdfExportRequest.period);
      }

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
      setTimeout(() => chatEndRef.current?.scrollIntoView({behavior: 'smooth'}), 80);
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
          text: 'Action cancelled. No changes were made.',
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
        if (receipt.idempotencyKey) idempotencyGuardRef.current.clear(receipt.idempotencyKey);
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

    setSubScreen('chat');
    setInput('');
    const userMsgId = `msg_${Date.now()}_u`;
    setMessages((prev) => [...prev, {id: userMsgId, role: 'user', text: prompt}]);
    setLoading(true);

    const dailyAnswer = answerAdminDailyQuestion({
      prompt,
      role: effectiveRole,
      isOwner,
      orders,
      inventoryItems,
      todayKey,
    });
    if (dailyAnswer) {
      setMessages((prev) => [
        ...prev,
        {
          id: `msg_${Date.now()}_daily`,
          role: 'model',
          text: dailyAnswer.text,
          interpretedIntent: `Admin daily (${dailyAnswer.kind}, local hisaab)`,
        },
      ]);
      speakReply(dailyAnswer.text);
      setLoading(false);
      setTimeout(() => chatEndRef.current?.scrollIntoView({behavior: 'smooth'}), 80);
      return;
    }

    const localParsedAction = parseLocalPosCommand(prompt, menuItems, tables, orders, inventoryItems);

    try {
      let aiReply = '';
      let interpretedIntent = '';
      let confidence: 'high' | 'medium' | 'low' = 'high';
      let requiresConfirmation = false;
      let confirmationPrompt: string | undefined;
      let chosenAction: AiPosAction | undefined;

      if (isDeterministicFastPathEligible(localParsedAction) && localParsedAction) {
        chosenAction = localParsedAction;
        interpretedIntent = `Fast-Path (${localParsedAction.type})`;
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
                    ...(roleCaps.canViewSalesAndReports
                      ? {totalPkr: activeOrder.totalPkr, paymentStatus: activeOrder.paymentStatus}
                      : {}),
                  }
                : null,
            };
          });

          const dineInToday = todayOrders.filter((o) => o.orderType === 'dine_in');
          const takeawayToday = todayOrders.filter((o) => o.orderType === 'takeaway');
          const deliveryToday = todayOrders.filter((o) => o.orderType === 'delivery');
          const dineInGuestsToday = dineInToday.reduce((sum, o) => sum + Math.max(1, Number(o.guestCount) || 1), 0);
          const uniqueCustomerKeys = new Set<string>();
          for (const ord of todayOrders) {
            const key = (ord.customerPhone || ord.customerName || ord.tableLabel || ord.id).trim().toLowerCase();
            if (key) uniqueCustomerKeys.add(key);
          }
          const todayVisitors = {
            totalTodayOrders: todayOrders.length,
            dineInOrdersToday: dineInToday.length,
            takeawayOrdersToday: takeawayToday.length,
            deliveryOrdersToday: deliveryToday.length,
            dineInGuestsToday,
            uniqueCustomersToday: uniqueCustomerKeys.size,
            estimatedVisitorsToday: dineInGuestsToday + takeawayToday.length + deliveryToday.length,
            totalRegisteredCustomers: customers.length,
            websiteLoggedInCustomers: customers.filter((c) => c.websiteLoggedIn).length,
          };

          const contextSnapshot = {
            timezone: 'Asia/Karachi',
            todayKey,
            weekRange: `${weekCutoffKey} to ${todayKey}`,
            operatorRole: effectiveRole,
            isSuperAdmin: isOwner,
            printerConnected: printerStatus.directHardwareReady,
            printerMode: printerStatus.modeLabel,
            openingCash: {
              settingsOpeningCashPkr: Number(settings.openingCashPkr) || 0,
              activeOpeningCashPkr: resolveOpeningCashPkr(settings, cashSessions),
              hasOpenCashSession: cashSessions.some((s) => s.status === 'open'),
            },
            todayVisitors,
            menuCatalog,
            liveTables,
            riders: riderStatuses.map((rs) => ({
              id: rs.rider.id,
              name: rs.rider.name,
              status: rs.rider.status,
              liveState: rs.state,
              liveStateLabel: rs.stateLabel,
              isOnline: rs.rider.isOnline,
              activeOrderNumber: rs.activeOrder?.orderNumber || null,
            })),
            waiters: waiters.slice(0, 30).map((w) => ({
              id: w.id,
              name: w.name,
              status: w.status,
            })),
            riderAssignmentsSummary: {
              totalAssignments: riderAssignments.length,
              activeAssignments: riderAssignments.filter((a) =>
                ['assigned', 'accepted', 'arrived_restaurant', 'picked_up', 'arrived_customer'].includes(a.status),
              ).length,
              deliveredAssignments: riderAssignments.filter((a) => a.status === 'delivered').length,
            },
            pendingDigitalPayments: pendingDigitalPayments.slice(0, 15).map((o) => ({
              id: o.id,
              orderNumber: o.orderNumber,
              paymentMethod: o.paymentMethod,
              ...(roleCaps.canViewSalesAndReports ? {totalPkr: o.totalPkr} : {}),
              hasProof: Boolean(o.paymentProofDataUrl),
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
                ...(roleCaps.canViewSalesAndReports
                  ? {totalPkr: o.totalPkr, paymentStatus: o.paymentStatus}
                  : {}),
                itemsSummary: o.items.map((i) => `${i.quantity}x ${i.name}`).join(', '),
                createdAt: formatKarachiTime(o.createdAt),
              })),
            recentOrders: orders.slice(0, 35).map((o) => ({
              id: o.id,
              orderNumber: o.orderNumber,
              orderType: o.orderType,
              status: o.status,
              tableLabel: o.tableLabel || null,
              riderName: o.riderName || null,
              ...(roleCaps.canViewSalesAndReports
                ? {totalPkr: o.totalPkr, paymentStatus: o.paymentStatus, paymentMethod: o.paymentMethod}
                : {}),
              dateKey: getKarachiDateKey(o.createdAt ?? ''),
            })),
            ...(roleCaps.canViewSalesAndReports
              ? {
                  authorizedEmails: authorizedEmails.slice(0, 50).map((acc) => ({
                    name: acc.name,
                    role: acc.role,
                    roles: acc.roles || [acc.role],
                    status: acc.status,
                    active: acc.active,
                  })),
                  customers: customers.slice(0, 40).map((c) => ({
                    id: c.id,
                    totalOrders: c.totalOrders,
                    khataBalancePkr: c.khataBalancePkr || 0,
                    websiteLoggedIn: Boolean(c.websiteLoggedIn),
                  })),
                  recentExpenses: expenses.slice(0, 30).map((e) => ({
                    id: e.id,
                    title: e.title,
                    category: e.category,
                    amountPkr: e.amountPkr,
                    dateKey: e.dateKey,
                  })),
                  departmentSales: todayDeptSales.map((d) => ({
                    department: d.department,
                    totalQty: d.totalQty,
                    totalSalesPkr: d.totalSalesPkr,
                    sharePercent: d.sharePercent,
                  })),
                  totals: {
                    todayOrdersCount: todayOrders.length,
                    todayNetSalesPkr: todayOrders.reduce((s, o) => s + o.totalPkr, 0),
                    todayGuestsServed: Math.max(
                      todayTableStats.reduce((s, t) => s + t.guestsCount, 0),
                      dineInGuestsToday,
                    ),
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
            ...(roleCaps.canViewSalesAndReports
              ? {
                  lowStockItems: inventoryItems
                    .filter((i) => i.currentStock <= i.minThreshold)
                    .map((i) => ({name: i.name, current: i.currentStock, min: i.minThreshold, unit: i.unit})),
                }
              : {}),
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
              ownerInstructions: `${ownerInstructions}\n${aiReplyLanguageInstruction(readStoredLanguage())}`,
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
          } else if (result.serverUnavailable || result.isStaticHost) {
            aiReply = answerRestaurantQuestionLocally({
              prompt,
              isOwner,
              canViewSalesAndReports: roleCaps.canViewSalesAndReports,
              orders,
              tables,
              expenses,
              riders,
              customers,
              authorizedEmails,
              settings,
              cashSessions,
              todayKey,
            });
            interpretedIntent = 'Built-in Local Restaurant Assistant';
          } else {
            throw new Error(result.error || 'AI request failed');
          }
        } else if (localParsedAction) {
          chosenAction = localParsedAction;
        } else {
          aiReply = answerRestaurantQuestionLocally({
            prompt,
            isOwner,
            canViewSalesAndReports: roleCaps.canViewSalesAndReports,
            orders,
            tables,
            expenses,
            riders,
            customers,
            authorizedEmails,
            settings,
            cashSessions,
            todayKey,
          });
          interpretedIntent = 'Built-in Local Restaurant Assistant';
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
        expenses,
        authorizedEmails,
        customers,
        settings,
        inventoryItems,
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

      if (executed.pdfExportRequest) {
        exportQuickPdf(executed.pdfExportRequest.period);
      }

      const finalReply =
        executed.blocked || executed.denied || executed.duplicatePrevented
          ? `${executed.title}: ${executed.subtitle}`
          : finalAction.type === 'none'
            ? aiReply || 'Done.'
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
      setTimeout(() => chatEndRef.current?.scrollIntoView({behavior: 'smooth'}), 80);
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
  const freeRidersCount = riderStatuses.filter((rs) => rs.state === 'free').length;

  const subScreenTitles: Record<Exclude<AiSubScreen, 'chat'>, string> = {
    live: 'Live Floor & Riders',
    verify_payment: 'Verify Payment Screenshot',
    commands: 'Quick Commands',
    reports: 'Reports & PDF Export',
    audit: `AI Audit Log (${aiActionLogs.length})`,
    settings: 'Voice & Printer Settings',
  };

  // --- DEDICATED SUB-SCREENS (with clean Back button) ---
  if (subScreen !== 'chat') {
    return (
      <div className="space-y-4">
        <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl p-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setSubScreen('chat')}
              className="h-9 px-3 rounded-lg bg-[var(--ds-surface-2)] hover:bg-[var(--ds-border)] text-[var(--ds-text)] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Chat</span>
            </button>
            <h2 className="text-sm font-bold text-[var(--ds-text)] truncate">
              {subScreenTitles[subScreen]}
            </h2>
          </div>
          <span className="text-[11px] font-semibold text-[var(--ds-muted)] shrink-0">
            {isOnline ? 'Live' : `Offline (${pendingSyncCount})`}
          </span>
        </div>

        {subScreen === 'live' && (
          <div className="space-y-4">
            {/* Live Riders Section */}
            <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[var(--ds-text)] flex items-center gap-2">
                  <Bike className="w-4 h-4 text-[var(--ds-accent)]" />
                  <span>Live Riders Status</span>
                </h3>
                <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                  {freeRidersCount} Free / {riderStatuses.length} Total
                </span>
              </div>
              {riderStatuses.length === 0 ? (
                <p className="text-xs text-[var(--ds-muted)]">No riders registered yet.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {riderStatuses.map((rs) => (
                    <div
                      key={rs.rider.id}
                      className="rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-2)] p-3 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-[var(--ds-text)] truncate">{rs.rider.name}</div>
                        <div className="text-[11px] text-[var(--ds-muted)]">{rs.rider.phone}</div>
                        {rs.activeOrder && (
                          <div className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 mt-0.5 truncate">
                            #{rs.activeOrder.orderNumber} · {formatPkr(rs.activeOrder.totalPkr)}
                          </div>
                        )}
                      </div>
                      <div className="flex flex-col items-end gap-1.5 shrink-0">
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                            rs.state === 'free'
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : rs.state === 'picked_up'
                                ? 'bg-blue-500/15 text-blue-700 dark:text-blue-300'
                                : rs.state === 'assigned'
                                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                  : 'bg-slate-500/15 text-[var(--ds-muted)]'
                          }`}
                        >
                          {rs.state === 'free'
                            ? 'FREE'
                            : rs.state === 'picked_up'
                              ? 'ON DELIVERY'
                              : rs.state === 'assigned'
                                ? 'ASSIGNED'
                                : 'OFFLINE'}
                        </span>
                        {rs.state === 'free' && (
                          <button
                            type="button"
                            onClick={() => void sendCommand(`Rider ${rs.rider.name} ko delivery order assign kar do`)}
                            className="px-2.5 py-1 rounded-lg bg-[var(--ds-accent)] text-white text-[11px] font-bold cursor-pointer"
                          >
                            Assign Order
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Live Tables Section */}
            <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[var(--ds-text)]">Live Dining Tables</h3>
                <span className="text-xs font-bold text-[var(--ds-accent)]">
                  {occupiedCount}/{tables.length} Occupied
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                {tables.map((tb) => {
                  const active = resolveActiveOrderForTable(tb, orders);
                  const isOcc = Boolean(active) || tb.status === 'occupied';
                  return (
                    <button
                      key={tb.id}
                      type="button"
                      onClick={() => {
                        setInput(
                          isOcc
                            ? `Show the status of table ${tb.number}`
                            : `Table ${tb.number} has 2 guests, `,
                        );
                        setSubScreen('chat');
                      }}
                      className={`p-2.5 rounded-xl border text-left cursor-pointer transition ${
                        isOcc
                          ? 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300'
                          : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                      }`}
                    >
                      <div className="text-xs font-bold">Table {tb.number}</div>
                      <div className="text-[11px] mt-0.5 tabular-nums">
                        {isOcc ? formatPkr(active?.totalPkr || 0) : 'Free'}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Pending Digital Payments */}
            <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[var(--ds-text)] flex items-center gap-2">
                  <CreditCard className="w-4 h-4 text-[var(--ds-accent)]" />
                  <span>Pending EasyPaisa / JazzCash / Bank ({pendingDigitalPayments.length})</span>
                </h3>
              </div>
              {pendingDigitalPayments.length === 0 ? (
                <p className="text-xs text-[var(--ds-muted)]">All digital payments are verified.</p>
              ) : (
                <div className="space-y-2">
                  {pendingDigitalPayments.slice(0, 8).map((o) => (
                    <div
                      key={o.id}
                      className="rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface-2)] p-3 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-[var(--ds-text)]">
                          #{o.orderNumber} · {o.paymentMethod} · {formatPkr(o.totalPkr)}
                        </div>
                        <div className="text-[11px] text-[var(--ds-muted)]">
                          {o.customerName}
                          {o.transactionId ? ` · TID: ${o.transactionId}` : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void sendCommand(`Approve ${o.paymentMethod} payment for ${o.orderNumber}`)}
                        className="h-8 px-3 rounded-lg bg-emerald-600 text-white text-xs font-bold cursor-pointer"
                      >
                        Approve Paid
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {subScreen === 'verify_payment' && (
          <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl p-4 space-y-4">
            <div>
              <h3 className="text-sm font-bold text-[var(--ds-text)]">
                AI EasyPaisa / JazzCash / Bank Screenshot Verifier
              </h3>
              <p className="text-xs text-[var(--ds-muted)] mt-1">
                Select an unpaid digital order (optional) and upload the customer receipt screenshot. AI reads amount, TID, and account match automatically.
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-[var(--ds-text)]">Match Against Order</label>
              <select
                value={selectedOrderForVerify}
                onChange={(e) => setSelectedOrderForVerify(e.target.value)}
                className="w-full h-10 rounded-lg bg-[var(--ds-surface-2)] border border-[var(--ds-border)] px-3 text-xs text-[var(--ds-text)]"
              >
                <option value="">Auto-match latest pending online order</option>
                {pendingDigitalPayments.map((o) => (
                  <option key={o.id} value={o.id}>
                    #{o.orderNumber} · {o.paymentMethod} · {formatPkr(o.totalPkr)} ({o.customerName})
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={verifyingImage}
              className="w-full h-12 rounded-xl bg-[var(--ds-accent)] text-white font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <ImagePlus className="w-4 h-4" />
              <span>{verifyingImage ? 'Analyzing Screenshot...' : 'Upload Payment Screenshot'}</span>
            </button>
          </div>
        )}

        {subScreen === 'commands' && (
          <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl p-4 space-y-2">
            <p className="text-xs text-[var(--ds-muted)] mb-2">
              Tap any English or Urdu command to run it immediately:
            </p>
            {EXAMPLE_COMMANDS.map((cmd) => (
              <button
                key={cmd}
                type="button"
                onClick={() => void sendCommand(cmd)}
                className="w-full text-left px-3.5 py-2.5 rounded-xl bg-[var(--ds-surface-2)] hover:bg-[var(--ds-border)] border border-[var(--ds-border)] text-xs font-medium text-[var(--ds-text)] cursor-pointer transition"
              >
                {cmd}
              </button>
            ))}
          </div>
        )}

        {subScreen === 'reports' && (
          <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl p-4 space-y-3">
            <h3 className="text-sm font-bold text-[var(--ds-text)]">One-Tap Operations &amp; Sales PDF</h3>
            {!roleCaps.canViewSalesAndReports ? (
              <p className="text-xs text-red-600 dark:text-red-400">
                Financial &amp; PDF reports are locked to Super Admin only.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <button
                  type="button"
                  onClick={() => exportQuickPdf('daily')}
                  className="h-12 px-4 rounded-xl bg-blue-600 text-white font-bold text-xs inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <FileText className="w-4 h-4" />
                  <span>Daily Report PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => exportQuickPdf('weekly')}
                  className="h-12 px-4 rounded-xl bg-emerald-600 text-white font-bold text-xs inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <FileText className="w-4 h-4" />
                  <span>Weekly Report PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => exportQuickPdf('monthly')}
                  className="h-12 px-4 rounded-xl bg-slate-900 dark:bg-slate-700 text-white font-bold text-xs inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <FileText className="w-4 h-4" />
                  <span>Monthly Report PDF</span>
                </button>
              </div>
            )}
          </div>
        )}

        {subScreen === 'audit' && (
          <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl p-4 space-y-2.5">
            {aiActionLogs.length === 0 ? (
              <p className="text-xs text-[var(--ds-muted)] py-4 text-center">No AI actions logged yet.</p>
            ) : (
              <div className="divide-y divide-[var(--ds-border)] text-xs">
                {aiActionLogs.slice(0, 30).map((log) => (
                  <div key={log.id} className="py-2.5 flex items-start justify-between gap-2">
                    <div className="space-y-0.5 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="px-1.5 py-0.5 rounded bg-[var(--ds-surface-2)] text-[10px] font-bold uppercase text-[var(--ds-text)]">
                          {log.resultStatus || 'executed'}
                        </span>
                        <span className="font-bold text-[var(--ds-text)] truncate">
                          {log.intent || log.actionType || 'query'}
                        </span>
                      </div>
                      <div className="text-[var(--ds-muted)] truncate">&ldquo;{log.prompt}&rdquo;</div>
                      <div className="text-[11px] text-[var(--ds-muted)]">{log.responseSummary}</div>
                    </div>
                    <span className="text-[10px] text-[var(--ds-muted)] whitespace-nowrap">
                      {formatKarachiTime(log.createdAt)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {subScreen === 'settings' && (
          <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-bold text-[var(--ds-text)]">Thermal Printer</div>
                <div className="text-[11px] text-[var(--ds-muted)]">{printerStatus.modeLabel}</div>
              </div>
              <button
                type="button"
                onClick={() => void connectDirectPrinter()}
                className="h-9 px-3 rounded-lg bg-[var(--ds-surface-2)] border border-[var(--ds-border)] text-xs font-bold text-[var(--ds-text)] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Connect Printer</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--ds-border)]">
              <div>
                <div className="text-xs font-bold text-[var(--ds-text)]">Voice Language &amp; Spoken Reply</div>
                <div className="text-[11px] text-[var(--ds-muted)]">Urdu / English</div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setVoiceLang((v) => (v === 'ur-PK' ? 'en-US' : 'ur-PK'))}
                  className="h-9 px-3 rounded-lg bg-[var(--ds-surface-2)] border border-[var(--ds-border)] text-xs font-bold text-[var(--ds-text)] cursor-pointer"
                >
                  {voiceLang === 'ur-PK' ? 'اردو' : 'English'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next = !ttsEnabled;
                    setTtsEnabled(next);
                    if (!next && typeof window !== 'undefined' && 'speechSynthesis' in window) {
                      window.speechSynthesis.cancel();
                    }
                  }}
                  className="h-9 px-3 rounded-lg bg-[var(--ds-surface-2)] border border-[var(--ds-border)] text-xs font-bold text-[var(--ds-text)] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {ttsEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                  <span>{ttsEnabled ? 'Voice ON' : 'Muted'}</span>
                </button>
              </div>
            </div>

            <div className="space-y-1.5 pt-2 border-t border-[var(--ds-border)]">
              <label className="text-xs font-bold text-[var(--ds-text)]">Owner Instructions</label>
              <textarea
                rows={3}
                value={ownerInstructions}
                onChange={(e) => setOwnerInstructions(e.target.value)}
                className="w-full rounded-lg bg-[var(--ds-surface-2)] border border-[var(--ds-border)] p-2.5 text-xs text-[var(--ds-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ds-accent)]/30"
              />
            </div>

            <div className="text-[11px] text-[var(--ds-muted)] flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[var(--ds-accent)]" />
              <span>
                Active Role: <strong className="uppercase">{effectiveRole}</strong> ·{' '}
                {isOnline ? 'Firebase Synced' : `Offline Queue (${pendingSyncCount})`}
              </span>
            </div>
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void handlePaymentScreenshotUpload(f);
          }}
        />
      </div>
    );
  }

  // --- MAIN CLEAN FULL-HEIGHT CHATBOT SCREEN ---
  return (
    <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-2xl shadow-xs flex flex-col h-[calc(100vh-148px)] min-h-[500px] overflow-hidden relative">
      {/* Compact Header: Title + Live Button + Three Dots Menu */}
      <div className="px-3.5 py-2.5 border-b border-[var(--ds-border)] flex items-center justify-between gap-2 bg-[var(--ds-surface)] shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-[var(--ds-accent)]/15 text-[var(--ds-accent)] flex items-center justify-center shrink-0">
            <Bot className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold text-[var(--ds-text)] truncate">AI Operations Agent</div>
            <div className="text-[11px] text-[var(--ds-muted)] flex items-center gap-1.5 truncate">
              {isOnline ? (
                <Wifi className="w-3 h-3 text-emerald-500 shrink-0" />
              ) : (
                <WifiOff className="w-3 h-3 text-amber-500 shrink-0" />
              )}
              <span>
                {occupiedCount} Busy · {freeRidersCount} Free Riders
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            data-testid="ai-open-live-btn"
            onClick={() => {
              setMenuOpen(false);
              setSubScreen('live');
            }}
            className="h-9 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
          >
            <Radio className="w-3.5 h-3.5" />
            <span>Live</span>
          </button>

          <div className="relative">
            <button
              type="button"
              data-testid="ai-more-menu-btn"
              aria-label="Open AI Agent menu"
              onClick={() => setMenuOpen((v) => !v)}
              className="w-9 h-9 rounded-xl bg-[var(--ds-surface-2)] hover:bg-[var(--ds-border)] border border-[var(--ds-border)] text-[var(--ds-text)] flex items-center justify-center cursor-pointer transition"
            >
              <MoreVertical className="w-4 h-4" />
            </button>

            {menuOpen && (
              <>
                <div className="fixed inset-0 z-20" onClick={() => setMenuOpen(false)} />
                <div className="absolute right-0 mt-1.5 w-56 rounded-xl bg-[var(--ds-surface)] border border-[var(--ds-border)] shadow-xl z-30 py-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      setSubScreen('live');
                    }}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--ds-surface-2)] text-[var(--ds-text)] font-semibold flex items-center gap-2.5 cursor-pointer"
                  >
                    <Radio className="w-4 h-4 text-emerald-500" />
                    <span>Live Floor &amp; Riders</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      setSubScreen('verify_payment');
                    }}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--ds-surface-2)] text-[var(--ds-text)] font-semibold flex items-center gap-2.5 cursor-pointer"
                  >
                    <CreditCard className="w-4 h-4 text-blue-500" />
                    <span>Verify Payment Screenshot</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      setSubScreen('commands');
                    }}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--ds-surface-2)] text-[var(--ds-text)] font-semibold flex items-center gap-2.5 cursor-pointer"
                  >
                    <Sparkles className="w-4 h-4 text-amber-500" />
                    <span>Quick Commands</span>
                  </button>
                  {roleCaps.canViewSalesAndReports && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        setSubScreen('reports');
                      }}
                      className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--ds-surface-2)] text-[var(--ds-text)] font-semibold flex items-center gap-2.5 cursor-pointer"
                    >
                      <FileText className="w-4 h-4 text-emerald-600" />
                      <span>Reports &amp; PDF Export</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      setSubScreen('audit');
                    }}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--ds-surface-2)] text-[var(--ds-text)] font-semibold flex items-center gap-2.5 cursor-pointer"
                  >
                    <History className="w-4 h-4 text-[var(--ds-muted)]" />
                    <span>AI Audit History ({aiActionLogs.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      setSubScreen('settings');
                    }}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--ds-surface-2)] text-[var(--ds-text)] font-semibold flex items-center gap-2.5 cursor-pointer"
                  >
                    <Settings2 className="w-4 h-4 text-[var(--ds-muted)]" />
                    <span>Voice &amp; Printer Settings</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Chat Messages Area */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto py-8 space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-[var(--ds-accent)]/12 text-[var(--ds-accent)] flex items-center justify-center">
              <Bot className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-base font-bold text-[var(--ds-text)]">Dera Shanwari AI Assistant</h3>
              <p className="text-xs text-[var(--ds-muted)] mt-1">
                Speak or type in Urdu or English. Ask anything about live visitors, sales, staff access, orders, riders, expenses, or give direct commands to grant/remove access and delete records safely.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 w-full">
              {(roleCaps.canManageAdminRecords
                ? [
                    'What is today sale?',
                    'Which order is late?',
                    'Which order was ready fastest?',
                    'What is in inventory?',
                    'What needs to be bought today?',
                    'Show today account summary',
                  ]
                : [
                    'How many visitors and total orders today?',
                    'Which rider is free right now?',
                    'Show the kitchen queue',
                  ]
              ).map((starter) => (
                <button
                  key={starter}
                  type="button"
                  onClick={() => void sendCommand(starter)}
                  className="px-3 py-2.5 rounded-xl bg-[var(--ds-surface-2)] hover:bg-[var(--ds-border)] border border-[var(--ds-border)] text-left text-xs font-semibold text-[var(--ds-text)] cursor-pointer transition"
                >
                  {starter}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m) => (
            <div key={m.id} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              <div
                className={`max-w-[92%] sm:max-w-[82%] rounded-2xl px-3.5 py-2.5 text-xs space-y-2 ${
                  m.role === 'user'
                    ? 'bg-[var(--ds-accent)] text-white'
                    : 'bg-[var(--ds-surface-2)] text-[var(--ds-text)] border border-[var(--ds-border)]'
                }`}
              >
                {m.screenshotPreview && (
                  <img
                    src={m.screenshotPreview}
                    alt="Uploaded payment proof"
                    className="max-h-44 rounded-lg border border-white/20 object-contain"
                  />
                )}
                <p className="whitespace-pre-wrap leading-relaxed font-medium">{m.text}</p>

                {/* Payment Screenshot Verification Card */}
                {m.paymentCheck && (
                  <div className="rounded-xl bg-[var(--ds-surface)] border border-[var(--ds-border)] p-3 space-y-2 text-[var(--ds-text)]">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                          m.paymentCheck.verdict === 'verified_match'
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : m.paymentCheck.verdict === 'amount_mismatch'
                              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                              : 'bg-red-500/15 text-red-700 dark:text-red-300'
                        }`}
                      >
                        {m.paymentCheck.verdict.replace('_', ' ')}
                      </span>
                      <span className="text-[11px] font-bold tabular-nums">
                        {formatPkr(m.paymentCheck.amountPkr)}
                      </span>
                    </div>
                    <div className="text-[11px] text-[var(--ds-muted)] space-y-0.5">
                      <div>Provider: {m.paymentCheck.provider}</div>
                      {m.paymentCheck.tid && <div>TID: {m.paymentCheck.tid}</div>}
                      {m.paymentCheck.senderName && <div>Sender: {m.paymentCheck.senderName}</div>}
                    </div>
                    {m.paymentCheck.matchedOrderId && !m.resolved && roleCaps.canSettleOrApprovePayment && (
                      <button
                        type="button"
                        disabled={loading}
                        onClick={() =>
                          void runConfirmedPlan(
                            m.id,
                            {
                              type: 'verify_payment',
                              paymentAction: 'approve',
                              orderId: m.paymentCheck!.matchedOrderId,
                              orderQuery: m.paymentCheck!.matchedOrderNumber,
                              paymentMethod: m.paymentCheck!.provider,
                              tid: m.paymentCheck!.tid,
                            },
                            `Approve payment for #${m.paymentCheck!.matchedOrderNumber}`,
                          )
                        }
                        className="w-full h-9 rounded-lg bg-emerald-600 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Approve &amp; Mark #{m.paymentCheck.matchedOrderNumber} Paid</span>
                      </button>
                    )}
                  </div>
                )}

                {/* Pending Confirmation / Clarification */}
                {m.plan && !m.resolved && (m.plan.status === 'needs_confirmation' || m.plan.status === 'needs_clarification') && (
                  <div className="rounded-xl bg-[var(--ds-surface)] border border-[var(--ds-border)] p-2.5 space-y-2">
                    {m.plan.clarificationChoices && m.plan.clarificationChoices.length > 0 ? (
                      <div className="space-y-1.5">
                        {m.plan.clarificationChoices.map((ch, idx) => (
                          <button
                            key={idx}
                            type="button"
                            disabled={loading}
                            onClick={() => void runConfirmedPlan(m.id, ch.patchedAction, ch.label)}
                            className="w-full text-left px-3 py-2 rounded-lg bg-[var(--ds-surface-2)] hover:bg-[var(--ds-border)] border border-[var(--ds-border)] cursor-pointer"
                          >
                            <div className="text-xs font-bold text-[var(--ds-text)]">{ch.label}</div>
                            {ch.sublabel && <div className="text-[11px] text-[var(--ds-muted)]">{ch.sublabel}</div>}
                          </button>
                        ))}
                      </div>
                    ) : m.plan.status === 'needs_clarification' ? (
                      <div className="text-[11px] font-semibold text-[var(--ds-muted)]">
                        Upar wale sawal ka jawab likho ya bolo, adhoori quantity par save nahi hoga.
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={loading}
                          onClick={() => void runConfirmedPlan(m.id, m.plan!.action, m.text)}
                          className="flex-1 h-9 rounded-lg bg-emerald-600 text-white text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Confirm</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => cancelPendingPlan(m.id)}
                          className="h-9 px-3 rounded-lg bg-[var(--ds-surface-2)] border border-[var(--ds-border)] text-xs font-bold text-[var(--ds-text)] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Cancel</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Executed Action Receipt Card */}
                {m.executed && (
                  <div className="rounded-xl bg-[var(--ds-surface)] border border-[var(--ds-border)] p-3 space-y-2 text-[var(--ds-text)]">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                          m.executed.blocked || m.executed.denied
                            ? 'bg-red-500/15 text-red-700 dark:text-red-300'
                            : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        }`}
                      >
                        {m.executed.badge}
                      </span>
                      {typeof m.executed.totalPkr === 'number' && (
                        <span className="text-xs font-extrabold tabular-nums">
                          {formatPkr(m.executed.totalPkr)}
                        </span>
                      )}
                    </div>
                    {m.executed.itemsSummary.length > 0 && (
                      <ul className="space-y-1 text-[11px] text-[var(--ds-muted)]">
                        {m.executed.itemsSummary.map((line, i) => (
                          <li key={i}>• {line}</li>
                        ))}
                      </ul>
                    )}
                    {m.executed.printOutcome && (
                      <div className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 flex items-center gap-1.5">
                        <Printer className="w-3.5 h-3.5 shrink-0" />
                        <span>{m.executed.printOutcome.message}</span>
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {m.executed.pdfExportRequest && roleCaps.canViewSalesAndReports && (
                        <button
                          type="button"
                          onClick={() => exportQuickPdf(m.executed!.pdfExportRequest!.period)}
                          className="h-8 px-3 rounded-lg bg-blue-600 text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          <span>Download PDF Again</span>
                        </button>
                      )}
                      {m.executed.order && (
                        <a
                          href={`?portal=counter&orderId=${encodeURIComponent(m.executed.order.id)}`}
                          className="h-8 px-3 rounded-lg bg-[var(--ds-surface-2)] border border-[var(--ds-border)] text-[var(--ds-text)] text-[11px] font-bold inline-flex items-center gap-1.5"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>Open in Counter to Print</span>
                        </a>
                      )}
                      {m.executed.undo && !m.undone && (
                        <button
                          type="button"
                          disabled={loading}
                          onClick={() => void handleUndo(m.id, m.executed!)}
                          className="h-8 px-3 rounded-lg bg-[var(--ds-surface-2)] border border-[var(--ds-border)] text-[var(--ds-text)] text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Undo</span>
                        </button>
                      )}
                    </div>
                    {m.executed.blocked && m.plan?.clarificationChoices?.length ? (
                      <div className="pt-1 space-y-1">
                        {m.plan.clarificationChoices.map((ch, idx) => (
                          <button
                            key={idx}
                            type="button"
                            disabled={loading || m.resolved}
                            onClick={() => void runConfirmedPlan(m.id, ch.patchedAction, ch.label)}
                            className="w-full h-9 px-3 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <AlertTriangle className="w-3.5 h-3.5" />
                            <span>{ch.label}</span>
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                )}
              </div>
            </div>
          ))
        )}

        {(loading || transcribing || verifyingImage) && (
          <div className="flex justify-start">
            <div className="px-3.5 py-2 rounded-2xl bg-[var(--ds-surface-2)] border border-[var(--ds-border)] text-xs text-[var(--ds-muted)] font-semibold">
              {transcribing
                ? 'Transcribing voice...'
                : verifyingImage
                  ? 'Checking payment screenshot...'
                  : 'Processing...'}
            </div>
          </div>
        )}
        <div ref={chatEndRef} />
      </div>

      {/* Hidden File Input for Payment Proof */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void handlePaymentScreenshotUpload(f);
        }}
      />

      {/* Sticky Bottom Composer */}
      <form
        onSubmit={handleSend}
        className="p-2.5 border-t border-[var(--ds-border)] bg-[var(--ds-surface)] flex items-center gap-1.5 shrink-0"
      >
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={loading || verifyingImage}
          aria-label="Verify payment screenshot"
          title="Upload EasyPaisa / JazzCash / Bank Screenshot"
          className="w-10 h-10 rounded-xl bg-[var(--ds-surface-2)] hover:bg-[var(--ds-border)] border border-[var(--ds-border)] text-[var(--ds-text)] flex items-center justify-center shrink-0 cursor-pointer transition disabled:opacity-50"
        >
          <ImagePlus className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => void toggleVoiceCommand()}
          disabled={loading || transcribing}
          aria-label={listening ? 'Stop voice recording' : 'Start voice command'}
          className={`h-10 px-3 rounded-xl border font-bold text-xs inline-flex items-center justify-center gap-1 shrink-0 cursor-pointer transition ${
            listening
              ? 'bg-red-600 border-red-600 text-white animate-pulse'
              : 'bg-[var(--ds-surface-2)] hover:bg-[var(--ds-border)] border-[var(--ds-border)] text-[var(--ds-text)]'
          }`}
        >
          {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          {listening && <span className="tabular-nums">{recordSeconds}s</span>}
        </button>

        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="English or Urdu command..."
          className="flex-1 min-w-0 h-10 rounded-xl bg-[var(--ds-surface-2)] border border-[var(--ds-border)] px-3 text-xs text-[var(--ds-text)] placeholder:text-[var(--ds-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ds-accent)]/30"
        />

        <button
          type="submit"
          disabled={!input.trim() || loading}
          aria-label="Send command"
          className="w-10 h-10 rounded-xl bg-[var(--ds-accent)] hover:opacity-95 text-white flex items-center justify-center shrink-0 cursor-pointer transition disabled:opacity-40"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </div>
  );
};
