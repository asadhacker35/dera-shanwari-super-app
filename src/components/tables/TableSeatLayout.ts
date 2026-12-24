import type {DiningTable, Floor} from '../../types';

export const MIN_TABLE_SEATS = 1;
export const MAX_TABLE_SEATS = 40;

export type TableShape = 'round' | 'square';
export type ChairSide = 'radial' | 'top' | 'right' | 'bottom' | 'left';

export interface SeatPlacement {
  /** Zero-based index (0..seatCount-1) */
  index: number;
  /** Center X in pixels relative to the center of the table stage */
  x: number;
  /** Center Y in pixels relative to the center of the table stage */
  y: number;
  /** Rotation in degrees so the chair backrest faces outward and seat faces the table */
  angleDeg: number;
  /** Chair width in px (parallel to table edge) */
  width: number;
  /** Chair depth in px (radial from table edge) */
  depth: number;
  /** Logical side for square tables or 'radial' for round tables */
  side: ChairSide;
}

export interface TableGeometryLayout {
  shape: TableShape;
  seatCount: number;
  /** Total bounding stage width/height in px (square stage for clean CSS 3D centering) */
  stageWidth: number;
  stageHeight: number;
  /** Tabletop surface dimensions in px */
  tableWidth: number;
  tableHeight: number;
  /** For square tables, distribution of chairs on [top, right, bottom, left] */
  sideCounts: [number, number, number, number];
  /** Exact array of seat placements — length ALWAYS equals clamped seatCount */
  chairs: SeatPlacement[];
}

export interface FloorPosition {
  posX: number;
  posY: number;
  rotationDeg: number;
  isDefaultLayout: boolean;
}

/**
 * Clamps any input seat count to the authoritative allowed integer range [1, 40].
 */
export function clampSeatCount(rawSeats: number | string | null | undefined): number {
  const parsed = Number(rawSeats);
  if (!Number.isFinite(parsed)) return 4;
  return Math.max(MIN_TABLE_SEATS, Math.min(MAX_TABLE_SEATS, Math.round(parsed)));
}

/**
 * Normalizes table shape strictly to 'round' | 'square'.
 */
export function normalizeTableShape(rawShape: unknown): TableShape {
  return rawShape === 'round' ? 'round' : 'square';
}

/**
 * Computes balanced 4-side chair distribution [top, right, bottom, left] for square tables.
 * Guarantees sum === seatCount and visually balanced placement for all counts 1..40:
 *  - 1 => [1, 0, 0, 0]
 *  - 2 => [1, 0, 1, 0] (opposite)
 *  - 3 => [1, 1, 1, 0] (3 distinct sides)
 *  - 4 => [1, 1, 1, 1] (1 per side)
 *  - 5 => [2, 1, 1, 1]
 *  - 6 => [2, 1, 2, 1] (2 on opposite sides, 1 on remaining)
 *  - 7 => [2, 2, 2, 1]
 *  - 8 => [2, 2, 2, 2] (2 per side)
 *  - 10 => [3, 2, 3, 2]
 */
export function distributeSquareSeats(rawSeats: number): [number, number, number, number] {
  const n = clampSeatCount(rawSeats);
  if (n === 1) return [1, 0, 0, 0];
  if (n === 2) return [1, 0, 1, 0];
  if (n === 3) return [1, 1, 1, 0];

  const base = Math.floor(n / 4);
  const rem = n % 4;
  // Distribute remainders symmetrically across opposite sides first: top, bottom, right, left
  const counts: [number, number, number, number] = [base, base, base, base];
  const order: Array<0 | 1 | 2 | 3> = [0, 2, 1, 3];
  for (let i = 0; i < rem; i++) {
    counts[order[i]] += 1;
  }
  return counts;
}

/**
 * Computes exact non-overlapping 3D chair positions around a circular tabletop.
 * Dynamically scales table radius and chair sizing so adjacent chairs never overlap
 * each other or the tabletop across 1..40 seats.
 */
export function computeRoundSeatLayout(rawSeats: number, baseSize = 156): TableGeometryLayout {
  const seatCount = clampSeatCount(rawSeats);
  const safeBase = Math.max(96, Math.min(340, baseSize));

  // Scale chair dimensions down gracefully for high-capacity banquet tables (12..40 seats)
  let chairWidth = safeBase * 0.165;
  let chairDepth = safeBase * 0.115;
  if (seatCount >= 8 && seatCount <= 12) {
    chairWidth = safeBase * 0.145;
    chairDepth = safeBase * 0.105;
  } else if (seatCount > 12 && seatCount <= 20) {
    chairWidth = safeBase * 0.11;
    chairDepth = safeBase * 0.088;
  } else if (seatCount > 20) {
    chairWidth = safeBase * 0.072;
    chairDepth = safeBase * 0.068;
  }

  // Ensure angular spacing prevents adjacent chairs from colliding:
  // chord = 2 * R * sin(PI / N) >= chairWidth + minChairGap
  const minChairGap = seatCount > 20 ? 1.8 : seatCount > 12 ? 3 : 5;
  const edgeClearance = seatCount > 20 ? 4 : 7;
  const maxTableRadius = safeBase * 0.34;
  const baseTableRadius =
    seatCount <= 4
      ? safeBase * 0.255
      : seatCount <= 8
        ? safeBase * 0.285
        : seatCount <= 14
          ? safeBase * 0.31
          : maxTableRadius;

  let tableRadius = baseTableRadius;
  let orbitRadius = tableRadius + edgeClearance + chairDepth * 0.5;

  if (seatCount >= 2) {
    const sinHalf = Math.sin(Math.PI / seatCount);
    const requiredOrbit = (chairWidth + minChairGap) / (2 * sinHalf);
    if (requiredOrbit > orbitRadius) {
      // Expand orbit up to stage boundary, and if still dense (e.g. 24-40 seats), shrink chairWidth cleanly
      const maxAllowedOrbit = safeBase * 0.48 - chairDepth * 0.5;
      if (requiredOrbit <= maxAllowedOrbit) {
        orbitRadius = requiredOrbit;
        tableRadius = Math.max(baseTableRadius, orbitRadius - edgeClearance - chairDepth * 0.5);
      } else {
        orbitRadius = maxAllowedOrbit;
        tableRadius = Math.min(maxTableRadius, orbitRadius - edgeClearance - chairDepth * 0.5);
        const maxChord = 2 * orbitRadius * sinHalf;
        chairWidth = Math.max(4.5, maxChord - minChairGap);
        chairDepth = Math.min(chairDepth, Math.max(4.5, chairWidth * 0.85));
      }
    }
  }

  const chairs: SeatPlacement[] = [];
  const startAngleRad = -Math.PI / 2; // First chair cleanly at 12 o'clock
  for (let i = 0; i < seatCount; i++) {
    const theta = startAngleRad + (i * 2 * Math.PI) / seatCount;
    const x = Math.cos(theta) * orbitRadius;
    const y = Math.sin(theta) * orbitRadius;
    // Outward normal angle + 90deg aligns the chair backrest outward from the table center
    const angleDeg = (theta * 180) / Math.PI + 90;
    chairs.push({
      index: i,
      x: Number(x.toFixed(2)),
      y: Number(y.toFixed(2)),
      angleDeg: Number((((angleDeg % 360) + 360) % 360).toFixed(2)),
      width: Number(chairWidth.toFixed(2)),
      depth: Number(chairDepth.toFixed(2)),
      side: 'radial',
    });
  }

  const tableDiameter = Number((tableRadius * 2).toFixed(2));
  const requiredStage = Math.ceil((orbitRadius + chairDepth * 0.65) * 2 + 10);
  const stageSize = Math.max(safeBase, requiredStage);

  return {
    shape: 'round',
    seatCount,
    stageWidth: stageSize,
    stageHeight: stageSize,
    tableWidth: tableDiameter,
    tableHeight: tableDiameter,
    sideCounts: [0, 0, 0, 0],
    chairs,
  };
}

/**
 * Computes exact non-overlapping 3D chair positions on the 4 sides of a square tabletop.
 * Automatically scales tabletop & chair sizes so 1..40 seats fit with balanced spacing
 * and zero overlap between adjacent or corner chairs.
 */
export function computeSquareSeatLayout(rawSeats: number, baseSize = 156): TableGeometryLayout {
  const seatCount = clampSeatCount(rawSeats);
  const safeBase = Math.max(96, Math.min(340, baseSize));
  const sideCounts = distributeSquareSeats(seatCount);
  const [topCount, rightCount, bottomCount, leftCount] = sideCounts;
  const maxPerSide = Math.max(1, topCount, rightCount, bottomCount, leftCount);

  // Tabletop dimensions: stays visually square (slightly expanded for high chair density)
  const sideFactor =
    maxPerSide <= 1 ? 0.50 : maxPerSide === 2 ? 0.56 : maxPerSide <= 4 ? 0.62 : 0.68;
  const tableWidth = safeBase * sideFactor;
  const tableHeight = safeBase * sideFactor;

  const cornerInset = maxPerSide === 1 ? 0 : Math.min(10, tableWidth * 0.08);
  const usableSpan = Math.max(24, tableWidth - cornerInset * 2);
  const minGap = maxPerSide <= 2 ? 6 : maxPerSide <= 5 ? 3.5 : 2;

  const maxChairWBySpan = (usableSpan - minGap * Math.max(0, maxPerSide - 1)) / maxPerSide;
  const defaultChairW = maxPerSide <= 2 ? safeBase * 0.165 : safeBase * 0.14;
  const chairWidth = Math.max(4.5, Math.min(defaultChairW, maxChairWBySpan));
  const chairDepth = Math.max(4.5, Math.min(safeBase * 0.115, chairWidth * 0.82));
  const edgeGap = maxPerSide <= 3 ? 7 : 5;

  const offsetX = tableWidth / 2 + edgeGap + chairDepth / 2;
  const offsetY = tableHeight / 2 + edgeGap + chairDepth / 2;

  const chairs: SeatPlacement[] = [];
  let runningIndex = 0;

  const placeSide = (count: number, side: Exclude<ChairSide, 'radial'>) => {
    if (count <= 0) return;
    // Distribute evenly within [-usableSpan/2, +usableSpan/2]
    const spanForCenters = Math.max(0, usableSpan - chairWidth);
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0 : -0.5 + i / (count - 1);
      const along = t * spanForCenters;

      let x = 0;
      let y = 0;
      let angleDeg = 0;
      if (side === 'top') {
        x = along;
        y = -offsetY;
        angleDeg = 0; // backrest on top, seat facing downward toward table
      } else if (side === 'right') {
        x = offsetX;
        y = along;
        angleDeg = 90; // backrest on right, seat facing left toward table
      } else if (side === 'bottom') {
        x = -along;
        y = offsetY;
        angleDeg = 180; // backrest on bottom, seat facing upward toward table
      } else {
        x = -offsetX;
        y = -along;
        angleDeg = 270; // backrest on left, seat facing right toward table
      }

      chairs.push({
        index: runningIndex++,
        x: Number(x.toFixed(2)),
        y: Number(y.toFixed(2)),
        angleDeg,
        width: Number(chairWidth.toFixed(2)),
        depth: Number(chairDepth.toFixed(2)),
        side,
      });
    }
  };

  placeSide(topCount, 'top');
  placeSide(rightCount, 'right');
  placeSide(bottomCount, 'bottom');
  placeSide(leftCount, 'left');

  const requiredStage = Math.ceil((Math.max(offsetX, offsetY) + chairDepth * 0.65) * 2 + 10);
  const stageSize = Math.max(safeBase, requiredStage);

  return {
    shape: 'square',
    seatCount,
    stageWidth: stageSize,
    stageHeight: stageSize,
    tableWidth: Number(tableWidth.toFixed(2)),
    tableHeight: Number(tableHeight.toFixed(2)),
    sideCounts,
    chairs,
  };
}

/**
 * Authoritative dispatcher for both Round and Square 3D table layouts.
 */
export function computeTableSeatLayout(
  shape: TableShape | string | undefined,
  seats: number | string | undefined,
  baseSize = 156,
): TableGeometryLayout {
  const normalizedShape = normalizeTableShape(shape);
  const clampedSeats = clampSeatCount(seats);
  return normalizedShape === 'round'
    ? computeRoundSeatLayout(clampedSeats, baseSize)
    : computeSquareSeatLayout(clampedSeats, baseSize);
}

/**
 * Checks whether any two chairs in a computed layout overlap each other
 * or overlap the tabletop bounding shape. Used both for sanity checks and unit tests.
 */
export function hasLayoutCollision(layout: TableGeometryLayout): boolean {
  const {chairs, shape, tableWidth, tableHeight} = layout;

  // 1. Check chair vs tabletop clearance
  for (const c of chairs) {
    if (shape === 'round') {
      const dist = Math.hypot(c.x, c.y);
      const minDist = tableWidth / 2 + c.depth / 2 - 0.5;
      if (dist < minDist) return true;
    } else {
      const halfW = tableWidth / 2;
      const halfH = tableHeight / 2;
      const dx = Math.max(0, Math.abs(c.x) - halfW);
      const dy = Math.max(0, Math.abs(c.y) - halfH);
      const distFromTableEdge = Math.hypot(dx, dy);
      if (distFromTableEdge < c.depth / 2 - 0.5) return true;
    }
  }

  // 2. Check chair vs chair clearance (minimum separation between centers)
  for (let i = 0; i < chairs.length; i++) {
    for (let j = i + 1; j < chairs.length; j++) {
      const a = chairs[i];
      const b = chairs[j];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const minAllowed = Math.min(a.width, b.width) * 0.9;
      if (dist < minAllowed) return true;
    }
  }

  return false;
}

/**
 * Resolves a table's floor-plan coordinates (0..100%) safely.
 * Backward compatible: legacy Firebase table documents without posX/posY/rotationDeg
 * receive clean, spaced deterministic coordinates automatically.
 */
export function resolveFloorTablePosition(
  table: Pick<DiningTable, 'posX' | 'posY' | 'rotationDeg'>,
  indexOnFloor: number,
  totalOnFloor: number,
): FloorPosition {
  const hasPosX = typeof table.posX === 'number' && Number.isFinite(table.posX);
  const hasPosY = typeof table.posY === 'number' && Number.isFinite(table.posY);
  const rotationDeg =
    typeof table.rotationDeg === 'number' && Number.isFinite(table.rotationDeg)
      ? ((Math.round(table.rotationDeg) % 360) + 360) % 360
      : 0;

  if (hasPosX && hasPosY) {
    return {
      posX: Math.max(8, Math.min(92, Number(table.posX))),
      posY: Math.max(10, Math.min(90, Number(table.posY))),
      rotationDeg,
      isDefaultLayout: false,
    };
  }

  const safeTotal = Math.max(1, totalOnFloor);
  const cols = safeTotal <= 2 ? safeTotal : safeTotal <= 6 ? 3 : 4;
  const rows = Math.max(1, Math.ceil(safeTotal / cols));
  const col = indexOnFloor % cols;
  const row = Math.floor(indexOnFloor / cols);

  const xPad = cols === 1 ? 50 : cols === 2 ? 26 : 16;
  const xSpan = cols === 1 ? 0 : 100 - xPad * 2;
  const posX = cols === 1 ? 50 : xPad + (col / (cols - 1)) * xSpan;

  const yPad = rows === 1 ? 50 : rows === 2 ? 26 : 18;
  const ySpan = rows === 1 ? 0 : 100 - yPad * 2;
  const posY = rows === 1 ? 50 : yPad + (row / (rows - 1)) * ySpan;

  return {
    posX: Number(posX.toFixed(1)),
    posY: Number(posY.toFixed(1)),
    rotationDeg,
    isDefaultLayout: true,
  };
}

/**
 * Sanitizes a table identifier slug without modifying existing production table IDs.
 */
export function buildSafeNewTableId(
  floorId: string,
  tableNumber: string,
  existingTables: readonly Pick<DiningTable, 'id' | 'number' | 'floorId'>[],
): {id: string; isDuplicateNumber: boolean} {
  const cleanNum = tableNumber.trim();
  const normNum = cleanNum.toLowerCase();
  const isDuplicateNumber = existingTables.some(
    (t) =>
      String(t.number || '').trim().toLowerCase() === normNum &&
      String(t.floorId || 'hall') === String(floorId || 'hall'),
  );

  const floorSlug = String(floorId || 'hall')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'hall';
  const numSlug = cleanNum
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || Date.now().toString(36);

  const existingIds = new Set(existingTables.map((t) => t.id));
  const numericOnly = /^\d+$/.test(cleanNum);
  const primaryCandidate = numericOnly && !existingIds.has(`table_${numSlug}`)
    ? `table_${numSlug}`
    : `table_${floorSlug}_${numSlug}`;

  if (!existingIds.has(primaryCandidate)) {
    return {id: primaryCandidate, isDuplicateNumber};
  }

  let suffix = 2;
  while (existingIds.has(`${primaryCandidate}_${suffix}`)) {
    suffix += 1;
  }
  return {id: `${primaryCandidate}_${suffix}`, isDuplicateNumber};
}

/**
 * Builds a Firebase-compatible DiningTable payload for creating a new table,
 * preserving full compatibility with existing Firestore rules and listeners.
 */
export function buildNewTableRecord(params: {
  number: string;
  label?: string;
  floorId: string;
  floors: readonly Floor[];
  shape: TableShape;
  seats: number;
  rotationDeg?: number;
  existingTables: readonly DiningTable[];
  actorEmail?: string;
}): {record: DiningTable; isDuplicateNumber: boolean} {
  const cleanNumber = params.number.trim();
  const cleanLabel = String(params.label || '').trim();
  const floorObj = params.floors.find((f) => f.id === params.floorId);
  const floorName = floorObj?.name || (params.floorId === 'second_floor' ? '2nd Floor' : 'Hall');
  const {id, isDuplicateNumber} = buildSafeNewTableId(
    params.floorId,
    cleanNumber,
    params.existingTables,
  );
  const seats = clampSeatCount(params.seats);
  const shape = normalizeTableShape(params.shape);
  const floorTablesCount = params.existingTables.filter((t) => t.floorId === params.floorId).length;
  const defaultPos = resolveFloorTablePosition({}, floorTablesCount, floorTablesCount + 1);
  const nowIso = new Date().toISOString();

  const record: DiningTable = {
    id,
    floorId: params.floorId || 'hall',
    floorName,
    number: cleanNumber,
    ...(cleanLabel ? {label: cleanLabel} : {}),
    shape,
    seats,
    status: 'free',
    posX: defaultPos.posX,
    posY: defaultPos.posY,
    rotationDeg: ((Math.round(Number(params.rotationDeg) || 0) % 360) + 360) % 360,
    ...(params.actorEmail ? {updatedBy: params.actorEmail} : {}),
    updatedAt: nowIso,
  };

  return {record, isDuplicateNumber};
}

/**
 * Builds an update patch when editing an existing table's metadata,
 * preserving its existing ID, status, activeOrderId, and operational fields.
 */
export function buildTableMetadataPatch(params: {
  existing: DiningTable;
  number?: string;
  label?: string;
  floorId?: string;
  floors?: readonly Floor[];
  shape: TableShape;
  seats: number;
  rotationDeg?: number;
  actorEmail?: string;
}): Partial<DiningTable> {
  const nextNumber = String(params.number ?? params.existing.number).trim() || params.existing.number;
  const nextLabel = String(params.label ?? '').trim();
  const nextFloorId = params.floorId || params.existing.floorId || 'hall';
  const floorObj = params.floors?.find((f) => f.id === nextFloorId);
  const nextFloorName =
    floorObj?.name ||
    (nextFloorId === params.existing.floorId
      ? params.existing.floorName || 'Hall'
      : nextFloorId === 'second_floor'
        ? '2nd Floor'
        : 'Hall');

  const patch: Partial<DiningTable> = {
    number: nextNumber,
    label: nextLabel || `Table ${nextNumber}`,
    floorId: nextFloorId,
    floorName: nextFloorName,
    shape: normalizeTableShape(params.shape),
    seats: clampSeatCount(params.seats),
    rotationDeg: ((Math.round(Number(params.rotationDeg ?? params.existing.rotationDeg ?? 0)) % 360) + 360) % 360,
    updatedAt: new Date().toISOString(),
  };

  if (params.actorEmail) {
    patch.updatedBy = params.actorEmail;
  }

  return patch;
}
