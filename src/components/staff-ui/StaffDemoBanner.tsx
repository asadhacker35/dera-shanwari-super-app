/**
 * Shared Demo Mode Indicator Bar across all four internal staff portals.
 *
 * Compact single-row bar showing:
 *   - Clear DEMO MODE indicator (no production writes)
 *   - Connected Portal Switcher (Admin · Counter · Waiter · Rider)
 *   - Reset Demo button (restores initial seed data)
 *   - Exit Demo button (returns to real Sign-In screen)
 */

import React, {useState} from 'react';
import {FlaskConical, LogOut, RotateCcw} from 'lucide-react';
import {ThemeToggleButton} from '../../lib/theme';
import {StaffActionButton, StaffConfirmDialog} from './StaffDesignSystem';
import type {InternalStaffPortal} from './StaffLoginShell';

export interface StaffDemoBannerProps {
  activePortal: InternalStaffPortal;
  onSwitchPortal?: (portal: InternalStaffPortal) => void;
  onResetDemo: () => void;
  onExitDemo: () => void;
}

const PORTALS: {id: InternalStaffPortal; label: string}[] = [
  {id: 'admin', label: 'Admin'},
  {id: 'counter', label: 'Counter'},
  {id: 'waiter', label: 'Waiter'},
  {id: 'rider', label: 'Rider'},
];

export const StaffDemoBanner: React.FC<StaffDemoBannerProps> = ({
  activePortal,
  onSwitchPortal,
  onResetDemo,
  onExitDemo,
}) => {
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);

  return (
    <>
      <div
        role="region"
        aria-label="Demo mode controls"
        data-testid="demo-mode-banner"
        className="w-full bg-[#0F172A] text-slate-100 border-b border-slate-800 px-3 sm:px-5 py-2 no-print"
      >
        <div className="max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-2">
          {/* Left: Clear Demo Indicator */}
          <div className="flex items-center gap-2 min-w-0">
            <FlaskConical className="w-4 h-4 text-teal-400 shrink-0" aria-hidden="true" />
            <span className="text-xs font-bold tracking-wide text-white whitespace-nowrap">
              DEMO MODE
            </span>
            <span className="hidden md:inline text-xs text-slate-400 truncate">
              · Connected local sandbox · Sample data only (no production writes)
            </span>
          </div>

          {/* Center: Connected 4-App Portal Switcher */}
          {onSwitchPortal && (
            <div
              role="tablist"
              aria-label="Switch demo application"
              className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-800/90 border border-slate-700"
            >
              {PORTALS.map((portal) => {
                const isActive = portal.id === activePortal;
                return (
                  <button
                    key={portal.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    data-testid={`demo-switch-${portal.id}`}
                    onClick={() => onSwitchPortal(portal.id)}
                    className={`min-h-[32px] px-2.5 rounded-md text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                      isActive
                        ? 'bg-teal-600 text-white'
                        : 'text-slate-300 hover:text-white hover:bg-slate-700/80'
                    }`}
                  >
                    {portal.label}
                  </button>
                );
              })}
            </div>
          )}

          {/* Right: Theme + Reset + Exit */}
          <div className="flex items-center gap-1.5 shrink-0">
            <ThemeToggleButton
              defaultMode="light"
              className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700 cursor-pointer transition-colors"
            />
            <StaffActionButton
              variant="secondary"
              size="sm"
              onClick={() => setConfirmResetOpen(true)}
              data-testid="demo-reset-btn"
              className="!min-h-[32px] !bg-slate-800 !border-slate-700 !text-slate-100 hover:!bg-slate-700"
            >
              <RotateCcw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Reset Demo</span>
            </StaffActionButton>
            <StaffActionButton
              variant="secondary"
              size="sm"
              onClick={onExitDemo}
              data-testid="demo-exit-btn"
              className="!min-h-[32px] !bg-slate-800 !border-slate-700 !text-slate-100 hover:!bg-red-600 hover:!border-red-600"
            >
              <LogOut className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Exit Demo</span>
            </StaffActionButton>
          </div>
        </div>
      </div>

      <StaffConfirmDialog
        open={confirmResetOpen}
        title="Reset Demo Data?"
        description="This restores the initial sample orders, tables, riders, payments, and staff records across all four demo apps. Production data is never affected."
        confirmLabel="Reset Demo"
        confirmVariant="primary"
        onConfirm={() => {
          onResetDemo();
          setConfirmResetOpen(false);
        }}
        onCancel={() => setConfirmResetOpen(false)}
      />
    </>
  );
};
