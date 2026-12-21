/**
 * Dera Shanwari — Unified Staff Portal Design System.
 *
 * ONE shared commercial restaurant POS & enterprise SaaS design language
 * consumed exclusively by the four internal applications:
 *   1. Admin App
 *   2. Counter App
 *   3. Waiter App
 *   4. Rider App
 *
 * Palette Architecture (60-30-10 discipline):
 *   - Canvas:       #F4F6F9 (Light) / #0B1120 (Dark)
 *   - Surface Card: #FFFFFF (Light) / #111827 (Dark)
 *   - Border:       #E2E8F0 (Light) / #1E293B (Dark)
 *   - Primary:      #0F172A Deep Navy / Dark Charcoal
 *   - Secondary:    #475569 Slate Grey
 *   - Accent:       #0D9488 Refined Teal
 *   - Semantic:     #16A34A Success · #D97706 Warning · #DC2626 Danger · #1D4ED8 Info
 *
 * NEVER import this module into CustomerApp.tsx.
 */

import React, {useEffect} from 'react';
import {AlertTriangle, CheckCircle2, Info, Loader2, RefreshCw, X} from 'lucide-react';
import {sanitizeStaffErrorMessage} from '../../lib/staffErrorMessages';

export type StaffActionVariant =
  | 'primary'
  | 'accent'
  | 'success'
  | 'secondary'
  | 'outline'
  | 'danger'
  | 'ghost';
export type StaffActionSize = 'sm' | 'md' | 'lg';
export type StaffSemanticTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'accent';

export const STAFF_PALETTE = {
  primary: '#0F172A',
  primaryHover: '#1E293B',
  secondary: '#475569',
  accent: '#0D9488',
  accentDark: '#0F766E',
  canvasLight: '#F4F6F9',
  canvasDark: '#0B1120',
  surfaceLight: '#FFFFFF',
  surfaceDark: '#111827',
  borderLight: '#E2E8F0',
  borderDark: '#1E293B',
  textPrimaryLight: '#0F172A',
  textSecondaryLight: '#64748B',
  success: '#16A34A',
  warning: '#D97706',
  danger: '#DC2626',
  info: '#1D4ED8',
} as const;

export const STAFF_UI_TOKENS = {
  canvas: 'bg-[#F4F6F9] text-[#0F172A] dark:bg-[#0B1120] dark:text-slate-100',
  header:
    'bg-white/95 dark:bg-[#111827]/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800',
  card: 'bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.04)]',
  cardSubtle:
    'bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl',
  input:
    'min-h-[42px] sm:min-h-[38px] w-full rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 px-3 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600/25 focus:border-teal-600 dark:focus:border-teal-400 transition-colors',
  select:
    'min-h-[42px] sm:min-h-[38px] rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 px-3 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/25 focus:border-teal-600 dark:focus:border-teal-400 transition-colors',
  textarea:
    'w-full rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 px-3 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600/25 focus:border-teal-600 dark:focus:border-teal-400 transition-colors',
  divider: 'border-slate-200 dark:border-slate-800',
  labelMuted: 'text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400',
  tableHeader:
    'bg-slate-50 dark:bg-slate-900/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800',
  segmentedWrap:
    'inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800',
  segmentedItemActive:
    'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-[0_1px_2px_rgba(15,23,42,0.06)] font-semibold',
  segmentedItemIdle:
    'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 font-medium',
} as const;

const BUTTON_VARIANTS: Record<StaffActionVariant, string> = {
  primary:
    'bg-[#0F172A] hover:bg-[#1E293B] text-white dark:bg-teal-600 dark:hover:bg-teal-500 dark:text-white border border-transparent',
  accent:
    'bg-teal-700 hover:bg-teal-800 text-white dark:bg-teal-600 dark:hover:bg-teal-500 dark:text-white border border-transparent',
  success:
    'bg-emerald-700 hover:bg-emerald-800 text-white dark:bg-emerald-600 dark:hover:bg-emerald-500 dark:text-white border border-transparent',
  secondary:
    'bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 dark:bg-slate-900 dark:hover:bg-slate-800 dark:text-slate-100 dark:border-slate-700',
  outline:
    'bg-transparent hover:bg-slate-100 text-slate-800 border border-slate-300 dark:hover:bg-slate-800 dark:text-slate-100 dark:border-slate-700',
  danger:
    'bg-red-600 hover:bg-red-700 text-white dark:bg-red-600 dark:hover:bg-red-500 dark:text-white border border-transparent',
  ghost:
    'bg-transparent hover:bg-slate-100 text-slate-700 dark:hover:bg-slate-800 dark:text-slate-200 border border-transparent',
};

const BUTTON_SIZES: Record<StaffActionSize, string> = {
  sm: 'min-h-[38px] sm:min-h-[34px] px-3 py-1.5 text-xs gap-1.5',
  md: 'min-h-[44px] sm:min-h-[38px] px-4 py-2 text-xs sm:text-sm gap-2',
  lg: 'min-h-[46px] px-5 py-2.5 text-sm gap-2',
};

export interface StaffActionButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: StaffActionVariant;
  size?: StaffActionSize;
  fullWidth?: boolean;
  loading?: boolean;
}

export const StaffActionButton: React.FC<StaffActionButtonProps> = ({
  variant = 'primary',
  size = 'md',
  fullWidth = false,
  loading = false,
  disabled,
  className = '',
  type = 'button',
  children,
  ...rest
}) => (
  <button
    type={type}
    disabled={disabled || loading}
    className={`inline-flex items-center justify-center rounded-lg font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/40 disabled:opacity-50 disabled:cursor-not-allowed ${BUTTON_VARIANTS[variant]} ${BUTTON_SIZES[size]} ${fullWidth ? 'w-full' : ''} ${className}`}
    {...rest}
  >
    {loading && <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />}
    {children}
  </button>
);

export interface StaffInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  helperText?: string;
  errorText?: string;
}

export const StaffInput: React.FC<StaffInputProps> = ({
  label,
  helperText,
  errorText,
  id,
  className = '',
  ...rest
}) => {
  const inputId = id || (label ? `staff-input-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}` : undefined);
  return (
    <div className="space-y-1.5 w-full">
      {label && (
        <label htmlFor={inputId} className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
          {label}
        </label>
      )}
      <input
        id={inputId}
        className={`${STAFF_UI_TOKENS.input} ${errorText ? 'border-red-500 focus:ring-red-500/25 focus:border-red-500' : ''} ${className}`}
        {...rest}
      />
      {errorText ? (
        <p className="text-[11px] font-medium text-red-600 dark:text-red-400">{errorText}</p>
      ) : helperText ? (
        <p className="text-[11px] text-slate-500 dark:text-slate-400">{helperText}</p>
      ) : null}
    </div>
  );
};

export interface StaffSelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
}

export const StaffSelect: React.FC<StaffSelectProps> = ({label, id, className = '', children, ...rest}) => {
  const selectId = id || (label ? `staff-select-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}` : undefined);
  return (
    <div className="space-y-1.5 w-full">
      {label && (
        <label htmlFor={selectId} className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
          {label}
        </label>
      )}
      <select id={selectId} className={`${STAFF_UI_TOKENS.select} w-full ${className}`} {...rest}>
        {children}
      </select>
    </div>
  );
};

export interface StaffTextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
}

export const StaffTextarea: React.FC<StaffTextareaProps> = ({label, id, className = '', ...rest}) => {
  const areaId = id || (label ? `staff-area-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}` : undefined);
  return (
    <div className="space-y-1.5 w-full">
      {label && (
        <label htmlFor={areaId} className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
          {label}
        </label>
      )}
      <textarea id={areaId} className={`${STAFF_UI_TOKENS.textarea} ${className}`} {...rest} />
    </div>
  );
};

export interface StaffSurfaceCardProps extends React.HTMLAttributes<HTMLDivElement> {
  padded?: boolean;
  subtle?: boolean;
}

export const StaffSurfaceCard: React.FC<StaffSurfaceCardProps> = ({
  padded = true,
  subtle = false,
  className = '',
  children,
  ...rest
}) => (
  <div
    className={`${subtle ? STAFF_UI_TOKENS.cardSubtle : STAFF_UI_TOKENS.card} ${padded ? 'p-4 sm:p-5' : ''} ${className}`}
    {...rest}
  >
    {children}
  </div>
);

const STATUS_DOT_CLASS: Record<StaffSemanticTone, string> = {
  neutral: 'bg-slate-400 dark:bg-slate-500',
  info: 'bg-blue-600 dark:bg-blue-400',
  accent: 'bg-teal-600 dark:bg-teal-400',
  success: 'bg-emerald-600 dark:bg-emerald-400',
  warning: 'bg-amber-600 dark:bg-amber-400',
  danger: 'bg-red-600 dark:bg-red-400',
};

const STATUS_TEXT_CLASS: Record<StaffSemanticTone, string> = {
  neutral: 'text-slate-600 dark:text-slate-300',
  info: 'text-blue-700 dark:text-blue-300',
  accent: 'text-teal-700 dark:text-teal-300',
  success: 'text-emerald-700 dark:text-emerald-300',
  warning: 'text-amber-700 dark:text-amber-300',
  danger: 'text-red-700 dark:text-red-300',
};

/**
 * Clean unboxed semantic status indicator (static dot + readable label).
 * Enforces zero-pill metadata discipline across dense operational views.
 */
export const StaffStatusIndicator: React.FC<{
  label: string;
  tone?: StaffSemanticTone;
  className?: string;
}> = ({label, tone = 'neutral', className = ''}) => (
  <span
    className={`inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wide whitespace-nowrap ${STATUS_TEXT_CLASS[tone]} ${className}`}
  >
    <span className={`w-2 h-2 rounded-full shrink-0 ${STATUS_DOT_CLASS[tone]}`} aria-hidden="true" />
    <span>{label}</span>
  </span>
);

export const StaffSectionHeader: React.FC<{
  title: string;
  subtitle?: string;
  eyebrow?: string;
  action?: React.ReactNode;
  className?: string;
}> = ({title, subtitle, eyebrow, action, className = ''}) => (
  <div className={`flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 ${className}`}>
    <div className="min-w-0">
      {eyebrow && (
        <div className="text-[11px] font-semibold uppercase tracking-wider text-teal-700 dark:text-teal-400 mb-1">
          {eyebrow}
        </div>
      )}
      <h2 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-white leading-tight">
        {title}
      </h2>
      {subtitle && (
        <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-2xl">
          {subtitle}
        </p>
      )}
    </div>
    {action && <div className="flex items-center gap-2 shrink-0 flex-wrap">{action}</div>}
  </div>
);

export interface StaffKpiItem {
  label: string;
  value: string | number;
  tone?: StaffSemanticTone;
  hint?: string;
}

export const StaffKpiStrip: React.FC<{
  items: StaffKpiItem[];
  className?: string;
}> = ({items, className = ''}) => (
  <div
    className={`grid grid-cols-2 lg:grid-cols-4 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800 overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.04)] ${className}`}
  >
    {items.map((item) => (
      <div key={item.label} className="px-4 py-3.5 min-w-0">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">
          {item.label}
        </div>
        <div
          className={`mt-1 text-xl sm:text-2xl font-bold tabular-nums leading-none ${
            item.tone && item.tone !== 'neutral'
              ? STATUS_TEXT_CLASS[item.tone]
              : 'text-slate-900 dark:text-white'
          }`}
        >
          {item.value}
        </div>
        {item.hint && (
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {item.hint}
          </div>
        )}
      </div>
    ))}
  </div>
);

export const StaffModal: React.FC<{
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidthClass?: string;
  footer?: React.ReactNode;
  children: React.ReactNode;
}> = ({open, onClose, title, subtitle, maxWidthClass = 'max-w-lg', footer, children}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/60 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className={`w-full ${maxWidthClass} bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl shadow-xl overflow-hidden max-h-[90vh] flex flex-col`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-slate-900 dark:text-white leading-snug truncate">
              {title}
            </h3>
            {subtitle && (
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="min-w-[36px] min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center justify-center cursor-pointer shrink-0 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-4">{children}</div>

        {footer && (
          <div className="px-4 sm:px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 flex items-center justify-end gap-2 shrink-0 flex-wrap">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};

export const StaffConfirmDialog: React.FC<{
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  confirmVariant?: StaffActionVariant;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}> = ({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  confirmVariant = 'danger',
  busy = false,
  onConfirm,
  onCancel,
}) => (
  <StaffModal
    open={open}
    onClose={onCancel}
    title={title}
    maxWidthClass="max-w-sm"
    footer={
      <>
        <StaffActionButton variant="secondary" size="sm" onClick={onCancel} disabled={busy}>
          {cancelLabel}
        </StaffActionButton>
        <StaffActionButton variant={confirmVariant} size="sm" onClick={onConfirm} loading={busy}>
          {confirmLabel}
        </StaffActionButton>
      </>
    }
  >
    <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{description}</p>
  </StaffModal>
);

export interface StaffToastItem {
  id: string;
  type: 'success' | 'error' | 'warning' | 'info';
  message: string;
}

export const StaffToastStack: React.FC<{
  toasts: StaffToastItem[];
  onDismiss: (id: string) => void;
}> = ({toasts, onDismiss}) => {
  if (toasts.length === 0) return null;
  return (
    <div
      aria-live="polite"
      className="fixed bottom-4 inset-x-3 sm:inset-x-auto sm:right-4 z-50 sm:w-96 space-y-2 pointer-events-none"
    >
      {toasts.map((toast) => {
        const icon =
          toast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          ) : toast.type === 'error' ? (
            <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
          ) : toast.type === 'warning' ? (
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
          ) : (
            <Info className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
          );
        const borderTone =
          toast.type === 'error'
            ? 'border-red-200 dark:border-red-500/40'
            : toast.type === 'warning'
              ? 'border-amber-200 dark:border-amber-500/40'
              : toast.type === 'success'
                ? 'border-emerald-200 dark:border-emerald-500/40'
                : 'border-slate-200 dark:border-slate-700';
        return (
          <div
            key={toast.id}
            className={`pointer-events-auto bg-white dark:bg-[#111827] border ${borderTone} rounded-xl shadow-lg px-3.5 py-2.5 flex items-center justify-between gap-2.5 text-xs text-slate-800 dark:text-slate-100`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {icon}
              <span className="font-medium leading-snug break-words">{toast.message}</span>
            </div>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label="Dismiss notification"
              className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
};

export const StaffLoadingScreen: React.FC<{label: string}> = ({label}) => (
  <div className="min-h-screen bg-[#F4F6F9] dark:bg-[#0B1120] text-[#0F172A] dark:text-slate-100 flex items-center justify-center p-5">
    <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl shadow-xs px-5 py-4 text-sm font-semibold flex items-center gap-3">
      <Loader2 className="w-4 h-4 text-teal-600 dark:text-teal-400 animate-spin shrink-0" />
      <span>{label}</span>
    </div>
  </div>
);

export const StaffSkeletonCards: React.FC<{
  count?: number;
  columnsClass?: string;
}> = ({count = 3, columnsClass = 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3'}) => (
  <div className={`grid ${columnsClass} gap-3.5`} aria-busy="true" aria-label="Loading records">
    {Array.from({length: count}).map((_, idx) => (
      <div
        key={idx}
        className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 animate-pulse"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="h-4 w-28 rounded bg-slate-200 dark:bg-slate-800" />
          <div className="h-3.5 w-16 rounded bg-slate-200 dark:bg-slate-800" />
        </div>
        <div className="space-y-2">
          <div className="h-3.5 w-3/4 rounded bg-slate-200/80 dark:bg-slate-800/80" />
          <div className="h-3 w-1/2 rounded bg-slate-200/60 dark:bg-slate-800/60" />
        </div>
        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
          <div className="h-9 w-24 rounded-lg bg-slate-200 dark:bg-slate-800" />
          <div className="h-9 w-28 rounded-lg bg-slate-200 dark:bg-slate-800" />
        </div>
      </div>
    ))}
  </div>
);

export const StaffSkeletonRows: React.FC<{rows?: number}> = ({rows = 4}) => (
  <div className="divide-y divide-slate-200 dark:divide-slate-800" aria-busy="true" aria-label="Loading table">
    {Array.from({length: rows}).map((_, idx) => (
      <div key={idx} className="px-4 py-3.5 flex items-center justify-between gap-4 animate-pulse">
        <div className="space-y-2 flex-1 min-w-0">
          <div className="h-3.5 w-40 rounded bg-slate-200 dark:bg-slate-800" />
          <div className="h-3 w-56 rounded bg-slate-200/70 dark:bg-slate-800/70" />
        </div>
        <div className="h-4 w-20 rounded bg-slate-200 dark:bg-slate-800 shrink-0" />
        <div className="h-8 w-24 rounded-lg bg-slate-200 dark:bg-slate-800 shrink-0" />
      </div>
    ))}
  </div>
);

export const StaffEmptyState: React.FC<{
  icon?: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
  className?: string;
}> = ({icon, title, description, action, className = ''}) => (
  <div
    className={`flex flex-col items-center justify-center text-center px-6 py-10 sm:py-12 ${className}`}
  >
    {icon && (
      <div className="w-11 h-11 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/80 flex items-center justify-center text-slate-500 dark:text-slate-400 mb-3">
        {icon}
      </div>
    )}
    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{title}</h3>
    <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1 max-w-md leading-relaxed">
      {description}
    </p>
    {action && <div className="mt-4">{action}</div>}
  </div>
);

export const StaffFriendlyErrorBanner: React.FC<{
  error: unknown;
  title?: string;
  onRetry?: () => void;
  onDismiss?: () => void;
  retryLabel?: string;
  className?: string;
}> = ({
  error,
  title = 'Action could not be completed',
  onRetry,
  onDismiss,
  retryLabel = 'Retry',
  className = '',
}) => {
  if (!error) return null;
  const message = sanitizeStaffErrorMessage(error);
  return (
    <div
      role="alert"
      className={`rounded-xl border border-red-200 dark:border-red-500/35 bg-red-50/80 dark:bg-red-950/30 px-4 py-3 flex items-start gap-3 ${className}`}
    >
      <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" aria-hidden="true" />
      <div className="flex-1 min-w-0">
        <div className="text-xs font-semibold text-red-900 dark:text-red-200">{title}</div>
        <p className="text-xs text-red-800/90 dark:text-red-200/85 mt-0.5 leading-relaxed break-words">
          {message}
        </p>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="min-h-[36px] px-3 rounded-lg border border-red-300 dark:border-red-500/45 bg-white dark:bg-red-950/60 hover:bg-red-50 dark:hover:bg-red-900/40 text-red-700 dark:text-red-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{retryLabel}</span>
          </button>
        )}
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss error"
            className="min-h-[36px] min-w-[36px] rounded-lg text-red-600 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-900/40 inline-flex items-center justify-center cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>
    </div>
  );
};

export function mapOrderStatusToTone(status: string): StaffSemanticTone {
  const s = String(status || '').trim().toLowerCase();
  if (s === 'ready' || s === 'delivered' || s === 'completed' || s === 'active' || s === 'free' || s === 'paid') {
    return 'success';
  }
  if (
    s === 'dispatched' ||
    s === 'on_way' ||
    s === 'out_for_delivery' ||
    s === 'picked_up' ||
    s === 'accepted' ||
    s === 'assigned'
  ) {
    return 'info';
  }
  if (
    s === 'new' ||
    s === 'pending' ||
    s === 'preparing' ||
    s === 'suspended' ||
    s === 'reserved' ||
    s === 'cleaning' ||
    s === 'occupied' ||
    s === 'partial'
  ) {
    return 'warning';
  }
  if (
    s === 'cancelled' ||
    s === 'revoked' ||
    s === 'failed' ||
    s === 'declined' ||
    s === 'rejected' ||
    s === 'disputed' ||
    s === 'unpaid'
  ) {
    return 'danger';
  }
  return 'neutral';
}
