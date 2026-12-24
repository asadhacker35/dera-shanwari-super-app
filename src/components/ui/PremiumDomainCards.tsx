import React from 'react';
import { motion } from 'framer-motion';
import { Clock, MapPin, Phone, Plus, ShieldCheck, Users } from 'lucide-react';
import { DS_EASE } from './motionVariants';
import { AnimatedButton, StatusBadge, type StatusKind } from './PremiumPrimitives';

export interface ProductCardProps {
  title: string;
  description?: string;
  priceText: string;
  imageUrl?: string;
  categoryLabel?: string;
  badgeText?: string;
  onAdd?: () => void;
  addLabel?: string;
  disabled?: boolean;
  className?: string;
}

export const ProductCard: React.FC<ProductCardProps> = ({
  title,
  description,
  priceText,
  imageUrl,
  categoryLabel,
  badgeText,
  onAdd,
  addLabel = 'Add',
  disabled = false,
  className = '',
}) => (
  <motion.article
    initial={{ opacity: 0, y: 10 }}
    animate={{ opacity: 1, y: 0 }}
    transition={{ duration: 0.26, ease: DS_EASE }}
    whileHover={{ y: -3 }}
    className={`group rounded-2xl border border-[var(--ds-border)] bg-[var(--ds-surface)] overflow-hidden flex flex-col shadow-[var(--ds-shadow)] hover:shadow-lg transition-shadow ${className}`}
  >
    {imageUrl && (
      <div className="relative h-40 w-full overflow-hidden bg-[var(--ds-surface-2)]">
        <img
          src={imageUrl}
          alt={title}
          loading="lazy"
          className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
        />
        {badgeText && (
          <span className="absolute top-2.5 start-2.5 px-2.5 py-1 rounded-md bg-black/75 text-white text-[11px] font-bold backdrop-blur-sm">
            {badgeText}
          </span>
        )}
      </div>
    )}
    <div className="p-4 flex flex-col flex-1 gap-2">
      {categoryLabel && (
        <span className="text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--ds-accent-text)]">
          {categoryLabel}
        </span>
      )}
      <h3 className="text-base font-extrabold text-[var(--ds-text)] leading-snug line-clamp-2">
        {title}
      </h3>
      {description && (
        <p className="text-xs text-[var(--ds-text-muted)] line-clamp-2 flex-1">{description}</p>
      )}
      <div className="mt-2 pt-2 border-t border-[var(--ds-border)] flex items-center justify-between gap-2">
        <span className="text-base font-extrabold text-[var(--ds-text)] tabular-nums">{priceText}</span>
        {onAdd && (
          <AnimatedButton
            variant="accent"
            size="sm"
            disabled={disabled}
            onClick={onAdd}
            iconLeft={<Plus className="w-3.5 h-3.5" aria-hidden="true" />}
          >
            {addLabel}
          </AnimatedButton>
        )}
      </div>
    </div>
  </motion.article>
);

export interface OrderCardProps {
  orderNumber: string;
  customerName?: string;
  orderTypeLabel?: string;
  status: StatusKind;
  statusLabel?: string;
  timeText?: string;
  itemsSummary?: string;
  amountText?: string;
  actions?: React.ReactNode;
  className?: string;
}

export const OrderCard: React.FC<OrderCardProps> = ({
  orderNumber,
  customerName,
  orderTypeLabel,
  status,
  statusLabel,
  timeText,
  itemsSummary,
  amountText,
  actions,
  className = '',
}) => (
  <motion.article
    initial={{ opacity: 0, y: 10 }}
    animate={{ opacity: 1, y: 0 }}
    transition={{ duration: 0.24, ease: DS_EASE }}
    className={`rounded-2xl border border-[var(--ds-border)] bg-[var(--ds-surface)] p-4 shadow-[var(--ds-shadow)] ds-card-hover flex flex-col gap-3 ${className}`}
  >
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-base font-extrabold text-[var(--ds-text)] tabular-nums">
            #{orderNumber}
          </span>
          {orderTypeLabel && (
            <span className="px-2 py-0.5 rounded-md bg-[var(--ds-surface-2)] text-[var(--ds-text-muted)] text-[11px] font-bold">
              {orderTypeLabel}
            </span>
          )}
        </div>
        {customerName && (
          <p className="mt-0.5 text-sm font-semibold text-[var(--ds-text)] truncate">{customerName}</p>
        )}
      </div>
      <StatusBadge status={status} label={statusLabel} />
    </div>
    {itemsSummary && (
      <p className="text-xs text-[var(--ds-text-muted)] line-clamp-2">{itemsSummary}</p>
    )}
    <div className="flex items-center justify-between gap-2 text-xs text-[var(--ds-text-muted)] pt-2 border-t border-[var(--ds-border)]">
      {timeText ? (
        <span className="inline-flex items-center gap-1 tabular-nums">
          <Clock className="w-3.5 h-3.5" aria-hidden="true" />
          {timeText}
        </span>
      ) : (
        <span />
      )}
      {amountText && (
        <span className="text-sm font-extrabold text-[var(--ds-text)] tabular-nums">{amountText}</span>
      )}
    </div>
    {actions && <div className="flex flex-wrap gap-2 pt-1">{actions}</div>}
  </motion.article>
);

export interface TableCardProps {
  name: string;
  sectionLabel?: string;
  capacity: number;
  status: 'available' | 'occupied' | 'bill_requested' | 'preparing';
  activeOrderNumber?: string;
  onClick?: () => void;
  className?: string;
  children?: React.ReactNode;
}

export const TableCard: React.FC<TableCardProps> = ({
  name,
  sectionLabel,
  capacity,
  status,
  activeOrderNumber,
  onClick,
  className = '',
  children,
}) => (
  <motion.button
    type="button"
    onClick={onClick}
    whileHover={{ y: -2 }}
    whileTap={{ scale: 0.98 }}
    className={`w-full text-start rounded-2xl border border-[var(--ds-border)] bg-[var(--ds-surface)] p-4 shadow-[var(--ds-shadow)] ds-focus-ring flex flex-col gap-2.5 cursor-pointer ${className}`}
  >
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0">
        <p className="text-base font-extrabold text-[var(--ds-text)] truncate">{name}</p>
        {sectionLabel && <p className="text-xs text-[var(--ds-text-muted)] truncate">{sectionLabel}</p>}
      </div>
      <StatusBadge status={status} />
    </div>
    {children}
    <div className="flex items-center justify-between gap-2 text-xs text-[var(--ds-text-muted)] pt-1 border-t border-[var(--ds-border)]">
      <span className="inline-flex items-center gap-1 tabular-nums">
        <Users className="w-3.5 h-3.5" aria-hidden="true" />
        {capacity} seats
      </span>
      {activeOrderNumber && (
        <span className="font-bold text-[var(--ds-text)] tabular-nums">#{activeOrderNumber}</span>
      )}
    </div>
  </motion.button>
);

export interface StaffCardProps {
  name: string;
  roleLabel: string;
  phone?: string;
  active?: boolean;
  actions?: React.ReactNode;
  className?: string;
}

export const StaffCard: React.FC<StaffCardProps> = ({
  name,
  roleLabel,
  phone,
  active = true,
  actions,
  className = '',
}) => (
  <motion.div
    initial={{ opacity: 0, y: 8 }}
    animate={{ opacity: 1, y: 0 }}
    transition={{ duration: 0.22, ease: DS_EASE }}
    className={`rounded-2xl border border-[var(--ds-border)] bg-[var(--ds-surface)] p-4 shadow-[var(--ds-shadow)] flex items-start justify-between gap-3 ${className}`}
  >
    <div className="min-w-0 flex-1">
      <div className="flex items-center gap-2 flex-wrap">
        <h3 className="text-base font-extrabold text-[var(--ds-text)] truncate">{name}</h3>
        <StatusBadge status={active ? 'online' : 'offline'} label={active ? 'Active' : 'Inactive'} />
      </div>
      <p className="mt-1 inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--ds-text-muted)]">
        <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
        {roleLabel}
      </p>
      {phone && (
        <p className="mt-1 inline-flex items-center gap-1.5 text-xs text-[var(--ds-text-muted)] tabular-nums">
          <Phone className="w-3.5 h-3.5" aria-hidden="true" />
          {phone}
        </p>
      )}
    </div>
    {actions && <div className="shrink-0 flex items-center gap-1.5">{actions}</div>}
  </motion.div>
);

/**
 * RiderCard intentionally excludes all order totals, payment amounts, and COD figures
 * to maintain strict rider privacy separation.
 */
export interface RiderCardProps {
  orderNumber: string;
  recipientName: string;
  address: string;
  phone?: string;
  status: StatusKind;
  distanceText?: string;
  actions?: React.ReactNode;
  className?: string;
}

export const RiderCard: React.FC<RiderCardProps> = ({
  orderNumber,
  recipientName,
  address,
  phone,
  status,
  distanceText,
  actions,
  className = '',
}) => (
  <motion.article
    initial={{ opacity: 0, y: 10 }}
    animate={{ opacity: 1, y: 0 }}
    transition={{ duration: 0.24, ease: DS_EASE }}
    className={`rounded-2xl border border-[var(--ds-border)] bg-[var(--ds-surface)] p-4 shadow-[var(--ds-shadow)] flex flex-col gap-3 ${className}`}
  >
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0">
        <p className="text-base font-extrabold text-[var(--ds-text)] tabular-nums">#{orderNumber}</p>
        <p className="mt-0.5 text-sm font-bold text-[var(--ds-text)] truncate">{recipientName}</p>
      </div>
      <StatusBadge status={status} />
    </div>
    <p className="inline-flex items-start gap-2 text-xs text-[var(--ds-text-muted)] leading-relaxed">
      <MapPin className="w-4 h-4 shrink-0 mt-0.5 text-[var(--ds-accent-text)]" aria-hidden="true" />
      <span>{address}</span>
    </p>
    {(phone || distanceText) && (
      <div className="flex items-center justify-between gap-2 text-xs text-[var(--ds-text-muted)] pt-2 border-t border-[var(--ds-border)]">
        {phone ? (
          <span className="inline-flex items-center gap-1 tabular-nums">
            <Phone className="w-3.5 h-3.5" aria-hidden="true" />
            {phone}
          </span>
        ) : (
          <span />
        )}
        {distanceText && <span className="font-bold text-[var(--ds-text)] tabular-nums">{distanceText}</span>}
      </div>
    )}
    {actions && <div className="flex flex-wrap gap-2 pt-1">{actions}</div>}
  </motion.article>
);
