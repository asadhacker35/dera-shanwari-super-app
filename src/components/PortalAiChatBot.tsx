import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Activity,
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Bot,
  Brain,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  ImagePlus,
  Loader2,
  MapPin,
  Mic,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  ShoppingBag,
  Sliders,
  Sparkles,
  Square,
  Trash2,
  Truck,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import { auth } from '../firebase';
import { safeApiJsonFetch } from '../lib/apiClient';
import { DS_EASE, DS_SPRING_SNAPPY } from './ui';
import { resolveDishDisplayImage, resolveDishFallbackImage } from '../lib/dishAssets';
import { formatPkr } from '../lib/format';
import {
  getSelectableDishOptions,
  type MenuItem,
  type MenuModifierOption,
  type OrderLineItem,
  type OrderType,
} from '../types';
import {
  applyPortalUiEditAction,
  buildLocalFallbackPortalReply,
  clearRuntimeErrors,
  filterAllowedAgentActions,
  findBestMenuItemMatch,
  getPortalButtonLabel,
  installGlobalRuntimeWatchdog,
  loadPortalUiOverrides,
  loadRuntimeErrors,
  PORTAL_UI_OVERRIDES_EVENT,
  type AgentActionPayload,
  type AgentActionResult,
  type AgentPortalRole,
  type AiTrainingMemory,
  type OnlineAutopilotConfig,
  type PortalCustomButton,
  type PortalUiOverrides,
  type RuntimeErrorRecord,
} from '../lib/portalAiAgent';

export type PortalChatRole = AgentPortalRole;

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  imagePreview?: string;
  actionResults?: AgentActionResult[];
  recommendedDishNames?: string[];
  showCheckoutSummary?: boolean;
  timestamp: string;
}

export interface CustomerChatVisualControls {
  menuItems: MenuItem[];
  cartLines: OrderLineItem[];
  subtotalPkr: number;
  deliveryFeePkr: number;
  taxPkr: number;
  grandTotalPkr: number;
  orderType: OrderType;
  onChangeOrderType: (t: OrderType) => void;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  paymentMethod: string;
  transactionId?: string;
  hasPaymentProof?: boolean;
  onUpdateCustomerDetails: (patch: {
    name?: string;
    phone?: string;
    address?: string;
    paymentMethod?: string;
    transactionId?: string;
  }) => void;
  onAddItemWithVariant: (item: MenuItem, variant: MenuModifierOption | null, qty: number) => void;
  onAdjustCartLine: (cartKey: string, delta: number) => void;
  onConfirmPlaceOrder: () => Promise<void> | void;
  submittingOrder?: boolean;
  checkoutError?: string | null;
}

export interface CounterAutopilotControls {
  config: OnlineAutopilotConfig;
  onChangeConfig: (next: OnlineAutopilotConfig) => void;
  onRunNow: () => void;
  logs: Array<{ id: string; text: string; time: string }>;
}

export interface AdminStudioControls {
  trainingMemory: AiTrainingMemory;
  onDeleteRecipe: (id: string) => void;
  onDeleteNote: (id: string) => void;
  portalUiOverrides: PortalUiOverrides;
  onSavePortalUiOverrides: (next: PortalUiOverrides) => void;
}

export interface PortalAiChatBotProps {
  portal: PortalChatRole;
  mode?: 'board' | 'floating';
  boardClassName?: string;
  boardSummaryBar?: React.ReactNode;
  title?: string;
  subtitle?: string;
  language?: 'en' | 'ur';
  context?: Record<string, unknown>;
  quickPrompts?: string[];
  theme?: 'auto' | 'dark' | 'gold';
  launcherClassName?: string;
  testId?: string;
  onExecuteActions?: (
    actions: AgentActionPayload[],
    meta?: { paymentProofDataUrl?: string | null },
  ) => Promise<AgentActionResult[]> | AgentActionResult[];
  onPaymentScreenshotAttached?: (dataUrl: string) => void;
  onCustomButtonClick?: (button: PortalCustomButton) => void;
  autopilotControls?: CounterAutopilotControls;
  adminControls?: AdminStudioControls;
  customerVisualControls?: CustomerChatVisualControls;
  portalUiOverrides?: PortalUiOverrides;
}

const PORTAL_DEFAULTS: Record<
  PortalChatRole,
  { title: string; subtitle: string; greeting: string; prompts: string[] }
> = {
  customer: {
    title: 'Dera AI Chat Board',
    subtitle: 'Direct ordering, deals, prices & voice assistant',
    greeting:
      'Assalam-o-Alaikum! Yahan se aap directly deals aur menu prices (1, 2, 3) pooch sakte hain, items add ya remove kar sakte hain, direct order laga sakte hain, ya online payment screenshot verify karwa sakte hain.',
    prompts: [
      'آج کی ڈیلز کیا ہیں؟',
      'آج کے پیزا کی ورائٹی اور پرائس 1، 2، 3 میں بتائیں',
      '1 Zinger Burger aur 1 Cold Drink order lagao',
      'میرے آرڈر میں 2 نان اور ایڈ کر دیں',
    ],
  },
  counter: {
    title: 'Counter AI',
    subtitle: '',
    greeting:
      'Counter AI ready! Place or update POS orders, add items, mark orders ready/served, print KOT or Bills, and verify online payment proofs.',
    prompts: [
      '1 Chicken Karahi aur 4 Naan order lagao, naam Ali, 03001234567',
      'آخری آرڈر ریڈی کر دو',
      'آخری آرڈر کا کچن پرنٹ کرو',
      'Open tables view',
    ],
  },
  waiter: {
    title: 'Waiter Voice AI',
    subtitle: 'Floor & table ordering agent',
    greeting:
      'Waiter AI ready! Speak or type to select a table, add dishes, send & kitchen-print table orders, or mark a table order served.',
    prompts: [
      'Table 4 select karo aur 2 Zinger Burger add karo',
      'ٹیبل پر آرڈر بھیج کر کچن پرنٹ کرو',
      'Table 4 served mark kar do',
      'Open menu',
    ],
  },
  admin: {
    title: 'Admin AI Studio',
    subtitle: 'Ops, Stock Brain, UI Editor & 24/7 Watchdog',
    greeting:
      'Admin AI ready! Ask about today’s orders (late vs fastest), train pizza/burger stock consumption rules, verify payments, rename/add/move buttons on any portal, or run the 24/7 Watchdog.',
    prompts: [
      'آج کے کتنے آرڈر ہیں؟ کون سا لیٹ اور کون سا جلدی گیا؟',
      'پیزے میں 250g آٹا، 150g چیز اور 100g چکن لگتا ہے، یاد رکھو',
      'Check stock usage based on trained recipes',
      'Customer portal par "Order Now" button rename kar do',
    ],
  },
  rider: {
    title: 'Rider Voice Assistant',
    subtitle: 'Hands-free delivery helper',
    greeting:
      'Stay safe on the road! Tap the mic to toggle Online/GPS, update delivery steps (picked up / arrived / delivered), or draft a quick customer message.',
    prompts: [
      'Go online and start GPS',
      'Mark active order picked up',
      'Draft an “I have arrived” Urdu message',
      'Open delivery history',
    ],
  },
};

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(new Error('Failed to read audio recording.'));
    reader.readAsDataURL(blob);
  });
}

function fileToCompressedDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) {
        reject(new Error('Could not read image file.'));
        return;
      }
      // Resize large screenshots down to max 1280px for fast Vision verification & Firestore safety
      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = 1280;
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            const scale = maxDim / Math.max(width, height);
            width = Math.round(width * scale);
            height = Math.round(height * scale);
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(dataUrl);
            return;
          }
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', 0.82));
        } catch {
          resolve(dataUrl);
        }
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    };
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}

function speakReplyText(text: string): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const clean = text.replace(/[*_`#]/g, '').slice(0, 420);
    if (!clean.trim()) return;
    const utter = new SpeechSynthesisUtterance(clean);
    const hasUrdu = /[\u0600-\u06FF]/.test(clean);
    utter.lang = hasUrdu ? 'ur-PK' : 'en-US';
    utter.rate = 1.02;
    window.speechSynthesis.speak(utter);
  } catch {
    // Ignore speech synthesis errors on restricted browsers
  }
}

async function getOptionalAuthHeaders(forceRefresh = false): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const currentUser = auth.currentUser;
  if (currentUser) {
    try {
      const idToken = await currentUser.getIdToken(forceRefresh);
      if (idToken) headers.Authorization = `Bearer ${idToken}`;
    } catch {
      // Proceed cleanly; server enforces auth on staff portals
    }
  }
  return headers;
}

type DockTab = 'chat' | 'autopilot' | 'brain' | 'ui_editor' | 'watchdog';

export const PortalAiChatBot: React.FC<PortalAiChatBotProps> = ({
  portal,
  mode = 'board',
  boardClassName,
  boardSummaryBar,
  title,
  subtitle,
  language = 'en',
  context,
  quickPrompts,
  theme = 'auto',
  launcherClassName = 'bottom-20 lg:bottom-5 end-4',
  testId = `ai-chatbot-${portal}`,
  onExecuteActions,
  onPaymentScreenshotAttached,
  onCustomButtonClick,
  autopilotControls,
  adminControls,
  customerVisualControls,
  portalUiOverrides: externalUiOverrides,
}) => {
  const isBoard = mode === 'board';
  const defaults = PORTAL_DEFAULTS[portal];
  const displayTitle = title || defaults.title;
  const displaySubtitle = subtitle || defaults.subtitle;
  const prompts = quickPrompts && quickPrompts.length > 0 ? quickPrompts : defaults.prompts;

  const [open, setOpen] = useState(isBoard);
  const [activeTab, setActiveTab] = useState<DockTab>('chat');
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [voiceReplyEnabled, setVoiceReplyEnabled] = useState(false);
  const [pendingImageDataUrl, setPendingImageDataUrl] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [cardVariantMap, setCardVariantMap] = useState<Record<string, string>>({});
  const [cardQtyMap, setCardQtyMap] = useState<Record<string, number>>({});
  const [localUiOverrides, setLocalUiOverrides] = useState<PortalUiOverrides>(() =>
    loadPortalUiOverrides(),
  );

  // Admin UI Editor local form state
  const [editorPortal, setEditorPortal] = useState<AgentPortalRole>('customer');
  const [renameKey, setRenameKey] = useState('ai_help');
  const [renameLabel, setRenameLabel] = useState('');
  const [newBtnLabel, setNewBtnLabel] = useState('');
  const [newBtnAction, setNewBtnAction] = useState('ai:Show today special deals');
  const [bannerDraft, setBannerDraft] = useState('');

  // Admin 24/7 Watchdog state
  const [watchdogErrors, setWatchdogErrors] = useState<RuntimeErrorRecord[]>(() =>
    loadRuntimeErrors(),
  );
  const [watchdogBusy, setWatchdogBusy] = useState(false);
  const [watchdogResult, setWatchdogResult] = useState<{
    healthStatus: string;
    diagnosis: string;
    serverChecks?: Record<string, unknown>;
  } | null>(null);

  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    try {
      const saved = sessionStorage.getItem(`dera_chat_session_${portal}`);
      if (saved) {
        const parsed = JSON.parse(saved) as ChatMessage[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      }
    } catch {
      // ignore sessionStorage errors
    }
    return [
      {
        id: 'welcome',
        role: 'assistant',
        text: defaults.greeting,
        timestamp: new Date().toISOString(),
      },
    ];
  });

  useEffect(() => {
    try {
      const compact = messages.slice(-30).map((m) => ({
        ...m,
        imagePreview: undefined,
      }));
      sessionStorage.setItem(`dera_chat_session_${portal}`, JSON.stringify(compact));
    } catch {
      // ignore quota/private mode errors
    }
  }, [messages, portal]);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const mediaStreamRef = useRef<MediaStream | null>(null);

  const effectiveUiOverrides = adminControls?.portalUiOverrides || externalUiOverrides || localUiOverrides;
  const portalUiCfg = effectiveUiOverrides[portal];
  const launcherLabel = getPortalButtonLabel(effectiveUiOverrides, portal, 'ai_help', 'AI Help');

  // Install lightweight global error capture once for Admin 24/7 Watchdog
  useEffect(() => {
    installGlobalRuntimeWatchdog(portal);
    const onOverridesUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<PortalUiOverrides>).detail;
      if (detail) setLocalUiOverrides(detail);
      else setLocalUiOverrides(loadPortalUiOverrides());
    };
    window.addEventListener(PORTAL_UI_OVERRIDES_EVENT, onOverridesUpdated);
    return () => window.removeEventListener(PORTAL_UI_OVERRIDES_EVENT, onOverridesUpdated);
  }, [portal]);

  useEffect(() => {
    if (adminControls?.portalUiOverrides) {
      setBannerDraft(adminControls.portalUiOverrides[editorPortal]?.bannerText || '');
    }
  }, [adminControls?.portalUiOverrides, editorPortal]);

  useEffect(() => {
    if (isBoard) {
      setOpen(true);
    }
  }, [isBoard]);

  useEffect(() => {
    if (!open && !isBoard) return;
    if (isBoard) return;
    const t = setTimeout(() => {
      if (activeTab === 'chat') inputRef.current?.focus();
    }, 140);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(t);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, isBoard, activeTab]);

  useEffect(() => {
    if (scrollRef.current && activeTab === 'chat') {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, busy, open, isBoard, activeTab]);

  // Clean up mic stream on unmount
  useEffect(() => {
    return () => {
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const canAttachScreenshot = portal === 'customer' || portal === 'counter' || portal === 'admin';

  const sendMessage = useCallback(
    async (rawText?: string, overrideImage?: string | null) => {
      const text = (rawText ?? input).trim();
      const imgData = overrideImage !== undefined ? overrideImage : pendingImageDataUrl;
      if ((!text && !imgData) || busy) return;

      setErrorMsg(null);
      setInput('');
      setPendingImageDataUrl(null);
      setActiveTab('chat');

      const userMsg: ChatMessage = {
        id: `u_${Date.now()}`,
        role: 'user',
        text: text || (language === 'ur' ? 'پیمنٹ سکرین شاٹ بھیجا گیا' : 'Sent payment screenshot'),
        imagePreview: imgData || undefined,
        timestamp: new Date().toISOString(),
      };

      const historySnapshot = messages
        .filter((m) => m.id !== 'welcome')
        .slice(-10)
        .map((m) => ({ role: m.role, text: m.text }));

      setMessages((prev) => [...prev, userMsg]);
      setBusy(true);

      try {
        const doChatRequest = async (forceRefreshToken: boolean) => {
          const headers = await getOptionalAuthHeaders(forceRefreshToken);
          const controller = new AbortController();
          const clientTimer = window.setTimeout(() => controller.abort(), 18000);
          try {
            return await safeApiJsonFetch<{
              reply?: string;
              actions?: unknown[];
              recommendedDishNames?: unknown[];
              showCheckoutSummary?: boolean;
              error?: string;
            }>('/api/ai/portal-chat', {
              method: 'POST',
              headers,
              signal: controller.signal,
              body: JSON.stringify({
                portal,
                message: text,
                language,
                imageDataUrl: canAttachScreenshot ? imgData || undefined : undefined,
                history: historySnapshot,
                context: context || {},
              }),
            });
          } finally {
            window.clearTimeout(clientTimer);
          }
        };

        let apiRes = await doChatRequest(false);
        if (!apiRes.ok && apiRes.statusCode === 401 && portal !== 'customer' && auth.currentUser) {
          apiRes = await doChatRequest(true);
        }

        let data = apiRes.data || {};
        if (!apiRes.ok || !data.reply) {
          if (apiRes.serverUnavailable && text) {
            const localFb = buildLocalFallbackPortalReply(portal, text, context, language);
            if (localFb) {
              data = { reply: localFb.reply, actions: localFb.actions };
            } else {
              throw new Error(apiRes.error || data.error || 'Unable to reach AI assistant.');
            }
          } else {
            throw new Error(apiRes.error || data.error || 'Unable to reach AI assistant.');
          }
        }

        const safeActions = filterAllowedAgentActions(portal, data.actions);
        let actionResults: AgentActionResult[] = [];
        if (safeActions.length > 0 && onExecuteActions) {
          try {
            actionResults = await onExecuteActions(safeActions, {
              paymentProofDataUrl: imgData || null,
            });
          } catch (execErr) {
            actionResults = [
              {
                type: safeActions[0].type,
                ok: false,
                summary: execErr instanceof Error ? execErr.message : 'Action execution failed',
              },
            ];
          }
        }

        const recNames = Array.isArray(data.recommendedDishNames)
          ? data.recommendedDishNames
              .map((n) => String(n || '').trim())
              .filter(Boolean)
              .slice(0, 6)
          : [];

        setMessages((prev) => [
          ...prev,
          {
            id: `a_${Date.now()}`,
            role: 'assistant',
            text: data.reply || '',
            actionResults: actionResults.length > 0 ? actionResults : undefined,
            recommendedDishNames: recNames.length > 0 ? recNames : undefined,
            showCheckoutSummary: Boolean(data.showCheckoutSummary),
            timestamp: new Date().toISOString(),
          },
        ]);

        if (voiceReplyEnabled && data.reply) {
          speakReplyText(data.reply);
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to reach assistant.');
      } finally {
        setBusy(false);
      }
    },
    [
      input,
      pendingImageDataUrl,
      busy,
      messages,
      portal,
      language,
      canAttachScreenshot,
      context,
      onExecuteActions,
      voiceReplyEnabled,
    ],
  );

  // Tap-to-Speak Multilingual Voice Command Recorder
  const stopAndTranscribeVoice = useCallback(() => {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    }
    setRecording(false);
  }, []);

  const startVoiceCommand = useCallback(async () => {
    if (busy || transcribing) return;
    if (recording) {
      stopAndTranscribeVoice();
      return;
    }

    setErrorMsg(null);

    // Primary path: MediaRecorder -> server Gemini 3.5 Transcribe (supports Urdu, Punjabi, Roman Urdu, English)
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined') {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        mediaStreamRef.current = stream;
        const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : MediaRecorder.isTypeSupported('audio/webm')
            ? 'audio/webm'
            : MediaRecorder.isTypeSupported('audio/mp4')
              ? 'audio/mp4'
              : '';
        const recorder = preferredMime
          ? new MediaRecorder(stream, { mimeType: preferredMime })
          : new MediaRecorder(stream);

        audioChunksRef.current = [];
        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) audioChunksRef.current.push(ev.data);
        };
        recorder.onstop = async () => {
          stream.getTracks().forEach((t) => t.stop());
          mediaStreamRef.current = null;
          setRecording(false);
          const blob = new Blob(audioChunksRef.current, {
            type: recorder.mimeType || 'audio/webm',
          });
          if (blob.size < 400) {
            setErrorMsg('Voice clip too short. Tap mic and speak clearly.');
            return;
          }
          setTranscribing(true);
          try {
            const audioBase64 = await blobToBase64(blob);
            const headers = await getOptionalAuthHeaders();
            const apiRes = await safeApiJsonFetch<{ text?: string; error?: string }>(
              '/api/ai/portal-transcribe',
              {
                method: 'POST',
                headers,
                body: JSON.stringify({
                  audioBase64,
                  mimeType: blob.type || 'audio/webm',
                  languageHint: language,
                  portal,
                }),
              },
            );
            const data = apiRes.data || {};
            if (!apiRes.ok || !data.text) {
              throw new Error(apiRes.error || data.error || 'Could not transcribe audio.');
            }
            await sendMessage(data.text);
          } catch (err) {
            setErrorMsg(err instanceof Error ? err.message : 'Voice transcription failed.');
          } finally {
            setTranscribing(false);
          }
        };

        mediaRecorderRef.current = recorder;
        recorder.start();
        setRecording(true);
        return;
      } catch {
        // Fall through to Web SpeechRecognition if mic/MediaRecorder unavailable
      }
    }

    // Fallback: Browser SpeechRecognition
    const SpeechRecCtor =
      (window as unknown as Record<string, unknown>).SpeechRecognition ||
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition;
    if (typeof SpeechRecCtor === 'function') {
      try {
        const recognition = new (SpeechRecCtor as new () => {
          lang: string;
          interimResults: boolean;
          onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
          onerror: (() => void) | null;
          onend: (() => void) | null;
          start: () => void;
        })();
        recognition.lang = language === 'ur' ? 'ur-PK' : 'en-PK';
        recognition.interimResults = false;
        recognition.onresult = (e) => {
          const transcript = e.results?.[0]?.[0]?.transcript?.trim();
          setRecording(false);
          if (transcript) void sendMessage(transcript);
        };
        recognition.onerror = () => {
          setRecording(false);
          setErrorMsg('Microphone permission denied or voice unavailable.');
        };
        recognition.onend = () => setRecording(false);
        setRecording(true);
        recognition.start();
      } catch {
        setErrorMsg('Voice recording is not supported on this browser.');
      }
    } else {
      setErrorMsg('Microphone permission denied or voice not supported on this device.');
    }
  }, [busy, transcribing, recording, stopAndTranscribeVoice, language, portal, sendMessage]);

  const handleImagePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !canAttachScreenshot) return;
    setErrorMsg(null);
    try {
      const dataUrl = await fileToCompressedDataUrl(file);
      setPendingImageDataUrl(dataUrl);
      onPaymentScreenshotAttached?.(dataUrl);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load screenshot.');
    }
  };

  const runWatchdogScan = useCallback(async () => {
    if (watchdogBusy) return;
    setWatchdogBusy(true);
    const latestErrors = loadRuntimeErrors();
    setWatchdogErrors(latestErrors);
    try {
      const headers = await getOptionalAuthHeaders();
      const apiRes = await safeApiJsonFetch<{
        healthStatus?: string;
        diagnosis?: string;
        serverChecks?: Record<string, unknown>;
        error?: string;
      }>('/api/ai/watchdog-diagnose', {
        method: 'POST',
        headers,
        body: JSON.stringify({ errors: latestErrors, language }),
      });
      const data = apiRes.data || {};
      if (!apiRes.ok) throw new Error(apiRes.error || data.error || 'Watchdog check failed.');
      setWatchdogResult({
        healthStatus: data.healthStatus || 'healthy',
        diagnosis: data.diagnosis || 'System healthy.',
        serverChecks: data.serverChecks,
      });
    } catch (err) {
      setWatchdogResult({
        healthStatus: 'attention',
        diagnosis: err instanceof Error ? err.message : 'Watchdog scan failed.',
      });
    } finally {
      setWatchdogBusy(false);
    }
  }, [watchdogBusy, language]);

  // Background 24/7 Watchdog check when Admin portal is open
  useEffect(() => {
    if (portal !== 'admin' || !adminControls) return;
    const refreshErrors = () => setWatchdogErrors(loadRuntimeErrors());
    refreshErrors();
    const timer = window.setInterval(refreshErrors, 30_000);
    return () => window.clearInterval(timer);
  }, [portal, adminControls]);

  const handleReset = () => {
    setErrorMsg(null);
    setPendingImageDataUrl(null);
    try {
      sessionStorage.removeItem(`dera_chat_session_${portal}`);
    } catch {
      // ignore storage errors
    }
    setMessages([
      {
        id: `welcome_${Date.now()}`,
        role: 'assistant',
        text: defaults.greeting,
        timestamp: new Date().toISOString(),
      },
    ]);
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // Clipboard blocked
    }
  };

  const applyAdminUiAction = (action: AgentActionPayload) => {
    if (!adminControls) return;
    const res = applyPortalUiEditAction(adminControls.portalUiOverrides, action);
    if (res.ok) {
      adminControls.onSavePortalUiOverrides(res.next);
    }
  };

  const isForcedDark = theme === 'dark';
  const isGold = theme === 'gold';

  const launcherTone = isForcedDark
    ? 'bg-[#F97316] text-[#111827] hover:bg-[#FB923C] shadow-orange-950/50'
    : isGold
      ? 'bg-[#0A0A0B] text-[#C9A24B] border border-[#C9A24B]/60 hover:opacity-95 shadow-black/30'
      : 'bg-[var(--ds-accent)] text-[var(--ds-accent-ink)] hover:opacity-95 shadow-black/25';

  const panelSurface = isForcedDark
    ? 'bg-[#1C1F26] border-[#323846] text-white'
    : 'bg-[var(--ds-surface)] border-[var(--ds-border)] text-[var(--ds-text)]';

  const headerTone = isForcedDark
    ? 'bg-[#121212] border-[#323846]'
    : isGold
      ? 'bg-[#0A0A0B] text-white border-[#C9A24B]/40'
      : 'bg-[var(--ds-surface-elevated)] border-[var(--ds-border)]';

  const userBubble = isForcedDark
    ? 'bg-[#F97316] text-[#111827]'
    : isGold
      ? 'bg-[#C9A24B] text-[#0A0A0B]'
      : 'bg-[var(--ds-accent)] text-[var(--ds-accent-ink)]';

  const assistantBubble = isForcedDark
    ? 'bg-[#262A33] text-white border border-[#323846]'
    : 'bg-[var(--ds-surface-2)] text-[var(--ds-text)] border border-[var(--ds-border)]';

  const dockTabs = useMemo(() => {
    const tabs: Array<{ id: DockTab; label: string; icon: React.ReactNode }> = [
      { id: 'chat', label: 'AI Chat', icon: <Bot className="w-3.5 h-3.5" aria-hidden="true" /> },
    ];
    if (autopilotControls && portal !== 'counter') {
      tabs.push({
        id: 'autopilot',
        label: autopilotControls.config.enabled ? 'Autopilot ON' : 'Autopilot',
        icon: <Zap className="w-3.5 h-3.5" aria-hidden="true" />,
      });
    }
    if (adminControls) {
      tabs.push({
        id: 'brain',
        label: `Brain (${adminControls.trainingMemory.recipes.length})`,
        icon: <Brain className="w-3.5 h-3.5" aria-hidden="true" />,
      });
      tabs.push({
        id: 'ui_editor',
        label: 'UI Editor',
        icon: <Sliders className="w-3.5 h-3.5" aria-hidden="true" />,
      });
      tabs.push({
        id: 'watchdog',
        label: watchdogErrors.length > 0 ? `Watchdog (${watchdogErrors.length})` : 'Watchdog',
        icon: <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />,
      });
    }
    return tabs;
  }, [autopilotControls, adminControls, watchdogErrors.length]);

  const editorPortalCfg = adminControls?.portalUiOverrides?.[editorPortal];

  const boardInnerContent = (
    <>
      {/* Header */}
      <div className={`px-4 py-3 border-b flex items-center justify-between gap-2 shrink-0 ${headerTone}`}>
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
              isGold
                ? 'bg-[#C9A24B]/20 text-[#C9A24B]'
                : isForcedDark
                  ? 'bg-[#F97316]/20 text-[#FB923C]'
                  : 'bg-[var(--ds-accent-soft)] text-[var(--ds-accent-text)]'
            }`}
          >
            <Sparkles className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-extrabold truncate leading-tight">{displayTitle}</h2>
            {displaySubtitle && (
              <p
                className={`text-[11px] truncate ${
                  isForcedDark || isGold ? 'text-zinc-300' : 'text-[var(--ds-text-muted)]'
                }`}
              >
                {displaySubtitle}
              </p>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {autopilotControls && portal === 'counter' && (
            <button
              type="button"
              onClick={() => setActiveTab((prev) => (prev === 'autopilot' ? 'chat' : 'autopilot'))}
              aria-label={activeTab === 'autopilot' ? 'Back to Counter AI Chat' : 'Online Order Autopilot settings'}
              title={
                autopilotControls.config.enabled
                  ? 'Online Autopilot ON (tap to configure)'
                  : 'Online Autopilot OFF (tap to configure)'
              }
              className={`w-8 h-8 rounded-xl flex items-center justify-center cursor-pointer transition ${
                activeTab === 'autopilot' || autopilotControls.config.enabled
                  ? 'bg-emerald-500/20 text-emerald-500 dark:text-emerald-300'
                  : isForcedDark || isGold
                    ? 'text-zinc-300 hover:bg-white/10 hover:text-white'
                    : 'text-[var(--ds-text-muted)] hover:bg-[var(--ds-surface-2)]'
              }`}
            >
              <Zap className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setVoiceReplyEnabled((v) => !v)}
            aria-label={voiceReplyEnabled ? 'Mute voice replies' : 'Enable voice replies'}
            title={voiceReplyEnabled ? 'Voice reply ON' : 'Voice reply OFF'}
            className={`w-8 h-8 rounded-xl flex items-center justify-center cursor-pointer transition ${
              voiceReplyEnabled
                ? 'bg-emerald-500/20 text-emerald-400'
                : isForcedDark || isGold
                  ? 'text-zinc-300 hover:bg-white/10 hover:text-white'
                  : 'text-[var(--ds-text-muted)] hover:bg-[var(--ds-surface-2)]'
            }`}
          >
            {voiceReplyEnabled ? (
              <Volume2 className="w-4 h-4" aria-hidden="true" />
            ) : (
              <VolumeX className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            onClick={handleReset}
            aria-label="Clear chat"
            title="New conversation"
            className={`w-8 h-8 rounded-xl flex items-center justify-center cursor-pointer transition ${
              isForcedDark || isGold
                ? 'text-zinc-300 hover:bg-white/10 hover:text-white'
                : 'text-[var(--ds-text-muted)] hover:bg-[var(--ds-surface-2)]'
            }`}
          >
            <RotateCcw className="w-4 h-4" aria-hidden="true" />
          </button>
          {!isBoard && (
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close assistant"
              className={`w-8 h-8 rounded-xl flex items-center justify-center cursor-pointer transition ${
                isForcedDark || isGold
                  ? 'text-zinc-300 hover:bg-white/10 hover:text-white'
                  : 'text-[var(--ds-text-muted)] hover:bg-[var(--ds-surface-2)]'
              }`}
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Live Portal Order / Status Strip (when provided by the portal) */}
      {boardSummaryBar && (
        <div
          className={`px-3.5 py-2 border-b shrink-0 ${
            isForcedDark ? 'bg-[#171920] border-[#323846]' : 'bg-[var(--ds-surface-2)] border-[var(--ds-border)]'
          }`}
        >
          {boardSummaryBar}
        </div>
      )}

              {/* Admin Live Banner Override (if configured by Admin UI Studio for this portal) */}
              {portalUiCfg?.bannerText && (
                <div className="px-3.5 py-2 bg-amber-500/15 border-b border-amber-500/30 text-[11px] font-bold text-amber-600 dark:text-amber-300 flex items-center gap-2 shrink-0">
                  <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{portalUiCfg.bannerText}</span>
                </div>
              )}

              {/* Mode Tabs (for Counter Autopilot / Admin Studio) */}
              {dockTabs.length > 1 && (
                <div
                  className={`px-3 py-2 border-b flex items-center gap-1.5 overflow-x-auto shrink-0 ${
                    isForcedDark ? 'bg-[#171920] border-[#323846]' : 'bg-[var(--ds-surface-2)] border-[var(--ds-border)]'
                  }`}
                >
                  {dockTabs.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        setActiveTab(t.id);
                        if (t.id === 'watchdog' && !watchdogResult) {
                          void runWatchdogScan();
                        }
                      }}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition ${
                        activeTab === t.id
                          ? isForcedDark
                            ? 'bg-[#F97316] text-[#111827]'
                            : isGold
                              ? 'bg-[#C9A24B] text-[#0A0A0B]'
                              : 'bg-[var(--ds-accent)] text-[var(--ds-accent-ink)]'
                          : isForcedDark
                            ? 'text-zinc-300 hover:bg-white/10'
                            : 'text-[var(--ds-text-muted)] hover:bg-[var(--ds-surface)]'
                      }`}
                    >
                      {t.icon}
                      <span>{t.label}</span>
                    </button>
                  ))}
                </div>
              )}

              {/* Custom Admin-Added Quick Buttons for This Portal */}
              {activeTab === 'chat' && portalUiCfg?.customButtons && portalUiCfg.customButtons.length > 0 && (
                <div className="px-3.5 py-2 border-b border-[var(--ds-border)] flex flex-wrap gap-1.5 shrink-0">
                  {portalUiCfg.customButtons.map((btn) => (
                    <button
                      key={btn.id}
                      type="button"
                      onClick={() => {
                        if (btn.action.startsWith('ai:')) {
                          void sendMessage(btn.action.slice(3).trim());
                        } else if (onCustomButtonClick) {
                          onCustomButtonClick(btn);
                        } else {
                          void sendMessage(btn.label);
                        }
                      }}
                      className="px-2.5 py-1 rounded-lg bg-[var(--ds-accent-soft)] text-[var(--ds-accent-text)] text-[11px] font-bold cursor-pointer hover:opacity-90 transition"
                    >
                      {btn.label}
                    </button>
                  ))}
                </div>
              )}

              {/* TAB 1: CHAT + VOICE + SCREENSHOT */}
              {activeTab === 'chat' && (
                <>
                  <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-3.5 space-y-3">
                    {messages.map((msg) => (
                      <motion.div
                        key={msg.id}
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.18, ease: DS_EASE }}
                        className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
                      >
                        {msg.imagePreview && (
                          <img
                            src={msg.imagePreview}
                            alt="Uploaded payment proof"
                            className="mb-1.5 max-w-[180px] max-h-[140px] rounded-xl border border-white/20 object-cover shadow"
                          />
                        )}
                        <div
                          dir="auto"
                          className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed whitespace-pre-wrap break-words ${
                            msg.role === 'user'
                              ? `${userBubble} rounded-be-md font-semibold`
                              : `${assistantBubble} rounded-bs-md`
                          }`}
                        >
                          {msg.text}
                        </div>

                        {/* Executed Autonomous Action Chips */}
                        {msg.actionResults && msg.actionResults.length > 0 && (
                          <div className="mt-1.5 max-w-[90%] flex flex-wrap gap-1">
                            {msg.actionResults.map((ar, idx) => (
                              <span
                                key={`${msg.id}_ar_${idx}`}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-bold border ${
                                  ar.ok
                                    ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-600 dark:text-emerald-300'
                                    : 'bg-amber-500/15 border-amber-500/30 text-amber-700 dark:text-amber-300'
                                }`}
                              >
                                <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                                <span>{ar.summary}</span>
                              </span>
                            ))}
                          </div>
                        )}

                        {/* Visual Product Discovery Cards (Customer AI — real menu images, variants & Add to Cart) */}
                        {portal === 'customer' &&
                          customerVisualControls &&
                          msg.recommendedDishNames &&
                          msg.recommendedDishNames.length > 0 && (() => {
                            const matchedItems: MenuItem[] = [];
                            const seenIds = new Set<string>();
                            for (const rawName of msg.recommendedDishNames) {
                              const found =
                                customerVisualControls.menuItems.find(
                                  (m) => m.name.trim().toLowerCase() === rawName.trim().toLowerCase(),
                                ) || findBestMenuItemMatch(rawName, customerVisualControls.menuItems);
                              if (found && !seenIds.has(found.id)) {
                                seenIds.add(found.id);
                                matchedItems.push(found);
                              }
                              if (matchedItems.length >= 6) break;
                            }
                            if (matchedItems.length === 0) return null;
                            return (
                              <div
                                className="mt-2 w-full max-w-full grid grid-cols-1 sm:grid-cols-2 items-start gap-2.5"
                                data-testid="customer-ai-product-cards"
                              >
                                {matchedItems.map((item) => {
                                  const options = getSelectableDishOptions(item);
                                  const cardKey = `${msg.id}::${item.id}`;
                                  const selectedKey = cardVariantMap[cardKey] || (options[0]?.key ?? '');
                                  const activeOpt = options.find((o) => o.key === selectedKey) || options[0] || null;
                                  const qty = Math.max(1, cardQtyMap[cardKey] || 1);
                                  const displayPrice = activeOpt ? activeOpt.pricePkr : item.pricePkr;
                                  const isAvailable = item.available !== false;
                                  const imgSrc = resolveDishDisplayImage(item);
                                  return (
                                    <div
                                      key={cardKey}
                                      className="rounded-2xl border border-[var(--ds-border)] bg-[var(--ds-surface)]/95 backdrop-blur-md p-2.5 shadow-sm flex flex-col gap-2"
                                    >
                                      <div className="flex items-start gap-2.5">
                                        <img
                                          src={imgSrc}
                                          alt={item.name}
                                          referrerPolicy="no-referrer"
                                          onError={(e) => {
                                            const fb = resolveDishFallbackImage(item);
                                            if (e.currentTarget.src !== fb) e.currentTarget.src = fb;
                                          }}
                                          className="w-16 h-16 rounded-xl object-cover border border-[var(--ds-border)] shrink-0 bg-amber-50/70 dark:bg-slate-800"
                                        />
                                        <div className="min-w-0 flex-1">
                                          <div className="flex items-start justify-between gap-1.5">
                                            <h4 className="text-xs font-extrabold text-[var(--ds-text)] leading-snug line-clamp-2">
                                              {item.name}
                                            </h4>
                                            <span
                                              className={`px-1.5 py-0.5 rounded text-[9px] font-extrabold shrink-0 ${
                                                isAvailable
                                                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                                  : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                              }`}
                                            >
                                              {isAvailable ? 'Available' : 'Sold Out'}
                                            </span>
                                          </div>
                                          {item.description && (
                                            <p className="text-[10px] text-[var(--ds-text-muted)] line-clamp-2 mt-0.5">
                                              {item.description}
                                            </p>
                                          )}
                                          <div className="mt-1 text-xs font-black text-amber-700 dark:text-[#C9A24B] tabular-nums">
                                            {formatPkr(displayPrice)}
                                          </div>
                                        </div>
                                      </div>

                                      {/* Variant Selector (only existing variants for this dish) */}
                                      {options.length > 0 && (
                                        <div className="flex flex-wrap gap-1 max-h-28 overflow-y-auto pr-0.5">
                                          {options.map((opt) => {
                                            const active = activeOpt?.key === opt.key;
                                            return (
                                              <button
                                                key={opt.key}
                                                type="button"
                                                onClick={() =>
                                                  setCardVariantMap((prev) => ({
                                                    ...prev,
                                                    [cardKey]: opt.key,
                                                  }))
                                                }
                                                className={`px-2 py-1 rounded-lg text-[10px] font-bold border cursor-pointer transition ${
                                                  active
                                                    ? 'bg-[#0A0A0B] text-[#C9A24B] border-[#C9A24B]/60'
                                                    : 'bg-[var(--ds-surface-2)] text-[var(--ds-text)] border-[var(--ds-border)] hover:border-amber-500/50'
                                                }`}
                                              >
                                                {opt.label} · {formatPkr(opt.pricePkr)}
                                              </button>
                                            );
                                          })}
                                        </div>
                                      )}

                                      <div className="flex items-center justify-between gap-2 pt-0.5">
                                        <div className="inline-flex items-center rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-2)]">
                                          <button
                                            type="button"
                                            aria-label={`Decrease quantity for ${item.name}`}
                                            onClick={() =>
                                              setCardQtyMap((prev) => ({
                                                ...prev,
                                                [cardKey]: Math.max(1, (prev[cardKey] || 1) - 1),
                                              }))
                                            }
                                            className="w-7 h-7 flex items-center justify-center cursor-pointer text-[var(--ds-text)]"
                                          >
                                            <Minus className="w-3 h-3" aria-hidden="true" />
                                          </button>
                                          <span className="px-2 text-xs font-extrabold tabular-nums">
                                            {qty}
                                          </span>
                                          <button
                                            type="button"
                                            aria-label={`Increase quantity for ${item.name}`}
                                            onClick={() =>
                                              setCardQtyMap((prev) => ({
                                                ...prev,
                                                [cardKey]: Math.min(25, (prev[cardKey] || 1) + 1),
                                              }))
                                            }
                                            className="w-7 h-7 flex items-center justify-center cursor-pointer text-[var(--ds-text)]"
                                          >
                                            <Plus className="w-3 h-3" aria-hidden="true" />
                                          </button>
                                        </div>
                                        <button
                                          type="button"
                                          disabled={!isAvailable}
                                          onClick={() => {
                                            customerVisualControls.onAddItemWithVariant(
                                              item,
                                              activeOpt?.variant || null,
                                              qty,
                                            );
                                          }}
                                          className="flex-1 min-h-[30px] px-2.5 rounded-xl bg-[#0A0A0B] text-[#C9A24B] border border-[#C9A24B]/40 text-[11px] font-extrabold inline-flex items-center justify-center gap-1 cursor-pointer hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed"
                                        >
                                          <ShoppingBag className="w-3 h-3 shrink-0" aria-hidden="true" />
                                          <span>Add to Cart</span>
                                        </button>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            );
                          })()}

                        {/* Shared Cart & Explicit Checkout Summary Card inside Customer AI */}
                        {portal === 'customer' && customerVisualControls && msg.showCheckoutSummary && (
                          <div
                            className="mt-2 w-full max-w-md rounded-2xl border border-[var(--ds-border)] bg-[var(--ds-surface)]/95 backdrop-blur-md p-3.5 shadow-md space-y-3"
                            data-testid="customer-ai-checkout-card"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 text-xs font-extrabold text-[var(--ds-text)]">
                                <ShoppingBag className="w-4 h-4 text-amber-600" aria-hidden="true" />
                                <span>Shared Cart &amp; Checkout Confirmation</span>
                              </div>
                              <div className="inline-flex rounded-lg bg-[var(--ds-surface-2)] p-0.5 border border-[var(--ds-border)]">
                                {(['delivery', 'takeaway'] as OrderType[]).map((t) => (
                                  <button
                                    key={t}
                                    type="button"
                                    onClick={() => customerVisualControls.onChangeOrderType(t)}
                                    className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold capitalize cursor-pointer ${
                                      customerVisualControls.orderType === t
                                        ? 'bg-[#0A0A0B] text-[#C9A24B]'
                                        : 'text-[var(--ds-text-muted)]'
                                    }`}
                                  >
                                    {t}
                                  </button>
                                ))}
                              </div>
                            </div>

                            {customerVisualControls.cartLines.length === 0 ? (
                              <p className="text-xs text-[var(--ds-text-muted)]">
                                Your shared cart is currently empty. Select dishes above to add them!
                              </p>
                            ) : (
                              <>
                                <div className="space-y-1.5 max-h-44 overflow-y-auto pr-0.5">
                                  {customerVisualControls.cartLines.map((line) => (
                                    <div
                                      key={line.lineId}
                                      className="flex items-center justify-between gap-2 rounded-xl bg-[var(--ds-surface-2)] px-2.5 py-1.5 text-xs"
                                    >
                                      <div className="min-w-0 flex-1">
                                        <div className="font-bold text-[var(--ds-text)] truncate">{line.name}</div>
                                        <div className="text-[10px] text-[var(--ds-text-muted)] tabular-nums">
                                          {formatPkr(line.unitPricePkr)} each · {formatPkr(line.lineTotalPkr)}
                                        </div>
                                      </div>
                                      <div className="flex items-center gap-1 shrink-0">
                                        <button
                                          type="button"
                                          onClick={() => customerVisualControls.onAdjustCartLine(line.lineId, -1)}
                                          className="w-6 h-6 rounded-lg bg-[var(--ds-surface)] border border-[var(--ds-border)] flex items-center justify-center cursor-pointer"
                                          aria-label={`Decrease ${line.name}`}
                                        >
                                          <Minus className="w-3 h-3" aria-hidden="true" />
                                        </button>
                                        <span className="w-5 text-center font-extrabold tabular-nums">
                                          {line.quantity}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => customerVisualControls.onAdjustCartLine(line.lineId, 1)}
                                          className="w-6 h-6 rounded-lg bg-[var(--ds-surface)] border border-[var(--ds-border)] flex items-center justify-center cursor-pointer"
                                          aria-label={`Increase ${line.name}`}
                                        >
                                          <Plus className="w-3 h-3" aria-hidden="true" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            customerVisualControls.onAdjustCartLine(line.lineId, -line.quantity)
                                          }
                                          className="w-6 h-6 rounded-lg text-rose-500 hover:bg-rose-500/10 flex items-center justify-center cursor-pointer"
                                          aria-label={`Remove ${line.name}`}
                                        >
                                          <Trash2 className="w-3 h-3" aria-hidden="true" />
                                        </button>
                                      </div>
                                    </div>
                                  ))}
                                </div>

                                {/* Charges Summary */}
                                <div className="rounded-xl bg-[var(--ds-surface-2)] p-2.5 text-xs space-y-1 border border-[var(--ds-border)]">
                                  <div className="flex justify-between text-[var(--ds-text-muted)]">
                                    <span>Subtotal</span>
                                    <span className="tabular-nums">{formatPkr(customerVisualControls.subtotalPkr)}</span>
                                  </div>
                                  {customerVisualControls.orderType === 'delivery' && (
                                    <div className="flex justify-between text-[var(--ds-text-muted)]">
                                      <span className="inline-flex items-center gap-1">
                                        <Truck className="w-3 h-3" aria-hidden="true" />
                                        Delivery Charges
                                      </span>
                                      <span className="tabular-nums">{formatPkr(customerVisualControls.deliveryFeePkr)}</span>
                                    </div>
                                  )}
                                  {customerVisualControls.taxPkr > 0 && (
                                    <div className="flex justify-between text-[var(--ds-text-muted)]">
                                      <span>Applicable Tax</span>
                                      <span className="tabular-nums">{formatPkr(customerVisualControls.taxPkr)}</span>
                                    </div>
                                  )}
                                  <div className="flex justify-between font-black text-sm text-[var(--ds-text)] pt-1 border-t border-[var(--ds-border)]">
                                    <span>Final Total</span>
                                    <span className="tabular-nums">{formatPkr(customerVisualControls.grandTotalPkr)}</span>
                                  </div>
                                </div>

                                {/* Customer Details & Payment Method */}
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
                                  <input
                                    type="text"
                                    value={customerVisualControls.customerName}
                                    onChange={(e) =>
                                      customerVisualControls.onUpdateCustomerDetails({ name: e.target.value })
                                    }
                                    placeholder="Your Name"
                                    className="px-2.5 py-1.5 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-2)] text-[var(--ds-text)] text-xs"
                                  />
                                  <input
                                    type="tel"
                                    value={customerVisualControls.customerPhone}
                                    onChange={(e) =>
                                      customerVisualControls.onUpdateCustomerDetails({ phone: e.target.value })
                                    }
                                    placeholder="Mobile (03XX-...)"
                                    className="px-2.5 py-1.5 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-2)] text-[var(--ds-text)] text-xs font-mono"
                                  />
                                  {customerVisualControls.orderType === 'delivery' && (
                                    <div className="sm:col-span-2 flex items-center gap-1.5">
                                      <MapPin className="w-3.5 h-3.5 text-amber-600 shrink-0" aria-hidden="true" />
                                      <input
                                        type="text"
                                        value={customerVisualControls.deliveryAddress}
                                        onChange={(e) =>
                                          customerVisualControls.onUpdateCustomerDetails({ address: e.target.value })
                                        }
                                        placeholder="Full delivery address / street & sector"
                                        className="flex-1 px-2.5 py-1.5 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-2)] text-[var(--ds-text)] text-xs"
                                      />
                                    </div>
                                  )}
                                  <div className="sm:col-span-2 flex flex-wrap items-center gap-1.5">
                                    <CreditCard className="w-3.5 h-3.5 text-amber-600 shrink-0" aria-hidden="true" />
                                    {['Cash on Delivery', 'EasyPaisa', 'JazzCash', 'Bank Transfer'].map((pm) => (
                                      <button
                                        key={pm}
                                        type="button"
                                        onClick={() =>
                                          customerVisualControls.onUpdateCustomerDetails({ paymentMethod: pm })
                                        }
                                        className={`px-2 py-1 rounded-lg text-[10px] font-bold border cursor-pointer ${
                                          customerVisualControls.paymentMethod === pm
                                            ? 'bg-[#0A0A0B] text-[#C9A24B] border-[#C9A24B]/50'
                                            : 'bg-[var(--ds-surface-2)] text-[var(--ds-text-muted)] border-[var(--ds-border)]'
                                        }`}
                                      >
                                        {pm}
                                      </button>
                                    ))}
                                  </div>
                                  {customerVisualControls.paymentMethod !== 'Cash on Delivery' && (
                                    <input
                                      type="text"
                                      value={customerVisualControls.transactionId || ''}
                                      onChange={(e) =>
                                        customerVisualControls.onUpdateCustomerDetails({
                                          transactionId: e.target.value,
                                        })
                                      }
                                      placeholder="Transaction ID (TID) or attach screenshot below"
                                      className="sm:col-span-2 px-2.5 py-1.5 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-2)] text-[var(--ds-text)] text-xs font-mono"
                                    />
                                  )}
                                </div>

                                {customerVisualControls.checkoutError && (
                                  <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-2.5 py-1.5 text-[11px] font-bold text-rose-600 dark:text-rose-300">
                                    {customerVisualControls.checkoutError}
                                  </div>
                                )}

                                <button
                                  type="button"
                                  disabled={
                                    customerVisualControls.submittingOrder ||
                                    customerVisualControls.cartLines.length === 0
                                  }
                                  onClick={() => void customerVisualControls.onConfirmPlaceOrder()}
                                  className="w-full min-h-[38px] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                                >
                                  <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                                  <span>
                                    {customerVisualControls.submittingOrder
                                      ? 'Placing Order...'
                                      : `Confirm & Place Order · ${formatPkr(customerVisualControls.grandTotalPkr)}`}
                                  </span>
                                </button>
                              </>
                            )}
                          </div>
                        )}

                        {msg.role === 'assistant' && msg.id !== 'welcome' && (
                          <button
                            type="button"
                            onClick={() => void handleCopy(msg.id, msg.text)}
                            className={`mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold cursor-pointer ${
                              isForcedDark
                                ? 'text-zinc-400 hover:text-white'
                                : 'text-[var(--ds-text-muted)] hover:text-[var(--ds-text)]'
                            }`}
                          >
                            {copiedId === msg.id ? (
                              <>
                                <Check className="w-3 h-3 text-emerald-500" aria-hidden="true" />
                                <span>Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" aria-hidden="true" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>
                        )}
                      </motion.div>
                    ))}

                    {(busy || transcribing) && (
                      <div className="flex items-start">
                        <div className={`rounded-2xl rounded-bs-md px-3.5 py-2.5 inline-flex items-center gap-2 text-xs font-semibold ${assistantBubble}`}>
                          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                          <span>
                            {transcribing
                              ? language === 'ur'
                                ? 'آواز سمجھی جا رہی ہے...'
                                : 'Understanding voice...'
                              : language === 'ur'
                                ? 'عمل کیا جا رہا ہے...'
                                : 'Thinking & executing...'}
                          </span>
                        </div>
                      </div>
                    )}

                    {recording && (
                      <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs font-bold text-red-500 flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-2">
                          <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-ping" />
                          {language === 'ur'
                            ? 'بولیں... (رکنے کے لیے مائیک دبائیں)'
                            : 'Listening... Tap Stop when done'}
                        </span>
                        <button
                          type="button"
                          onClick={stopAndTranscribeVoice}
                          className="px-2.5 py-1 rounded-lg bg-red-600 text-white text-[11px] font-bold cursor-pointer"
                        >
                          Stop
                        </button>
                      </div>
                    )}

                    {errorMsg && (
                      <div
                        role="alert"
                        className="rounded-xl border border-red-400/50 bg-red-500/10 px-3 py-2.5 text-xs text-red-600 dark:text-red-300 flex items-start gap-2"
                      >
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                        <span className="leading-snug">{errorMsg}</span>
                      </div>
                    )}

                    {/* Quick Suggestions on First Turn */}
                    {messages.length <= 1 && !busy && (
                      <div className="pt-1 flex flex-wrap gap-1.5">
                        {prompts.map((p) => (
                          <button
                            key={p}
                            type="button"
                            onClick={() => void sendMessage(p)}
                            className={`text-start px-3 py-2 rounded-xl border text-[11px] font-bold cursor-pointer transition active:scale-[0.97] ${
                              isForcedDark
                                ? 'bg-[#262A33] border-[#3F4655] text-zinc-100 hover:border-[#F97316]'
                                : 'bg-[var(--ds-surface)] border-[var(--ds-border)] text-[var(--ds-text)] hover:border-[var(--ds-accent)]'
                            }`}
                          >
                            {p}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Pending Screenshot Preview Strip */}
                  {pendingImageDataUrl && (
                    <div className="px-3.5 py-2 border-t border-[var(--ds-border)] bg-emerald-500/10 flex items-center justify-between gap-2 shrink-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <img
                          src={pendingImageDataUrl}
                          alt="Selected payment proof"
                          className="w-10 h-10 rounded-lg object-cover border border-emerald-500/40 shrink-0"
                        />
                        <span className="text-[11px] font-bold truncate">
                          Payment screenshot attached — send to verify
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setPendingImageDataUrl(null)}
                        aria-label="Remove screenshot"
                        className="p-1.5 rounded-lg hover:bg-black/10 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  )}

                  {/* Input + Voice Mic + Payment Screenshot Bar */}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void sendMessage();
                    }}
                    className={`p-3 border-t shrink-0 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex items-center gap-1.5 ${
                      isForcedDark ? 'bg-[#121212] border-[#323846]' : 'bg-[var(--ds-surface-elevated)] border-[var(--ds-border)]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => void startVoiceCommand()}
                      disabled={busy || transcribing}
                      aria-label={recording ? 'Stop voice recording' : 'Tap to speak voice command'}
                      title="Tap to speak in any language (Urdu / Punjabi / English)"
                      className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 cursor-pointer transition ${
                        recording
                          ? 'bg-red-600 text-white animate-pulse'
                          : isForcedDark
                            ? 'bg-[#262A33] text-zinc-200 hover:bg-[#323846]'
                            : 'bg-[var(--ds-surface-2)] text-[var(--ds-text)] hover:opacity-90'
                      }`}
                    >
                      {recording ? (
                        <Square className="w-4 h-4 fill-current" aria-hidden="true" />
                      ) : (
                        <Mic className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>

                    {canAttachScreenshot && (
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={busy}
                        aria-label="Attach payment screenshot"
                        title="Upload Easypaisa / JazzCash / Bank payment screenshot"
                        className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 cursor-pointer transition ${
                          pendingImageDataUrl
                            ? 'bg-emerald-600 text-white'
                            : isForcedDark
                              ? 'bg-[#262A33] text-zinc-200 hover:bg-[#323846]'
                              : 'bg-[var(--ds-surface-2)] text-[var(--ds-text)] hover:opacity-90'
                        }`}
                      >
                        <ImagePlus className="w-4 h-4" aria-hidden="true" />
                      </button>
                    )}

                    <input
                      ref={inputRef}
                      type="text"
                      value={input}
                      onChange={(e) => setInput(e.target.value)}
                      disabled={busy}
                      placeholder={
                        language === 'ur'
                          ? 'بولیں یا لکھیں (آرڈر / کمانڈ)...'
                          : 'Speak or type any command...'
                      }
                      aria-label="Message assistant"
                      className={`flex-1 min-w-0 min-h-[42px] px-3 rounded-xl border text-sm focus:outline-none focus:ring-2 ${
                        isForcedDark
                          ? 'bg-[#1C1F26] border-[#3F4655] text-white placeholder:text-zinc-400 focus:border-[#F97316] focus:ring-[#F97316]/30'
                          : 'bg-[var(--ds-surface)] border-[var(--ds-border)] text-[var(--ds-text)] placeholder:text-[var(--ds-text-muted)] focus:border-[var(--ds-accent)] focus:ring-[var(--ds-accent-soft)]'
                      }`}
                    />
                    <motion.button
                      type="submit"
                      disabled={busy || (!input.trim() && !pendingImageDataUrl)}
                      whileTap={{ scale: 0.94 }}
                      transition={DS_SPRING_SNAPPY}
                      aria-label="Send message"
                      className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                        isForcedDark
                          ? 'bg-[#F97316] text-[#111827]'
                          : isGold
                            ? 'bg-[#C9A24B] text-[#0A0A0B]'
                            : 'bg-[var(--ds-accent)] text-[var(--ds-accent-ink)]'
                      }`}
                    >
                      <Send className="w-4 h-4" aria-hidden="true" />
                    </motion.button>
                  </form>
                </>
              )}

              {/* TAB 2: COUNTER ONLINE ORDER AUTOPILOT */}
              {activeTab === 'autopilot' && autopilotControls && (
                <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
                  <div className="rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-2)] p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="font-extrabold text-sm">Online Order Autopilot</p>
                        <p className="text-[11px] opacity-75">
                          Automates ONLY online web/WhatsApp orders. Local POS orders stay manual for Counter Manager.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          autopilotControls.onChangeConfig({
                            ...autopilotControls.config,
                            enabled: !autopilotControls.config.enabled,
                          })
                        }
                        className={`px-3 py-1.5 rounded-xl font-extrabold cursor-pointer shrink-0 ${
                          autopilotControls.config.enabled
                            ? 'bg-emerald-600 text-white'
                            : 'bg-zinc-600 text-white'
                        }`}
                      >
                        {autopilotControls.config.enabled ? 'ON' : 'OFF'}
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="rounded-xl border border-[var(--ds-border)] p-3 space-y-1.5">
                      <label className="block text-[11px] font-bold opacity-80">
                        Auto-Accept & KOT Window
                      </label>
                      <select
                        value={autopilotControls.config.autoAcceptDelayMinutes}
                        onChange={(e) =>
                          autopilotControls.onChangeConfig({
                            ...autopilotControls.config,
                            autoAcceptDelayMinutes: Number(e.target.value),
                          })
                        }
                        className="w-full rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface)] px-2.5 py-1.5 font-bold"
                      >
                        <option value={0}>Instant (0 min)</option>
                        <option value={2}>Within 2 min</option>
                        <option value={3}>Within 3 min (Default)</option>
                        <option value={5}>Within 5 min</option>
                      </select>
                    </div>

                    <div className="rounded-xl border border-[var(--ds-border)] p-3 space-y-1.5">
                      <label className="block text-[11px] font-bold opacity-80">
                        Ready & Rider Assign Delay
                      </label>
                      <select
                        value={autopilotControls.config.autoAssignDelayMinutes}
                        onChange={(e) =>
                          autopilotControls.onChangeConfig({
                            ...autopilotControls.config,
                            autoAssignDelayMinutes: Number(e.target.value),
                          })
                        }
                        className="w-full rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface)] px-2.5 py-1.5 font-bold"
                      >
                        <option value={10}>10 minutes</option>
                        <option value={15}>15 minutes (Default)</option>
                        <option value={18}>18 minutes</option>
                        <option value={20}>20 minutes</option>
                      </select>
                    </div>
                  </div>

                  <div className="rounded-xl border border-[var(--ds-border)] p-3 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-extrabold">Live Autopilot Activity</span>
                      <button
                        type="button"
                        onClick={autopilotControls.onRunNow}
                        className="px-2.5 py-1 rounded-lg bg-amber-500/20 text-amber-600 dark:text-amber-300 font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" aria-hidden="true" />
                        Check Now
                      </button>
                    </div>
                    {autopilotControls.logs.length === 0 ? (
                      <p className="opacity-65 py-2">
                        Watching online orders: auto-verifies payment proofs, auto-accepts & prints KOT within {autopilotControls.config.autoAcceptDelayMinutes}m, reprints customer add-ons automatically, and assigns free online riders after {autopilotControls.config.autoAssignDelayMinutes}m.
                      </p>
                    ) : (
                      <ul className="space-y-1.5 max-h-56 overflow-y-auto">
                        {autopilotControls.logs.map((entry) => (
                          <li
                            key={entry.id}
                            className="rounded-lg bg-[var(--ds-surface-2)] px-2.5 py-1.5 flex items-start justify-between gap-2"
                          >
                            <span className="leading-snug">{entry.text}</span>
                            <span className="text-[10px] opacity-60 shrink-0">{entry.time}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}

              {/* TAB 3: ADMIN TRAINED STOCK & RECIPE BRAIN */}
              {activeTab === 'brain' && adminControls && (
                <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
                  <div className="rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-2)] p-3">
                    <p className="font-extrabold text-sm">Trained Stock & Recipe Brain</p>
                    <p className="text-[11px] opacity-75 mt-0.5">
                      Tell AI in Urdu or English how much stock each dish uses (e.g. “Pizza mein 250g aata, 150g cheese lagta hai”). AI saves it here and calculates daily consumption automatically.
                    </p>
                  </div>

                  <div className="space-y-2">
                    <p className="font-extrabold">
                      Trained Dish Recipes ({adminControls.trainingMemory.recipes.length})
                    </p>
                    {adminControls.trainingMemory.recipes.length === 0 ? (
                      <p className="opacity-65">No recipes trained yet. Speak or type a dish recipe in Chat!</p>
                    ) : (
                      adminControls.trainingMemory.recipes.map((rec) => (
                        <div
                          key={rec.id}
                          className="rounded-xl border border-[var(--ds-border)] p-3 flex items-start justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <p className="font-extrabold">{rec.dishName}</p>
                            <p className="opacity-75 mt-0.5">
                              {rec.ingredients.map((i) => `${i.name}: ${i.quantity}${i.unit}`).join(' · ')}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => adminControls.onDeleteRecipe(rec.id)}
                            aria-label={`Delete recipe ${rec.dishName}`}
                            className="p-1.5 rounded-lg text-red-500 hover:bg-red-500/10 cursor-pointer shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      ))
                    )}
                  </div>

                  <div className="space-y-2">
                    <p className="font-extrabold">
                      Trained Rules & Notes ({adminControls.trainingMemory.notes.length})
                    </p>
                    {adminControls.trainingMemory.notes.length === 0 ? (
                      <p className="opacity-65">No operational notes saved yet.</p>
                    ) : (
                      adminControls.trainingMemory.notes.map((n) => (
                        <div
                          key={n.id}
                          className="rounded-xl border border-[var(--ds-border)] p-2.5 flex items-start justify-between gap-2"
                        >
                          <p className="leading-snug">{n.text}</p>
                          <button
                            type="button"
                            onClick={() => adminControls.onDeleteNote(n.id)}
                            aria-label="Delete note"
                            className="p-1 rounded-lg text-red-500 hover:bg-red-500/10 cursor-pointer shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {/* TAB 4: ADMIN LIVE UI EDITOR (ALL 5 PORTALS) */}
              {activeTab === 'ui_editor' && adminControls && (
                <div className="flex-1 overflow-y-auto p-4 space-y-3.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-extrabold text-sm">Live 5-Portal UI Editor</p>
                    <select
                      value={editorPortal}
                      onChange={(e) => setEditorPortal(e.target.value as AgentPortalRole)}
                      aria-label="Select portal to edit"
                      className="rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface-2)] px-2.5 py-1 font-bold"
                    >
                      <option value="customer">Customer Website</option>
                      <option value="counter">Counter POS</option>
                      <option value="waiter">Waiter App</option>
                      <option value="rider">Rider App</option>
                      <option value="admin">Admin App</option>
                    </select>
                  </div>

                  {/* Banner text editor */}
                  <div className="rounded-xl border border-[var(--ds-border)] p-3 space-y-2">
                    <label className="font-bold block">Portal Live Banner</label>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={bannerDraft}
                        onChange={(e) => setBannerDraft(e.target.value)}
                        placeholder="e.g. Free delivery above Rs. 1500!"
                        className="flex-1 rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface)] px-2.5 py-1.5"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          applyAdminUiAction({
                            type: 'edit_portal_ui',
                            targetPortal: editorPortal,
                            uiOperation: 'set_banner',
                            bannerText: bannerDraft,
                          })
                        }
                        className="px-3 py-1.5 rounded-lg bg-[var(--ds-accent)] text-[var(--ds-accent-ink)] font-bold cursor-pointer"
                      >
                        Save
                      </button>
                    </div>
                  </div>

                  {/* Rename existing button */}
                  <div className="rounded-xl border border-[var(--ds-border)] p-3 space-y-2">
                    <p className="font-bold">Rename Portal Button</p>
                    <div className="grid grid-cols-2 gap-1.5">
                      <select
                        value={renameKey}
                        onChange={(e) => setRenameKey(e.target.value)}
                        className="rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface)] px-2 py-1.5 font-semibold"
                      >
                        <option value="ai_help">AI Help Launcher</option>
                        <option value="place_order">Place Order Button</option>
                        <option value="menu">Menu Button</option>
                        <option value="offers">Offers Button</option>
                        <option value="kitchen_print">Kitchen Print Button</option>
                      </select>
                      <input
                        type="text"
                        value={renameLabel}
                        onChange={(e) => setRenameLabel(e.target.value)}
                        placeholder="New button label"
                        className="rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface)] px-2 py-1.5"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={!renameLabel.trim()}
                      onClick={() => {
                        applyAdminUiAction({
                          type: 'edit_portal_ui',
                          targetPortal: editorPortal,
                          uiOperation: 'rename_button',
                          buttonKey: renameKey,
                          buttonLabel: renameLabel.trim(),
                        });
                        setRenameLabel('');
                      }}
                      className="w-full py-1.5 rounded-lg bg-[var(--ds-accent)] text-[var(--ds-accent-ink)] font-bold cursor-pointer disabled:opacity-40"
                    >
                      Apply Rename Live
                    </button>
                  </div>

                  {/* Add / Reorder / Delete Custom Buttons */}
                  <div className="rounded-xl border border-[var(--ds-border)] p-3 space-y-2">
                    <p className="font-bold">Add Custom Quick Button</p>
                    <input
                      type="text"
                      value={newBtnLabel}
                      onChange={(e) => setNewBtnLabel(e.target.value)}
                      placeholder="Button label (e.g. Today Deals)"
                      className="w-full rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface)] px-2.5 py-1.5"
                    />
                    <input
                      type="text"
                      value={newBtnAction}
                      onChange={(e) => setNewBtnAction(e.target.value)}
                      placeholder="Action (e.g. ai:Show pizza deals or view:offers)"
                      className="w-full rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface)] px-2.5 py-1.5"
                    />
                    <button
                      type="button"
                      disabled={!newBtnLabel.trim()}
                      onClick={() => {
                        applyAdminUiAction({
                          type: 'edit_portal_ui',
                          targetPortal: editorPortal,
                          uiOperation: 'add_button',
                          buttonLabel: newBtnLabel.trim(),
                          buttonAction: newBtnAction.trim(),
                        });
                        setNewBtnLabel('');
                      }}
                      className="w-full py-1.5 rounded-lg bg-emerald-600 text-white font-bold inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40"
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      Add Button to {editorPortal}
                    </button>

                    {editorPortalCfg && editorPortalCfg.customButtons.length > 0 && (
                      <div className="pt-2 space-y-1.5">
                        {editorPortalCfg.customButtons.map((btn, idx) => (
                          <div
                            key={btn.id}
                            className="rounded-lg bg-[var(--ds-surface-2)] px-2.5 py-1.5 flex items-center justify-between gap-2"
                          >
                            <span className="font-bold truncate">
                              {idx + 1}. {btn.label}
                            </span>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                aria-label={`Move ${btn.label} up`}
                                onClick={() =>
                                  applyAdminUiAction({
                                    type: 'edit_portal_ui',
                                    targetPortal: editorPortal,
                                    uiOperation: 'move_button_up',
                                    buttonKey: btn.id,
                                  })
                                }
                                className="p-1 rounded hover:bg-black/10 cursor-pointer"
                              >
                                <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                aria-label={`Move ${btn.label} down`}
                                onClick={() =>
                                  applyAdminUiAction({
                                    type: 'edit_portal_ui',
                                    targetPortal: editorPortal,
                                    uiOperation: 'move_button_down',
                                    buttonKey: btn.id,
                                  })
                                }
                                className="p-1 rounded hover:bg-black/10 cursor-pointer"
                              >
                                <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                aria-label={`Delete ${btn.label}`}
                                onClick={() =>
                                  applyAdminUiAction({
                                    type: 'edit_portal_ui',
                                    targetPortal: editorPortal,
                                    uiOperation: 'delete_button',
                                    buttonKey: btn.id,
                                  })
                                }
                                className="p-1 rounded text-red-500 hover:bg-red-500/10 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      applyAdminUiAction({
                        type: 'edit_portal_ui',
                        targetPortal: editorPortal,
                        uiOperation: 'reset_portal',
                      })
                    }
                    className="w-full py-2 rounded-xl border border-red-500/40 text-red-500 font-bold cursor-pointer hover:bg-red-500/10"
                  >
                    Reset {editorPortal} UI to Defaults
                  </button>
                </div>
              )}

              {/* TAB 5: ADMIN 24/7 WATCHDOG & AI ERROR DIAGNOSTICS */}
              {activeTab === 'watchdog' && adminControls && (
                <div className="flex-1 overflow-y-auto p-4 space-y-3.5 text-xs">
                  <div className="rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-2)] p-3 flex items-center justify-between gap-2">
                    <div>
                      <p className="font-extrabold text-sm flex items-center gap-1.5">
                        <Activity className="w-4 h-4 text-emerald-500" aria-hidden="true" />
                        24/7 AI Watchdog
                      </p>
                      <p className="text-[11px] opacity-75">
                        Monitors Server, Firebase, Supabase & live runtime errors (keys stay server-only).
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={watchdogBusy}
                      onClick={() => void runWatchdogScan()}
                      className="px-3 py-1.5 rounded-xl bg-[var(--ds-accent)] text-[var(--ds-accent-ink)] font-bold inline-flex items-center gap-1 cursor-pointer shrink-0 disabled:opacity-50"
                    >
                      {watchdogBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      Scan
                    </button>
                  </div>

                  {watchdogResult && (
                    <div
                      className={`rounded-xl border p-3 space-y-1.5 ${
                        watchdogResult.healthStatus === 'healthy'
                          ? 'border-emerald-500/40 bg-emerald-500/10'
                          : 'border-amber-500/40 bg-amber-500/10'
                      }`}
                    >
                      <p className="font-extrabold">
                        Status: {watchdogResult.healthStatus === 'healthy' ? 'All Healthy' : 'Needs Attention'}
                      </p>
                      <p className="whitespace-pre-wrap leading-relaxed">{watchdogResult.diagnosis}</p>
                    </div>
                  )}

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <p className="font-extrabold">Captured Runtime Errors ({watchdogErrors.length})</p>
                      {watchdogErrors.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            clearRuntimeErrors();
                            setWatchdogErrors([]);
                          }}
                          className="text-[11px] font-bold text-red-500 cursor-pointer"
                        >
                          Clear Log
                        </button>
                      )}
                    </div>
                    {watchdogErrors.length === 0 ? (
                      <p className="opacity-65">No runtime errors detected across portals.</p>
                    ) : (
                      watchdogErrors.slice(0, 10).map((err) => (
                        <div key={err.id} className="rounded-lg border border-red-400/30 bg-red-500/5 p-2.5">
                          <div className="flex items-center justify-between gap-2 text-[10px] opacity-70">
                            <span className="font-bold uppercase">{err.portal} · {err.source}</span>
                            <span>{new Date(err.timestamp).toLocaleTimeString()}</span>
                          </div>
                          <p className="font-semibold mt-0.5 break-words">{err.message}</p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
    </>
  );

  return (
    <div data-testid={testId} className="no-print w-full">
      {/* Hidden image picker for payment screenshots */}
      {canAttachScreenshot && (
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={handleImagePicked}
          className="hidden"
          aria-label="Upload payment screenshot"
        />
      )}

      {isBoard ? (
        <section
          aria-label={displayTitle}
          data-testid={`${testId}-board`}
          className={`w-full rounded-2xl border shadow-sm flex flex-col overflow-hidden ${panelSurface} ${
            boardClassName || 'h-[calc(100dvh-152px)] lg:h-[calc(100dvh-118px)] min-h-[460px]'
          }`}
        >
          {boardInnerContent}
        </section>
      ) : (
        <>
          {/* Floating Launcher Button (only used if mode="floating" is explicitly requested) */}
          <AnimatePresence>
            {!open && (
              <motion.button
                type="button"
                data-testid={`${testId}-launcher`}
                initial={{ opacity: 0, scale: 0.85, y: 12 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.85, y: 8 }}
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.94 }}
                transition={DS_SPRING_SNAPPY}
                onClick={() => setOpen(true)}
                aria-label={`Open ${displayTitle}`}
                className={`fixed ${launcherClassName} z-40 h-12 px-4 rounded-2xl shadow-xl inline-flex items-center gap-2 font-extrabold text-xs cursor-pointer ds-focus-ring ${launcherTone}`}
                style={{ touchAction: 'manipulation' }}
              >
                <Sparkles
                  className={`w-4 h-4 shrink-0 ${
                    isForcedDark ? 'text-[#111827]' : isGold ? 'text-[#C9A24B]' : 'text-[var(--ds-accent-ink)]'
                  }`}
                  aria-hidden="true"
                />
                <span
                  className={
                    isForcedDark
                      ? 'text-[#111827]'
                      : isGold
                        ? 'text-white'
                        : 'text-[var(--ds-accent-ink)]'
                  }
                >
                  {launcherLabel}
                </span>
                {autopilotControls?.config.enabled && (
                  <span
                    className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0"
                    title="Online Autopilot active"
                  />
                )}
              </motion.button>
            )}
          </AnimatePresence>

          {/* Slide-Up Autonomous AI Dock / Mobile Sheet */}
          <AnimatePresence>
            {open && (
              <div className="fixed inset-0 z-50 flex items-end justify-end p-0 sm:p-5 pointer-events-none">
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.16 }}
                  onClick={() => setOpen(false)}
                  className="fixed inset-0 bg-black/40 backdrop-blur-[1px] sm:hidden pointer-events-auto"
                />
                <motion.section
                  role="dialog"
                  aria-label={displayTitle}
                  initial={{ opacity: 0, y: 28, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 20, scale: 0.96 }}
                  transition={{ duration: 0.24, ease: DS_EASE }}
                  className={`relative pointer-events-auto w-full sm:w-[420px] h-[82vh] sm:h-[600px] max-h-[88vh] rounded-t-3xl sm:rounded-2xl border shadow-2xl flex flex-col overflow-hidden ${panelSurface}`}
                >
                  {boardInnerContent}
                </motion.section>
              </div>
            )}
          </AnimatePresence>
        </>
      )}
    </div>
  );
};
