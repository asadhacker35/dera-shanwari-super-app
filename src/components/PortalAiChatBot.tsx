import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  Check,
  Copy,
  Loader2,
  RotateCcw,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import { auth } from '../firebase';
import { DS_EASE, DS_SPRING_SNAPPY } from './ui';

export type PortalChatRole = 'customer' | 'counter' | 'admin' | 'rider';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
}

export interface PortalAiChatBotProps {
  portal: PortalChatRole;
  title?: string;
  subtitle?: string;
  language?: 'en' | 'ur';
  context?: Record<string, unknown>;
  quickPrompts?: string[];
  theme?: 'auto' | 'dark' | 'gold';
  launcherClassName?: string;
  testId?: string;
}

const PORTAL_DEFAULTS: Record<
  PortalChatRole,
  { title: string; subtitle: string; greeting: string; prompts: string[] }
> = {
  customer: {
    title: 'Dera Intelligence',
    subtitle: 'Menu & ordering helper',
    greeting:
      'Assalam-o-Alaikum! Ask me for dish recommendations, spicy options, family combos, or ordering help in English or Urdu.',
    prompts: [
      'Suggest a dinner for 4 people',
      'What are your best BBQ items?',
      'Any active offers right now?',
      'اردو میں مینو کا مشورہ دیں',
    ],
  },
  counter: {
    title: 'Counter Intelligence',
    subtitle: 'POS & kitchen co-pilot',
    greeting:
      'Ready to help at the counter. Ask about rush-hour order priority, table flow, print issues, or quick customer replies.',
    prompts: [
      'How should I prioritize current queues?',
      'Draft a polite delay message for a customer',
      'Quick steps if kitchen printer stops',
      'Suggest a combo upsell line',
    ],
  },
  admin: {
    title: 'Admin Intelligence',
    subtitle: 'Executive live insights',
    greeting:
      'Welcome! I can summarize today’s revenue, cash drawer, order pipeline, table occupancy, and online riders from your live snapshot.',
    prompts: [
      'Summarize today’s performance',
      'Any bottlenecks or alerts to fix?',
      'Draft a shift handoff checklist',
      'آج کی سیلز کا مختصر جائزہ دیں',
    ],
  },
  rider: {
    title: 'Rider Assistant',
    subtitle: 'Road-ready delivery help',
    greeting:
      'Stay safe on the road! Ask me for quick customer arrival messages, GPS tips, or pickup/delivery steps in English or Urdu.',
    prompts: [
      'Draft an “I have arrived” message',
      'Customer is not picking up the phone',
      'How to share my live GPS pin?',
      'اردو میں کسٹمر کے لیے میسج لکھیں',
    ],
  },
};

export const PortalAiChatBot: React.FC<PortalAiChatBotProps> = ({
  portal,
  title,
  subtitle,
  language = 'en',
  context,
  quickPrompts,
  theme = 'auto',
  launcherClassName = 'bottom-20 lg:bottom-5 end-4',
  testId = `ai-chatbot-${portal}`,
}) => {
  const defaults = PORTAL_DEFAULTS[portal];
  const displayTitle = title || defaults.title;
  const displaySubtitle = subtitle || defaults.subtitle;
  const prompts = quickPrompts && quickPrompts.length > 0 ? quickPrompts : defaults.prompts;

  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    {
      id: 'welcome',
      role: 'assistant',
      text: defaults.greeting,
      timestamp: new Date().toISOString(),
    },
  ]);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => inputRef.current?.focus(), 140);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(t);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, busy, open]);

  const sendMessage = useCallback(
    async (rawText?: string) => {
      const text = (rawText ?? input).trim();
      if (!text || busy) return;

      setErrorMsg(null);
      setInput('');

      const userMsg: ChatMessage = {
        id: `u_${Date.now()}`,
        role: 'user',
        text,
        timestamp: new Date().toISOString(),
      };

      const historySnapshot = messages
        .filter((m) => m.id !== 'welcome')
        .slice(-8)
        .map((m) => ({ role: m.role, text: m.text }));

      setMessages((prev) => [...prev, userMsg]);
      setBusy(true);

      try {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
        };
        const currentUser = auth.currentUser;
        if (currentUser) {
          try {
            const idToken = await currentUser.getIdToken();
            if (idToken) headers.Authorization = `Bearer ${idToken}`;
          } catch {
            // Proceed cleanly; server enforces auth on admin portal
          }
        }

        const resp = await fetch('/api/ai/portal-chat', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            portal,
            message: text,
            language,
            history: historySnapshot,
            context: context || {},
          }),
        });

        const data = (await resp.json().catch(() => ({}))) as {
          reply?: string;
          error?: string;
        };

        if (!resp.ok || !data.reply) {
          throw new Error(data.error || `Request failed (${resp.status}).`);
        }

        setMessages((prev) => [
          ...prev,
          {
            id: `a_${Date.now()}`,
            role: 'assistant',
            text: data.reply || '',
            timestamp: new Date().toISOString(),
          },
        ]);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to reach assistant.');
      } finally {
        setBusy(false);
      }
    },
    [input, busy, messages, portal, language, context],
  );

  const handleReset = () => {
    setErrorMsg(null);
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

  return (
    <div data-testid={testId} className="no-print">
      {/* Floating Launcher Button */}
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
              AI Help
            </span>
          </motion.button>
        )}
      </AnimatePresence>

      {/* Slide-Up Chat Dock / Mobile Sheet */}
      <AnimatePresence>
        {open && (
          <div className="fixed inset-0 z-50 flex items-end justify-end p-0 sm:p-5 pointer-events-none">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={() => setOpen(false)}
              className="fixed inset-0 bg-black/35 backdrop-blur-[1px] sm:hidden pointer-events-auto"
            />
            <motion.section
              role="dialog"
              aria-label={displayTitle}
              initial={{ opacity: 0, y: 28, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 20, scale: 0.96 }}
              transition={{ duration: 0.24, ease: DS_EASE }}
              className={`relative pointer-events-auto w-full sm:w-[390px] h-[78vh] sm:h-[540px] max-h-[86vh] rounded-t-3xl sm:rounded-2xl border shadow-2xl flex flex-col overflow-hidden ${panelSurface}`}
            >
              {/* Header */}
              <div className={`px-4 py-3.5 border-b flex items-center justify-between gap-2 shrink-0 ${headerTone}`}>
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
                    <h2 className="text-sm font-extrabold truncate leading-tight">{displayTitle}</h2>
                    <p
                      className={`text-[11px] truncate ${
                        isForcedDark || isGold ? 'text-zinc-300' : 'text-[var(--ds-text-muted)]'
                      }`}
                    >
                      {displaySubtitle}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={handleReset}
                    aria-label="Clear chat"
                    title="New conversation"
                    className={`w-9 h-9 rounded-xl flex items-center justify-center cursor-pointer transition ${
                      isForcedDark || isGold
                        ? 'text-zinc-300 hover:bg-white/10 hover:text-white'
                        : 'text-[var(--ds-text-muted)] hover:bg-[var(--ds-surface-2)] hover:text-[var(--ds-text)]'
                    }`}
                  >
                    <RotateCcw className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    aria-label="Close assistant"
                    className={`w-9 h-9 rounded-xl flex items-center justify-center cursor-pointer transition ${
                      isForcedDark || isGold
                        ? 'text-zinc-300 hover:bg-white/10 hover:text-white'
                        : 'text-[var(--ds-text-muted)] hover:bg-[var(--ds-surface-2)] hover:text-[var(--ds-text)]'
                    }`}
                  >
                    <X className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* Messages List */}
              <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-3.5 space-y-3">
                {messages.map((msg) => (
                  <motion.div
                    key={msg.id}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.18, ease: DS_EASE }}
                    className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      dir="auto"
                      className={`max-w-[86%] rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed whitespace-pre-wrap break-words ${
                        msg.role === 'user'
                          ? `${userBubble} rounded-be-md font-semibold`
                          : `${assistantBubble} rounded-bs-md`
                      }`}
                    >
                      {msg.text}
                    </div>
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

                {busy && (
                  <div className="flex items-start">
                    <div className={`rounded-2xl rounded-bs-md px-3.5 py-2.5 inline-flex items-center gap-2 text-xs font-semibold ${assistantBubble}`}>
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                      <span>Thinking...</span>
                    </div>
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

              {/* Input Bar */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendMessage();
                }}
                className={`p-3 border-t shrink-0 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex items-center gap-2 ${
                  isForcedDark ? 'bg-[#121212] border-[#323846]' : 'bg-[var(--ds-surface-elevated)] border-[var(--ds-border)]'
                }`}
              >
                <input
                  ref={inputRef}
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  disabled={busy}
                  placeholder={language === 'ur' ? 'اپنا سوال لکھیں...' : 'Ask anything...'}
                  aria-label="Message assistant"
                  className={`flex-1 min-h-[44px] px-3.5 rounded-xl border text-sm focus:outline-none focus:ring-2 ${
                    isForcedDark
                      ? 'bg-[#1C1F26] border-[#3F4655] text-white placeholder:text-zinc-400 focus:border-[#F97316] focus:ring-[#F97316]/30'
                      : 'bg-[var(--ds-surface)] border-[var(--ds-border)] text-[var(--ds-text)] placeholder:text-[var(--ds-text-muted)] focus:border-[var(--ds-accent)] focus:ring-[var(--ds-accent-soft)]'
                  }`}
                />
                <motion.button
                  type="submit"
                  disabled={busy || !input.trim()}
                  whileTap={{ scale: 0.94 }}
                  transition={DS_SPRING_SNAPPY}
                  aria-label="Send message"
                  className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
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
            </motion.section>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};
