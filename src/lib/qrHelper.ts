export const DEFAULT_CUSTOMER_WEB_URL = 'https://derashanwariss.cc.cd';

export interface TableQrCardItem {
  id: string;
  number: string;
  floorName?: string;
  seats?: number;
  targetUrl: string;
  qrDataUrl: string;
}

/**
 * Strips any existing ?table=... or #table=... parameters and cleanly appends
 * ?table=<number> so scanning any table's QR code opens the menu directly in Dine-In mode.
 */
export function buildTableQrUrl(baseUrl: string, tableNumber: string, tableId?: string, qrToken?: string): string {
  const cleanTable = tableNumber.trim();
  const cleanTableId = (tableId || '').trim();
  const trimmedBase = baseUrl.trim() || DEFAULT_CUSTOMER_WEB_URL;

  try {
    const withProto = /^https?:\/\//i.test(trimmedBase) ? trimmedBase : `https://${trimmedBase}`;
    const url = new URL(withProto);
    url.searchParams.delete('t');
    url.searchParams.delete('tbl');
    url.searchParams.delete('tableNumber');
    if (cleanTableId && !cleanTableId.startsWith('preview_')) {
      url.searchParams.set('tableId', cleanTableId);
    } else {
      url.searchParams.delete('tableId');
    }
    url.searchParams.set('table', cleanTable);
    if (qrToken) url.searchParams.set('q', qrToken);
    else url.searchParams.delete('q');
    if (url.hash && /table=/i.test(url.hash)) {
      url.hash = '';
    }
    return url.toString();
  } catch {
    const cleanRoot = trimmedBase.replace(/\/+$/, '');
    const sep = cleanRoot.includes('?') ? '&' : '?';
    const idPart =
      cleanTableId && !cleanTableId.startsWith('preview_')
        ? `tableId=${encodeURIComponent(cleanTableId)}&`
        : '';
    return `${cleanRoot}/${sep}${idPart}table=${encodeURIComponent(cleanTable)}`.replace('/?', '?').replace(/\/\?/, '/?');
  }
}

export async function generateQrDataUrl(targetUrl: string): Promise<string> {
  const {default: QRCode} = await import('qrcode');
  return QRCode.toDataURL(targetUrl, {
    width: 360,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#0f172a',
      light: '#ffffff',
    },
  });
}

export function downloadQrPng(dataUrl: string, tableNumber: string): void {
  if (!dataUrl) return;
  const link = document.createElement('a');
  link.href = dataUrl;
  const safeName = tableNumber.trim().replace(/[^a-zA-Z0-9_-]+/g, '-').toLowerCase() || 'table';
  link.download = `dera-shanwari-table-${safeName}-qr.png`;
  link.click();
}

export function printTableQrCards(
  cards: TableQrCardItem[],
  restaurantName: string,
  urduName: string,
): boolean {
  if (cards.length === 0) return false;
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc) {
    iframe.remove();
    return false;
  }

  const html = doc.createElement('html');
  const head = doc.createElement('head');
  const titleEl = doc.createElement('title');
  titleEl.textContent = `Table QR Codes — ${restaurantName || 'Dera Shanwari'}`;
  const styleEl = doc.createElement('style');
  styleEl.textContent = `
    @page { margin: 10mm; size: A4 portrait; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; color: #0f172a; background: #fff; }
    .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 14px; }
    .qr-card { border: 2px solid #0f172a; border-radius: 16px; padding: 16px; text-align: center; page-break-inside: avoid; break-inside: avoid; }
    .brand { font-size: 16px; font-weight: 800; letter-spacing: 0.04em; text-transform: uppercase; }
    .urdu { font-size: 13px; color: #475569; margin-top: 2px; }
    .table-badge { display: inline-block; margin-top: 10px; padding: 5px 16px; border-radius: 999px; background: #0f172a; color: #fff; font-size: 18px; font-weight: 800; letter-spacing: 0.05em; }
    .floor { font-size: 11px; color: #64748b; margin-top: 4px; font-weight: 600; }
    .qr-box { margin: 12px auto; width: 190px; height: 190px; border: 1px solid #cbd5e1; border-radius: 12px; padding: 8px; }
    .qr-box img { width: 100%; height: 100%; display: block; object-fit: contain; }
    .cta { font-size: 12px; font-weight: 700; color: #ea580c; }
    .url { font-size: 9px; color: #64748b; word-break: break-all; margin-top: 5px; font-family: monospace; }
  `;
  head.appendChild(titleEl);
  head.appendChild(styleEl);

  const body = doc.createElement('body');
  const grid = doc.createElement('div');
  grid.className = 'grid';

  for (const card of cards) {
    const cardDiv = doc.createElement('div');
    cardDiv.className = 'qr-card';

    const brandDiv = doc.createElement('div');
    brandDiv.className = 'brand';
    brandDiv.textContent = restaurantName || 'Dera Shanwari';
    cardDiv.appendChild(brandDiv);

    const urduDiv = doc.createElement('div');
    urduDiv.className = 'urdu';
    urduDiv.textContent = urduName || 'دیره شنوار';
    cardDiv.appendChild(urduDiv);

    const badgeDiv = doc.createElement('div');
    badgeDiv.className = 'table-badge';
    badgeDiv.textContent = `TABLE ${card.number}`;
    cardDiv.appendChild(badgeDiv);

    if (card.floorName) {
      const floorDiv = doc.createElement('div');
      floorDiv.className = 'floor';
      floorDiv.textContent = `${card.floorName}${card.seats ? ` · ${card.seats} Seats` : ''}`;
      cardDiv.appendChild(floorDiv);
    }

    const qrBox = doc.createElement('div');
    qrBox.className = 'qr-box';
    if (card.qrDataUrl.startsWith('data:image/')) {
      const img = doc.createElement('img');
      img.src = card.qrDataUrl;
      img.alt = `Table ${card.number} QR`;
      qrBox.appendChild(img);
    }
    cardDiv.appendChild(qrBox);

    const ctaDiv = doc.createElement('div');
    ctaDiv.className = 'cta';
    ctaDiv.textContent = 'Scan QR to Open Menu & Order Direct';
    cardDiv.appendChild(ctaDiv);

    const urlDiv = doc.createElement('div');
    urlDiv.className = 'url';
    urlDiv.textContent = card.targetUrl;
    cardDiv.appendChild(urlDiv);

    grid.appendChild(cardDiv);
  }

  body.appendChild(grid);
  html.appendChild(head);
  html.appendChild(body);
  doc.open();
  doc.appendChild(html);
  doc.close();

  const cleanup = () => {
    setTimeout(() => {
      if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
    }, 1200);
  };

  setTimeout(() => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      cleanup();
    }
  }, 150);

  return true;
}
