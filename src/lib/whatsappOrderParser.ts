import {normalizePkPhone} from './format';
import {buildGoogleMapsUrl, isValidLatLng} from './locationSharing';
import {getSelectableDishOptions, type MenuItem, type OrderLineItem, type OrderType} from '../types';

export interface UnresolvedWhatsAppItem {
  rawLine: string;
  rawName: string;
  quantity: number;
  parsedPricePkr?: number;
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
  items: OrderLineItem[];
  unresolvedItems: UnresolvedWhatsAppItem[];
  unmatchedLines: string[];
  messageFingerprint: string;
  subtotalPkr: number;
  deliveryFeePkr: number;
  taxPkr: number;
  totalPkr: number;
  paymentMethod: string;
  transactionId?: string;
  notes?: string;
  warnings: string[];
  confidence: 'high' | 'medium' | 'low';
}

/**
 * Produces a deterministic fingerprint for a pasted WhatsApp message so repeated pastes
 * or accidental double confirmations do not create duplicate Firebase Firestore orders.
 */
export function computeWhatsAppOrderFingerprint(rawText: string): string {
  const normalized = rawText
    .replace(/\r/g, '\n')
    .toLowerCase()
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `wa_fp_${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

function parsePkrAmount(raw: string): number {
  const cleaned = raw.replace(/,/g, '').match(/(\d+(?:\.\d+)?)/);
  return cleaned ? Math.round(Number(cleaned[1])) : 0;
}

function extractLatLngFromText(text: string): {
  lat?: number;
  lng?: number;
  mapUrl?: string;
} {
  const urlMatch = text.match(/https?:\/\/[^\s]+(?:maps\.google\.com|google\.com\/maps|goo\.gl\/maps|maps\.app\.goo\.gl)[^\s]*/i);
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

function normalizeText(str: string): string {
  return str
    .toLowerCase()
    .replace(/[^a-z0-9\s.]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function matchMenuItem(
  rawDishName: string,
  menuItems: MenuItem[],
): {item?: MenuItem; resolvedName: string; unitPricePkr: number} {
  const trimmed = rawDishName.trim();
  const variantParenMatch = trimmed.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
  const baseQuery = normalizeText(variantParenMatch ? variantParenMatch[1] : trimmed);
  const variantQuery = normalizeText(variantParenMatch ? variantParenMatch[2] : '');

  let bestItem: MenuItem | undefined;
  let bestScore = 0;

  for (const m of menuItems) {
    const mNorm = normalizeText(m.name);
    let score = 0;
    if (mNorm === baseQuery || mNorm === normalizeText(trimmed)) {
      score = 100;
    } else if (mNorm.includes(baseQuery) && baseQuery.length >= 3) {
      score = 75 - Math.abs(mNorm.length - baseQuery.length) * 0.2;
    } else if (baseQuery.includes(mNorm) && mNorm.length >= 3) {
      score = 70 - Math.abs(baseQuery.length - mNorm.length) * 0.2;
    } else {
      const qTokens = baseQuery.split(' ').filter((t) => t.length >= 2);
      const mTokens = new Set(mNorm.split(' ').filter((t) => t.length >= 2));
      if (qTokens.length > 0 && mTokens.size > 0) {
        let hits = 0;
        for (const qt of qTokens) {
          if (mTokens.has(qt)) hits += 1;
        }
        const ratio = hits / Math.max(qTokens.length, mTokens.size);
        if (ratio >= 0.45) score = ratio * 65;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestItem = m;
    }
  }

  if (!bestItem || bestScore < 35) {
    return {resolvedName: trimmed, unitPricePkr: 0};
  }

  const options = getSelectableDishOptions(bestItem);
  if (options.length > 0) {
    const queryForVar = variantQuery || normalizeText(trimmed);
    const matchedOpt = options.find((opt) => {
      const optNorm = normalizeText(opt.label);
      return (
        optNorm === variantQuery ||
        (variantQuery && optNorm.includes(variantQuery)) ||
        (optNorm && queryForVar.includes(optNorm))
      );
    });
    if (matchedOpt) {
      return {
        item: bestItem,
        resolvedName: `${bestItem.name} (${matchedOpt.label})`,
        unitPricePkr: matchedOpt.pricePkr,
      };
    }
  }

  return {
    item: bestItem,
    resolvedName: variantParenMatch ? `${bestItem.name} (${variantParenMatch[2]})` : bestItem.name,
    unitPricePkr: bestItem.pricePkr,
  };
}

export function parseWhatsAppOrderText(
  rawText: string,
  menuItems: MenuItem[],
  defaultDeliveryFeePkr = 150,
): ParsedWhatsAppOrder {
  const text = rawText.replace(/\r/g, '').trim();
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
  let parsedDeliveryFee: number | null = null;
  let parsedTax = 0;
  let parsedTotal = 0;
  let inItemsBlock = false;

  const {lat, lng, mapUrl} = extractLatLngFromText(text);
  const items: OrderLineItem[] = [];
  const unresolvedItems: UnresolvedWhatsAppItem[] = [];
  const unmatchedLines: string[] = [];

  for (const rawLine of lines) {
    const cleanLine = rawLine.replace(/^\*+|\*+$/g, '').trim();
    const lower = cleanLine.toLowerCase();

    if (/^\*?\s*items\s*:?\*?$/i.test(rawLine) || /^order items\s*:?$/i.test(cleanLine)) {
      inItemsBlock = true;
      continue;
    }

    // Header ignore
    if (/dera\s*shanwari/i.test(cleanLine) && !/name\s*:|address\s*:/i.test(cleanLine)) {
      const ordInline = cleanLine.match(/#([A-Z0-9-]+)/i);
      if (ordInline) orderNumber = ordInline[1].trim();
      continue;
    }

    // Key-value lines
    const orderNumMatch = cleanLine.match(/^order\s*#?\s*:\s*(.+)$/i);
    if (orderNumMatch) {
      orderNumber = orderNumMatch[1].replace(/^#/, '').trim();
      inItemsBlock = false;
      continue;
    }

    const typeMatch = cleanLine.match(/^(?:order\s*)?type\s*:\s*(.+)$/i);
    if (typeMatch) {
      const val = typeMatch[1].toLowerCase();
      explicitOrderType = true;
      if (val.includes('dine')) orderType = 'dine_in';
      else if (val.includes('take') || val.includes('pick')) orderType = 'takeaway';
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

    const phoneMatch = cleanLine.match(/^(?:phone|mobile|cell|contact|number|whatsapp)\s*:\s*(.+)$/i);
    if (phoneMatch) {
      const norm = normalizePkPhone(phoneMatch[1]);
      if (norm.length >= 7) customerPhone = norm;
      else customerPhone = phoneMatch[1].trim();
      inItemsBlock = false;
      continue;
    }

    const addrMatch = cleanLine.match(/^(?:delivery\s*)?(?:address|add|location|pata)\s*:\s*(.+)$/i);
    if (addrMatch) {
      deliveryAddress = addrMatch[1].trim();
      inItemsBlock = false;
      continue;
    }

    const landmarkMatch = cleanLine.match(/^(?:landmark|instructions?)\s*:\s*(.+)$/i);
    if (landmarkMatch) {
      deliveryInstructions = landmarkMatch[1].trim();
      inItemsBlock = false;
      continue;
    }

    if (/^(?:gps\s*pin|map|location\s*link)\s*:/i.test(cleanLine)) {
      inItemsBlock = false;
      continue;
    }

    const subtotalMatch = cleanLine.match(/^subtotal\s*:\s*(.+)$/i);
    if (subtotalMatch) {
      parsedSubtotal = parsePkrAmount(subtotalMatch[1]);
      inItemsBlock = false;
      continue;
    }

    const feeMatch = cleanLine.match(/^delivery(?:\s*fee|\s*charges?)?\s*:\s*(.+)$/i);
    if (feeMatch) {
      parsedDeliveryFee = parsePkrAmount(feeMatch[1]);
      inItemsBlock = false;
      continue;
    }

    const taxMatch = cleanLine.match(/^tax\s*:\s*(.+)$/i);
    if (taxMatch) {
      parsedTax = parsePkrAmount(taxMatch[1]);
      inItemsBlock = false;
      continue;
    }

    const totalMatch = cleanLine.match(/^(?:grand\s*)?total\s*:\s*(.+)$/i);
    if (totalMatch) {
      parsedTotal = parsePkrAmount(totalMatch[1]);
      inItemsBlock = false;
      continue;
    }

    const paymentMatch = cleanLine.match(/^payment(?:\s*method)?\s*:\s*(.+)$/i);
    if (paymentMatch) {
      const pVal = paymentMatch[1].trim();
      const tidInPay = pVal.match(/\(TID:\s*([^)]+)\)/i) || pVal.match(/TID\s*[:#-]?\s*([A-Za-z0-9-]+)/i);
      if (tidInPay) transactionId = tidInPay[1].trim();
      paymentMethod = pVal.replace(/\(TID:[^)]+\)/i, '').trim() || 'Cash on Delivery';
      inItemsBlock = false;
      continue;
    }

    const tidMatch = cleanLine.match(/^(?:tid|transaction\s*id|trx)\s*:\s*(.+)$/i);
    if (tidMatch) {
      transactionId = tidMatch[1].trim();
      inItemsBlock = false;
      continue;
    }

    const noteMatch = cleanLine.match(/^(?:note|notes|cooking\s*note|spice)\s*:\s*(.+)$/i);
    if (noteMatch) {
      notes = noteMatch[1].trim();
      inItemsBlock = false;
      continue;
    }

    // Try structured item line:
    // "- 2x Special Chicken Karahi (Half) @ Rs 1,200 = Rs 2,400"
    // or "2x Dish Name (Rs 2,400)"
    // or "2 Chicken Karahi Half"
    const strippedBullet = cleanLine.replace(/^[-•*]\s*/, '').trim();
    const structuredItem = strippedBullet.match(
      /^(\d+)\s*[x×]?\s+(.+?)(?:\s*@\s*Rs\.?\s*([\d,]+))?\s*(?:=\s*Rs\.?\s*([\d,]+))?$/i,
    );

    if (structuredItem && !/^0\d{9,10}$/.test(strippedBullet.replace(/\D/g, ''))) {
      const qty = Math.max(1, parseInt(structuredItem[1], 10) || 1);
      let rawName = structuredItem[2].trim();
      let explicitUnit = structuredItem[3] ? parsePkrAmount(structuredItem[3]) : 0;
      let explicitLineTotal = structuredItem[4] ? parsePkrAmount(structuredItem[4]) : 0;

      // Also check trailing (Rs 2,400) or - Rs 2,400
      if (!explicitLineTotal) {
        const trailingPkr = rawName.match(/^(.+?)\s*(?:\(|-|—)?\s*Rs\.?\s*([\d,]+)\)?$/i);
        if (trailingPkr) {
          rawName = trailingPkr[1].trim();
          explicitLineTotal = parsePkrAmount(trailingPkr[2]);
        }
      }

      const matched = matchMenuItem(rawName, menuItems);

      if (matched.item) {
        // Always prefer trusted catalog pricing for matched menu items
        const unitPricePkr =
          matched.unitPricePkr > 0
            ? matched.unitPricePkr
            : explicitUnit > 0
              ? explicitUnit
              : explicitLineTotal > 0
                ? Math.round(explicitLineTotal / qty)
                : 0;
        const lineTotalPkr = unitPricePkr * qty;
        items.push({
          lineId: `${matched.item.id}_${items.length}_${Date.now().toString().slice(-4)}`,
          itemId: matched.item.id,
          name: matched.resolvedName,
          unitPricePkr,
          quantity: qty,
          lineTotalPkr,
        });
        continue;
      }

      if (inItemsBlock || explicitUnit > 0 || explicitLineTotal > 0 || /^\d+\s*[x×]/i.test(strippedBullet)) {
        unresolvedItems.push({
          rawLine: strippedBullet,
          rawName,
          quantity: qty,
          parsedPricePkr: explicitUnit > 0 ? explicitUnit : explicitLineTotal > 0 ? Math.round(explicitLineTotal / qty) : undefined,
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

    if (inItemsBlock) {
      unresolvedItems.push({
        rawLine: strippedBullet,
        rawName: strippedBullet,
        quantity: 1,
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

  // Fallback order type if table detected or takeaway mentioned
  if (!explicitOrderType) {
    if (tableLabel) orderType = 'dine_in';
    else if (/\b(takeaway|take away|pick\s*up|self\s*pick)\b/i.test(text)) orderType = 'takeaway';
    else if (deliveryAddress || mapUrl) orderType = 'delivery';
  }

  // Fallback name if missing
  if (!customerName) {
    if (orderType === 'dine_in' && tableLabel) {
      customerName = `${tableLabel} Guest`;
    } else if (customerPhone) {
      customerName = `WhatsApp Customer (${customerPhone.slice(-4)})`;
    }
  }

  const computedSubtotal = items.reduce((s, i) => s + (i.lineTotalPkr || 0), 0);
  const subtotalPkr = computedSubtotal > 0 ? computedSubtotal : parsedSubtotal;
  const deliveryFeePkr =
    orderType === 'delivery'
      ? parsedDeliveryFee !== null
        ? parsedDeliveryFee
        : parsedTotal > subtotalPkr
          ? Math.max(0, parsedTotal - subtotalPkr - parsedTax)
          : defaultDeliveryFeePkr
      : 0;
  const totalPkr =
    parsedTotal > 0 && Math.abs(parsedTotal - (subtotalPkr + deliveryFeePkr + parsedTax)) <= 5
      ? parsedTotal
      : Math.max(0, subtotalPkr + deliveryFeePkr + parsedTax);

  const warnings: string[] = [];
  if (items.length === 0) warnings.push('No menu items could be extracted — add/verify items before creating.');
  if (orderType !== 'dine_in' && !customerPhone) warnings.push('Customer mobile number missing.');
  if (orderType === 'delivery' && !deliveryAddress && !mapUrl) warnings.push('Delivery address missing.');
  if (unresolvedItems.length > 0) {
    warnings.push(
      `Resolve ${unresolvedItems.length} unmatched item(s) against the menu before confirming: ${unresolvedItems
        .map((u) => u.rawName)
        .join(', ')}`,
    );
  }

  const confidence: ParsedWhatsAppOrder['confidence'] =
    items.length > 0 && unresolvedItems.length === 0 && warnings.length === 0
      ? 'high'
      : items.length > 0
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
    unresolvedItems,
    unmatchedLines,
    messageFingerprint: computeWhatsAppOrderFingerprint(text),
    subtotalPkr,
    deliveryFeePkr,
    taxPkr: parsedTax,
    totalPkr,
    paymentMethod,
    transactionId,
    notes,
    warnings,
    confidence,
  };
}
