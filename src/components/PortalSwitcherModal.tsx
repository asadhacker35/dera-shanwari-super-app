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
  tone = 'default',
}) => {
  if (!open) return null;
  const isDarkGlass = tone === 'dark-glass';

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Switch App"
      onClick={onClose}
    >
      <div
        className={`w-full max-w-md rounded-2xl border p-4 sm:p-5 space-y-3.5 shadow-2xl ${
          isDarkGlass
            ? 'bg-[#0B1220] border-cyan-400/40 text-white'
            : 'bg-[var(--ds-surface)] border-[var(--ds-border)] text-[var(--ds-text)]'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                isDarkGlass
                  ? 'bg-cyan-500/20 border border-cyan-400/40 text-cyan-300'
                  : 'bg-[var(--ds-accent-soft)] border border-[var(--ds-accent)]/35 text-[var(--ds-accent-text)]'
              }`}
            >
              <LayoutGrid className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold truncate">Switch App</h3>
              <p
                className={`text-[11px] truncate ${
                  isDarkGlass ? 'text-cyan-200/75' : 'text-[var(--ds-text-muted)]'
                }`}
              >
                Open customer menu or another staff portal
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close app switcher"
            className={`w-9 h-9 rounded-lg flex items-center justify-center cursor-pointer shrink-0 ${
              isDarkGlass
                ? 'bg-slate-800/90 border border-slate-600 text-slate-200 hover:text-white'
                : 'bg-[var(--ds-surface-elevated)] border border-[var(--ds-border)] text-[var(--ds-text-muted)] hover:text-[var(--ds-text)]'
            }`}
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
                className={`min-h-[54px] px-3 py-2.5 rounded-xl border text-left flex items-center gap-2.5 cursor-pointer transition ${
                  isActive
                    ? isDarkGlass
                      ? 'bg-cyan-500/20 border-cyan-400 text-white'
                      : 'bg-[var(--ds-primary)] border-[var(--ds-primary)] text-[var(--ds-primary-text)]'
                    : isCustomer
                      ? isDarkGlass
                        ? 'bg-emerald-500/15 border-emerald-400/55 text-emerald-100 hover:bg-emerald-500/25 sm:col-span-2'
                        : 'bg-[var(--ds-accent-soft)] border-[var(--ds-accent)]/50 text-[var(--ds-text)] hover:opacity-90 sm:col-span-2'
                      : isDarkGlass
                        ? 'bg-slate-900/90 border-slate-700/80 text-white hover:border-cyan-400/60'
                        : 'bg-[var(--ds-surface-elevated)] border-[var(--ds-border)] text-[var(--ds-text)] hover:border-[var(--ds-accent)]'
                }`}
              >
                <span
                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                    isActive
                      ? isDarkGlass
                        ? 'bg-cyan-400 text-slate-950'
                        : 'bg-[var(--ds-accent)] text-[var(--ds-accent-ink)]'
                      : isCustomer
                        ? isDarkGlass
                          ? 'bg-emerald-400 text-slate-950'
                          : 'bg-[var(--ds-accent)] text-[var(--ds-accent-ink)]'
                        : isDarkGlass
                          ? 'bg-slate-800 text-cyan-300'
                          : 'bg-[var(--ds-surface)] text-[var(--ds-accent-text)]'
                  }`}
                >
                  {item.icon}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold truncate flex items-center gap-1.5">
                    <span className="truncate">{item.label}</span>
                    {isActive && (
                      <span className="text-[10px] opacity-80 shrink-0">(Open)</span>
                    )}
                  </div>
                  <div
                    className={`text-[10px] truncate ${
                      isActive
                        ? 'opacity-80'
                        : isDarkGlass
                          ? 'text-slate-300'
                          : 'text-[var(--ds-text-muted)]'
                    }`}
                  >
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
