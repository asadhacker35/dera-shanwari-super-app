export interface ParsedTableQrResult {
  tableId: string | null;
  tableNumber: string | null;
  raw: string;
}

function sanitizeTableId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const safe = trimmed.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safe || safe.length > 128) return null;
  return safe;
}

function cleanTableNumber(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    decoded = raw;
  }
  const stripped = decoded
    .trim()
    .replace(/^(?:table|tbl|t)[\s#:_-]*/i, '')
    .trim();
  if (!stripped || stripped.length > 32) return null;
  if (!/^[a-zA-Z0-9][a-zA-Z0-9\s_-]*$/.test(stripped)) return null;
  return stripped.replace(/\s+/g, ' ');
}

function cleanValidId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    decoded = raw;
  }
  const trimmed = decoded.trim();
  return /^[a-zA-Z0-9_-]{1,128}$/.test(trimmed) ? trimmed : null;
}

function extractFromSearchParams(params: URLSearchParams): {tableId: string | null; tableNumber: string | null} | null {
  const paramTableId = cleanValidId(params.get('tableId') || params.get('tid'));
  const paramTableNum = cleanTableNumber(
    params.get('table') ||
      params.get('t') ||
      params.get('tbl') ||
      params.get('tableNumber'),
  );
  if (!paramTableId && !paramTableNum) return null;
  const resolvedNum = paramTableNum || cleanTableNumber(paramTableId);
  const resolvedId = paramTableId || (resolvedNum ? sanitizeTableId(`table_${resolvedNum}`) : null);
  return {tableId: resolvedId, tableNumber: resolvedNum};
}

/**
 * Parses a QR code payload (URL, hash fragment, JSON, or plain label like "Table 5" / "T-5" / "5")
 * into a normalized table ID and table number for Dine-In pinning.
 * Returns null if the QR payload does not represent a valid dining table.
 */
export function parseTableQrPayload(rawInput: string | null | undefined): ParsedTableQrResult | null {
  if (typeof rawInput !== 'string') return null;
  const raw = rawInput.trim();
  if (!raw || raw.length > 1024) return null;

  // 1. JSON payload: {"table":"5","tableId":"table_5"}
  if (raw.startsWith('{') && raw.endsWith('}')) {
    try {
      const obj = JSON.parse(raw) as Record<string, unknown>;
      const idRaw = typeof obj.tableId === 'string' ? obj.tableId : typeof obj.tid === 'string' ? obj.tid : null;
      const numRaw =
        obj.tableNumber ?? obj.table ?? obj.tbl ?? obj.number ?? null;
      const numStr = numRaw !== null && numRaw !== undefined ? String(numRaw) : null;
      const tableId = cleanValidId(idRaw);
      const tableNumber = cleanTableNumber(numStr) || cleanTableNumber(tableId);
      if (tableId || tableNumber) {
        return {
          tableId: tableId || (tableNumber ? sanitizeTableId(`table_${tableNumber}`) : null),
          tableNumber,
          raw,
        };
      }
      return null;
    } catch {
      return null;
    }
  }

  // 2. Reject obvious non-table schemes (Wi-Fi, mailto, tel, sms)
  if (/^(?:WIFI:|mailto:|tel:|sms:|BEGIN:VCARD)/i.test(raw)) {
    return null;
  }

  // 3. Full URL or relative path/query URL
  if (/^https?:\/\//i.test(raw) || raw.startsWith('/?') || raw.startsWith('?') || /^\/(?:table|t)\//i.test(raw)) {
    try {
      const url = new URL(
        /^https?:\/\//i.test(raw) ? raw : `https://dera.local${raw.startsWith('/') ? '' : '/'}${raw}`,
      );
      const fromQuery = extractFromSearchParams(url.searchParams);
      if (fromQuery) {
        return {...fromQuery, raw};
      }

      if (url.hash) {
        const hashQueryIdx = url.hash.indexOf('?');
        const hashQueryStr =
          hashQueryIdx >= 0 ? url.hash.slice(hashQueryIdx + 1) : url.hash.replace(/^#/, '');
        if (hashQueryStr.includes('=')) {
          const fromHash = extractFromSearchParams(new URLSearchParams(hashQueryStr));
          if (fromHash) return {...fromHash, raw};
        }
        const hashMatch = url.hash.match(/^#(?:table|tbl)[-_:\s]?([a-zA-Z0-9_-]+)/i);
        if (hashMatch?.[1]) {
          const n = cleanTableNumber(hashMatch[1]);
          if (n) {
            return {tableId: sanitizeTableId(`table_${n}`), tableNumber: n, raw};
          }
        }
      }

      const pathMatch = url.pathname.match(/\/(?:table|t)\/([a-zA-Z0-9_-]+)\/?$/i);
      if (pathMatch?.[1]) {
        const n = cleanTableNumber(pathMatch[1]);
        if (n) {
          return {tableId: sanitizeTableId(`table_${n}`), tableNumber: n, raw};
        }
      }

      // Valid URL with no table marker — reject so random website QRs aren't misread as table numbers
      return null;
    } catch {
      return null;
    }
  }

  // 4. Hash-only string (#table-4 or #table=4)
  if (raw.startsWith('#')) {
    const queryPart = raw.includes('?') ? raw.slice(raw.indexOf('?') + 1) : raw.slice(1);
    if (queryPart.includes('=')) {
      const fromHash = extractFromSearchParams(new URLSearchParams(queryPart));
      if (fromHash) return {...fromHash, raw};
    }
    const m = raw.match(/^#(?:table|tbl|t)[-_:\s]?([a-zA-Z0-9_-]+)/i);
    if (m?.[1]) {
      const n = cleanTableNumber(m[1]);
      if (n) return {tableId: sanitizeTableId(`table_${n}`), tableNumber: n, raw};
    }
    return null;
  }

  // 5. Explicit table text label: "Table 5", "TABLE-12", "Tbl 3", "T5", "T-7", "Table VIP-1"
  const labeledMatch = raw.match(/^(?:table|tbl|t)[\s#:_-]*([a-zA-Z0-9][a-zA-Z0-9_-]{0,20})$/i);
  if (labeledMatch?.[1]) {
    const n = cleanTableNumber(labeledMatch[1]);
    if (n) return {tableId: sanitizeTableId(`table_${n}`), tableNumber: n, raw};
  }

  // 6. Bare table number (e.g. "5", "12", "A1", "VIP-2")
  if (/^\d{1,3}$/.test(raw) || /^[a-zA-Z]{1,4}-?\d{1,3}$/.test(raw)) {
    const n = cleanTableNumber(raw);
    if (n) return {tableId: sanitizeTableId(`table_${n}`), tableNumber: n, raw};
  }

  return null;
}

/**
 * Matches a parsed QR table payload against a list of dining tables by ID first,
 * then by case-insensitive normalized table number.
 */
export function matchTableFromQr<T extends {id: string; number: string}>(
  parsed: Pick<ParsedTableQrResult, 'tableId' | 'tableNumber'>,
  tables: readonly T[],
): T | null {
  if (!tables.length) return null;
  if (parsed.tableId) {
    const byId = tables.find(
      (t) => t.id.toLowerCase() === parsed.tableId!.toLowerCase(),
    );
    if (byId) return byId;
  }
  if (parsed.tableNumber) {
    const target = parsed.tableNumber.trim().toLowerCase();
    const byNum = tables.find(
      (t) => String(t.number || '').trim().toLowerCase() === target,
    );
    if (byNum) return byNum;
    const strippedTarget = target.replace(/^table[\s_-]*/i, '');
    const byStripped = tables.find(
      (t) => String(t.number || '').trim().toLowerCase().replace(/^table[\s_-]*/i, '') === strippedTarget,
    );
    if (byStripped) return byStripped;
  }
  return null;
}
