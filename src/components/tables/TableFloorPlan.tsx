import React, {useMemo, useRef, useState} from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  Grid2X2,
  Layers,
  Move,
  RotateCcw,
  RotateCw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {DiningTable, Floor} from '../../types';
import type {ResolvedTableState} from '../../lib/tableOperations';
import {getTableDisplayLabel} from '../../lib/tableOperations';
import {resolveFloorTablePosition} from './TableSeatLayout';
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
  /** Default view mode ('hall' = interactive 3D spatial hall, 'grid' = 3D responsive card grid) */
  defaultViewMode?: FloorPlanViewMode;
  /** Optional localStorage key to remember the last-selected 'hall' vs 'grid' view mode */
  persistKey?: string;
  /** Compact mode for Waiter inline selector */
  compact?: boolean;
  /** Whether to show order total PKR on tables (false for Waiter) */
  showFinancialTotal?: boolean;
  /** Whether to show reservation PII (guest name & party size) */
  showReservationDetails?: boolean;
  /** Optional Counter cart count shown on free tables */
  pendingCartCount?: number;
  /** Whether the current staff role is authorized to reposition tables */
  canEditLayout?: boolean;
  /** Persists table floor position / rotation changes to Firebase (called ONLY on drop / commit) */
  onSaveTablePosition?: (
    tableId: string,
    patch: {posX: number; posY: number; rotationDeg?: number},
  ) => Promise<void>;
  /** Resets all tables on the active floor back to clean default spacing */
  onResetFloorLayout?: (tableIds: string[]) => Promise<void>;
  onSelectTable: (state: ResolvedTableState) => void;
  /** Optional empty state slot */
  emptySlot?: React.ReactNode;
}

const MIN_ZOOM = 0.65;
const MAX_ZOOM = 1.35;
const ZOOM_STEP = 0.15;

export const TableFloorPlan: React.FC<TableFloorPlanProps> = ({
  tables,
  floors,
  selectedTableId,
  activeFloorFilter,
  onFloorFilterChange,
  defaultViewMode = 'hall',
  persistKey,
  compact = false,
  showFinancialTotal = true,
  showReservationDetails = true,
  pendingCartCount = 0,
  canEditLayout = false,
  onSaveTablePosition,
  onResetFloorLayout,
  onSelectTable,
  emptySlot,
}) => {
  const [viewMode, setViewMode] = useState<FloorPlanViewMode>(() =>
    readPersistedFloorPlanViewMode(persistKey, defaultViewMode),
  );
  const handleSelectViewMode = (nextMode: FloorPlanViewMode) => {
    setViewMode(nextMode);
    savePersistedFloorPlanViewMode(persistKey, nextMode);
    if (nextMode === 'grid') {
      setLayoutEditMode(false);
    }
  };
  const [zoom, setZoom] = useState<number>(1);
  const [layoutEditMode, setLayoutEditMode] = useState(false);
  const [selectedDragId, setSelectedDragId] = useState<string | null>(null);
  const [draftPositions, setDraftPositions] = useState<
    Record<string, {posX: number; posY: number; rotationDeg: number}>
  >({});
  const [savingLayout, setSavingLayout] = useState(false);
  const [internalFloor, setInternalFloor] = useState<string>('all');

  const hallCanvasRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    tableId: string;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    origPosX: number;
    origPosY: number;
    origRotation: number;
    moved: boolean;
  } | null>(null);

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

  // Group tables by floor for multi-floor 3D hall rendering
  const groupedFloors = useMemo(() => {
    const groups = new Map<string, {floorId: string; floorName: string; items: ResolvedTableState[]}>();
    for (const item of floorFilteredTables) {
      const fid = item.table.floorId || 'hall';
      const fname =
        floorNameMap.get(fid) ||
        item.table.floorName ||
        (fid === 'second_floor' ? '2nd Floor' : 'Main Hall');
      const existing = groups.get(fid);
      if (existing) existing.items.push(item);
      else groups.set(fid, {floorId: fid, floorName: fname, items: [item]});
    }
    return Array.from(groups.values());
  }, [floorFilteredTables, floorNameMap]);

  const getEffectivePos = (table: DiningTable, idx: number, total: number) => {
    const draft = draftPositions[table.id];
    if (draft) return {...draft, isDefaultLayout: false};
    return resolveFloorTablePosition(table, idx, total);
  };

  const handleDragPointerDown = (
    e: React.PointerEvent<HTMLButtonElement>,
    state: ResolvedTableState,
    idx: number,
    total: number,
  ) => {
    if (!canEditLayout || !layoutEditMode) return;
    e.preventDefault();
    e.stopPropagation();
    const pos = getEffectivePos(state.table, idx, total);
    setSelectedDragId(state.table.id);
    dragStateRef.current = {
      tableId: state.table.id,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origPosX: pos.posX,
      origPosY: pos.posY,
      origRotation: pos.rotationDeg,
      moved: false,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic pointer events in tests
    }
  };

  const handleHallPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || !hallCanvasRef.current) return;
    const rect = hallCanvasRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const deltaX = ((e.clientX - drag.startClientX) / rect.width) * 100;
    const deltaY = ((e.clientY - drag.startClientY) / rect.height) * 100;
    if (Math.abs(deltaX) > 0.4 || Math.abs(deltaY) > 0.4) {
      drag.moved = true;
    }
    const nextX = Math.max(8, Math.min(92, Number((drag.origPosX + deltaX).toFixed(1))));
    const nextY = Math.max(10, Math.min(90, Number((drag.origPosY + deltaY).toFixed(1))));
    setDraftPositions((prev) => ({
      ...prev,
      [drag.tableId]: {posX: nextX, posY: nextY, rotationDeg: drag.origRotation},
    }));
  };

  const commitPosition = async (
    tableId: string,
    pos: {posX: number; posY: number; rotationDeg: number},
  ) => {
    if (!onSaveTablePosition) return;
    setSavingLayout(true);
    try {
      await onSaveTablePosition(tableId, pos);
    } finally {
      setSavingLayout(false);
    }
  };

  const handleHallPointerUp = async () => {
    const drag = dragStateRef.current;
    if (!drag) return;
    dragStateRef.current = null;
    if (!drag.moved) return;
    const finalPos = draftPositions[drag.tableId];
    if (finalPos) {
      await commitPosition(drag.tableId, finalPos);
    }
  };

  const handleNudgeSelected = async (dx: number, dy: number, dRot = 0) => {
    if (!selectedDragId || !canEditLayout) return;
    const targetGroup = groupedFloors.find((g) => g.items.some((i) => i.table.id === selectedDragId));
    if (!targetGroup) return;
    const idx = targetGroup.items.findIndex((i) => i.table.id === selectedDragId);
    const target = targetGroup.items[idx];
    if (!target) return;
    const cur = getEffectivePos(target.table, idx, targetGroup.items.length);
    const next = {
      posX: Math.max(8, Math.min(92, Number((cur.posX + dx).toFixed(1)))),
      posY: Math.max(10, Math.min(90, Number((cur.posY + dy).toFixed(1)))),
      rotationDeg: (((cur.rotationDeg + dRot) % 360) + 360) % 360,
    };
    setDraftPositions((prev) => ({...prev, [selectedDragId]: next}));
    await commitPosition(selectedDragId, next);
  };

  const handleResetLayout = async () => {
    setZoom(1);
    setDraftPositions({});
    setSelectedDragId(null);
    if (canEditLayout && onResetFloorLayout && floorFilteredTables.length > 0) {
      setSavingLayout(true);
      try {
        await onResetFloorLayout(floorFilteredTables.map((r) => r.table.id));
      } finally {
        setSavingLayout(false);
      }
    }
  };

  const selectedDragState = useMemo(
    () => (selectedDragId ? floorFilteredTables.find((r) => r.table.id === selectedDragId) || null : null),
    [selectedDragId, floorFilteredTables],
  );

  return (
    <div className="w-full min-w-0 space-y-2.5" data-testid="table-floor-plan">
      {/* Toolbar: Floor Switcher + View Mode + Zoom + Authorized Layout Edit */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* Internal Floor Tabs (shown when parent doesn't supply its own tabs) */}
        {!onFloorFilterChange && availableFloors.length > 1 ? (
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-0.5">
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
          <div className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-400">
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

        {/* Controls: View Switcher + Zoom + Layout Drag Mode */}
        <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
          <div className="inline-flex items-center p-0.5 rounded-lg bg-stone-100 dark:bg-slate-800/90 border border-stone-200 dark:border-slate-700">
            <button
              type="button"
              onClick={() => handleSelectViewMode('hall')}
              aria-pressed={viewMode === 'hall'}
              className={`h-7 px-2.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition whitespace-nowrap ${
                viewMode === 'hall'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>3D Hall</span>
            </button>
            <button
              type="button"
              onClick={() => handleSelectViewMode('grid')}
              aria-pressed={viewMode === 'grid'}
              className={`h-7 px-2.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition whitespace-nowrap ${
                viewMode === 'grid'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Grid2X2 className="w-3.5 h-3.5" />
              <span>3D Grid</span>
            </button>
          </div>

          {viewMode === 'hall' && (
            <>
              <div className="inline-flex items-center rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden">
                <button
                  type="button"
                  aria-label="Zoom out floor plan"
                  onClick={() => setZoom((z) => Math.max(MIN_ZOOM, Number((z - ZOOM_STEP).toFixed(2))))}
                  className="h-7 w-7 flex items-center justify-center text-slate-700 dark:text-slate-300 hover:bg-stone-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <span className="px-1.5 text-[10px] font-mono font-bold tabular-nums text-slate-700 dark:text-slate-300">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  type="button"
                  aria-label="Zoom in floor plan"
                  onClick={() => setZoom((z) => Math.min(MAX_ZOOM, Number((z + ZOOM_STEP).toFixed(2))))}
                  className="h-7 w-7 flex items-center justify-center text-slate-700 dark:text-slate-300 hover:bg-stone-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
              </div>

              <button
                type="button"
                aria-label="Reset floor layout and zoom"
                disabled={savingLayout}
                onClick={() => void handleResetLayout()}
                className="h-7 px-2 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-stone-100 dark:hover:bg-slate-800 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" />
                <span className="hidden sm:inline">Reset</span>
              </button>

              {canEditLayout && onSaveTablePosition && (
                <button
                  type="button"
                  aria-pressed={layoutEditMode}
                  onClick={() => {
                    setLayoutEditMode((v) => !v);
                    setSelectedDragId(null);
                  }}
                  className={`h-7 px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition whitespace-nowrap ${
                    layoutEditMode
                      ? 'bg-amber-500 text-slate-950 border-amber-500'
                      : 'border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-amber-400'
                  }`}
                >
                  {layoutEditMode ? <Check className="w-3.5 h-3.5" /> : <Move className="w-3.5 h-3.5" />}
                  <span>{layoutEditMode ? 'Done Layout' : 'Edit Layout'}</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Mobile-Friendly Layout Repositioning Helper Bar when Edit Layout is Active */}
      {layoutEditMode && canEditLayout && viewMode === 'hall' && (
        <div className="rounded-xl border border-amber-400/50 bg-amber-50/90 dark:bg-amber-500/12 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="text-amber-950 dark:text-amber-100 font-medium">
            {selectedDragState ? (
              <span>
                Positioning <strong>{getTableDisplayLabel(selectedDragState.table)}</strong> — drag on floor or use arrows
              </span>
            ) : (
              <span>Drag any 3D table to arrange your hall. Positions sync live to Counter, Waiter &amp; Admin.</span>
            )}
          </div>
          {selectedDragState && (
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                aria-label="Move table left"
                disabled={savingLayout}
                onClick={() => void handleNudgeSelected(-4, 0)}
                className="w-8 h-8 rounded-lg bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-500/40 flex items-center justify-center cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                aria-label="Move table up"
                disabled={savingLayout}
                onClick={() => void handleNudgeSelected(0, -5)}
                className="w-8 h-8 rounded-lg bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-500/40 flex items-center justify-center cursor-pointer"
              >
                <ArrowUp className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                aria-label="Move table down"
                disabled={savingLayout}
                onClick={() => void handleNudgeSelected(0, 5)}
                className="w-8 h-8 rounded-lg bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-500/40 flex items-center justify-center cursor-pointer"
              >
                <ArrowDown className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                aria-label="Move table right"
                disabled={savingLayout}
                onClick={() => void handleNudgeSelected(4, 0)}
                className="w-8 h-8 rounded-lg bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-500/40 flex items-center justify-center cursor-pointer"
              >
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                aria-label="Rotate table 45 degrees"
                disabled={savingLayout}
                onClick={() => void handleNudgeSelected(0, 0, 45)}
                className="h-8 px-2 rounded-lg bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-500/40 flex items-center gap-1 text-[11px] font-semibold cursor-pointer"
              >
                <RotateCw className="w-3.5 h-3.5" />
                <span>45°</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Body: Empty State vs 3D Hall vs 3D Grid */}
      {floorFilteredTables.length === 0 ? (
        emptySlot || (
          <div className="rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface)] p-6 text-center text-xs text-[var(--ds-text-muted)]">
            No dining tables configured for this floor yet.
          </div>
        )
      ) : viewMode === 'grid' ? (
        <div
          className={
            compact
              ? 'flex items-stretch gap-2.5 overflow-x-auto no-scrollbar pb-1'
              : 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3'
          }
          data-testid="table-floor-grid"
        >
          {floorFilteredTables.map((state) => (
            <div key={state.table.id} className={compact ? 'shrink-0 w-[156px]' : 'min-w-0'}>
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
      ) : (
        <div className="space-y-4">
          {groupedFloors.map((group) => {
            const count = group.items.length;
            const rowsEstimate = Math.max(1, Math.ceil(count / (count <= 6 ? 3 : 4)));
            const baseHallHeight = compact
              ? Math.max(310, rowsEstimate * 215 + 32)
              : Math.max(380, rowsEstimate * 255 + 40);
            const baseHallWidth = compact
              ? Math.max(560, Math.min(count, 4) * 195)
              : Math.max(660, Math.min(count, 4) * 215);

            return (
              <div
                key={group.floorId}
                className="t3d-hall-surface rounded-2xl overflow-hidden"
                data-testid={`table-hall-floor-${group.floorId}`}
              >
                {/* Architectural Hall Header Strip */}
                <div className="px-3.5 py-2 border-b border-black/10 dark:border-white/10 bg-white/55 dark:bg-black/35 flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-bold text-slate-900 dark:text-slate-100 truncate">
                      {group.floorName}
                    </span>
                    <span className="text-[11px] text-slate-600 dark:text-slate-400 tabular-nums shrink-0">
                      {count} table{count === 1 ? '' : 's'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-400 tabular-nums shrink-0">
                    {group.items.filter((i) => i.visualStatus === 'occupied').length} occupied ·{' '}
                    {group.items.filter((i) => i.visualStatus === 'free').length} free
                  </div>
                </div>

                {/* Scrollable & Zoomable 3D Floor Surface */}
                <div className="overflow-x-auto overflow-y-auto max-h-[62vh] p-3">
                  <div
                    ref={hallCanvasRef}
                    onPointerMove={layoutEditMode ? handleHallPointerMove : undefined}
                    onPointerUp={layoutEditMode ? () => void handleHallPointerUp() : undefined}
                    onPointerCancel={layoutEditMode ? () => void handleHallPointerUp() : undefined}
                    style={{
                      width: `${Math.round(baseHallWidth * zoom)}px`,
                      height: `${Math.round(baseHallHeight * zoom)}px`,
                      minWidth: '100%',
                      touchAction: layoutEditMode ? 'none' : 'pan-x pan-y',
                    }}
                    className="relative mx-auto rounded-xl transition-[width,height] duration-150"
                  >
                    {/* Subtle Architectural Entrance Marker */}
                    <div
                      aria-hidden="true"
                      className="absolute bottom-1 left-1/2 -translate-x-1/2 px-3 py-0.5 rounded-t-md border border-b-0 border-stone-400/40 dark:border-slate-600/50 bg-white/60 dark:bg-slate-900/60 text-[10px] font-semibold tracking-wide text-slate-600 dark:text-slate-400 pointer-events-none"
                    >
                      Hall Entrance
                    </div>

                    {group.items.map((state, idx) => {
                      const pos = getEffectivePos(state.table, idx, count);
                      const isBeingDragged = selectedDragId === state.table.id && layoutEditMode;
                      return (
                        <div
                          key={state.table.id}
                          style={{
                            position: 'absolute',
                            left: `${pos.posX}%`,
                            top: `${pos.posY}%`,
                            transform: `translate(-50%, -50%) scale(${zoom})`,
                            transformOrigin: 'center center',
                          }}
                          className="transition-[left,top] duration-150"
                        >
                          <RestaurantTable3D
                            state={state}
                            floorName={group.floorName}
                            selected={selectedTableId === state.table.id || isBeingDragged}
                            size="hall"
                            showFinancialTotal={showFinancialTotal}
                            showReservationDetails={showReservationDetails}
                            pendingCartCount={pendingCartCount}
                            layoutEditMode={layoutEditMode}
                            isDragging={isBeingDragged}
                            onSelect={onSelectTable}
                            onDragPointerDown={(e, s) => handleDragPointerDown(e, s, idx, count)}
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
