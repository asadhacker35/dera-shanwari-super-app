import React, {useEffect, useRef, useState} from 'react';
import {MoreHorizontal, WifiOff, X} from 'lucide-react';
import {useAppLanguage} from '../hooks/useAppLanguage';
import {orderStatusLabel, type AppLanguage} from '../lib/i18n';

/* -------------------------------------------------------------------------- */
/* Button                                                                     */
/* -------------------------------------------------------------------------- */
export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  loading?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
}

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary:
    'bg-[var(--ds-accent)] text-[var(--ds-accent-ink)] font-semibold hover:brightness-95 active:scale-[0.99] border border-transparent',
  secondary:
    'bg-[var(--ds-surface)] text-[var(--ds-text)] font-medium border border-[var(--ds-border)] hover:bg-[var(--ds-surface-elevated)]',
  ghost:
    'bg-transparent text-[var(--ds-text-muted)] font-medium border border-transparent hover:text-[var(--ds-text)] hover:bg-[var(--ds-surface-elevated)]',
  danger:
    'bg-[var(--ds-danger-bg)] text-[var(--ds-danger)] font-medium border border-transparent hover:opacity-90',
};

const BUTTON_SIZES: Record<ButtonSize, string> = {
  sm: 'min-h-[40px] sm:min-h-[36px] px-3 text-xs rounded-xl gap-1.5',
  md: 'min-h-[44px] px-4 text-sm rounded-xl gap-2',
  lg: 'min-h-[48px] px-5 text-sm rounded-2xl gap-2',
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = 'secondary',
      size = 'md',
      fullWidth = false,
      loading = false,
      leftIcon,
      rightIcon,
      className = '',
      disabled,
      children,
      type = 'button',
      ...rest
    },
    ref,
  ) => (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      className={[
        'inline-flex items-center justify-center whitespace-nowrap shrink-0 transition duration-150 cursor-pointer',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ds-accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--ds-bg)]',
        'disabled:opacity-50 disabled:cursor-not-allowed',
        BUTTON_VARIANTS[variant],
        BUTTON_SIZES[size],
        fullWidth ? 'w-full' : '',
        className,
      ].join(' ')}
      {...rest}
    >
      {loading ? (
        <span className="w-4 h-4 rounded-full border-2 border-current border-t-transparent animate-spin shrink-0" />
      ) : (
        leftIcon
      )}
      <span>{children}</span>
      {!loading && rightIcon}
    </button>
  ),
);
Button.displayName = 'Button';

/* -------------------------------------------------------------------------- */
/* IconButton                                                                 */
/* -------------------------------------------------------------------------- */
export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  variant?: 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md';
}

export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  ({label, variant = 'secondary', size = 'md', className = '', children, type = 'button', ...rest}, ref) => (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      className={[
        'inline-flex items-center justify-center shrink-0 rounded-xl transition duration-150 cursor-pointer',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ds-accent)]',
        'disabled:opacity-45 disabled:cursor-not-allowed',
        size === 'sm' ? 'min-h-[40px] min-w-[40px]' : 'min-h-[44px] min-w-[44px]',
        variant === 'secondary'
          ? 'bg-[var(--ds-surface)] border border-[var(--ds-border)] text-[var(--ds-text)] hover:bg-[var(--ds-surface-elevated)]'
          : variant === 'danger'
            ? 'bg-[var(--ds-danger-bg)] text-[var(--ds-danger)] border border-transparent hover:opacity-90'
            : 'bg-transparent text-[var(--ds-text-muted)] hover:text-[var(--ds-text)] hover:bg-[var(--ds-surface-elevated)]',
        className,
      ].join(' ')}
      {...rest}
    >
      {children}
    </button>
  ),
);
IconButton.displayName = 'IconButton';

/* -------------------------------------------------------------------------- */
/* Card                                                                       */
/* -------------------------------------------------------------------------- */
export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  elevated?: boolean;
  padding?: 'none' | 'sm' | 'md' | 'lg';
}

const CARD_PAD = {
  none: '',
  sm: 'p-3.5',
  md: 'p-4 sm:p-5',
  lg: 'p-5 sm:p-6',
};

export const Card: React.FC<CardProps> = ({
  elevated = false,
  padding = 'md',
  className = '',
  children,
  ...rest
}) => (
  <div
    className={[
      'rounded-2xl border border-[var(--ds-border)] transition-colors',
      elevated ? 'bg-[var(--ds-surface-elevated)]' : 'bg-[var(--ds-surface)]',
      'shadow-[var(--ds-shadow)]',
      CARD_PAD[padding],
      className,
    ].join(' ')}
    {...rest}
  >
    {children}
  </div>
);

/* -------------------------------------------------------------------------- */
/* Badge (status colors ONLY for status badges)                               */
/* -------------------------------------------------------------------------- */
export type BadgeTone = 'neutral' | 'success' | 'warning' | 'danger' | 'accent';

const BADGE_TONES: Record<BadgeTone, string> = {
  neutral: 'bg-[var(--ds-surface-elevated)] text-[var(--ds-text-muted)]',
  success: 'bg-[var(--ds-success-bg)] text-[var(--ds-success)]',
  warning: 'bg-[var(--ds-warning-bg)] text-[var(--ds-warning)]',
  danger: 'bg-[var(--ds-danger-bg)] text-[var(--ds-danger)]',
  accent: 'bg-[var(--ds-accent-soft)] text-[var(--ds-accent-text)]',
};

export const Badge: React.FC<{
  tone?: BadgeTone;
  children: React.ReactNode;
  className?: string;
}> = ({tone = 'neutral', children, className = ''}) => (
  <span
    className={[
      'inline-flex items-center px-2.5 py-0.5 rounded-lg text-[11px] font-semibold leading-5 whitespace-nowrap shrink-0',
      BADGE_TONES[tone],
      className,
    ].join(' ')}
  >
    {children}
  </span>
);

/* -------------------------------------------------------------------------- */
/* Tabs / Segmented Control                                                   */
/* -------------------------------------------------------------------------- */
export interface TabOption<T extends string> {
  id: T;
  label: string;
  count?: number;
  icon?: React.ReactNode;
}

export function Tabs<T extends string>({
  options,
  value,
  onChange,
  ariaLabel = 'Tabs',
  fullWidth = false,
  className = '',
}: {
  options: TabOption<T>[];
  value: T;
  onChange: (next: T) => void;
  ariaLabel?: string;
  fullWidth?: boolean;
  className?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={[
        'inline-flex items-center gap-1 p-1 rounded-xl bg-[var(--ds-surface-elevated)] border border-[var(--ds-border)] overflow-x-auto no-scrollbar max-w-full',
        fullWidth ? 'w-full' : '',
        className,
      ].join(' ')}
    >
      {options.map((opt) => {
        const active = opt.id === value;
        return (
          <button
            key={opt.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.id)}
            className={[
              'inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition cursor-pointer',
              fullWidth ? 'flex-1' : '',
              active
                ? 'bg-[var(--ds-surface)] text-[var(--ds-text)] border border-[var(--ds-border)] shadow-xs'
                : 'text-[var(--ds-text-muted)] border border-transparent hover:text-[var(--ds-text)]',
            ].join(' ')}
          >
            {opt.icon}
            <span>{opt.label}</span>
            {typeof opt.count === 'number' && (
              <span
                className={[
                  'tabular-nums text-[11px]',
                  active ? 'text-[var(--ds-accent-text)] font-semibold' : 'opacity-70',
                ].join(' ')}
              >
                {opt.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* BottomNav (max 4–5 tabs, 44px+ hit targets)                                */
/* -------------------------------------------------------------------------- */
export interface BottomNavItem<T extends string> {
  id: T;
  label: string;
  icon: React.ReactNode;
  badge?: number;
}

export function BottomNav<T extends string>({
  items,
  value,
  onChange,
  ariaLabel = 'Primary navigation',
}: {
  items: BottomNavItem<T>[];
  value: T;
  onChange: (next: T) => void;
  ariaLabel?: string;
}) {
  const capped = items.slice(0, 5);
  return (
    <nav
      aria-label={ariaLabel}
      className="fixed bottom-0 inset-x-0 z-40 bg-[var(--ds-surface)]/95 backdrop-blur-md border-t border-[var(--ds-border)] pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      <div
        className="grid items-center h-16 max-w-lg mx-auto"
        style={{gridTemplateColumns: `repeat(${capped.length}, minmax(0, 1fr))`}}
      >
        {capped.map((item) => {
          const active = item.id === value;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onChange(item.id)}
              aria-current={active ? 'page' : undefined}
              className={[
                'relative flex flex-col items-center justify-center min-h-[48px] gap-1 text-[11px] font-medium transition cursor-pointer',
                active ? 'text-[var(--ds-accent-text)]' : 'text-[var(--ds-text-muted)]',
              ].join(' ')}
            >
              <span className="relative flex items-center justify-center">
                {item.icon}
                {typeof item.badge === 'number' && item.badge > 0 && (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-[var(--ds-accent)] text-[var(--ds-accent-ink)] text-[10px] font-bold flex items-center justify-center tabular-nums">
                    {item.badge > 99 ? '99+' : item.badge}
                  </span>
                )}
              </span>
              <span className="truncate max-w-[72px]">{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}

/* -------------------------------------------------------------------------- */
/* Sheet / Modal                                                              */
/* -------------------------------------------------------------------------- */
export const Sheet: React.FC<{
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}> = ({open, onClose, title, subtitle, children, footer}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/55 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg max-h-[90vh] flex flex-col bg-[var(--ds-surface)] text-[var(--ds-text)] border border-[var(--ds-border)] rounded-t-2xl sm:rounded-2xl overflow-hidden shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden flex justify-center pt-2.5">
          <div className="w-10 h-1 rounded-full bg-[var(--ds-border)]" />
        </div>
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-[var(--ds-border)]">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-[var(--ds-text)] truncate">{title}</h2>
            {subtitle && (
              <p className="text-xs text-[var(--ds-text-muted)] mt-0.5 truncate">{subtitle}</p>
            )}
          </div>
          <IconButton label="Close" variant="ghost" size="sm" onClick={onClose}>
            <X className="w-4 h-4" />
          </IconButton>
        </div>
        <div className="p-5 overflow-y-auto flex-1">{children}</div>
        {footer && (
          <div className="px-5 py-3.5 border-t border-[var(--ds-border)] bg-[var(--ds-surface)] flex items-center justify-end gap-2">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* OverflowMenu ("⋯")                                                         */
/* -------------------------------------------------------------------------- */
export interface OverflowMenuItem {
  label: string;
  icon?: React.ReactNode;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

export const OverflowMenu: React.FC<{
  items: OverflowMenuItem[];
  label?: string;
}> = ({items, label = 'More actions'}) => {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onOutside = (ev: MouseEvent) => {
      if (ref.current && !ref.current.contains(ev.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [open]);

  if (items.length === 0) return null;

  return (
    <div ref={ref} className="relative inline-block shrink-0">
      <IconButton
        label={label}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((v) => !v)}
      >
        <MoreHorizontal className="w-5 h-5" />
      </IconButton>
      {open && (
        <div
          role="menu"
          className="absolute right-0 mt-1.5 w-52 z-40 rounded-xl bg-[var(--ds-surface)] border border-[var(--ds-border)] shadow-lg py-1.5"
        >
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                setOpen(false);
                item.onClick();
              }}
              className={[
                'w-full flex items-center gap-2.5 px-3.5 min-h-[42px] text-left text-sm transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed',
                item.danger
                  ? 'text-[var(--ds-danger)] hover:bg-[var(--ds-danger-bg)]'
                  : 'text-[var(--ds-text)] hover:bg-[var(--ds-surface-elevated)]',
              ].join(' ')}
            >
              {item.icon && <span className="shrink-0 opacity-80">{item.icon}</span>}
              <span className="truncate">{item.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* ListItem                                                                   */
/* -------------------------------------------------------------------------- */
export const ListItem: React.FC<{
  title: string;
  subtitle?: string;
  urduSubtitle?: string;
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
  onClick?: () => void;
  className?: string;
}> = ({title, subtitle, urduSubtitle, leading, trailing, onClick, className = ''}) => {
  const inner = (
    <>
      {leading && <div className="shrink-0">{leading}</div>}
      <div className="min-w-0 flex-1 text-left">
        <div className="text-sm font-medium text-[var(--ds-text)] truncate">{title}</div>
        {subtitle && (
          <div className="text-xs text-[var(--ds-text-muted)] truncate mt-0.5">{subtitle}</div>
        )}
        {urduSubtitle && (
          <div className="font-urdu text-[12px] text-[var(--ds-text-muted)] mt-0.5" dir="rtl">
            {urduSubtitle}
          </div>
        )}
      </div>
      {trailing && <div className="shrink-0">{trailing}</div>}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`w-full flex items-center gap-3 min-h-[56px] px-4 py-3 rounded-xl hover:bg-[var(--ds-surface-elevated)] transition cursor-pointer ${className}`}
      >
        {inner}
      </button>
    );
  }
  return (
    <div className={`flex items-center gap-3 min-h-[56px] px-4 py-3 ${className}`}>{inner}</div>
  );
};

/* -------------------------------------------------------------------------- */
/* EmptyState, Skeleton, Toast, OfflineBanner                                 */
/* -------------------------------------------------------------------------- */
export const EmptyState: React.FC<{
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
}> = ({icon, title, description, action}) => (
  <div className="flex flex-col items-center justify-center text-center py-12 px-6 rounded-2xl border border-[var(--ds-border)] bg-[var(--ds-surface)]">
    {icon && (
      <div className="w-12 h-12 rounded-2xl bg-[var(--ds-surface-elevated)] text-[var(--ds-text-muted)] flex items-center justify-center mb-3">
        {icon}
      </div>
    )}
    <h3 className="text-sm font-semibold text-[var(--ds-text)]">{title}</h3>
    {description && (
      <p className="text-xs text-[var(--ds-text-muted)] mt-1 max-w-xs leading-relaxed">
        {description}
      </p>
    )}
    {action && <div className="mt-4">{action}</div>}
  </div>
);

export const Skeleton: React.FC<{className?: string}> = ({className = 'h-4 w-full'}) => (
  <div
    aria-hidden="true"
    className={`rounded-lg bg-[var(--ds-surface-elevated)] animate-pulse ${className}`}
  />
);

export const Toast: React.FC<{
  message: string;
  tone?: 'neutral' | 'success' | 'danger' | 'warning';
  onDismiss?: () => void;
}> = ({message, tone = 'neutral', onDismiss}) => (
  <div
    role="status"
    className={[
      'flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-sm shadow-lg',
      tone === 'success'
        ? 'bg-[var(--ds-surface)] border-[var(--ds-success)] text-[var(--ds-text)]'
        : tone === 'danger'
          ? 'bg-[var(--ds-surface)] border-[var(--ds-danger)] text-[var(--ds-text)]'
          : tone === 'warning'
            ? 'bg-[var(--ds-surface)] border-[var(--ds-warning)] text-[var(--ds-text)]'
            : 'bg-[var(--ds-surface)] border-[var(--ds-border)] text-[var(--ds-text)]',
    ].join(' ')}
  >
    <span className="truncate">{message}</span>
    {onDismiss && (
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss notification"
        className="text-[var(--ds-text-muted)] hover:text-[var(--ds-text)] cursor-pointer shrink-0"
      >
        <X className="w-4 h-4" />
      </button>
    )}
  </div>
);

export const OfflineBanner: React.FC = () => {
  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );

  useEffect(() => {
    const onUp = () => setOnline(true);
    const onDown = () => setOnline(false);
    window.addEventListener('online', onUp);
    window.addEventListener('offline', onDown);
    return () => {
      window.removeEventListener('online', onUp);
      window.removeEventListener('offline', onDown);
    };
  }, []);

  if (online) return null;
  return (
    <div
      role="status"
      className="sticky top-0 z-50 bg-[var(--ds-warning-bg)] border-b border-[var(--ds-border)] text-[var(--ds-warning)] px-4 py-2 text-xs font-medium flex items-center justify-center gap-2"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>You are offline — changes will sync when back online.</span>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* StatusBadge — SINGLE SOURCE OF TRUTH for Order status labels & tones       */
/* -------------------------------------------------------------------------- */
export interface OrderStatusMeta {
  code: string;
  label: string;
  tone: BadgeTone;
  nextActionLabel?: string;
}

export function resolveOrderStatusMeta(
  status?: string | null,
  operationalState?: string | null,
  paymentStatus?: string | null,
  language: AppLanguage = 'en',
): OrderStatusMeta {
  const meta = resolveOrderStatusMetaEn(status, operationalState, paymentStatus);
  if (language !== 'ur') return meta;
  const labelCode =
    meta.code === 'delivered' && String(paymentStatus || '').trim().toLowerCase() !== 'paid'
      ? 'delivered_cod_due'
      : meta.code;
  const nextActionUr: Record<string, string> = {
    Resolve: 'حل کریں',
    Complete: 'مکمل کریں',
    'Receive cash': 'کیش وصول کریں',
    Delivered: 'پہنچا دیا',
    'Handed over': 'حوالے کر دیا',
    Ready: 'تیار ہے',
    'Start preparing': 'تیاری شروع کریں',
  };
  return {
    ...meta,
    label: orderStatusLabel(labelCode, 'ur'),
    nextActionLabel: meta.nextActionLabel
      ? nextActionUr[meta.nextActionLabel] || meta.nextActionLabel
      : undefined,
  };
}

function resolveOrderStatusMetaEn(
  status?: string | null,
  operationalState?: string | null,
  paymentStatus?: string | null,
): OrderStatusMeta {
  const s = String(status || '').trim().toLowerCase();
  const op = String(operationalState || '').trim().toUpperCase();
  const pay = String(paymentStatus || '').trim().toLowerCase();

  if (s === 'cancelled' || op === 'CANCELLED') {
    return {code: 'cancelled', label: 'Cancelled', tone: 'danger'};
  }
  if (op === 'BUMPED_INCOMPLETE') {
    return {code: 'bumped', label: 'Incomplete', tone: 'warning', nextActionLabel: 'Resolve'};
  }
  if (s === 'completed' || op === 'COMPLETED') {
    return {code: 'completed', label: 'Completed', tone: 'success'};
  }
  if (s === 'delivered' || op === 'DELIVERED') {
    return {
      code: 'delivered',
      label: pay === 'paid' ? 'Delivered' : 'Delivered (COD due)',
      tone: pay === 'paid' ? 'success' : 'warning',
      nextActionLabel: pay === 'paid' ? 'Complete' : 'Receive cash',
    };
  }
  if (s === 'out_for_delivery' || s === 'on_way' || s === 'picked_up' || op === 'OUT_FOR_DELIVERY') {
    return {code: 'out_for_delivery', label: 'On the way', tone: 'accent', nextActionLabel: 'Delivered'};
  }
  if (s === 'ready' || op === 'READY' || op === 'READY_FOR_DISPATCH' || op === 'ASSIGNED') {
    return {
      code: 'ready',
      label: op === 'ASSIGNED' ? 'Rider assigned' : 'Ready',
      tone: 'success',
      nextActionLabel: 'Handed over',
    };
  }
  if (s === 'preparing' || op === 'PREPARING') {
    return {code: 'preparing', label: 'Preparing', tone: 'warning', nextActionLabel: 'Ready'};
  }
  return {code: 'new', label: 'New', tone: 'danger', nextActionLabel: 'Start preparing'};
}

export const StatusBadge: React.FC<{
  status?: string | null;
  operationalState?: string | null;
  paymentStatus?: string | null;
  className?: string;
}> = ({status, operationalState, paymentStatus, className = ''}) => {
  const {language} = useAppLanguage();
  const meta = resolveOrderStatusMeta(status, operationalState, paymentStatus, language);
  return (
    <Badge tone={meta.tone} className={`${language === 'ur' ? 'font-urdu' : ''} ${className}`}>
      {meta.label}
    </Badge>
  );
};

/* -------------------------------------------------------------------------- */
/* SegmentedControl (alias of Tabs)                                           */
/* -------------------------------------------------------------------------- */
export const SegmentedControl = Tabs;

/* -------------------------------------------------------------------------- */
/* ConfirmDialog                                                              */
/* -------------------------------------------------------------------------- */
export const ConfirmDialog: React.FC<{
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}> = ({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false,
  loading = false,
  onConfirm,
  onCancel,
}) => (
  <Sheet
    open={open}
    onClose={onCancel}
    title={title}
    footer={
      <>
        <Button variant="secondary" onClick={onCancel} disabled={loading}>
          {cancelLabel}
        </Button>
        <Button
          variant={danger ? 'danger' : 'primary'}
          onClick={onConfirm}
          loading={loading}
        >
          {confirmLabel}
        </Button>
      </>
    }
  >
    <p className="text-sm text-[var(--ds-text-muted)] leading-relaxed">{description}</p>
  </Sheet>
);

/* -------------------------------------------------------------------------- */
/* ErrorState                                                                 */
/* -------------------------------------------------------------------------- */
export const ErrorState: React.FC<{
  title?: string;
  message: string;
  onRetry?: () => void;
}> = ({title = 'Something went wrong', message, onRetry}) => (
  <div
    role="alert"
    className="flex flex-col items-center justify-center text-center py-8 px-5 rounded-xl border border-[var(--ds-danger)]/30 bg-[var(--ds-danger-bg)] space-y-2.5"
  >
    <h3 className="text-sm font-semibold text-[var(--ds-danger)]">{title}</h3>
    <p className="text-xs text-[var(--ds-text)] max-w-md">{message}</p>
    {onRetry && (
      <Button variant="secondary" size="sm" onClick={onRetry}>
        Try again
      </Button>
    )}
  </div>
);

/* -------------------------------------------------------------------------- */
/* Form Controls: TextField, Select, Switch                                   */
/* -------------------------------------------------------------------------- */
export interface TextFieldProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  hint?: string;
}

export const TextField: React.FC<TextFieldProps> = ({
  label,
  error,
  hint,
  className = '',
  id,
  ...rest
}) => {
  const inputId = id || (label ? `ds-field-${label.toLowerCase().replace(/\s+/g, '-')}` : undefined);
  return (
    <div className="space-y-1.5">
      {label && (
        <label htmlFor={inputId} className="block text-xs font-medium text-[var(--ds-text)]">
          {label}
        </label>
      )}
      <input
        id={inputId}
        className={[
          'w-full min-h-[44px] px-3 rounded-[var(--ds-radius-control)] bg-[var(--ds-surface)] border text-sm text-[var(--ds-text)] placeholder:text-[var(--ds-text-muted)]',
          'focus:outline-none focus:ring-2 focus:ring-[var(--ds-accent)] focus:border-transparent',
          error ? 'border-[var(--ds-danger)]' : 'border-[var(--ds-border)]',
          className,
        ].join(' ')}
        {...rest}
      />
      {error && <p className="text-xs text-[var(--ds-danger)]">{error}</p>}
      {!error && hint && <p className="text-xs text-[var(--ds-text-muted)]">{hint}</p>}
    </div>
  );
};

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  error?: string;
}

export const Select: React.FC<SelectProps> = ({label, error, className = '', id, children, ...rest}) => {
  const selectId = id || (label ? `ds-select-${label.toLowerCase().replace(/\s+/g, '-')}` : undefined);
  return (
    <div className="space-y-1.5">
      {label && (
        <label htmlFor={selectId} className="block text-xs font-medium text-[var(--ds-text)]">
          {label}
        </label>
      )}
      <select
        id={selectId}
        className={[
          'w-full min-h-[44px] px-3 rounded-[var(--ds-radius-control)] bg-[var(--ds-surface)] border text-sm text-[var(--ds-text)]',
          'focus:outline-none focus:ring-2 focus:ring-[var(--ds-accent)] focus:border-transparent',
          error ? 'border-[var(--ds-danger)]' : 'border-[var(--ds-border)]',
          className,
        ].join(' ')}
        {...rest}
      >
        {children}
      </select>
      {error && <p className="text-xs text-[var(--ds-danger)]">{error}</p>}
    </div>
  );
};

export const Switch: React.FC<{
  checked: boolean;
  onChange: (next: boolean) => void;
  label?: string;
  disabled?: boolean;
}> = ({checked, onChange, label, disabled = false}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    disabled={disabled}
    onClick={() => onChange(!checked)}
    className={[
      'inline-flex items-center w-11 h-6 rounded-full p-0.5 transition-colors cursor-pointer disabled:opacity-45 shrink-0 border border-[var(--ds-border)]',
      checked ? 'bg-[var(--ds-accent)] justify-end' : 'bg-[var(--ds-surface-elevated)] justify-start',
    ].join(' ')}
  >
    <span className="w-5 h-5 rounded-full bg-[var(--ds-surface)] border border-[var(--ds-border)] block" />
  </button>
);

/* -------------------------------------------------------------------------- */
/* DataTable                                                                  */
/* -------------------------------------------------------------------------- */
export interface DataTableColumn<T> {
  key: string;
  header: string;
  align?: 'left' | 'right' | 'center';
  render: (row: T) => React.ReactNode;
}

export function DataTable<T extends {id: string}>({
  rows,
  columns,
  emptyLabel = 'No records found.',
  onRowClick,
}: {
  rows: T[];
  columns: DataTableColumn<T>[];
  emptyLabel?: string;
  onRowClick?: (row: T) => void;
}) {
  if (rows.length === 0) {
    return <EmptyState title={emptyLabel} />;
  }
  return (
    <div className="w-full overflow-x-auto rounded-[var(--ds-radius-card)] border border-[var(--ds-border)] bg-[var(--ds-surface)]">
      <table className="w-full text-sm border-collapse">
        <thead>
          <tr className="border-b border-[var(--ds-border)] bg-[var(--ds-surface-elevated)]">
            {columns.map((col) => (
              <th
                key={col.key}
                className={[
                  'px-3.5 py-2.5 text-xs font-medium text-[var(--ds-text-muted)] whitespace-nowrap',
                  col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : 'text-left',
                ].join(' ')}
              >
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--ds-border)]">
          {rows.map((row) => (
            <tr
              key={row.id}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              className={onRowClick ? 'hover:bg-[var(--ds-surface-elevated)] cursor-pointer transition-colors' : ''}
            >
              {columns.map((col) => (
                <td
                  key={col.key}
                  className={[
                    'px-3.5 py-3 text-[var(--ds-text)]',
                    col.align === 'right' ? 'text-right tabular-nums' : col.align === 'center' ? 'text-center' : 'text-left',
                  ].join(' ')}
                >
                  {col.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
