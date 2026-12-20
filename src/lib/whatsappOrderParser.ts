import {normalizePkPhone} from './format';
import {buildGoogleMapsUrl, isValidLatLng} from './locationSharing';
import {
  getSelectableDishOptions,
  type MenuItem,
  type OrderLineItem,
  type OrderRecord,
  type OrderType,
} from '../types';

export interface WhatsAppParsedAddOn {
  name: string;
  priceDeltaPkr: number;
}

export interface WhatsAppParsedItemLine {
  rowId: string;
  rawLine: string;
  rawDishName: string;
  quantity: number;
  status: 'matched' | 'not_found';
  matchedMenuItemId?: string;
  matchedMenuItemName?: string;
  selectedVariation?: string;
  addOns: WhatsAppParsedAddOn[];
  specialInstruction?: string;
  menuUnitPricePkr: number;
  messageUnitPricePkr?: number;
  messageLineTotalPkr?: number;
  lineTotalPkr: number;
  matchScore: number;
}

export interface ParsedWhatsAppOrder {
  orderNumber?: string;
  orderType: OrderType;
  tableLabel?: string;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  deliveryInstructions?: string;
  locationMapUrl?: string;
  deliveryLat?: number;
  deliveryLng?: number;
  /** Only matched items using actual live/cached menu IDs & prices (never invented items). */
  items: OrderLineItem[];
  /** Complete structured line items including both matched and 'not_found' rows for operator resolution. */
  parsedLines: WhatsAppParsedItemLine[];
  unmatchedLines: string[];
  subtotalPkr: number;
  discountPkr: number;
  deliveryFeePkr: number;
  taxPkr: number;
  totalPkr: number;
  messageReportedTotalPkr?: number;
  paymentMethod: string;
  transactionId?: string;
  notes?: string;
  missingFields: Array<'customerName' | 'customerPhone' | 'deliveryAddress' | 'items'>;
  warnings: string[];
  confidence: 'high' | 'medium' | 'low';
  fingerprint: string;
  idempotencyKey: string;
}

export interface ImportedWhatsAppRecord {
  fingerprint: string;
  idempotencyKey: string;
  orderId: string;
  orderNumber: string;
  importedAt: string;
}

const IMPORT_HISTORY_LS_KEY = 'dera_shanwari_whatsapp_import_fingerprints_v1';

const ROMAN_URDU_QTY: Record<string, number> = {
  ek: 1,
  aik: 1,
  one: 1,
  do: 2,
  two: 2,
  teen: 3,
  three: 3,
  char: 4,
  chaar: 4,
  four: 4,
  paanch: 5,
  panch: 5,
  five: 5,
  che: 6,
  chay: 6,
  six: 6,
  saat: 7,
  seven: 7,
  aath: 8,
  eight: 8,
  nau: 9,
  nine: 9,
  das: 10,
  ten: 10,
};

const VARIATION_SYNONYMS: Record<string, string[]> = {
  half: ['half', 'aadha', 'adha', '1/2', 'half kg', '500g', '500 g', 'half plate'],
  full: ['full', 'poora', 'pura', '1 kg', '1kg', 'full kg', 'full plate'],
  small: ['small', 'chota', 'sm'],
  medium: ['medium', 'darmiyana', 'med'],
  large: ['large', 'bara', 'lg'],
  regular: ['regular', 'normal', 'single'],
};

const SPECIAL_INSTRUCTION_KEYWORDS =
  /\b(kam mirch|kam mirchi|bina mirch|no spice|less spicy|extra spicy|tez mirch|spicy|mild|bina piyaz|no onion|without onion|kam tail|less oil|no oil|well done|garam|fresh|no salad|bina salad)\b/i;

function parsePkrAmount(raw: string): number {
  const cleaned = raw.replace(/,/g, '').match(/(\d+(?:\.\d+)?)/);
  return cleaned ? Math.round(Number(cleaned[1])) : 0;
}

function normalizeText(str: string): string {
  return str
    .toLowerCase()
    .replace(/[_\-/]+/g, ' ')
    .replace(/[^a-z0-9\s.]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Deterministic 64-bit FNV-1a dual hash for duplicate WhatsApp paste detection.
 * Stable across browsers, Node tests, restarts, and offline sessions.
 */
export function computeWhatsAppOrderFingerprint(rawText: string): string {
  const canonical = rawText
    .replace(/\r/g, '\n')
    .replace(/[*_~`]/g, '')
    .replace(/[^\p{L}\p{N}\s:.,@#/?=&+-]/gu, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < canonical.length; i++) {
    const ch = canonical.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + ((i & 0xff) << 1);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `wa_fp_${part1}${part2}`;
}

export function buildWhatsAppImportIdempotencyKey(fingerprint: string): string {
  return `wa_imp_${fingerprint.replace(/^wa_fp_/, '')}`;
}

export function listImportedWhatsAppFingerprints(): ImportedWhatsAppRecord[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(IMPORT_HISTORY_LS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ImportedWhatsAppRecord[]) : [];
  } catch {
    return [];
  }
}

export function recordImportedWhatsAppFingerprint(record: ImportedWhatsAppRecord): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const existing = listImportedWhatsAppFingerprints().filter(
      (r) => r.fingerprint !== record.fingerprint,
    );
    const next = [record, ...existing].slice(0, 400);
    localStorage.setItem(IMPORT_HISTORY_LS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

export function checkDuplicateWhatsAppImport(
  fingerprint: string,
  existingOrders: readonly OrderRecord[] = [],
): {
  isDuplicate: boolean;
  existingOrderNumber?: string;
  existingOrderId?: string;
  importedAt?: string;
} {
  if (!fingerprint) return {isDuplicate: false};
  const idempotencyKey = buildWhatsAppImportIdempotencyKey(fingerprint);

  const matchedOrder = existingOrders.find(
    (o) =>
      o.status !== 'cancelled' &&
      (o.idempotencyKey === idempotencyKey ||
        o.id === idempotencyKey ||
        (o as unknown as Record<string, unknown>).whatsappImportFingerprint === fingerprint),
  );
  if (matchedOrder) {
    return {
      isDuplicate: true,
      existingOrderId: matchedOrder.id,
      existingOrderNumber: matchedOrder.orderNumber,
      importedAt: matchedOrder.createdAt,
    };
  }

  const localRecord = listImportedWhatsAppFingerprints().find(
    (r) => r.fingerprint === fingerprint || r.idempotencyKey === idempotencyKey,
  );
  if (localRecord) {
    return {
      isDuplicate: true,
      existingOrderId: localRecord.orderId,
      existingOrderNumber: localRecord.orderNumber,
      importedAt: localRecord.importedAt,
    };
  }

  return {isDuplicate: false};
}

function extractLatLngFromText(text: string): {
  lat?: number;
  lng?: number;
  mapUrl?: string;
} {
  const urlMatch = text.match(
    /https?:\/\/[^\s]+(?:maps\.google\.com|google\.com\/maps|goo\.gl\/maps|maps\.app\.goo\.gl)[^\s]*/i,
  );
  const rawUrl = urlMatch ? urlMatch[0].replace(/[),.;]+$/, '') : undefined;

  const qMatch = text.match(/[?&](?:q|query|ll)=(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/i);
  if (qMatch) {
    const lat = Number(qMatch[1]);
    const lng = Number(qMatch[2]);
    return {
      lat,
      lng,
      mapUrl: isValidLatLng(lat, lng) ? buildGoogleMapsUrl(lat, lng) : rawUrl,
    };
  }
  const atMatch = text.match(/@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/);
  if (atMatch) {
    const lat = Number(atMatch[1]);
    const lng = Number(atMatch[2]);
    return {
      lat,
      lng,
      mapUrl: isValidLatLng(lat, lng) ? buildGoogleMapsUrl(lat, lng) : rawUrl,
    };
  }
  return {mapUrl: rawUrl};
}

function normalizeVariationQuery(raw: string): string {
  const norm = normalizeText(raw);
  for (const [canonical, aliases] of Object.entries(VARIATION_SYNONYMS)) {
    if (aliases.some((alias) => norm === alias || norm.includes(alias))) {
      return canonical;
    }
  }
  return norm;
}

export function matchMenuItemForWhatsApp(
  rawDishName: string,
  menuItems: readonly MenuItem[],
  explicitVariation?: string,
  addOnLabels: readonly string[] = [],
): {
  item?: MenuItem;
  resolvedName: string;
  selectedVariation?: string;
  addOns: WhatsAppParsedAddOn[];
  unitPricePkr: number;
  score: number;
} {
  const trimmed = rawDishName.trim();
  const variantParenMatch = trimmed.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
  let baseRaw = variantParenMatch ? variantParenMatch[1].trim() : trimmed;
  let variantRaw = explicitVariation || (variantParenMatch ? variantParenMatch[2].trim() : '');

  // Strip trailing standalone variation words from baseRaw (e.g. "Chicken Karahi Half" or "Mutton Karahi Aadha")
  if (!variantRaw) {
    const trailingVar = baseRaw.match(
      /^(.+?)\s+(half|full|aadha|adha|poora|pura|1\s*kg|half\s*kg|small|medium|large|regular)$/i,
    );
    if (trailingVar) {
      baseRaw = trailingVar[1].trim();
      variantRaw = trailingVar[2].trim();
    }
  }

  const baseQuery = normalizeText(baseRaw);
  const fullQuery = normalizeText(trimmed);
  const variantQuery = normalizeText(variantRaw);
  const canonicalVar = variantQuery ? normalizeVariationQuery(variantQuery) : '';

  let bestItem: MenuItem | undefined;
  let bestScore = 0;

  for (const m of menuItems) {
    if (m.available === false) continue;
    const mNorm = normalizeText(m.name);
    let score = 0;
    if (mNorm === baseQuery || mNorm === fullQuery) {
      score = 100;
    } else if (baseQuery.length >= 3 && mNorm.includes(baseQuery)) {
      score = 82 - Math.abs(mNorm.length - baseQuery.length) * 0.2;
    } else if (mNorm.length >= 3 && baseQuery.includes(mNorm)) {
      score = 78 - Math.abs(baseQuery.length - mNorm.length) * 0.2;
    } else {
      const qTokens = baseQuery.split(' ').filter((t) => t.length >= 2);
      const mTokens = new Set(mNorm.split(' ').filter((t) => t.length >= 2));
      if (qTokens.length > 0 && mTokens.size > 0) {
        let hits = 0;
        for (const qt of qTokens) {
          if (mTokens.has(qt)) {
            hits += 1;
          } else {
            // Prefix fuzzy match for minor Roman Urdu spelling variations (e.g. karai/karahi, kabab/kebab)
            for (const mt of mTokens) {
              if (qt.length >= 4 && mt.length >= 4 && (mt.startsWith(qt.slice(0, 4)) || qt.startsWith(mt.slice(0, 4)))) {
                hits += 0.75;
                break;
              }
            }
          }
        }
        const ratio = hits / Math.max(qTokens.length, mTokens.size);
        if (ratio >= 0.5) score = ratio * 72;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestItem = m;
    }
  }

  if (!bestItem || bestScore < 42) {
    return {
      resolvedName: trimmed,
      selectedVariation: variantRaw || undefined,
      addOns: [],
      unitPricePkr: 0,
      score: Math.round(bestScore),
    };
  }

  const options = getSelectableDishOptions(bestItem);
  let matchedVariationLabel: string | undefined;
  let baseUnitPrice = bestItem.pricePkr;

  if (options.length > 0) {
    const queryForVar = variantQuery || fullQuery;
    const matchedOpt = options.find((opt) => {
      const optNorm = normalizeText(opt.label);
      const optCanon = normalizeVariationQuery(opt.label);
      return (
        (variantQuery && optNorm === variantQuery) ||
        (canonicalVar && optCanon === canonicalVar) ||
        (variantQuery && optNorm.includes(variantQuery)) ||
        (optNorm && queryForVar.includes(optNorm))
      );
    });
    if (matchedOpt) {
      matchedVariationLabel = matchedOpt.label;
      baseUnitPrice = matchedOpt.pricePkr;
    } else if (baseUnitPrice <= 0) {
      // Fallback to first selectable option if base price is 0
      matchedVariationLabel = options[0].label;
      baseUnitPrice = options[0].pricePkr;
    }
  }

  // Match add-on labels against menu item's modifiers if available
  const resolvedAddOns: WhatsAppParsedAddOn[] = [];
  const itemModifiers = bestItem.modifiers || [];
  for (const rawAddOn of addOnLabels) {
    const cleanAddOn = rawAddOn.trim();
    if (!cleanAddOn) continue;
    // Skip if it's identical to the matched variation label
    if (matchedVariationLabel && normalizeText(cleanAddOn) === normalizeText(matchedVariationLabel)) {
      continue;
    }
    const modMatch = itemModifiers.find(
      (mod) =>
        normalizeText(mod.name) === normalizeText(cleanAddOn) ||
        normalizeText(mod.name).includes(normalizeText(cleanAddOn)),
    );
    resolvedAddOns.push({
      name: modMatch ? modMatch.name : cleanAddOn,
      priceDeltaPkr: modMatch ? Number(modMatch.priceDeltaPkr || 0) : 0,
    });
  }

  const addOnDelta = resolvedAddOns.reduce((s, a) => s + a.priceDeltaPkr, 0);
  const finalUnitPrice = Math.max(0, Math.round(baseUnitPrice + addOnDelta));

  return {
    item: bestItem,
    resolvedName: matchedVariationLabel ? `${bestItem.name} (${matchedVariationLabel})` : bestItem.name,
    selectedVariation: matchedVariationLabel || (variantRaw || undefined),
    addOns: resolvedAddOns,
    unitPricePkr: finalUnitPrice,
    score: Math.round(bestScore),
  };
}

/**
 * Converts a matched WhatsAppParsedItemLine into a clean OrderLineItem using real menu IDs & prices.
 */
export function buildOrderLineItemFromWhatsAppLine(
  line: WhatsAppParsedItemLine,
  index: number,
): OrderLineItem {
  if (line.status !== 'matched' || !line.matchedMenuItemId || !line.matchedMenuItemName) {
    throw new Error(`Item Not Found: "${line.rawDishName}" must be matched to a real menu item before creating an order.`);
  }
  const qty = Math.max(1, Math.round(line.quantity || 1));
  const unitPrice = Math.max(0, Math.round(line.menuUnitPricePkr || 0));
  const displayName = line.selectedVariation && !line.matchedMenuItemName.includes(`(${line.selectedVariation})`)
    ? `${line.matchedMenuItemName} (${line.selectedVariation})`
    : line.matchedMenuItemName;

  return {
    lineId: `${line.matchedMenuItemId}_wa_${index}_${Date.now().toString().slice(-4)}`,
    itemId: line.matchedMenuItemId,
    name: displayName,
    unitPricePkr: unitPrice,
    quantity: qty,
    lineTotalPkr: unitPrice * qty,
    modifiers: line.addOns.length > 0 ? line.addOns.map((a) => ({name: a.name, priceDeltaPkr: a.priceDeltaPkr})) : undefined,
    note: line.specialInstruction || undefined,
    source: 'pos',
  };
}

/**
 * Strictly validates that EVERY parsed line is matched to a real menu item before order creation.
 */
export function validateAndBuildWhatsAppOrderItems(
  parsedLines: readonly WhatsAppParsedItemLine[],
): {ok: true; items: OrderLineItem[]} | {ok: false; unmatchedCount: number; message: string} {
  if (parsedLines.length === 0) {
    return {
      ok: false,
      unmatchedCount: 0,
      message: 'Add at least one matched menu item before creating the order.',
    };
  }
  const unmatched = parsedLines.filter((l) => l.status !== 'matched' || !l.matchedMenuItemId);
  if (unmatched.length > 0) {
    return {
      ok: false,
      unmatchedCount: unmatched.length,
      message: `${unmatched.length} item(s) marked "Item Not Found" (${unmatched.map((u) => u.rawDishName).join(', ')}). Match each item from the restaurant menu or remove it before confirming.`,
    };
  }
  return {
    ok: true,
    items: parsedLines.map((line, idx) => buildOrderLineItemFromWhatsAppLine(line, idx)),
  };
}

/**
 * Recalculates subtotal and grand total strictly using actual restaurant menu prices.
 */
export function recalculateWhatsAppOrderTotals(
  parsedLines: readonly WhatsAppParsedItemLine[],
  params: {
    orderType: OrderType;
    deliveryFeePkr: number;
    discountPkr: number;
    taxPkr?: number;
  },
): {
  subtotalPkr: number;
  discountPkr: number;
  deliveryFeePkr: number;
  taxPkr: number;
  totalPkr: number;
} {
  const subtotalPkr = parsedLines.reduce((sum, l) => {
    if (l.status !== 'matched') return sum;
    return sum + Math.max(0, Math.round(l.menuUnitPricePkr)) * Math.max(1, Math.round(l.quantity));
  }, 0);
  const discountPkr = Math.max(0, Math.min(subtotalPkr, Math.round(params.discountPkr || 0)));
  const deliveryFeePkr =
    params.orderType === 'delivery' ? Math.max(0, Math.round(params.deliveryFeePkr || 0)) : 0;
  const taxPkr = Math.max(0, Math.round(params.taxPkr || 0));
  const totalPkr = Math.max(0, subtotalPkr - discountPkr + deliveryFeePkr + taxPkr);
  return {subtotalPkr, discountPkr, deliveryFeePkr, taxPkr, totalPkr};
}

/**
 * Helper to create a matched WhatsAppParsedItemLine when an operator manually selects a menu item.
 */
export function createMatchedWhatsAppLineFromMenuItem(
  menuItem: MenuItem,
  options?: {
    rowId?: string;
    rawLine?: string;
    rawDishName?: string;
    quantity?: number;
    selectedVariation?: string;
    specialInstruction?: string;
    addOns?: WhatsAppParsedAddOn[];
    messageUnitPricePkr?: number;
    messageLineTotalPkr?: number;
  },
): WhatsAppParsedItemLine {
  const selectable = getSelectableDishOptions(menuItem);
  let variation = options?.selectedVariation;
  let unitPrice = menuItem.pricePkr;
  if (selectable.length > 0) {
    const found = variation
      ? selectable.find((o) => normalizeText(o.label) === normalizeText(variation!))
      : undefined;
    if (found) {
      variation = found.label;
      unitPrice = found.pricePkr;
    } else if (unitPrice <= 0) {
      variation = selectable[0].label;
      unitPrice = selectable[0].pricePkr;
    }
  }
  const addOns = options?.addOns || [];
  const addOnSum = addOns.reduce((s, a) => s + Number(a.priceDeltaPkr || 0), 0);
  const finalUnit = Math.max(0, Math.round(unitPrice + addOnSum));
  const qty = Math.max(1, Math.round(options?.quantity || 1));

  return {
    rowId: options?.rowId || `wa_row_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    rawLine: options?.rawLine || `${qty}x ${menuItem.name}`,
    rawDishName: options?.rawDishName || menuItem.name,
    quantity: qty,
    status: 'matched',
    matchedMenuItemId: menuItem.id,
    matchedMenuItemName: menuItem.name,
    selectedVariation: variation,
    addOns,
    specialInstruction: options?.specialInstruction,
    menuUnitPricePkr: finalUnit,
    messageUnitPricePkr: options?.messageUnitPricePkr,
    messageLineTotalPkr: options?.messageLineTotalPkr,
    lineTotalPkr: finalUnit * qty,
    matchScore: 100,
  };
}

function tryExtractItemFromLine(
  strippedBullet: string,
  inItemsBlock: boolean,
): {
  qty: number;
  rawName: string;
  explicitVariation?: string;
  bracketModifiers: string[];
  specialInstruction?: string;
  explicitUnit: number;
  explicitLineTotal: number;
} | null {
  // Never confuse phone numbers or URLs with item lines
  if (/^0\d{9,10}$/.test(strippedBullet.replace(/\D/g, ''))) return null;
  if (/https?:\/\//i.test(strippedBullet)) return null;

  let working = strippedBullet.trim();
  let qty = 0;

  // Pattern 1: Leading numeric quantity ("2x Chicken Karahi", "2 x Naan", "2 Chicken Karahi")
  const leadingNum = working.match(/^(\d{1,2})\s*(?:[x×]|plates?|pcs?|pieces?|nos?|orders?|kg)?\s+(.+)$/i);
  if (leadingNum) {
    qty = Math.max(1, parseInt(leadingNum[1], 10) || 1);
    working = leadingNum[2].trim();
  }

  // Pattern 2: Leading Roman Urdu quantity word ("do Chicken Karahi", "ek Mutton Karahi", "char Garlic Naan")
  if (!qty) {
    const firstWordMatch = working.match(/^([a-zA-Z]+)\s+(.+)$/);
    if (firstWordMatch) {
      const wordQty = ROMAN_URDU_QTY[firstWordMatch[1].toLowerCase()];
      if (wordQty) {
        qty = wordQty;
        working = firstWordMatch[2].trim();
      }
    }
  }

  // Pattern 3: Trailing quantity ("Chicken Karahi Half x 2", "Garlic Naan x4", "Roghni Naan (4)")
  if (!qty) {
    const trailingQty = working.match(/^(.+?)\s+(?:x|×)\s*(\d{1,2})(?:\s*@.*|\s*=.*)?$/i);
    if (trailingQty) {
      qty = Math.max(1, parseInt(trailingQty[2], 10) || 1);
      working = working.replace(/\s+(?:x|×)\s*\d{1,2}/i, '').trim();
    }
  }

  // Pattern 4: Trailing numeric quantity inside items block ("Garlic Naan 4" or "Seekh Kabab - 2 plates")
  if (!qty && inItemsBlock) {
    const trailingPlain = working.match(/^([a-zA-Z][a-zA-Z\s()[\]-]+?)\s*[-–]?\s*(\d{1,2})\s*(?:plates?|pcs?|nos?)?$/i);
    if (trailingPlain) {
      qty = Math.max(1, parseInt(trailingPlain[2], 10) || 1);
      working = trailingPlain[1].trim();
    }
  }

  // Pattern 5: Inside explicit Items block with no number (e.g. "- Chicken Karahi Half @ Rs 1200")
  if (!qty && inItemsBlock && working.length >= 2) {
    qty = 1;
  }

  if (!qty) return null;

  let explicitUnit = 0;
  let explicitLineTotal = 0;

  // Extract "@ Rs 1200 = Rs 2400" or "@ Rs 1200" or "= Rs 2400"
  const priceMatch = working.match(/(?:\s*@\s*Rs\.?\s*([\d,]+))?\s*(?:=\s*Rs\.?\s*([\d,]+))$/i);
  if (priceMatch && (priceMatch[1] || priceMatch[2])) {
    if (priceMatch[1]) explicitUnit = parsePkrAmount(priceMatch[1]);
    if (priceMatch[2]) explicitLineTotal = parsePkrAmount(priceMatch[2]);
    working = working.slice(0, priceMatch.index).trim();
  } else {
    const atOnly = working.match(/\s*@\s*Rs\.?\s*([\d,]+)$/i);
    if (atOnly) {
      explicitUnit = parsePkrAmount(atOnly[1]);
      working = working.slice(0, atOnly.index).trim();
    } else {
      const trailingPkr = working.match(/^(.+?)\s*(?:\(|-|—)?\s*Rs\.?\s*([\d,]+)\)?$/i);
      if (trailingPkr) {
        working = trailingPkr[1].trim();
        explicitLineTotal = parsePkrAmount(trailingPkr[2]);
      }
    }
  }

  // Extract Customer Website bracketed modifiers: "Chicken Karahi [Full, Extra Raita]"
  const bracketModifiers: string[] = [];
  let specialInstruction: string | undefined;
  working = working.replace(/\[([^\]]+)\]/g, (_full, inner: string) => {
    const parts = inner.split(/[,|+]/).map((s) => s.trim()).filter(Boolean);
    for (const part of parts) {
      if (SPECIAL_INSTRUCTION_KEYWORDS.test(part)) {
        specialInstruction = specialInstruction ? `${specialInstruction}, ${part}` : part;
      } else {
        bracketModifiers.push(part);
      }
    }
    return ' ';
  });

  // Extract inline parenthetical special instructions vs variations
  let explicitVariation: string | undefined;
  const parenMatches = [...working.matchAll(/\(([^)]+)\)/g)];
  for (const pm of parenMatches) {
    const content = pm[1].trim();
    if (SPECIAL_INSTRUCTION_KEYWORDS.test(content)) {
      specialInstruction = specialInstruction ? `${specialInstruction}, ${content}` : content;
      working = working.replace(pm[0], ' ');
    } else if (/^(half|full|aadha|adha|poora|pura|small|medium|large|regular|1\s*kg|half\s*kg|500\s*g|quarter|single|double|family)/i.test(content)) {
      explicitVariation = content;
    }
  }

  // Inline dash instruction: "Chicken Karahi - kam mirch"
  const dashInstruction = working.match(/^(.+?)\s*[-–]\s*(.+)$/);
  if (dashInstruction && SPECIAL_INSTRUCTION_KEYWORDS.test(dashInstruction[2])) {
    working = dashInstruction[1].trim();
    specialInstruction = specialInstruction
      ? `${specialInstruction}, ${dashInstruction[2].trim()}`
      : dashInstruction[2].trim();
  }

  const rawName = working.replace(/\s+/g, ' ').trim();
  if (!rawName || rawName.length < 2) return null;

  // Check if any bracket modifier is actually a variation (e.g. "[Half]" or "[Full]")
  const nonVarBracketModifiers: string[] = [];
  for (const mod of bracketModifiers) {
    if (
      !explicitVariation &&
      /^(half|full|aadha|adha|poora|pura|small|medium|large|regular|1\s*kg|half\s*kg|500\s*g|quarter|single|double|family)/i.test(
        mod,
      )
    ) {
      explicitVariation = mod;
    } else {
      nonVarBracketModifiers.push(mod);
    }
  }

  return {
    qty,
    rawName,
    explicitVariation,
    bracketModifiers: nonVarBracketModifiers,
    specialInstruction,
    explicitUnit,
    explicitLineTotal,
  };
}

export function parseWhatsAppOrderText(
  rawText: string,
  menuItems: readonly MenuItem[],
  defaultDeliveryFeePkr = 150,
): ParsedWhatsAppOrder {
  const text = rawText.replace(/\r/g, '').trim();
  const fingerprint = computeWhatsAppOrderFingerprint(text);
  const idempotencyKey = buildWhatsAppImportIdempotencyKey(fingerprint);

  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  let orderNumber: string | undefined;
  let orderType: OrderType = 'delivery';
  let explicitOrderType = false;
  let tableLabel: string | undefined;
  let customerName = '';
  let customerPhone = '';
  let deliveryAddress = '';
  let deliveryInstructions: string | undefined;
  let paymentMethod = 'Cash on Delivery';
  let transactionId: string | undefined;
  let notes: string | undefined;
  let parsedSubtotal = 0;
  let parsedDiscount = 0;
  let parsedDeliveryFee: number | null = null;
  let parsedTax = 0;
  let parsedTotal = 0;
  let inItemsBlock = false;

  const {lat, lng, mapUrl} = extractLatLngFromText(text);
  const parsedLines: WhatsAppParsedItemLine[] = [];
  const items: OrderLineItem[] = [];
  const unmatchedLines: string[] = [];

  for (const rawLine of lines) {
    const cleanLine = rawLine.replace(/^[*_~]+|[*_~]+$/g, '').trim();
    if (!cleanLine) continue;
    const lower = cleanLine.toLowerCase();

    if (/^(?:order\s*)?items\s*:?$/i.test(cleanLine) || /^order\s*details\s*:?$/i.test(cleanLine)) {
      inItemsBlock = true;
      continue;
    }

    // Header / draft disclaimer lines
    if (
      (/dera\s*shanwari/i.test(cleanLine) && !/name\s*:|address\s*:/i.test(cleanLine)) ||
      /^unconfirmed\s*[—-]/i.test(cleanLine) ||
      /^note:\s*prepared offline from cached menu/i.test(cleanLine)
    ) {
      const ordInline = cleanLine.match(/#([A-Z0-9-]+)/i);
      if (ordInline) orderNumber = ordInline[1].trim();
      continue;
    }

    // Key-value metadata lines
    const orderNumMatch = cleanLine.match(/^order\s*(?:#|no\.?|number)?\s*:\s*(.+)$/i);
    if (orderNumMatch) {
      orderNumber = orderNumMatch[1].replace(/^#/, '').trim();
      inItemsBlock = false;
      continue;
    }

    const typeMatch = cleanLine.match(/^(?:order\s*)?type\s*:\s*(.+)$/i);
    if (typeMatch) {
      const val = typeMatch[1].toLowerCase();
      explicitOrderType = true;
      if (val.includes('dine') || val.includes('table')) orderType = 'dine_in';
      else if (val.includes('take') || val.includes('pick') || val.includes('parcel')) orderType = 'takeaway';
      else orderType = 'delivery';
      inItemsBlock = false;
      continue;
    }

    const tableMatch = cleanLine.match(/^table(?:\s*#|\s*no\.?)?\s*:\s*(.+)$/i);
    if (tableMatch) {
      tableLabel = tableMatch[1].trim();
      if (!explicitOrderType) orderType = 'dine_in';
      inItemsBlock = false;
      continue;
    }

    const nameMatch = cleanLine.match(/^(?:customer\s*)?(?:name|naam)\s*:\s*(.+)$/i);
    if (nameMatch) {
      customerName = nameMatch[1].trim();
      inItemsBlock = false;
      continue;
    }

    const phoneMatch = cleanLine.match(/^(?:phone|mobile|cell|contact|number|whatsapp|rabta)\s*:\s*(.+)$/i);
    if (phoneMatch) {
      const norm = normalizePkPhone(phoneMatch[1]);
      customerPhone = norm.length >= 7 ? norm : phoneMatch[1].trim();
      inItemsBlock = false;
      continue;
    }

    const addrMatch = cleanLine.match(/^(?:delivery\s*)?(?:address|add|location|pata|ghar)\s*:\s*(.+)$/i);
    if (addrMatch) {
      deliveryAddress = addrMatch[1].trim();
      inItemsBlock = false;
      continue;
    }

    const landmarkMatch = cleanLine.match(/^(?:landmark|delivery\s*instructions?|instructions?|hidayat)\s*:\s*(.+)$/i);
    if (landmarkMatch) {
      deliveryInstructions = deliveryInstructions
        ? `${deliveryInstructions} | ${landmarkMatch[1].trim()}`
        : landmarkMatch[1].trim();
      inItemsBlock = false;
      continue;
    }

    if (/^(?:gps\s*pin|map|location\s*link|google\s*maps?)\s*:/i.test(cleanLine)) {
      inItemsBlock = false;
      continue;
    }

    const subtotalMatch = cleanLine.match(/^sub\s*-?\s*total\s*:\s*(.+)$/i);
    if (subtotalMatch) {
      parsedSubtotal = parsePkrAmount(subtotalMatch[1]);
      inItemsBlock = false;
      continue;
    }

    const discountMatch = cleanLine.match(/^(?:offer\s*)?(?:discount|chhoot|off)\s*:\s*(.+)$/i);
    if (discountMatch) {
      parsedDiscount = parsePkrAmount(discountMatch[1]);
      inItemsBlock = false;
      continue;
    }

    const feeMatch = cleanLine.match(/^(?:delivery(?:\s*fee|\s*charges?)?|dc)\s*:\s*(.+)$/i);
    if (feeMatch) {
      parsedDeliveryFee = parsePkrAmount(feeMatch[1]);
      inItemsBlock = false;
      continue;
    }

    const taxMatch = cleanLine.match(/^(?:tax|gst)\s*:\s*(.+)$/i);
    if (taxMatch) {
      parsedTax = parsePkrAmount(taxMatch[1]);
      inItemsBlock = false;
      continue;
    }

    const totalMatch = cleanLine.match(/^(?:grand\s*|net\s*|final\s*)?(?:total|bill|raqam)\s*:\s*(.+)$/i);
    if (totalMatch) {
      parsedTotal = parsePkrAmount(totalMatch[1]);
      inItemsBlock = false;
      continue;
    }

    const paymentMatch = cleanLine.match(/^(?:payment(?:\s*method|\s*mode)?|adaiyegi)\s*:\s*(.+)$/i);
    if (paymentMatch) {
      const pVal = paymentMatch[1].trim();
      const tidInPay =
        pVal.match(/\(TID:\s*([^)]+)\)/i) || pVal.match(/TID\s*[:#-]?\s*([A-Za-z0-9-]+)/i);
      if (tidInPay) transactionId = tidInPay[1].trim();
      const cleanedMethod = pVal.replace(/\(TID:[^)]+\)/i, '').trim();
      if (/easypaisa/i.test(cleanedMethod)) paymentMethod = 'EasyPaisa';
      else if (/jazz\s*cash/i.test(cleanedMethod)) paymentMethod = 'JazzCash';
      else if (/bank|transfer|online\s*paid/i.test(cleanedMethod)) paymentMethod = 'Bank Transfer';
      else if (/cod|cash\s*on\s*delivery/i.test(cleanedMethod)) paymentMethod = 'Cash on Delivery';
      else if (/cash/i.test(cleanedMethod)) paymentMethod = 'Cash';
      else paymentMethod = cleanedMethod || 'Cash on Delivery';
      inItemsBlock = false;
      continue;
    }

    const tidMatch = cleanLine.match(/^(?:tid|transaction\s*id|trx)\s*:\s*(.+)$/i);
    if (tidMatch) {
      transactionId = tidMatch[1].trim();
      inItemsBlock = false;
      continue;
    }

    const noteMatch = cleanLine.match(/^(?:note|notes|special\s*instructions?|cooking\s*note|spice|mirch)\s*:\s*(.+)$/i);
    if (noteMatch) {
      const val = noteMatch[1].trim();
      notes = notes ? `${notes} | ${val}` : val;
      inItemsBlock = false;
      continue;
    }

    // Try extracting a structured or natural-language item line
    const strippedBullet = cleanLine.replace(/^[-•*]\s*/, '').trim();
    const extracted = tryExtractItemFromLine(strippedBullet, inItemsBlock);

    if (extracted) {
      const matched = matchMenuItemForWhatsApp(
        extracted.rawName,
        menuItems,
        extracted.explicitVariation,
        extracted.bracketModifiers,
      );

      const messageUnit =
        extracted.explicitUnit > 0
          ? extracted.explicitUnit
          : extracted.explicitLineTotal > 0
            ? Math.round(extracted.explicitLineTotal / extracted.qty)
            : undefined;
      const messageLineTotal =
        extracted.explicitLineTotal > 0
          ? extracted.explicitLineTotal
          : messageUnit
            ? messageUnit * extracted.qty
            : undefined;

      if (matched.item) {
        const line: WhatsAppParsedItemLine = {
          rowId: `wa_line_${parsedLines.length + 1}`,
          rawLine: strippedBullet,
          rawDishName: extracted.rawName,
          quantity: extracted.qty,
          status: 'matched',
          matchedMenuItemId: matched.item.id,
          matchedMenuItemName: matched.item.name,
          selectedVariation: matched.selectedVariation,
          addOns: matched.addOns,
          specialInstruction: extracted.specialInstruction,
          menuUnitPricePkr: matched.unitPricePkr,
          messageUnitPricePkr: messageUnit,
          messageLineTotalPkr: messageLineTotal,
          lineTotalPkr: matched.unitPricePkr * extracted.qty,
          matchScore: matched.score,
        };
        parsedLines.push(line);
        items.push(buildOrderLineItemFromWhatsAppLine(line, items.length));
        continue;
      }

      // Item could NOT be matched to live/cached menu -> flag as 'not_found' (NEVER invent a menu item!)
      if (inItemsBlock || extracted.explicitUnit > 0 || extracted.explicitLineTotal > 0 || extracted.qty > 0) {
        parsedLines.push({
          rowId: `wa_line_${parsedLines.length + 1}`,
          rawLine: strippedBullet,
          rawDishName: extracted.rawName,
          quantity: extracted.qty,
          status: 'not_found',
          selectedVariation: extracted.explicitVariation,
          addOns: extracted.bracketModifiers.map((name) => ({name, priceDeltaPkr: 0})),
          specialInstruction: extracted.specialInstruction,
          menuUnitPricePkr: 0,
          messageUnitPricePkr: messageUnit,
          messageLineTotalPkr: messageLineTotal,
          lineTotalPkr: 0,
          matchScore: matched.score,
        });
        unmatchedLines.push(strippedBullet);
        continue;
      }
    }

    // Free-form phone detection inside arbitrary text
    if (!customerPhone) {
      const anyPkPhone = cleanLine.match(/(?:\+?92|0)?3\d{2}[\s-]?\d{7}/);
      if (anyPkPhone) {
        customerPhone = normalizePkPhone(anyPkPhone[0]);
      }
    }

    // Free-form table detection
    if (!tableLabel && /\btable\s*#?\s*\d+/i.test(lower)) {
      const tm = cleanLine.match(/\btable\s*#?\s*(\d+[a-z]?)/i);
      if (tm) {
        tableLabel = `Table ${tm[1]}`;
        if (!explicitOrderType) orderType = 'dine_in';
      }
    }

    // Free-form Roman Urdu / English payment hint if still default
    if (paymentMethod === 'Cash on Delivery') {
      if (/\beasypaisa\b/i.test(lower)) paymentMethod = 'EasyPaisa';
      else if (/\bjazz\s*cash\b/i.test(lower)) paymentMethod = 'JazzCash';
    }

    if (inItemsBlock && strippedBullet.length >= 2) {
      parsedLines.push({
        rowId: `wa_line_${parsedLines.length + 1}`,
        rawLine: strippedBullet,
        rawDishName: strippedBullet,
        quantity: 1,
        status: 'not_found',
        addOns: [],
        menuUnitPricePkr: 0,
        lineTotalPkr: 0,
        matchScore: 0,
      });
      unmatchedLines.push(strippedBullet);
    }
  }

  // Fallback phone scan over entire text
  if (!customerPhone) {
    const fullScan = text.match(/(?:\+?92|0)?3\d{2}[\s-]?\d{7}/);
    if (fullScan) {
      customerPhone = normalizePkPhone(fullScan[0]);
    }
  }

  // Fallback order type detection (English + Roman Urdu)
  if (!explicitOrderType) {
    if (tableLabel) {
      orderType = 'dine_in';
    } else if (/\b(takeaway|take away|pick\s*up|self\s*pick|parcel|khud\s*le)\b/i.test(text)) {
      orderType = 'takeaway';
    } else if (deliveryAddress || mapUrl || /\b(delivery|deliver|ghar\s*bhej|bhej\s*dein)\b/i.test(text)) {
      orderType = 'delivery';
    }
  }

  // Recalculate totals strictly from matched restaurant menu prices
  const matchedSubtotal = items.reduce((s, i) => s + (i.lineTotalPkr || 0), 0);
  const deliveryFeePkr =
    orderType === 'delivery'
      ? parsedDeliveryFee !== null
        ? parsedDeliveryFee
        : defaultDeliveryFeePkr
      : 0;
  const effectiveDiscount = Math.max(0, Math.min(matchedSubtotal || parsedSubtotal, parsedDiscount));
  const subtotalPkr = matchedSubtotal;
  const totalPkr = Math.max(0, subtotalPkr - effectiveDiscount + deliveryFeePkr + parsedTax);

  // Identify missing important fields without inventing fake values
  const missingFields: ParsedWhatsAppOrder['missingFields'] = [];
  if (!customerName.trim() && orderType !== 'dine_in') missingFields.push('customerName');
  if (!customerPhone.trim() && orderType !== 'dine_in') missingFields.push('customerPhone');
  if (!deliveryAddress.trim() && !mapUrl && orderType === 'delivery') missingFields.push('deliveryAddress');
  if (parsedLines.length === 0) missingFields.push('items');

  const warnings: string[] = [];
  if (parsedLines.length === 0) {
    warnings.push('No menu items could be extracted — add items from the restaurant menu before creating.');
  }
  if (unmatchedLines.length > 0) {
    warnings.push(
      `${unmatchedLines.length} item(s) not found in menu ("Item Not Found") — select the matching menu item manually.`,
    );
  }
  if (missingFields.includes('customerName')) warnings.push('Customer name missing — please enter manually.');
  if (missingFields.includes('customerPhone')) warnings.push('Customer phone number missing.');
  if (missingFields.includes('deliveryAddress')) warnings.push('Delivery address missing.');

  const confidence: ParsedWhatsAppOrder['confidence'] =
    items.length > 0 && unmatchedLines.length === 0 && missingFields.length === 0
      ? 'high'
      : items.length > 0 || parsedLines.length > 0
        ? 'medium'
        : 'low';

  return {
    orderNumber,
    orderType,
    tableLabel,
    customerName,
    customerPhone,
    deliveryAddress,
    deliveryInstructions,
    locationMapUrl: mapUrl,
    deliveryLat: lat,
    deliveryLng: lng,
    items,
    parsedLines,
    unmatchedLines,
    subtotalPkr,
    discountPkr: effectiveDiscount,
    deliveryFeePkr,
    taxPkr: parsedTax,
    totalPkr,
    messageReportedTotalPkr: parsedTotal > 0 ? parsedTotal : undefined,
    paymentMethod,
    transactionId,
    notes,
    missingFields,
    warnings,
    confidence,
    fingerprint,
    idempotencyKey,
  };
}
