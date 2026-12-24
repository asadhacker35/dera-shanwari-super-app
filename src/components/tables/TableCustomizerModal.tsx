import React, {useEffect, useState} from 'react';
import {Check, Minus, Plus, RotateCw, Trash2, X} from 'lucide-react';
import type {DiningTable, Floor} from '../../types';
import {
  buildNewTableRecord,
  buildTableMetadataPatch,
  clampSeatCount,
  MAX_TABLE_SEATS,
  MIN_TABLE_SEATS,
  normalizeTableShape,
  type TableShape,
} from './TableSeatLayout';
import {Table3DRenderer} from './Table3DRenderer';

const SEAT_PRESETS = [2, 3, 4, 5, 6, 8, 10, 12];
const ROTATION_PRESETS = [0, 45, 90, 135];

export interface TableCustomizerModalProps {
  open: boolean;
  mode: 'create' | 'edit';
  initialTable?: DiningTable | null;
  floors: readonly Floor[];
  existingTables: readonly DiningTable[];
  actorEmail?: string;
  canChangeFloor?: boolean;
  /** Whether the active user/role is authorized to delete tables */
  canDelete?: boolean;
  /** True when the table currently has guests or a live order (blocks deletion safely) */
  isOccupied?: boolean;
  onClose: () => void;
  onSaveCreate?: (record: DiningTable) => Promise<void>;
  onSaveEdit?: (tableId: string, patch: Partial<DiningTable>) => Promise<void>;
  onDelete?: (tableId: string) => Promise<void>;
}

export const TableCustomizerModal: React.FC<TableCustomizerModalProps> = ({
  open,
  mode,
  initialTable,
  floors,
  existingTables,
  actorEmail,
  canChangeFloor = true,
  canDelete = false,
  isOccupied = false,
  onClose,
  onSaveCreate,
  onSaveEdit,
  onDelete,
}) => {
  const defaultFloors: Floor[] =
    floors.length > 0
      ? [...floors]
      : [
          {id: 'hall', name: 'Hall', sortOrder: 1, active: true},
          {id: 'second_floor', name: '2nd Floor', sortOrder: 2, active: true},
        ];

  const [number, setNumber] = useState('');
  const [label, setLabel] = useState('');
  const [floorId, setFloorId] = useState(defaultFloors[0]?.id || 'hall');
  const [shape, setShape] = useState<TableShape>('square');
  const [seats, setSeats] = useState<number>(4);
  const [rotationDeg, setRotationDeg] = useState<number>(0);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setConfirmDelete(false);
    if (mode === 'edit' && initialTable) {
      setNumber(String(initialTable.number || ''));
      setLabel(String(initialTable.label || ''));
      setFloorId(initialTable.floorId || defaultFloors[0]?.id || 'hall');
      setShape(normalizeTableShape(initialTable.shape));
      setSeats(clampSeatCount(initialTable.seats));
      setRotationDeg(Number(initialTable.rotationDeg) || 0);
    } else {
      // Suggest next clean table number automatically
      const numericMax = existingTables.reduce((max, t) => {
        const n = Number.parseInt(String(t.number), 10);
        return Number.isFinite(n) && n > max ? n : max;
      }, 0);
      setNumber(String(numericMax + 1));
      setLabel('');
      setFloorId(defaultFloors[0]?.id || 'hall');
      setShape('round');
      setSeats(4);
      setRotationDeg(0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mode, initialTable?.id]);

  if (!open) return null;

  const previewLabel = label.trim() || (number.trim() ? `T${number.trim()}` : 'New');
  const clampedSeats = clampSeatCount(seats);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const trimmedNumber = number.trim();
    if (!trimmedNumber) {
      setErrorMsg('Please enter a table number or name (e.g. 12, VIP-1).');
      return;
    }

    setSaving(true);
    try {
      if (mode === 'create') {
        const {record, isDuplicateNumber} = buildNewTableRecord({
          number: trimmedNumber,
          label: label.trim() || undefined,
          floorId,
          floors: defaultFloors,
          shape,
          seats: clampedSeats,
          rotationDeg,
          existingTables,
          actorEmail,
        });
        if (isDuplicateNumber) {
          setErrorMsg(`Table "${trimmedNumber}" already exists on this floor. Choose a unique number.`);
          setSaving(false);
          return;
        }
        if (onSaveCreate) await onSaveCreate(record);
      } else if (initialTable) {
        const patch = buildTableMetadataPatch({
          existing: initialTable,
          number: trimmedNumber,
          label: label.trim() || undefined,
          floorId: canChangeFloor ? floorId : initialTable.floorId,
          floors: defaultFloors,
          shape,
          seats: clampedSeats,
          rotationDeg,
          actorEmail,
        });
        if (onSaveEdit) await onSaveEdit(initialTable.id, patch);
      }
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not save table settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-950/75 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4"
      onClick={onClose}
      data-testid="table-customizer-modal"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={mode === 'create' ? 'Create New 3D Table' : 'Edit 3D Table'}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[680px] max-h-[92vh] rounded-t-3xl sm:rounded-2xl border border-[var(--ds-border)] bg-[var(--ds-surface)] text-[var(--ds-text)] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-[var(--ds-border)] flex items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-[var(--ds-text)]">
              {mode === 'create' ? 'Create New 3D Table' : `Customize Table ${initialTable?.number || ''}`}
            </h3>
            <p className="text-xs text-[var(--ds-text-muted)]">
              Configure shape, floor, and exact seat count with live 3D chair preview.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close table customizer"
            onClick={onClose}
            className="w-9 h-9 rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface-elevated)] flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content: Live 3D Preview + Form Controls */}
        <form onSubmit={(e) => void handleSubmit(e)} className="p-4 overflow-y-auto flex-1 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-stretch">
            {/* Live 3D Stage Preview */}
            <div className="md:col-span-5 t3d-hall-surface rounded-2xl p-4 flex flex-col items-center justify-between min-h-[240px]">
              <div className="w-full flex items-center justify-between text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                <span>Live 3D Preview</span>
                <span className="tabular-nums font-mono">
                  {shape === 'round' ? 'Round' : 'Square'} · {clampedSeats} chairs
                </span>
              </div>

              <div className="my-2 flex items-center justify-center" data-testid="table-customizer-preview">
                <Table3DRenderer
                  tableId="customizer-preview"
                  shape={shape}
                  seats={clampedSeats}
                  status={initialTable?.status === 'occupied' ? 'occupied' : 'free'}
                  tableNumberLabel={previewLabel}
                  centerSubtext={`${clampedSeats} seats`}
                  stageSize={178}
                  rotationDeg={rotationDeg}
                  isPreview
                />
              </div>

              <div className="text-[11px] text-slate-600 dark:text-slate-400 text-center">
                Chairs update automatically to match exact seat capacity.
              </div>
            </div>

            {/* Form Controls */}
            <div className="md:col-span-7 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2.5">
                <label className="space-y-1 block">
                  <span className="font-semibold text-[var(--ds-text-muted)]">Table Number *</span>
                  <input
                    type="text"
                    value={number}
                    onChange={(e) => setNumber(e.target.value)}
                    placeholder="e.g. 12 or VIP-1"
                    required
                    className="w-full h-10 px-3 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-bg)] text-[var(--ds-text)] font-semibold outline-none focus:border-[#C9A24B]"
                  />
                </label>

                <label className="space-y-1 block">
                  <span className="font-semibold text-[var(--ds-text-muted)]">Display Label</span>
                  <input
                    type="text"
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    placeholder={number.trim() ? `Table ${number.trim()}` : 'Optional name'}
                    className="w-full h-10 px-3 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-bg)] text-[var(--ds-text)] outline-none focus:border-[#C9A24B]"
                  />
                </label>
              </div>

              <label className="space-y-1 block">
                <span className="font-semibold text-[var(--ds-text-muted)]">Floor / Hall</span>
                <select
                  value={floorId}
                  disabled={!canChangeFloor}
                  onChange={(e) => setFloorId(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-bg)] text-[var(--ds-text)] font-medium outline-none focus:border-[#C9A24B] disabled:opacity-60"
                >
                  {defaultFloors.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </label>

              {/* Shape Selector */}
              <div className="space-y-1">
                <span className="font-semibold text-[var(--ds-text-muted)] block">Table Shape</span>
                <div className="grid grid-cols-2 gap-2">
                  {(['round', 'square'] as TableShape[]).map((sh) => (
                    <button
                      key={sh}
                      type="button"
                      aria-pressed={shape === sh}
                      onClick={() => setShape(sh)}
                      className={`h-10 rounded-xl border font-bold cursor-pointer transition flex items-center justify-center gap-2 ${
                        shape === sh
                          ? 'bg-[var(--ds-primary)] text-[var(--ds-primary-text)] border-[var(--ds-primary)]'
                          : 'bg-[var(--ds-bg)] text-[var(--ds-text)] border-[var(--ds-border)] hover:border-[#C9A24B]'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`w-3.5 h-3.5 border-2 border-current ${sh === 'round' ? 'rounded-full' : 'rounded-xs'}`}
                      />
                      <span>{sh === 'round' ? 'Round Table' : 'Square Table'}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Exact Seat Count Controls */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[var(--ds-text-muted)]">
                    Exact Seats ({MIN_TABLE_SEATS}–{MAX_TABLE_SEATS})
                  </span>
                  <span className="font-mono font-bold tabular-nums text-[var(--ds-accent-text)]">
                    {clampedSeats} {clampedSeats === 1 ? 'chair' : 'chairs'}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-label="Decrease seats"
                    onClick={() => setSeats((s) => clampSeatCount(s - 1))}
                    className="w-10 h-10 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-bg)] flex items-center justify-center cursor-pointer"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <input
                    type="number"
                    aria-label="Number of seats"
                    min={MIN_TABLE_SEATS}
                    max={MAX_TABLE_SEATS}
                    value={seats}
                    onChange={(e) => setSeats(clampSeatCount(e.target.value))}
                    className="flex-1 h-10 px-3 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-bg)] text-center font-mono text-sm font-bold tabular-nums outline-none focus:border-[#C9A24B]"
                  />
                  <button
                    type="button"
                    aria-label="Increase seats"
                    onClick={() => setSeats((s) => clampSeatCount(s + 1))}
                    className="w-10 h-10 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-bg)] flex items-center justify-center cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {SEAT_PRESETS.map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setSeats(n)}
                      className={`h-8 min-w-[36px] px-2 rounded-lg border text-xs font-bold tabular-nums cursor-pointer transition ${
                        clampedSeats === n
                          ? 'bg-[#C9A24B] text-slate-950 border-[#C9A24B]'
                          : 'bg-[var(--ds-bg)] text-[var(--ds-text-muted)] border-[var(--ds-border)] hover:text-[var(--ds-text)]'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>

              {/* Optional Angle Rotation */}
              <div className="space-y-1">
                <span className="font-semibold text-[var(--ds-text-muted)] inline-flex items-center gap-1">
                  <RotateCw className="w-3 h-3" />
                  <span>Orientation</span>
                </span>
                <div className="grid grid-cols-4 gap-1.5">
                  {ROTATION_PRESETS.map((deg) => (
                    <button
                      key={deg}
                      type="button"
                      onClick={() => setRotationDeg(deg)}
                      className={`h-8 rounded-lg border text-[11px] font-semibold tabular-nums cursor-pointer ${
                        rotationDeg === deg
                          ? 'bg-[var(--ds-primary)] text-[var(--ds-primary-text)] border-[var(--ds-primary)]'
                          : 'bg-[var(--ds-bg)] text-[var(--ds-text-muted)] border-[var(--ds-border)]'
                      }`}
                    >
                      {deg}°
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {mode === 'edit' && canDelete && onDelete && isOccupied && (
            <div className="rounded-xl border border-amber-400/50 bg-amber-50 dark:bg-amber-950/35 px-3 py-2 text-xs font-medium text-amber-900 dark:text-amber-200">
              Clear or transfer active order before deleting this table.
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl border border-red-400/50 bg-red-50 dark:bg-rose-950/50 px-3 py-2 text-xs font-semibold text-red-700 dark:text-rose-200"
            >
              {errorMsg}
            </div>
          )}

          {/* Footer Buttons */}
          <div className="pt-2 border-t border-[var(--ds-border)] flex flex-wrap items-center justify-between gap-2">
            <div>
              {mode === 'edit' && initialTable && canDelete && onDelete && (
                confirmDelete ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={deleting || saving || isOccupied}
                      data-testid="confirm-delete-table-btn"
                      onClick={() => {
                        if (isOccupied) return;
                        setDeleting(true);
                        setErrorMsg(null);
                        void onDelete(initialTable.id)
                          .then(() => {
                            onClose();
                          })
                          .catch((err) => {
                            setErrorMsg(err instanceof Error ? err.message : 'Could not delete table.');
                          })
                          .finally(() => {
                            setDeleting(false);
                          });
                      }}
                      className="h-10 px-3.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{deleting ? 'Deleting...' : 'Confirm Delete'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={() => setConfirmDelete(false)}
                      className="h-10 px-3 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-elevated)] text-xs font-semibold cursor-pointer"
                    >
                      Keep
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={isOccupied || saving || deleting}
                    data-testid="delete-table-btn"
                    title={isOccupied ? 'Clear or transfer active order before deleting.' : 'Delete this table'}
                    onClick={() => setConfirmDelete(true)}
                    className="h-10 px-3.5 rounded-xl border border-rose-400/60 bg-rose-50 dark:bg-rose-950/30 hover:bg-rose-100 dark:hover:bg-rose-900/45 text-rose-700 dark:text-rose-300 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete Table</span>
                  </button>
                )
              )}
            </div>

            <div className="flex items-center gap-2 ms-auto">
              <button
                type="button"
                onClick={onClose}
                className="h-10 px-4 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-elevated)] text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || deleting}
                className="h-10 px-5 rounded-xl bg-[var(--ds-primary)] text-[var(--ds-primary-text)] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Check className="w-4 h-4" />
                <span>{saving ? 'Saving...' : mode === 'create' ? 'Create Table' : 'Save Table'}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
