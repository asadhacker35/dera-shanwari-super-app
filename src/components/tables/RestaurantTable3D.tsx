import React from 'react';
import {AlertTriangle, CheckCircle2, Clock, Move, Users} from 'lucide-react';
import {formatPkr} from '../../lib/format';
import {
  formatElapsedCompact,
  getTableDisplayLabel,
  getTableServingMeta,
  resolveTableServingStatus,
  type ResolvedTableState,
  type TableVisualStatus,
} from '../../lib/tableOperations';
import {Table3DRenderer} from './Table3DRenderer';

export interface RestaurantTable3DProps {
  state: ResolvedTableState;
  floorName?: string;
  selected?: boolean;
  size?: 'compact' | 'standard' | 'hall';
  /** Show financial order bill total (set false for Waiter / restricted views) */
  showFinancialTotal?: boolean;
  /** Show reservation guest name & party size when authorized */
  showReservationDetails?: boolean;
  /** Optional Counter cart badge for free tables */
  pendingCartCount?: number;
  /** Whether layout edit/drag mode is currently active */
  layoutEditMode?: boolean;
  /** Whether this table is currently being dragged */
  isDragging?: boolean;
  onSelect: (state: ResolvedTableState) => void;
  onDragPointerDown?: (e: React.PointerEvent<HTMLButtonElement>, state: ResolvedTableState) => void;
}

const STATUS_META: Record<
  TableVisualStatus,
  {label: string; textCls: string; dotCls: string; cardAccentCls: string}
> = {
  free: {
    label: 'Free',
    textCls: 'text-emerald-700 dark:text-emerald-400',
    dotCls: 'bg-emerald-500',
    cardAccentCls:
      'border-stone-200/90 dark:border-slate-800 bg-white/95 dark:bg-[#11151d]/95 hover:border-emerald-500/60',
  },
  occupied: {
    label: 'Occupied',
    textCls: 'text-red-700 dark:text-rose-400',
    dotCls: 'bg-red-500',
    cardAccentCls:
      'border-red-300/90 dark:border-rose-500/45 bg-red-50/45 dark:bg-rose-950/20 hover:border-red-500/75',
  },
  reserved: {
    label: 'Reserved',
    textCls: 'text-sky-700 dark:text-sky-400',
    dotCls: 'bg-sky-500',
    cardAccentCls:
      'border-sky-300/90 dark:border-sky-500/45 bg-sky-50/45 dark:bg-sky-950/20 hover:border-sky-500/75',
  },
  cleaning: {
    label: 'Cleaning',
    textCls: 'text-amber-700 dark:text-amber-400',
    dotCls: 'bg-amber-500',
    cardAccentCls:
      'border-amber-300/90 dark:border-amber-500/45 bg-amber-50/45 dark:bg-amber-950/20 hover:border-amber-500/75',
  },
  orphan: {
    label: 'Orphan',
    textCls: 'text-orange-700 dark:text-orange-300',
    dotCls: 'bg-orange-500',
    cardAccentCls:
      'border-orange-400/90 dark:border-orange-500/60 bg-orange-50/60 dark:bg-orange-950/25 hover:border-orange-500',
  },
};

export const RestaurantTable3D: React.FC<RestaurantTable3DProps> = ({
  state,
  floorName,
  selected = false,
  size = 'standard',
  showFinancialTotal = true,
  showReservationDetails = true,
  pendingCartCount = 0,
  layoutEditMode = false,
  isDragging = false,
  onSelect,
  onDragPointerDown,
}) => {
  const {table, visualStatus, activeOrder, elapsedMinutes} = state;
  const meta = STATUS_META[visualStatus];
  const displayLabel = getTableDisplayLabel(table);
  const rawLabel = String(table.label || '').trim();
  const shortCode =
    rawLabel && rawLabel.length <= 5 && !/^table\b/i.test(rawLabel)
      ? rawLabel
      : `T${table.number}`;
  const seatCount = Math.max(1, Math.min(40, Math.round(Number(table.seats) || 4)));
  const activeGuests = activeOrder?.guestCount || table.guestCount || 0;
  const servingStatus = resolveTableServingStatus(state);
  const servingMeta = getTableServingMeta(servingStatus);

  const stageSize = size === 'compact' ? 104 : size === 'hall' ? 124 : 132;
  const centerSubtext =
    visualStatus === 'occupied'
      ? `${activeGuests || seatCount}g · ${formatElapsedCompact(elapsedMinutes)}`
      : `${seatCount}s`;

  const ariaLabel = [
    displayLabel,
    meta.label,
    `${seatCount} seats`,
    table.shape === 'round' ? 'round table' : 'square table',
    activeOrder ? `Order #${activeOrder.orderNumber}` : '',
    visualStatus === 'occupied' && activeGuests ? `${activeGuests} guests` : '',
    servingStatus !== 'none' ? servingMeta.label : '',
  ]
    .filter(Boolean)
    .join(', ');

  if (size === 'hall') {
    return (
      <button
        type="button"
        aria-label={ariaLabel}
        aria-pressed={selected}
        data-testid={`restaurant-table-3d-${table.id}`}
        data-table-id={table.id}
        data-table-number={table.number}
        data-selected={selected ? 'true' : 'false'}
        data-status={visualStatus}
        data-serving={servingStatus}
        data-seats={seatCount}
        data-shape={table.shape}
        onClick={() => {
          if (!layoutEditMode) onSelect(state);
        }}
        onPointerDown={(e) => {
          if (layoutEditMode && onDragPointerDown) {
            onDragPointerDown(e, state);
          }
        }}
        className={`t3d-interactive group relative flex flex-col items-center rounded-2xl p-1.5 transition-transform duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C9A24B] ${
          layoutEditMode ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
        } ${isDragging ? 'scale-105 z-30' : 'z-10'} ${
          selected ? 'bg-[#C9A24B]/12 ring-2 ring-[#C9A24B]/80' : 'hover:bg-black/5 dark:hover:bg-white/5'
        }`}
      >
        {layoutEditMode && (
          <span
            aria-hidden="true"
            className="absolute -top-1.5 -right-1.5 z-20 w-5 h-5 rounded-md bg-slate-900 text-amber-300 border border-amber-400/50 flex items-center justify-center shadow"
          >
            <Move className="w-3 h-3" />
          </span>
        )}

        <Table3DRenderer
          tableId={table.id}
          shape={table.shape}
          seats={seatCount}
          status={visualStatus}
          tableNumberLabel={shortCode}
          centerSubtext={centerSubtext}
          stageSize={stageSize}
          rotationDeg={table.rotationDeg || 0}
        />

        {/* Compact Floor Caption Plate */}
        <div className="mt-1 w-full max-w-[152px] rounded-lg bg-white/92 dark:bg-[#12151e]/92 border border-stone-200/90 dark:border-slate-700/80 px-2 py-1 text-center shadow-xs">
          <div className="flex items-center justify-center gap-1.5 text-[11px] font-bold text-slate-900 dark:text-slate-100 leading-tight">
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${meta.dotCls} ${
                visualStatus === 'occupied' ? 'motion-safe:animate-pulse' : ''
              }`}
            />
            <span className="truncate">{displayLabel}</span>
          </div>
          <div className={`text-[10px] font-semibold tabular-nums flex items-center justify-center gap-1 mt-0.5 ${meta.textCls}`}>
            <span>{visualStatus === 'occupied' ? `${activeGuests || seatCount}g seated` : meta.label}</span>
            <span className="text-slate-400" aria-hidden="true">·</span>
            <span className="text-slate-600 dark:text-slate-300">{seatCount}s</span>
          </div>
          {servingStatus !== 'none' ? (
            <div className={`mt-0.5 inline-flex items-center justify-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-bold leading-none ${servingMeta.badgeCls}`}>
              {servingStatus === 'served' ? (
                <CheckCircle2 className="w-2.5 h-2.5 shrink-0" />
              ) : servingStatus === 'ready_to_serve' ? (
                <span className="relative flex w-1.5 h-1.5 shrink-0">
                  <span className="motion-safe:animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
                  <span className={`relative inline-flex rounded-full w-1.5 h-1.5 ${servingMeta.dotCls}`} />
                </span>
              ) : (
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${servingMeta.dotCls}`} />
              )}
              <span>{servingMeta.shortLabel}</span>
            </div>
          ) : visualStatus === 'reserved' && showReservationDetails && table.reservedFor ? (
            <div className="text-[10px] text-sky-700 dark:text-sky-300 truncate mt-0.5">
              {table.reservedFor.guestName}
              {table.reservedFor.partySize ? ` (${table.reservedFor.partySize}g)` : ''}
            </div>
          ) : visualStatus === 'orphan' ? (
            <div className="text-[10px] font-semibold text-orange-700 dark:text-orange-300 flex items-center justify-center gap-0.5 mt-0.5">
              <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
              <span>Repair needed</span>
            </div>
          ) : null}
          {activeOrder && (
            <div className="text-[10px] font-mono font-semibold text-slate-700 dark:text-slate-200 tabular-nums truncate mt-0.5">
              #{activeOrder.orderNumber}
              {showFinancialTotal ? ` · ${formatPkr(activeOrder.totalPkr)}` : ''}
            </div>
          )}
        </div>
      </button>
    );
  }

  // Clean Responsive Grid Card with 3D Table + Angled Chairs model inside every card
  const gridStageSize = size === 'compact' ? 98 : 114;
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      aria-pressed={selected}
      data-testid={`restaurant-table-3d-${table.id}`}
      data-table-id={table.id}
      data-table-number={table.number}
      data-selected={selected ? 'true' : 'false'}
      data-status={visualStatus}
      data-serving={servingStatus}
      data-seats={seatCount}
      data-shape={table.shape}
      onClick={() => onSelect(state)}
      className={`t3d-interactive group text-left w-full h-full min-h-[196px] rounded-2xl border transition-all duration-150 cursor-pointer active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E64A19] flex flex-col justify-between shadow-xs ${
        size === 'compact' ? 'p-2.5 gap-1.5' : 'p-3 gap-2'
      } ${meta.cardAccentCls} ${
        selected ? 'ring-2 ring-[#E64A19] border-[#E64A19]' : ''
      }`}
    >
      {/* Top Row: Bold Table Number + Status Badge */}
      <div className="flex items-center justify-between gap-1.5 w-full">
        <div className="min-w-0 flex items-baseline gap-1.5">
          <span className="text-base sm:text-lg font-black leading-none tracking-tight text-slate-900 dark:text-white tabular-nums">
            {shortCode}
          </span>
          <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 truncate">
            {displayLabel !== shortCode ? displayLabel : ''}
          </span>
        </div>
        <span
          className={`inline-flex items-center gap-1 text-[10px] font-bold shrink-0 px-2 py-0.5 rounded-lg bg-white/90 dark:bg-black/35 border border-current/20 ${meta.textCls} ${
            visualStatus === 'occupied' ? 'motion-safe:animate-pulse' : ''
          }`}
        >
          {visualStatus === 'occupied' ? (
            <span className="relative flex w-1.5 h-1.5 shrink-0">
              <span className={`motion-safe:animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${meta.dotCls}`} />
              <span className={`relative inline-flex rounded-full w-1.5 h-1.5 ${meta.dotCls}`} />
            </span>
          ) : (
            <span className={`w-1.5 h-1.5 rounded-full ${meta.dotCls}`} />
          )}
          <span>{meta.label}</span>
        </span>
      </div>

      {/* Centered 3D Table Model with exact N angled chairs surrounding the tabletop */}
      <div className="w-full flex items-center justify-center py-0.5 overflow-hidden">
        <Table3DRenderer
          tableId={table.id}
          shape={table.shape}
          seats={seatCount}
          status={visualStatus}
          tableNumberLabel={shortCode}
          centerSubtext={centerSubtext}
          stageSize={gridStageSize}
          rotationDeg={table.rotationDeg || 0}
        />
      </div>

      {/* Prominent Live Bill or Seats/Reservation summary */}
      <div className="w-full space-y-1.5 pt-2 border-t border-slate-200/85 dark:border-slate-700/75">
        {activeOrder && showFinancialTotal ? (
          <div className="flex items-baseline justify-between gap-1.5 tabular-nums">
            <span className="font-mono text-[11px] font-semibold text-slate-600 dark:text-slate-300 truncate">
              #{activeOrder.orderNumber}
            </span>
            <span className="text-sm font-black text-[#C2410C] dark:text-[#FB923C] shrink-0">
              {formatPkr(activeOrder.totalPkr)}
            </span>
          </div>
        ) : activeOrder ? (
          <div className="flex items-center justify-between gap-1.5 text-[11px] font-bold tabular-nums">
            <span className="font-mono text-slate-700 dark:text-slate-300 truncate">
              #{activeOrder.orderNumber}
            </span>
            <span className="text-slate-700 dark:text-slate-200 shrink-0">
              {activeOrder.items.reduce((s, li) => s + li.quantity, 0)} items
            </span>
          </div>
        ) : visualStatus === 'reserved' && showReservationDetails && table.reservedFor ? (
          <div className="text-[11px] text-sky-700 dark:text-sky-300 truncate font-semibold">
            {table.reservedFor.guestName}
            {table.reservedFor.partySize ? ` · ${table.reservedFor.partySize}g` : ''}
            {table.reservedFor.time ? ` · ${table.reservedFor.time}` : ''}
          </div>
        ) : visualStatus === 'orphan' ? (
          <div className="text-[11px] font-semibold text-orange-700 dark:text-orange-300 flex items-center gap-1">
            <AlertTriangle className="w-3 h-3 shrink-0" />
            <span className="truncate">No live order — repair</span>
          </div>
        ) : pendingCartCount > 0 && visualStatus === 'free' ? (
          <div className="text-[11px] font-bold text-amber-700 dark:text-amber-400 tabular-nums truncate">
            Send {pendingCartCount} cart item(s)
          </div>
        ) : null}

        <div className="flex items-center justify-between gap-1 text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
          <span className="truncate inline-flex items-center gap-1">
            <Users className="w-3 h-3 shrink-0" />
            {visualStatus === 'occupied'
              ? `${activeGuests || seatCount}/${seatCount}`
              : `${seatCount} seats`}
          </span>
          {(visualStatus === 'occupied' || visualStatus === 'orphan') ? (
            <span className="inline-flex items-center gap-0.5 font-semibold text-slate-700 dark:text-slate-300 shrink-0">
              <Clock className="w-3 h-3" />
              {formatElapsedCompact(elapsedMinutes)}
            </span>
          ) : (
            <span className="text-[10px] truncate">{floorName || table.floorName || 'Hall'}</span>
          )}
        </div>

        {servingStatus !== 'none' && (
          <div className="flex items-center justify-end">
            <span className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-bold leading-none ${servingMeta.badgeCls}`}>
              {servingStatus === 'served' ? (
                <CheckCircle2 className="w-2.5 h-2.5 shrink-0" />
              ) : servingStatus === 'ready_to_serve' ? (
                <span className="relative flex w-1.5 h-1.5 shrink-0">
                  <span className="motion-safe:animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
                  <span className={`relative inline-flex rounded-full w-1.5 h-1.5 ${servingMeta.dotCls}`} />
                </span>
              ) : (
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${servingMeta.dotCls}`} />
              )}
              <span>{servingMeta.shortLabel}</span>
            </span>
          </div>
        )}
      </div>
    </button>
  );
};
