import type {DiningTable, DiningTableReservation} from '../types';

/**
 * Fix Team E 29 Dec: reservation ka guestName/phone table doc mein kabhi
 * nahi jayega. Table doc QR customer ko public get se milta hai aur
 * Firestore rules field chhupa nahi sakte, poora doc milta hai. Asal
 * reservation sirf tables/{tableId}/private/reservation mein rehti hai,
 * jo rules mein Admin/Counter/Waiter ke liye band hai. Staff screen par
 * private doc table ke saath merge hokar reservedFor ban kar dikhta hai,
 * QR customer ko naam/phone kabhi nahi milta.
 */
export const TABLE_PRIVATE_RESERVATION_DOC_ID = 'reservation';

export function tablePrivateReservationPath(tableId: string): string {
  return `tables/${tableId}/private`;
}

function cleanText(value: unknown, max = 120): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim().slice(0, max);
  return trimmed ? trimmed : undefined;
}

export function normalizeTableReservation(value: unknown): DiningTableReservation | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const guestName = cleanText(raw.guestName);
  if (!guestName) return null;
  const partySizeRaw = Number(raw.partySize);
  const reservation: DiningTableReservation = {guestName};
  const phone = cleanText(raw.phone, 40);
  const time = cleanText(raw.time, 40);
  const note = cleanText(raw.note, 300);
  if (phone) reservation.phone = phone;
  if (time) reservation.time = time;
  if (Number.isFinite(partySizeRaw) && partySizeRaw >= 1) {
    reservation.partySize = Math.min(40, Math.round(partySizeRaw));
  }
  if (note) reservation.note = note;
  return reservation;
}

export interface SplitTableReservationWrite {
  /** Table doc mein jaane wala hissa, reservedFor ke baghair. */
  tableData: Record<string, unknown>;
  /** Caller ne reservedFor diya tha (object, undefined ya null). */
  hasReservationField: boolean;
  /** Private doc mein jaane wali reservation, null matlab private doc delete. */
  reservation: DiningTableReservation | null;
}

export function splitTableReservationWrite(
  data: Record<string, unknown>,
): SplitTableReservationWrite {
  const hasReservationField = Object.prototype.hasOwnProperty.call(data, 'reservedFor');
  const tableData: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (key === 'reservedFor') continue;
    tableData[key] = value;
  }
  return {
    tableData,
    hasReservationField,
    reservation: hasReservationField ? normalizeTableReservation(data.reservedFor) : null,
  };
}

export function privateReservationDocData(
  reservation: DiningTableReservation,
  updatedAt: string,
): Record<string, unknown> {
  return {reservedFor: {...reservation}, updatedAt};
}

export function reservationFromPrivateDoc(
  data: Record<string, unknown> | null | undefined,
): DiningTableReservation | null {
  if (!data) return null;
  // Asal shape {reservedFor: {...}} hai, flat purana shape bhi parh lo.
  return normalizeTableReservation(data.reservedFor) || normalizeTableReservation(data);
}

export function stripTableReservation<T extends DiningTable>(table: T): T {
  if (!table || !('reservedFor' in table)) return table;
  const {reservedFor: _dropped, ...rest} = table;
  return rest as T;
}

/**
 * Staff listener merge: private reservation sirf reserved table par
 * reservedFor ban kar lagegi. Private doc na mile to purani table doc
 * wali legacy reservation staff ko tab tak dikhegi jab tak Admin/Counter
 * listener usay private doc mein migrate na kar de. Reserved na ho to
 * naam/phone screen par bhi nahi aayega.
 */
export function mergeTablesWithPrivateReservations(
  tables: DiningTable[],
  privateReservations: Record<string, DiningTableReservation | null>,
): DiningTable[] {
  return tables.map((table) => {
    if (table.status !== 'reserved') return stripTableReservation(table);
    const fromPrivate = privateReservations[table.id];
    if (fromPrivate) return {...table, reservedFor: fromPrivate};
    const legacy = normalizeTableReservation(table.reservedFor);
    if (legacy) return {...table, reservedFor: legacy};
    return stripTableReservation(table);
  });
}

/**
 * QR customer ke liye table: sirf zaroori field, reservedFor, serverName
 * aur updatedBy kabhi nahi. Reserved table par bhi verified table aur
 * activeOrderId milega kyunke table doc mein naam/phone hai hi nahi.
 */
export function publicQrTableFromDoc(
  id: string,
  raw: Record<string, unknown>,
  fallbackNumber = '',
): DiningTable {
  const number = String(raw.number ?? fallbackNumber);
  const status = ['free', 'occupied', 'reserved', 'cleaning'].includes(String(raw.status))
    ? (raw.status as DiningTable['status'])
    : 'free';
  return {
    id,
    floorId: String(raw.floorId || 'main'),
    floorName: typeof raw.floorName === 'string' && raw.floorName ? raw.floorName : undefined,
    number,
    label: String(raw.label || `Table ${number}`),
    shape: raw.shape === 'round' ? 'round' : 'square',
    seats: Math.max(1, Number(raw.seats ?? 4) || 4),
    status,
    guestCount: typeof raw.guestCount === 'number' ? raw.guestCount : undefined,
    activeOrderId:
      typeof raw.activeOrderId === 'string' && raw.activeOrderId ? raw.activeOrderId : undefined,
  };
}

export function qrTableHasActiveBill(table: DiningTable | null | undefined): boolean {
  return Boolean(
    table?.activeOrderId && (table.status === 'occupied' || table.status === 'reserved'),
  );
}
