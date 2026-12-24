import React, { useEffect, useState } from 'react';
import { motion, animate, useMotionValue } from 'framer-motion';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Flame,
  Loader2,
  Package,
  Search,
  Sparkles,
  Truck,
  X,
  XCircle,
} from 'lucide-react';
import { DS_EASE, DS_SPRING_SNAPPY, fadeInUp } from './motionVariants';

export interface PremiumCardProps extends React.HTMLAttributes<HTMLDivElement> {
  padded?: boolean;
  interactive?: boolean;
  tone?: 'default' | 'elevated' | 'accent' | 'success' | 'warning' | 'danger';
  children: React.ReactNode;
}

const TONE_BORDER: Record<NonNullable<PremiumCardProps['tone']>, string> = {
  default: 'border-[var(--ds-border)] bg-[var(--ds-surface)]',
  elevated: 'border-[var(--ds-border)] bg-[var(--ds-surface-elevated)]',
  accent: 'border-[var(--ds-accent)]/40 bg-[var(--ds-accent-soft)]',
  success: 'border-[var(--ds-success)]/40 bg-[var(--ds-success-bg)]',
  warning: 'border-[var(--ds-warning)]/40 bg-[var(--ds-warning-bg)]',
  danger: 'border-[var(--ds-danger)]/40 bg-[var(--ds-danger-bg)]',
};

export const PremiumCard: React.FC<PremiumCardProps> = ({
  padded = true,
  interactive = false,
  tone = 'default',
  className = '',
  children,
  ...rest
}) => (
  <div
    className={`rounded-2xl border shadow-[var(--ds-shadow)] ${TONE_BORDER[tone]} ${
      padded ? 'p-4 sm:p-5' : ''
    } ${interactive ? 'ds-card-hover cursor-pointer' : ''} ${className}`}
    {...rest}
  >
    {children}
  </div>
);

export interface AnimatedCardProps {
  children: React.ReactNode;
  className?: string;
  delay?: number;
  hoverLift?: boolean;
  onClick?: () => void;
  tone?: PremiumCardProps['tone'];
  padded?: boolean;
  testId?: string;
}

export const AnimatedCard: React.FC<AnimatedCardProps> = ({
  children,
  className = '',
  delay = 0,
  hoverLift = false,
  onClick,
  tone = 'default',
  padded = true,
  testId,
}) => {
  const baseClass = `rounded-2xl border shadow-[var(--ds-shadow)] ${TONE_BORDER[tone]} ${
    padded ? 'p-4 sm:p-5' : ''
  } ${className}`;

  if (onClick) {
    return (
      <motion.button
        type="button"
        data-testid={testId}
        onClick={onClick}
        variants={fadeInUp}
        initial="hidden"
        animate="visible"
        transition={{ delay, duration: 0.28, ease: DS_EASE }}
        whileHover={hoverLift ? { y: -3 } : undefined}
        whileTap={{ scale: 0.985 }}
        className={`${baseClass} w-full text-start ds-focus-ring transition-shadow hover:shadow-lg`}
      >
        {children}
      </motion.button>
    );
  }

  return (
    <motion.div
      data-testid={testId}
      variants={fadeInUp}
      initial="hidden"
      animate="visible"
      transition={{ delay, duration: 0.28, ease: DS_EASE }}
      whileHover={hoverLift ? { y: -2 } : undefined}
      className={baseClass}
    >
      {children}
    </motion.div>
  );
};

export interface StatCardProps {
  label: string;
  value: number | string;
  prefix?: string;
  suffix?: string;
  trend?: string;
  trendTone?: 'positive' | 'negative' | 'neutral';
  icon: React.ReactNode;
  tone?: 'default' | 'accent' | 'success' | 'warning' | 'danger';
  delay?: number;
  sublabel?: string;
  onClick?: () => void;
  testId?: string;
}

function useAnimatedNumber(target: number, duration = 0.6): number {
  const motionVal = useMotionValue(0);
  const [display, setDisplay] = useState<number>(target);

  useEffect(() => {
    const controls = animate(motionVal, target, {
      duration,
      ease: DS_EASE,
      onUpdate: (latest) => setDisplay(Math.round(latest)),
    });
    return () => controls.stop();
  }, [target, duration, motionVal]);

  return display;
}

export const StatCard: React.FC<StatCardProps> = ({
  label,
  value,
  prefix = '',
  suffix = '',
  trend,
  trendTone = 'neutral',
  icon,
  tone = 'default',
  delay = 0,
  sublabel,
  onClick,
  testId,
}) => {
  const numeric = typeof value === 'number' ? value : NaN;
  const isNumeric = Number.isFinite(numeric);
  const animated = useAnimatedNumber(isNumeric ? numeric : 0);

  const iconToneMap: Record<NonNullable<StatCardProps['tone']>, string> = {
    default: 'bg-[var(--ds-surface-2)] text-[var(--ds-text)]',
    accent: 'bg-[var(--ds-accent-soft)] text-[var(--ds-accent-text)]',
    success: 'bg-[var(--ds-success-bg)] text-[var(--ds-success)]',
    warning: 'bg-[var(--ds-warning-bg)] text-[var(--ds-warning)]',
    danger: 'bg-[var(--ds-danger-bg)] text-[var(--ds-danger)]',
  };

  const trendToneMap: Record<NonNullable<StatCardProps['trendTone']>, string> = {
    positive: 'text-[var(--ds-success)]',
    negative: 'text-[var(--ds-danger)]',
    neutral: 'text-[var(--ds-text-muted)]',
  };

  const inner = (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0 flex-1">
        <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-[var(--ds-text-muted)] truncate">
          {label}
        </p>
        <p className="mt-1.5 text-2xl sm:text-[26px] font-extrabold tracking-tight text-[var(--ds-text)] tabular-nums leading-none">
          {isNumeric ? `${prefix}${animated.toLocaleString()}${suffix}` : `${prefix}${value}${suffix}`}
        </p>
        {(sublabel || trend) && (
          <div className="mt-2 flex items-center gap-2 text-xs font-medium">
            {trend && <span className={trendToneMap[trendTone]}>{trend}</span>}
            {sublabel && <span className="text-[var(--ds-text-muted)] truncate">{sublabel}</span>}
          </div>
        )}
      </div>
      <div
        className={`w-11 h-11 rounded-xl shrink-0 flex items-center justify-center ${iconToneMap[tone]}`}
        aria-hidden="true"
      >
        {icon}
      </div>
    </div>
  );

  return (
    <AnimatedCard
      delay={delay}
      hoverLift={Boolean(onClick)}
      onClick={onClick}
      testId={testId}
      className="h-full"
    >
      {inner}
    </AnimatedCard>
  );
};

export type StatusKind =
  | 'new'
  | 'pending'
  | 'confirmed'
  | 'preparing'
  | 'ready'
  | 'out_for_delivery'
  | 'delivered'
  | 'completed'
  | 'cancelled'
  | 'occupied'
  | 'available'
  | 'bill_requested'
  | 'online'
  | 'offline';

const STATUS_CONFIG: Record<
  StatusKind,
  { label: string; colorClass: string; icon: React.ReactNode; live?: boolean; shape: string }
> = {
  new: {
    label: 'New',
    colorClass: 'bg-[var(--ds-accent-soft)] text-[var(--ds-accent-text)] border-[var(--ds-accent)]/40',
    icon: <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
    live: true,
    shape: 'rounded-lg',
  },
  pending: {
    label: 'Pending',
    colorClass: 'bg-[var(--ds-warning-bg)] text-[var(--ds-warning)] border-[var(--ds-warning)]/40',
    icon: <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
    shape: 'rounded-lg',
  },
  confirmed: {
    label: 'Confirmed',
    colorClass: 'bg-[var(--ds-surface-2)] text-[var(--ds-text)] border-[var(--ds-border)]',
    icon: <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
    shape: 'rounded-md',
  },
  preparing: {
    label: 'Preparing',
    colorClass: 'bg-[var(--ds-warning-bg)] text-[var(--ds-warning)] border-[var(--ds-warning)]/45',
    icon: <Flame className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
    live: true,
    shape: 'rounded-lg',
  },
  ready: {
    label: 'Ready',
    colorClass: 'bg-[var(--ds-success-bg)] text-[var(--ds-success)] border-[var(--ds-success)]/45',
    icon: <Package className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
    shape: 'rounded-md',
  },
  out_for_delivery: {
    label: 'On the Way',
    colorClass: 'bg-[var(--ds-accent-soft)] text-[var(--ds-accent-text)] border-[var(--ds-accent)]/45',
    icon: <Truck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
    live: true,
    shape: 'rounded-lg',
  },
  delivered: {
    label: 'Delivered',
    colorClass: 'bg-[var(--ds-success-bg)] text-[var(--ds-success)] border-[var(--ds-success)]/40',
    icon: <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
    shape: 'rounded-md',
  },
  completed: {
    label: 'Completed',
    colorClass: 'bg-[var(--ds-success-bg)] text-[var(--ds-success)] border-[var(--ds-success)]/40',
    icon: <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
    shape: 'rounded-md',
  },
  cancelled: {
    label: 'Cancelled',
    colorClass: 'bg-[var(--ds-danger-bg)] text-[var(--ds-danger)] border-[var(--ds-danger)]/40',
    icon: <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
    shape: 'rounded-sm',
  },
  occupied: {
    label: 'Occupied',
    colorClass: 'bg-[var(--ds-danger-bg)] text-[var(--ds-danger)] border-[var(--ds-danger)]/40',
    icon: <Flame className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
    shape: 'rounded-md',
  },
  available: {
    label: 'Available',
    colorClass: 'bg-[var(--ds-success-bg)] text-[var(--ds-success)] border-[var(--ds-success)]/40',
    icon: <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
    shape: 'rounded-md',
  },
  bill_requested: {
    label: 'Bill Ready',
    colorClass: 'bg-[var(--ds-warning-bg)] text-[var(--ds-warning)] border-[var(--ds-warning)]/45',
    icon: <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
    live: true,
    shape: 'rounded-lg',
  },
  online: {
    label: 'Online',
    colorClass: 'bg-[var(--ds-success-bg)] text-[var(--ds-success)] border-[var(--ds-success)]/40',
    icon: <span className="ds-live-dot bg-[var(--ds-success)]" aria-hidden="true" />,
    shape: 'rounded-md',
  },
  offline: {
    label: 'Offline',
    colorClass: 'bg-[var(--ds-surface-2)] text-[var(--ds-text-muted)] border-[var(--ds-border)]',
    icon: <span className="w-2 h-2 rounded-full bg-[var(--ds-text-muted)]" aria-hidden="true" />,
    shape: 'rounded-md',
  },
};

export interface StatusBadgeProps {
  status: StatusKind;
  label?: string;
  showLiveDot?: boolean;
  className?: string;
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({
  status,
  label,
  showLiveDot,
  className = '',
}) => {
  const cfg = STATUS_CONFIG[status] ?? STATUS_CONFIG.pending;
  const displayLive = showLiveDot ?? Boolean(cfg.live);

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-bold border leading-none whitespace-nowrap ${cfg.shape} ${cfg.colorClass} ${className}`}
    >
      {displayLive && status !== 'online' ? (
        <span className="ds-live-dot bg-current" aria-hidden="true" />
      ) : null}
      {cfg.icon}
      <span>{label ?? cfg.label}</span>
    </span>
  );
};

export interface AnimatedButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onDrag' | 'onDragStart' | 'onDragEnd' | 'onAnimationStart'> {
  variant?: 'primary' | 'accent' | 'secondary' | 'success' | 'danger' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
  iconLeft?: React.ReactNode;
  iconRight?: React.ReactNode;
  fullWidth?: boolean;
}

const BTN_VARIANTS: Record<NonNullable<AnimatedButtonProps['variant']>, string> = {
  primary: 'bg-[var(--ds-primary)] text-[var(--ds-primary-text)] hover:opacity-92 border-transparent',
  accent: 'bg-[var(--ds-accent)] text-[var(--ds-accent-ink)] hover:opacity-92 border-transparent',
  secondary:
    'bg-[var(--ds-surface)] text-[var(--ds-text)] border-[var(--ds-border)] hover:bg-[var(--ds-surface-2)]',
  success: 'bg-[var(--ds-success)] text-white hover:opacity-92 border-transparent',
  danger: 'bg-[var(--ds-danger)] text-white hover:opacity-92 border-transparent',
  ghost: 'bg-transparent text-[var(--ds-text)] hover:bg-[var(--ds-surface-2)] border-transparent',
};

const BTN_SIZES: Record<NonNullable<AnimatedButtonProps['size']>, string> = {
  sm: 'min-h-[38px] px-3 text-xs rounded-lg gap-1.5',
  md: 'min-h-[44px] px-4 text-sm rounded-[10px] gap-2',
  lg: 'min-h-[52px] px-5 text-base rounded-xl gap-2.5',
};

export const AnimatedButton: React.FC<AnimatedButtonProps> = ({
  variant = 'primary',
  size = 'md',
  loading = false,
  iconLeft,
  iconRight,
  fullWidth = false,
  className = '',
  disabled,
  children,
  type = 'button',
  ...rest
}) => (
  <motion.button
    type={type}
    disabled={disabled || loading}
    whileTap={disabled || loading ? undefined : { scale: 0.97 }}
    transition={DS_SPRING_SNAPPY}
    className={`inline-flex items-center justify-center font-bold border ds-focus-ring transition-opacity disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer select-none ${
      BTN_VARIANTS[variant]
    } ${BTN_SIZES[size]} ${fullWidth ? 'w-full' : ''} ${className}`}
    {...rest}
  >
    {loading ? <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" /> : iconLeft}
    <span>{children}</span>
    {!loading ? iconRight : null}
  </motion.button>
);

export interface IconButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onDrag' | 'onDragStart' | 'onDragEnd' | 'onAnimationStart'> {
  ariaLabel: string;
  variant?: 'surface' | 'ghost' | 'accent' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  badgeCount?: number;
  children: React.ReactNode;
}

const ICON_BTN_VARIANTS: Record<NonNullable<IconButtonProps['variant']>, string> = {
  surface:
    'bg-[var(--ds-surface)] border-[var(--ds-border)] text-[var(--ds-text)] hover:bg-[var(--ds-surface-2)]',
  ghost: 'bg-transparent border-transparent text-[var(--ds-text)] hover:bg-[var(--ds-surface-2)]',
  accent: 'bg-[var(--ds-accent)] border-transparent text-[var(--ds-accent-ink)] hover:opacity-92',
  danger: 'bg-[var(--ds-danger-bg)] border-[var(--ds-danger)]/30 text-[var(--ds-danger)] hover:opacity-90',
};

const ICON_BTN_SIZES: Record<NonNullable<IconButtonProps['size']>, string> = {
  sm: 'w-9 h-9 rounded-lg',
  md: 'w-11 h-11 rounded-[10px]',
  lg: 'w-12 h-12 rounded-xl',
};

export const IconButton: React.FC<IconButtonProps> = ({
  ariaLabel,
  variant = 'surface',
  size = 'md',
  badgeCount,
  className = '',
  children,
  type = 'button',
  ...rest
}) => (
  <motion.button
    type={type}
    aria-label={ariaLabel}
    whileTap={{ scale: 0.94 }}
    transition={DS_SPRING_SNAPPY}
    className={`relative inline-flex items-center justify-center border shrink-0 ds-focus-ring cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${ICON_BTN_VARIANTS[variant]} ${ICON_BTN_SIZES[size]} ${className}`}
    {...rest}
  >
    {children}
    {typeof badgeCount === 'number' && badgeCount > 0 && (
      <motion.span
        key={badgeCount}
        initial={{ scale: 0.6 }}
        animate={{ scale: 1 }}
        transition={DS_SPRING_SNAPPY}
        className="absolute -top-1 -end-1 min-w-[20px] h-5 px-1 rounded-full bg-[var(--ds-accent)] text-[var(--ds-accent-ink)] text-[11px] font-extrabold flex items-center justify-center tabular-nums shadow-sm"
      >
        {badgeCount > 99 ? '99+' : badgeCount}
      </motion.span>
    )}
  </motion.button>
);

export interface SearchBarProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
  autoFocus?: boolean;
}

export const SearchBar: React.FC<SearchBarProps> = ({
  value,
  onChange,
  placeholder = 'Search...',
  ariaLabel = 'Search',
  className = '',
  autoFocus = false,
}) => (
  <div
    className={`relative flex items-center rounded-[12px] border border-[var(--ds-border)] bg-[var(--ds-surface)] focus-within:border-[var(--ds-accent)] focus-within:ring-2 focus-within:ring-[var(--ds-accent-soft)] transition-all ${className}`}
  >
    <Search
      className="w-4 h-4 text-[var(--ds-text-muted)] absolute start-3.5 pointer-events-none shrink-0"
      aria-hidden="true"
    />
    <input
      type="search"
      value={value}
      autoFocus={autoFocus}
      aria-label={ariaLabel}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className="w-full min-h-[44px] ps-10 pe-10 bg-transparent text-sm text-[var(--ds-text)] placeholder:text-[var(--ds-text-muted)] focus:outline-none"
    />
    {value && (
      <button
        type="button"
        onClick={() => onChange('')}
        aria-label="Clear search"
        className="absolute end-2 w-7 h-7 rounded-lg flex items-center justify-center text-[var(--ds-text-muted)] hover:text-[var(--ds-text)] hover:bg-[var(--ds-surface-2)] cursor-pointer"
      >
        <X className="w-4 h-4" aria-hidden="true" />
      </button>
    )}
  </div>
);

export interface LoadingSkeletonProps {
  variant?: 'card' | 'list' | 'stats' | 'table';
  count?: number;
  className?: string;
}

export const LoadingSkeleton: React.FC<LoadingSkeletonProps> = ({
  variant = 'card',
  count = 3,
  className = '',
}) => {
  if (variant === 'stats') {
    return (
      <div className={`grid grid-cols-2 lg:grid-cols-4 gap-3 ${className}`} aria-busy="true">
        {Array.from({ length: count }).map((_, i) => (
          <div key={i} className="rounded-2xl border border-[var(--ds-border)] bg-[var(--ds-surface)] p-4">
            <div className="h-3 w-24 rounded ds-shimmer" />
            <div className="mt-3 h-7 w-20 rounded ds-shimmer" />
            <div className="mt-2 h-2.5 w-32 rounded ds-shimmer" />
          </div>
        ))}
      </div>
    );
  }
  if (variant === 'list') {
    return (
      <div className={`space-y-2.5 ${className}`} aria-busy="true">
        {Array.from({ length: count }).map((_, i) => (
          <div key={i} className="rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface)] p-3.5 flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl ds-shimmer shrink-0" />
            <div className="flex-1 space-y-2">
              <div className="h-3.5 w-2/5 rounded ds-shimmer" />
              <div className="h-3 w-3/5 rounded ds-shimmer" />
            </div>
            <div className="w-16 h-6 rounded-md ds-shimmer shrink-0" />
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 ${className}`} aria-busy="true">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="rounded-2xl border border-[var(--ds-border)] bg-[var(--ds-surface)] overflow-hidden">
          <div className="h-36 ds-shimmer" />
          <div className="p-4 space-y-2.5">
            <div className="h-4 w-3/4 rounded ds-shimmer" />
            <div className="h-3 w-1/2 rounded ds-shimmer" />
            <div className="h-9 w-full rounded-lg ds-shimmer mt-2" />
          </div>
        </div>
      ))}
    </div>
  );
};

export interface EmptyStateProps {
  icon: React.ReactNode;
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  className?: string;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  icon,
  title,
  description,
  actionLabel,
  onAction,
  className = '',
}) => (
  <motion.div
    variants={fadeInUp}
    initial="hidden"
    animate="visible"
    className={`rounded-2xl border border-dashed border-[var(--ds-border)] bg-[var(--ds-surface)] px-6 py-10 text-center flex flex-col items-center justify-center ${className}`}
  >
    <div className="w-14 h-14 rounded-2xl bg-[var(--ds-surface-2)] text-[var(--ds-text-muted)] flex items-center justify-center mb-3.5">
      {icon}
    </div>
    <h3 className="text-base font-bold text-[var(--ds-text)]">{title}</h3>
    {description && (
      <p className="mt-1.5 max-w-sm text-sm text-[var(--ds-text-muted)]">{description}</p>
    )}
    {actionLabel && onAction && (
      <AnimatedButton variant="accent" size="md" onClick={onAction} className="mt-5">
        {actionLabel}
      </AnimatedButton>
    )}
  </motion.div>
);

export interface OrderTimelineStep {
  id: string;
  label: string;
  sublabel?: string;
  icon?: React.ReactNode;
}

export interface OrderTimelineProps {
  steps: OrderTimelineStep[];
  activeIndex: number;
  cancelled?: boolean;
  className?: string;
}

export const OrderTimeline: React.FC<OrderTimelineProps> = ({
  steps,
  activeIndex,
  cancelled = false,
  className = '',
}) => {
  const safeIndex = Math.max(0, Math.min(activeIndex, steps.length - 1));
  const progressPct = steps.length > 1 ? (safeIndex / (steps.length - 1)) * 100 : 100;

  return (
    <div className={`w-full ${className}`} role="list" aria-label="Order progress">
      <div className="relative flex items-start justify-between gap-1">
        <div className="absolute top-4 start-4 end-4 h-1 rounded-full bg-[var(--ds-surface-2)] overflow-hidden" aria-hidden="true">
          <motion.div
            initial={{ width: 0 }}
            animate={{ width: cancelled ? '100%' : `${progressPct}%` }}
            transition={{ duration: 0.45, ease: DS_EASE }}
            className={`h-full rounded-full ${cancelled ? 'bg-[var(--ds-danger)]' : 'bg-[var(--ds-success)]'}`}
          />
        </div>
        {steps.map((step, idx) => {
          const isCompleted = !cancelled && idx < safeIndex;
          const isCurrent = !cancelled && idx === safeIndex;
          return (
            <div key={step.id} role="listitem" className="relative z-10 flex flex-col items-center text-center flex-1 min-w-0">
              <motion.div
                initial={false}
                animate={{
                  scale: isCurrent ? 1.1 : 1,
                }}
                transition={DS_SPRING_SNAPPY}
                className={`w-8 h-8 rounded-full border-2 flex items-center justify-center text-xs font-extrabold ${
                  cancelled
                    ? 'bg-[var(--ds-danger-bg)] border-[var(--ds-danger)] text-[var(--ds-danger)]'
                    : isCompleted
                    ? 'bg-[var(--ds-success)] border-[var(--ds-success)] text-white'
                    : isCurrent
                    ? 'bg-[var(--ds-surface)] border-[var(--ds-accent)] text-[var(--ds-accent-text)] shadow-sm'
                    : 'bg-[var(--ds-surface)] border-[var(--ds-border)] text-[var(--ds-text-muted)]'
                }`}
              >
                {step.icon ?? (isCompleted ? <CheckCircle2 className="w-4 h-4" aria-hidden="true" /> : idx + 1)}
              </motion.div>
              <span
                className={`mt-1.5 text-[11px] font-bold leading-tight truncate max-w-full ${
                  isCurrent ? 'text-[var(--ds-text)]' : isCompleted ? 'text-[var(--ds-success)]' : 'text-[var(--ds-text-muted)]'
                }`}
              >
                {step.label}
              </span>
              {step.sublabel && (
                <span className="mt-0.5 text-[10px] text-[var(--ds-text-muted)] truncate max-w-full">
                  {step.sublabel}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

export interface ProgressIndicatorProps {
  value: number;
  max?: number;
  label?: string;
  showPercent?: boolean;
  tone?: 'accent' | 'success' | 'warning' | 'danger';
  className?: string;
}

export const ProgressIndicator: React.FC<ProgressIndicatorProps> = ({
  value,
  max = 100,
  label,
  showPercent = false,
  tone = 'accent',
  className = '',
}) => {
  const pct = max > 0 ? Math.max(0, Math.min(100, Math.round((value / max) * 100))) : 0;
  const barColor: Record<NonNullable<ProgressIndicatorProps['tone']>, string> = {
    accent: 'bg-[var(--ds-accent)]',
    success: 'bg-[var(--ds-success)]',
    warning: 'bg-[var(--ds-warning)]',
    danger: 'bg-[var(--ds-danger)]',
  };

  return (
    <div className={`w-full ${className}`}>
      {(label || showPercent) && (
        <div className="mb-1.5 flex items-center justify-between gap-2 text-xs font-semibold">
          {label && <span className="text-[var(--ds-text-muted)] truncate">{label}</span>}
          {showPercent && <span className="text-[var(--ds-text)] tabular-nums">{pct}%</span>}
        </div>
      )}
      <div
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        className="w-full h-2.5 rounded-full bg-[var(--ds-surface-2)] overflow-hidden"
      >
        <motion.div
          initial={{ width: 0 }}
          animate={{ width: `${pct}%` }}
          transition={{ duration: 0.45, ease: DS_EASE }}
          className={`h-full rounded-full ${barColor[tone]}`}
        />
      </div>
    </div>
  );
};
