import React from 'react';
import {
  Bike,
  ChefHat,
  ClipboardList,
  LayoutGrid,
  ShieldCheck,
  Store,
  Users,
  X,
} from 'lucide-react';
import type {PortalKey} from '../types';

export type SwitchablePortal = PortalKey | 'kitchen';

export interface PortalSwitcherModalProps {
  open: boolean;
  currentPortal: SwitchablePortal;
  onClose: () => void;
  onSelectPortal: (portal: SwitchablePortal) => void;
  tone?: 'default' | 'dark-glass';
}

const PORTAL_OPTIONS: ReadonlyArray<{
  key: SwitchablePortal;
  label: string;
  subtitle: string;
  icon: React.ReactNode;
}> = [
  {
    key: 'customer',
    label: 'Customer Menu',
    subtitle: 'Main website & online ordering',
    icon: <Store className="w-4 h-4" />,
  },
  {
    key: 'counter',
    label: 'Counter POS',
    subtitle: 'Orders, tables & thermal printing',
    icon: <ClipboardList className="w-4 h-4" />,
  },
  {
    key: 'waiter',
    label: 'Waiter App',
    subtitle: 'Table ordering terminal',
    icon: <Users className="w-4 h-4" />,
  },
  {
    key: 'rider',
    label: 'Rider App',
    subtitle: 'Deliveries & live GPS',
    icon: <Bike className="w-4 h-4" />,
  },
  {
    key: 'kitchen',
    label: 'Kitchen Display',
    subtitle: 'Live KOT kitchen tickets',
    icon: <ChefHat className="w-4 h-4" />,
  },
  {
    key: 'admin',
    label: 'Admin Panel',
    subtitle: 'Dashboard, staff & settings',
    icon: <ShieldCheck className="w-4 h-4" />,
  },
];

export const PortalSwitcherModal: React.FC<PortalSwitcherModalProps> = ({
  open,
  currentPortal,
  onClose,
  onSelectPortal,
}) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/65 flex items-end sm:items-center justify-center p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Switch App"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface)] text-[var(--ds-text)] p-4 sm:p-5 space-y-3.5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0 bg-[var(--ds-accent-soft)] border border-[var(--ds-accent)]/30 text-[var(--ds-accent-text)]">
              <LayoutGrid className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold truncate">Switch App</h3>
              <p className="text-xs text-[var(--ds-text-muted)] truncate">
                Open customer menu or another staff portal
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close app switcher"
            className="w-9 h-9 rounded-lg flex items-center justify-center cursor-pointer shrink-0 bg-[var(--ds-surface-elevated)] border border-[var(--ds-border)] text-[var(--ds-text-muted)] hover:text-[var(--ds-text)] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {PORTAL_OPTIONS.map((item) => {
            const isActive = item.key === currentPortal;
            const isCustomer = item.key === 'customer';
            return (
              <button
                key={item.key}
                type="button"
                data-testid={`portal-switch-${item.key}`}
                onClick={() => {
                  onClose();
                  if (!isActive) onSelectPortal(item.key);
                }}
                className={`min-h-[54px] px-3 py-2.5 rounded-lg border text-left flex items-center gap-2.5 cursor-pointer transition-colors ${
                  isActive
                    ? 'bg-[var(--ds-accent-soft)] border-[var(--ds-accent)] text-[var(--ds-text)]'
                    : isCustomer
                      ? 'bg-[var(--ds-surface-elevated)] border-[var(--ds-border)] text-[var(--ds-text)] hover:border-[var(--ds-accent)] sm:col-span-2'
                      : 'bg-[var(--ds-surface-elevated)] border-[var(--ds-border)] text-[var(--ds-text)] hover:border-[var(--ds-accent)]'
                }`}
              >
                <span
                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                    isActive
                      ? 'bg-[var(--ds-accent)] text-[var(--ds-accent-ink)]'
                      : 'bg-[var(--ds-surface)] border border-[var(--ds-border)] text-[var(--ds-accent-text)]'
                  }`}
                >
                  {item.icon}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold truncate flex items-center gap-1.5">
                    <span className="truncate">{item.label}</span>
                    {isActive && (
                      <span className="text-[10px] font-medium text-[var(--ds-accent-text)] shrink-0">(Open)</span>
                    )}
                  </div>
                  <div className="text-[11px] text-[var(--ds-text-muted)] truncate">
                    {item.subtitle}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
