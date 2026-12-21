/**
 * Shared Staff Portal Design System — Visual Layer ONLY.
 *
 * Strictly scoped to operational staff portals:
 *   - Admin Portal (StaffAccessView, OrdersView, etc.)
 *   - Counter App (CounterApp, CounterTablesPanel)
 *   - Waiter App (WaiterApp)
 *   - Rider App (RiderApp)
 *
 * NEVER import this module into CustomerApp.tsx (the public Customer Website
 * maintains its own independent hospitality storefront design).
 */

import React from 'react';
import {AlertTriangle, RefreshCw, X} from 'lucide-react';
import {sanitizeStaffErrorMessage} from '../../lib/staffErrorMessages';

export type StaffActionVariant = 'primary' | 'success' | 'secondary' | 'danger' | 'ghost';
export type StaffActionSize = 'sm' | 'md' | 'lg';
export type StaffSemanticTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

export const STAFF_UI_TOKENS = {
  card: 'bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl shadow-xs',
  cardSubtle: 'bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-xl',
  input:
    'min-h-[42px] sm:min-h-[38px] w-full rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 px-3 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-500 transition-colors',
  select:
    'min-h-[42px] sm:min-h-[38px] rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 px-3 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-500 transition-colors',
  divider: 'border-slate-200 dark:border-slate-800',
  labelMuted: 'text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400',
} as const;

const BUTTON_VARIANTS: Record<StaffActionVariant, string> = {
  primary:
    'bg-slate-900 hover:bg-slate-800 text-white dark:bg-orange-500 dark:hover:bg-orange-400 dark:text-slate-950 border border-transparent',
  success:
    'bg-emerald-600 hover:bg-emerald-700 text-white dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-slate-950 border border-transparent',
  secondary:
    'bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 dark:bg-slate-900 dark:hover:bg-slate-800 dark:text-slate-100 dark:border-slate-700',
  danger:
    'bg-red-600 hover:bg-red-700 text-white dark:bg-rose-600 dark:hover:bg-rose-500 dark:text-white border border-transparent',
  ghost:
    'bg-transparent hover:bg-slate-100 text-slate-700 dark:hover:bg-slate-800 dark:text-slate-200 border border-transparent',
};

const BUTTON_SIZES: Record<StaffActionSize, string> = {
  sm: 'min-h-[40px] sm:min-h-[34px] px-3 py-1.5 text-xs gap-1.5',
  md: 'min-h-[44px] sm:min-h-[40px] px-4 py-2 text-xs sm:text-sm gap-2',
  lg: 'min-h-[48px] px-5 py-2.5 text-sm gap-2',
};

export interface StaffActionButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: StaffActionVariant;
  size?: StaffActionSize;
  fullWidth?: boolean;
}

export const StaffActionButton: React.FC<StaffActionButtonProps> = ({
  variant = 'primary',
  size = 'md',
  fullWidth = false,
  className = '',
  type = 'button',
  children,
  ...rest
}) => (
  <button
    type={type}
    className={`inline-flex items-center justify-center rounded-lg font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/45 disabled:opacity-50 disabled:cursor-not-allowed ${BUTTON_VARIANTS[variant]} ${BUTTON_SIZES[size]} ${fullWidth ? 'w-full' : ''} ${className}`}
    {...rest}
  >
    {children}
  </button>
);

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
  success: 'bg-emerald-600 dark:bg-emerald-400',
  warning: 'bg-amber-600 dark:bg-amber-400',
  danger: 'bg-red-600 dark:bg-rose-400',
};

const STATUS_TEXT_CLASS: Record<StaffSemanticTone, string> = {
  neutral: 'text-slate-600 dark:text-slate-300',
  info: 'text-blue-700 dark:text-blue-300',
  success: 'text-emerald-700 dark:text-emerald-300',
  warning: 'text-amber-700 dark:text-amber-300',
  danger: 'text-red-700 dark:text-rose-300',
};

/**
 * Clean unboxed semantic status indicator (static dot + readable label).
 * Follows zero-pill metadata discipline for dense operational screens.
 */
export const StaffStatusIndicator: React.FC<{
  label: string;
  tone?: StaffSemanticTone;
  className?: string;
}> = ({label, tone = 'neutral', className = ''}) => (
  <span
    className={`inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap ${STATUS_TEXT_CLASS[tone]} ${className}`}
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
        <div className="text-[11px] font-semibold uppercase tracking-wider text-orange-600 dark:text-orange-400 mb-1">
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
    className={`grid grid-cols-2 sm:grid-cols-4 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800 overflow-hidden shadow-xs ${className}`}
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
}> = ({error, title = 'Action could not be completed', onRetry, onDismiss, retryLabel = 'Retry', className = ''}) => {
  if (!error) return null;
  const message = sanitizeStaffErrorMessage(error);
  return (
    <div
      role="alert"
      className={`rounded-xl border border-red-200 dark:border-rose-500/35 bg-red-50/80 dark:bg-rose-950/30 px-4 py-3 flex items-start gap-3 ${className}`}
    >
      <AlertTriangle className="w-4 h-4 text-red-600 dark:text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
      <div className="flex-1 min-w-0">
        <div className="text-xs font-semibold text-red-900 dark:text-rose-200">{title}</div>
        <p className="text-xs text-red-800/90 dark:text-rose-200/85 mt-0.5 leading-relaxed break-words">
          {message}
        </p>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="min-h-[36px] px-3 rounded-lg border border-red-300 dark:border-rose-500/45 bg-white dark:bg-rose-950/60 hover:bg-red-50 dark:hover:bg-rose-900/40 text-red-700 dark:text-rose-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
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
            className="min-h-[36px] min-w-[36px] rounded-lg text-red-600 dark:text-rose-300 hover:bg-red-100 dark:hover:bg-rose-900/40 inline-flex items-center justify-center cursor-pointer transition-colors"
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
  if (s === 'ready' || s === 'delivered' || s === 'completed' || s === 'active' || s === 'free') {
    return 'success';
  }
  if (s === 'dispatched' || s === 'on_way' || s === 'out_for_delivery' || s === 'picked_up' || s === 'accepted') {
    return 'info';
  }
  if (s === 'pending' || s === 'preparing' || s === 'suspended' || s === 'reserved' || s === 'cleaning') {
    return 'warning';
  }
  if (s === 'cancelled' || s === 'revoked' || s === 'failed' || s === 'declined' || s === 'rejected') {
    return 'danger';
  }
  return 'neutral';
}
