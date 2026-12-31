import React, {useMemo} from 'react';
import {
  Bike,
  ChefHat,
  ClipboardList,
  ExternalLink,
  LayoutGrid,
  ShieldCheck,
  Store,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  buildIsolatedSessionUrl,
  generateSessionSlotId,
  getActiveSessionFromWindow,
} from '../lib/multiSessionAuth';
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
  const activeSession = useMemo(() => getActiveSessionFromWindow(), []);
  const isolatedUrls = useMemo(() => {
    const href = typeof window !== 'undefined' ? window.location.href : 'http://localhost:3000/';
    const map: Record<SwitchablePortal, string> = {
      customer: buildIsolatedSessionUrl({baseHref: href, portal: 'customer', slot: generateSessionSlotId('c')}),
      counter: buildIsolatedSessionUrl({baseHref: href, portal: 'counter', slot: generateSessionSlotId('p')}),
      waiter: buildIsolatedSessionUrl({baseHref: href, portal: 'waiter', slot: generateSessionSlotId('w')}),
      rider: buildIsolatedSessionUrl({baseHref: href, portal: 'rider', slot: generateSessionSlotId('r')}),
      kitchen: buildIsolatedSessionUrl({baseHref: href, portal: 'kitchen', slot: generateSessionSlotId('k')}),
      admin: buildIsolatedSessionUrl({baseHref: href, portal: 'admin', slot: generateSessionSlotId('a')}),
    };
    return map;
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-950/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Switch App"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-[var(--ds-border)] bg-[var(--ds-surface-solid)] text-[var(--ds-text)] p-4 sm:p-5 space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[var(--ds-accent-soft)] text-[var(--ds-accent-text)] flex items-center justify-center shrink-0">
              <LayoutGrid className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold truncate font-display">Switch App &amp; Multi-Gmail Sessions</h3>
              <p className="text-[11px] text-[var(--ds-text-muted)] truncate">
                Session: <span className="font-mono font-semibold">{activeSession.displayLabel}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close app switcher"
            className="w-9 h-9 rounded-lg bg-[var(--ds-surface-2)] border border-[var(--ds-border)] text-[var(--ds-text-muted)] hover:text-[var(--ds-text)] flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-2)] px-3 py-2.5 flex items-start gap-2.5 text-xs text-[var(--ds-text-muted)]">
          <UserPlus className="w-4 h-4 text-[var(--ds-accent-text)] shrink-0 mt-0.5" />
          <p className="leading-snug">
            <strong className="text-[var(--ds-text)] font-semibold">2 different Gmail accounts at once:</strong>{' '}
            use <span className="font-semibold text-[var(--ds-text)]">New Gmail Tab</span> on any portal to open a separate isolated login session without signing out here.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {PORTAL_OPTIONS.map((item) => {
            const isActive = item.key === currentPortal;
            return (
              <div
                key={item.key}
                className={`rounded-xl border p-2.5 flex flex-col gap-2 transition ${
                  isActive
                    ? 'border-[var(--ds-accent)] bg-[var(--ds-accent-soft)]'
                    : 'border-[var(--ds-border)] bg-[var(--ds-surface-solid)] hover:border-[var(--ds-accent)]/60'
                }`}
              >
                <button
                  type="button"
                  data-testid={`portal-switch-${item.key}`}
                  onClick={() => {
                    onClose();
                    if (!isActive) onSelectPortal(item.key);
                  }}
                  className="w-full text-left flex items-center gap-2.5 cursor-pointer"
                >
                  <span
                    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                      isActive
                        ? 'bg-[var(--ds-accent)] text-white'
                        : 'bg-[var(--ds-surface-2)] text-[var(--ds-text)]'
                    }`}
                  >
                    {item.icon}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold truncate flex items-center gap-1.5 text-[var(--ds-text)]">
                      <span className="truncate">{item.label}</span>
                      {isActive && (
                        <span className="text-[10px] font-semibold text-[var(--ds-accent-text)] shrink-0">
                          Open
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-[var(--ds-text-muted)] truncate">
                      {item.subtitle}
                    </div>
                  </div>
                </button>

                <div className="flex items-center justify-between gap-2 pt-1 border-t border-[var(--ds-border)]/70">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      if (!isActive) onSelectPortal(item.key);
                    }}
                    className="text-[11px] font-semibold text-[var(--ds-text-muted)] hover:text-[var(--ds-text)] cursor-pointer"
                  >
                    {isActive ? 'Current tab' : 'Switch here'}
                  </button>
                  <a
                    href={isolatedUrls[item.key]}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid={`portal-new-session-${item.key}`}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--ds-accent-text)] hover:underline whitespace-nowrap"
                  >
                    <span>New Gmail Tab</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
