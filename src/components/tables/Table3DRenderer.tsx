import React, {useMemo} from 'react';
import type {TableVisualStatus} from '../../lib/tableOperations';
import {
  computeTableSeatLayout,
  normalizeTableShape,
  type TableShape,
} from './TableSeatLayout';
import './table-3d.css';

export interface Table3DRendererProps {
  /** Authoritative table shape ('round' | 'square') */
  shape: TableShape | string;
  /** Authoritative seat count from table.seats — exact chair count rendered */
  seats: number;
  /** Authoritative visual status derived from resolveTableState */
  status: TableVisualStatus;
  /** Short center label printed on tabletop plaque (e.g. "T1", "VIP-1") */
  tableNumberLabel: string;
  /** Optional secondary line inside tabletop plaque (e.g. "4 seats" or "3g · 18m") */
  centerSubtext?: string;
  /** Base square stage dimension in px (scales chairs & table proportionally) */
  stageSize?: number;
  /** Optional rotation of table + chairs around Z axis in degrees */
  rotationDeg?: number;
  /** Preview mode tilts slightly more for clearer depth inside modals */
  isPreview?: boolean;
  /** Test identifier prefix */
  tableId?: string;
}

/**
 * Pure presentational 3D restaurant table + exact chairs renderer.
 * Uses hardware-accelerated CSS 3D transforms, layered wood tabletop thickness,
 * pedestal/4-leg base, sculpted upholstered chairs, and soft ground shadows.
 * Always renders EXACTLY layout.seatCount chair elements with zero overlap.
 */
export const Table3DRenderer: React.FC<Table3DRendererProps> = ({
  shape,
  seats,
  status,
  tableNumberLabel,
  centerSubtext,
  stageSize = 136,
  rotationDeg = 0,
  isPreview = false,
  tableId,
}) => {
  const normalizedShape = normalizeTableShape(shape);
  const layout = useMemo(
    () => computeTableSeatLayout(normalizedShape, seats, stageSize),
    [normalizedShape, seats, stageSize],
  );

  const isRound = layout.shape === 'round';
  const safeRot = Number.isFinite(rotationDeg) ? rotationDeg : 0;
  const counterRot = -safeRot;
  const pedestalSize = Math.round(layout.tableWidth * 0.44);
  const legInset = Math.max(8, Math.round(layout.tableWidth * 0.14));

  return (
    <div
      className={`t3d-stage t3d-status--${status}`}
      style={{
        width: `${layout.stageWidth}px`,
        height: `${layout.stageHeight}px`,
      }}
      data-testid={tableId ? `table-3d-renderer-${tableId}` : 'table-3d-renderer'}
      data-shape={layout.shape}
      data-seats={layout.seatCount}
      data-chair-count={layout.chairs.length}
      data-status={status}
    >
      <div
        className={`t3d-scene ${isPreview ? 't3d-scene--preview' : ''}`}
        style={
          safeRot !== 0
            ? {
                transform: `${isPreview ? 'rotateX(32deg)' : 'rotateX(28deg)'} rotateZ(${safeRot}deg)`,
              }
            : undefined
        }
      >
        {/* Ground ambient shadow */}
        <div
          aria-hidden="true"
          className={`t3d-floor-shadow ${isRound ? 't3d-floor-shadow--round' : 't3d-floor-shadow--square'}`}
          style={{
            width: `${Math.round(layout.tableWidth * 1.12)}px`,
            height: `${Math.round(layout.tableHeight * 1.12)}px`,
          }}
        />

        {/* Table base / legs beneath tabletop */}
        {isRound ? (
          <div
            aria-hidden="true"
            className="t3d-pedestal-base"
            style={{
              width: `${pedestalSize}px`,
              height: `${pedestalSize}px`,
            }}
          />
        ) : (
          <div
            aria-hidden="true"
            style={{
              position: 'absolute',
              left: '50%',
              top: '50%',
              width: `${layout.tableWidth}px`,
              height: `${layout.tableHeight}px`,
              transform: 'translate(-50%, -44%)',
              pointerEvents: 'none',
            }}
          >
            <span className="t3d-square-leg" style={{left: `${legInset}px`, top: `${legInset}px`}} />
            <span className="t3d-square-leg" style={{right: `${legInset}px`, top: `${legInset}px`}} />
            <span className="t3d-square-leg" style={{left: `${legInset}px`, bottom: `${legInset - 4}px`}} />
            <span className="t3d-square-leg" style={{right: `${legInset}px`, bottom: `${legInset - 4}px`}} />
          </div>
        )}

        {/* Exact N 3D Chairs positioned around the table */}
        {layout.chairs.map((chair) => (
          <div
            key={chair.index}
            aria-hidden="true"
            className="t3d-chair"
            data-testid="table-3d-chair"
            data-chair-index={chair.index}
            data-chair-side={chair.side}
            style={{
              width: `${chair.width}px`,
              height: `${chair.depth}px`,
              transform: `translate(-50%, -50%) translate3d(${chair.x}px, ${chair.y}px, 0px) rotateZ(${chair.angleDeg}deg)`,
            }}
          >
            <div className="t3d-chair-seat">
              <div className="t3d-chair-back" />
            </div>
          </div>
        ))}

        {/* Tabletop 3D extruded thickness skirt */}
        <div
          aria-hidden="true"
          className={`t3d-tabletop-skirt ${isRound ? 't3d-tabletop--round' : 't3d-tabletop--square'}`}
          style={{
            width: `${layout.tableWidth}px`,
            height: `${layout.tableHeight}px`,
          }}
        />

        {/* Tabletop top surface with readable plaque */}
        <div
          className={`t3d-tabletop-surface ${isRound ? 't3d-tabletop--round' : 't3d-tabletop--square'}`}
          style={{
            width: `${layout.tableWidth}px`,
            height: `${layout.tableHeight}px`,
          }}
        >
          <div
            className="t3d-table-plaque"
            style={counterRot !== 0 ? {transform: `rotateZ(${counterRot}deg)`} : undefined}
          >
            <div className="text-[11px] font-bold tracking-tight truncate tabular-nums">
              {tableNumberLabel}
            </div>
            {centerSubtext && (
              <div className="text-[9px] font-medium text-amber-200/95 truncate tabular-nums">
                {centerSubtext}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
