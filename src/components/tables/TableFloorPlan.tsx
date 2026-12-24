import React, {useMemo, useState} from 'react';
import type {Floor} from '../../types';
import type {ResolvedTableState} from '../../lib/tableOperations';
import {RestaurantTable3D} from './RestaurantTable3D';

import {
  readPersistedFloorPlanViewMode,
  savePersistedFloorPlanViewMode,
  type FloorPlanViewMode,
} from '../../lib/tableViewPersistence';

export {readPersistedFloorPlanViewMode, savePersistedFloorPlanViewMode, type FloorPlanViewMode};

export interface TableFloorPlanProps {
  tables: readonly ResolvedTableState[];
  floors: readonly Floor[];
  selectedTableId?: string | null;
  activeFloorFilter?: string;
  onFloorFilterChange?: (floorId: string) => void;
  /** Retained for backwards compatibility — layout is always Grid */
  defaultViewMode?: FloorPlanViewMode;
  /** Optional localStorage key retained for backwards compatibility */
  persistKey?: string;
  /** Compact mode for Waiter inline selector */
  compact?: boolean;
  /** Whether to show order total PKR on tables (false for Waiter) */
  showFinancialTotal?: boolean;
  /** Whether to show reservation PII (guest name & party size) */
  showReservationDetails?: boolean;
  /** Optional Counter cart count shown on free tables */
  pendingCartCount?: number;
  /** Retained for backwards compatibility */
  canEditLayout?: boolean;
  /** Retained for backwards compatibility */
  onSaveTablePosition?: (
    tableId: string,
    patch: {posX: number; posY: number; rotationDeg?: number},
  ) => Promise<void>;
  /** Retained for backwards compatibility */
  onResetFloorLayout?: (tableIds: string[]) => Promise<void>;
  onSelectTable: (state: ResolvedTableState) => void;
  /** Optional empty state slot */
  emptySlot?: React.ReactNode;
}

export const TableFloorPlan: React.FC<TableFloorPlanProps> = ({
  tables,
  floors,
  selectedTableId,
  activeFloorFilter,
  onFloorFilterChange,
  compact = false,
  showFinancialTotal = true,
  showReservationDetails = true,
  pendingCartCount = 0,
  onSelectTable,
  emptySlot,
}) => {
  const [internalFloor, setInternalFloor] = useState<string>('all');

  const effectiveFloor = activeFloorFilter !== undefined ? activeFloorFilter : internalFloor;
  const setEffectiveFloor = (fl: string) => {
    if (onFloorFilterChange) onFloorFilterChange(fl);
    else setInternalFloor(fl);
  };

  const floorNameMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const f of floors) m.set(f.id, f.name);
    return m;
  }, [floors]);

  // Distinct floors present in either floors collection or tables
  const availableFloors = useMemo(() => {
    const seen = new Map<string, string>();
    for (const f of floors) {
      seen.set(f.id, f.name);
    }
    for (const r of tables) {
      const fid = r.table.floorId || 'hall';
      if (!seen.has(fid)) {
        seen.set(fid, r.table.floorName || (fid === 'second_floor' ? '2nd Floor' : 'Main Hall'));
      }
    }
    return Array.from(seen.entries()).map(([id, name]) => ({id, name}));
  }, [floors, tables]);

  const floorFilteredTables = useMemo(() => {
    if (effectiveFloor === 'all') return tables;
    return tables.filter((r) => (r.table.floorId || 'hall') === effectiveFloor);
  }, [tables, effectiveFloor]);

  return (
    <div className="w-full min-w-0 space-y-2.5" data-testid="table-floor-plan">
      {/* Toolbar: Floor Tabs + Status Legend (Grid Only, responsive for every screen) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {!onFloorFilterChange && availableFloors.length > 1 ? (
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-0.5 max-w-full">
            <button
              type="button"
              onClick={() => setEffectiveFloor('all')}
              className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer whitespace-nowrap shrink-0 ${
                effectiveFloor === 'all'
                  ? 'bg-[var(--ds-primary)] text-[var(--ds-primary-text)] border-[var(--ds-primary)]'
                  : 'bg-[var(--ds-surface)] text-[var(--ds-text-muted)] border-[var(--ds-border)] hover:text-[var(--ds-text)]'
              }`}
            >
              All Floors ({tables.length})
            </button>
            {availableFloors.map((fl) => {
              const count = tables.filter((t) => (t.table.floorId || 'hall') === fl.id).length;
              return (
                <button
                  key={fl.id}
                  type="button"
                  onClick={() => setEffectiveFloor(fl.id)}
                  className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer whitespace-nowrap shrink-0 ${
                    effectiveFloor === fl.id
                      ? 'bg-[var(--ds-primary)] text-[var(--ds-primary-text)] border-[var(--ds-primary)]'
                      : 'bg-[var(--ds-surface)] text-[var(--ds-text-muted)] border-[var(--ds-border)] hover:text-[var(--ds-text)]'
                  }`}
                >
                  {fl.name} ({count})
                </button>
              );
            })}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600 dark:text-slate-400">
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
              Free
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-red-500" />
              Occupied
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-sky-500" />
              Reserved
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-amber-500" />
              Cleaning
            </span>
          </div>
        )}
      </div>

      {/* Responsive Grid Body — adapts cleanly from small phones to wide desktop screens */}
      {floorFilteredTables.length === 0 ? (
        emptySlot || (
          <div className="rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface)] p-6 text-center text-xs text-[var(--ds-text-muted)]">
            No dining tables configured for this floor yet.
          </div>
        )
      ) : (
        <div
          className={
            compact
              ? 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5'
              : 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2.5 sm:gap-3'
          }
          data-testid="table-floor-grid"
        >
          {floorFilteredTables.map((state) => (
            <div key={state.table.id} className="min-w-0">
              <RestaurantTable3D
                state={state}
                floorName={floorNameMap.get(state.table.floorId) || state.table.floorName}
                selected={selectedTableId === state.table.id}
                size={compact ? 'compact' : 'standard'}
                showFinancialTotal={showFinancialTotal}
                showReservationDetails={showReservationDetails}
                pendingCartCount={pendingCartCount}
                onSelect={onSelectTable}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
