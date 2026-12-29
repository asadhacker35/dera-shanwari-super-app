// WhatsApp Admin Agent, Dera Shanwari, 27 Dec 2026.
//
// Zahid ka hukum: Admin agent WhatsApp custom number se sirf Admin ko message
// kare, order aaya, kis ne order kiya, accept mein kitni der, kitchen banne
// mein kitna time, print kis time hua. Sham Admin report mange to PDF bana
// kar de: sale, order, late, jaldi, inventory, lani wali cheez. Sirf Admin,
// Counter Waiter ko nahi.
//
// Asal raasta WhatsApp Business Platform Cloud API hai. Ye module code se jo
// ho sakta hai woh karta hai, live bhejhna tab hi hoga jab Meta taraf setup
// mukammal ho aur env secret manager se aaye. Secret code mein bilkul nahi,
// sirf env naam. Env na ho to agent saaf band rehta hai, farzi bhejhne ka
// dawa nahi, aur order flow kabhi nahi rukta: har notify fire-and-forget hai
// aur fail ho to sirf result mein wajah aati hai, order par asar nahi.
//
// Maujooda code se rishta: WhatsAppOrderBotView customer order paste/import
// ke liye hai, ye agent us se alag Admin alert/report ke liye hai. PDF wahi
// jsPDF raasta hai jo src/lib/reports.ts istemal karta hai, farq sirf itna
// ke wahan browser mein doc.save() hota hai aur yahan server par Buffer
// banta hai taake WhatsApp document message se bheja ja sake.

import crypto from 'crypto';

export type WhatsAppAdminEventType =
  | 'order_created'
  | 'order_accepted'
  | 'kitchen_ready'
  | 'bill_printed';

export type OrderLike = Record<string, unknown>;
export type InventoryLike = Record<string, unknown>;

export interface WhatsAppAdminConfig {
  configured: boolean;
  missing: string[];
  phoneNumberId: string;
  adminNumber: string;
  graphApiVersion: string;
  orderAlertTemplate: string;
  orderAlertTemplateLanguage: string;
  hasAccessToken: boolean;
  hasWebhookVerifyToken: boolean;
  hasAppSecret: boolean;
}

// Env naam hi asal contract hain. Value kabhi code, chatbox ya log mein nahi.
export const WHATSAPP_ADMIN_ENV_NAMES = [
  'WHATSAPP_CLOUD_API_TOKEN',
  'WHATSAPP_PHONE_NUMBER_ID',
  'WHATSAPP_ADMIN_NUMBER',
  'WHATSAPP_WEBHOOK_VERIFY_TOKEN',
  'WHATSAPP_APP_SECRET',
] as const;

export const WHATSAPP_ADMIN_SETUP_LIST: string[] = [
  'Meta Developer account par WhatsApp Business Platform app banao aur business verification mukammal karo.',
  'Restaurant ke liye alag custom number lo jo pehle kisi aam WhatsApp ya WhatsApp Business app par registered na ho, usay Cloud API phone number ke tor par register karo.',
  'Meta app se Phone Number ID lo aur env WHATSAPP_PHONE_NUMBER_ID mein rakho.',
  'System user ka permanent access token banao, sirf secret manager ya server env WHATSAPP_CLOUD_API_TOKEN mein rakho, code mein kabhi nahi.',
  'Admin ka asal number env WHATSAPP_ADMIN_NUMBER mein rakho aur Admin se pehle opt-in lo, yani Admin khud is number par pehla message bheje.',
  'Webhook callback URL https://<asal-domain>/api/whatsapp/admin-agent/webhook lagao, verify token env WHATSAPP_WEBHOOK_VERIFY_TOKEN mein rakho aur messages field subscribe karo.',
  'App secret env WHATSAPP_APP_SECRET mein rakho taake webhook signature jaanch ho sake.',
  '24 ghante ki customer service window se bahir alert bhejne ke liye Meta se utility template approve karwao aur us ka naam env WHATSAPP_TEMPLATE_ORDER_ALERT mein rakho. Template na ho to free-form message sirf tab jayega jab Admin ne pichhle 24 ghante mein message kiya ho.',
  'Test number par pehle aik order alert aur sham report PDF bhejh kar dekho, phir asal Admin number lagao.',
];

const ACCEPT_LATE_MINUTES = 5;

type EnvLike = Record<string, string | undefined>;

export function normalizeWhatsAppNumber(raw: unknown): string {
  let digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  // Pakistan local 03xx ko international 923xx banao, baqi jaisa hai waisa.
  if (/^03\d{9}$/.test(digits)) digits = `92${digits.slice(1)}`;
  return digits;
}

export function getWhatsAppAdminConfig(env: EnvLike = process.env): WhatsAppAdminConfig {
  const phoneNumberId = String(env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
  const adminNumber = normalizeWhatsAppNumber(env.WHATSAPP_ADMIN_NUMBER || '');
  const hasAccessToken = Boolean(String(env.WHATSAPP_CLOUD_API_TOKEN || '').trim());
  const hasWebhookVerifyToken = Boolean(
    String(env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '').trim(),
  );
  const hasAppSecret = Boolean(String(env.WHATSAPP_APP_SECRET || '').trim());

  // Ghalat value bhi band hai: phone number ID sirf number, Admin number
  // 10 se 15 digit, token/secret bohat chhota ho to setup adhoora mana jayega.
  const missing: string[] = [];
  if (!hasAccessToken || String(env.WHATSAPP_CLOUD_API_TOKEN || '').trim().length < 10) missing.push('WHATSAPP_CLOUD_API_TOKEN');
  if (!/^\d{5,20}$/.test(phoneNumberId)) missing.push('WHATSAPP_PHONE_NUMBER_ID');
  if (!/^\d{10,15}$/.test(adminNumber)) missing.push('WHATSAPP_ADMIN_NUMBER');
  if (!hasWebhookVerifyToken || String(env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '').trim().length < 8) missing.push('WHATSAPP_WEBHOOK_VERIFY_TOKEN');
  if (!hasAppSecret || String(env.WHATSAPP_APP_SECRET || '').trim().length < 8) missing.push('WHATSAPP_APP_SECRET');

  return {
    // Bhejhne ke liye token, phone number ID aur Admin number lazmi hain.
    // Webhook verify token aur app secret report mangne wale raaste ke liye
    // lazmi hain, is liye poora agent tab hi configured mana jata hai jab
    // paanchon hon.
    configured: missing.length === 0,
    missing,
    phoneNumberId,
    adminNumber,
    graphApiVersion: String(env.WHATSAPP_GRAPH_API_VERSION || 'v21.0').trim() || 'v21.0',
    orderAlertTemplate: String(env.WHATSAPP_TEMPLATE_ORDER_ALERT || '').trim(),
    orderAlertTemplateLanguage:
      String(env.WHATSAPP_TEMPLATE_ORDER_ALERT_LANGUAGE || 'en').trim() || 'en',
    hasAccessToken,
    hasWebhookVerifyToken,
    hasAppSecret,
  };
}

export function whatsAppAdminSetupError(config: WhatsAppAdminConfig): string {
  return (
    'WhatsApp Admin Agent band hai, setup mukammal nahi. Ghayab env: ' +
    `${config.missing.join(', ')}. Koi message nahi bheja gaya.`
  );
}

// Sirf Admin. Counter, Waiter, Kitchen, Rider, Manager sab band, Zahid ke
// total sale sirf Admin hukum ke mutabiq.
export function canAccessWhatsAppAdminReport(role: unknown): boolean {
  const normalized = String(role ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  return normalized === 'admin' || normalized === 'super_admin' || normalized === 'owner';
}

export function isAuthorizedAdminSender(
  fromNumber: unknown,
  config: WhatsAppAdminConfig,
): boolean {
  const from = normalizeWhatsAppNumber(fromNumber);
  return Boolean(from && config.adminNumber && from === config.adminNumber);
}

function parseTimeMs(value: unknown): number | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

const karachiClockFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Karachi',
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
});
const karachiDateKeyFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Karachi',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function formatKarachiClock(iso: unknown): string {
  const ms = parseTimeMs(iso);
  if (ms === null) return 'record mein waqt nahi';
  return karachiClockFmt.format(new Date(ms));
}

export function karachiDateKey(date: Date = new Date()): string {
  return karachiDateKeyFmt.format(date);
}

export function durationMinutes(fromIso: unknown, toIso: unknown): number | null {
  const from = parseTimeMs(fromIso);
  const to = parseTimeMs(toIso);
  if (from === null || to === null || to < from) return null;
  return Math.round(((to - from) / 60_000) * 10) / 10;
}

export function formatDurationMinutes(minutes: number | null): string {
  if (minutes === null) return 'record mein waqt nahi';
  if (minutes < 1) return '1 minute se kam';
  const rounded = Math.round(minutes);
  if (rounded < 60) return `${rounded} minute`;
  const hours = Math.floor(rounded / 60);
  const rest = rounded % 60;
  return rest ? `${hours} ghante ${rest} minute` : `${hours} ghante`;
}

function textField(order: OrderLike, keys: string[]): string {
  for (const key of keys) {
    const value = order[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function numberField(order: OrderLike, key: string): number {
  const value = Number(order[key]);
  return Number.isFinite(value) ? value : 0;
}

const CHANNEL_LABELS: Record<string, string> = {
  customer_web: 'Customer Website',
  counter_app: 'Counter POS',
  pos_walkin: 'Counter POS',
  waiter_app: 'Waiter App',
  whatsapp: 'WhatsApp',
  phone_call: 'Phone Call',
};

export function orderWhoLabel(order: OrderLike): string {
  const customer = textField(order, ['customerName']);
  const table = textField(order, ['tableLabel']);
  const server = textField(order, ['serverName', 'createdBy', 'acceptedBy']);
  const channel = CHANNEL_LABELS[String(order.channel || '')] || '';
  const parts: string[] = [];
  if (customer) parts.push(customer);
  if (table) parts.push(table);
  if (!customer && server) parts.push(server);
  if (channel) parts.push(channel);
  return parts.length ? parts.join(', ') : 'naam record mein nahi';
}

function acceptedAtOf(order: OrderLike): string {
  return textField(order, ['acceptedAt', 'autoAcceptedAt']);
}

function kitchenStartOf(order: OrderLike): string {
  return (
    textField(order, ['preparationStartedAt', 'prepStartedAt', 'kitchenSentAt']) ||
    acceptedAtOf(order)
  );
}

function printedAtOf(order: OrderLike): string {
  return textField(order, ['lastPrintedAt', 'kitchenPrintedAt']);
}

function itemsSummary(order: OrderLike): string {
  const items = Array.isArray(order.items) ? (order.items as OrderLike[]) : [];
  if (!items.length) return '';
  const names = items
    .slice(0, 6)
    .map((item) => {
      const qty = Math.max(1, Math.round(Number(item.quantity) || 1));
      const name = String(item.name || 'item').trim();
      return `${qty}x ${name}`;
    })
    .join(', ');
  return items.length > 6 ? `${names} aur ${items.length - 6} item` : names;
}

// Roman Urdu message, har waqt asal record se. Waqt record mein na ho to
// saaf likha jata hai, andaza kabhi nahi lagaya jata.
export function buildOrderEventMessage(
  order: OrderLike,
  eventType: WhatsAppAdminEventType,
): string {
  const orderNumber = textField(order, ['orderNumber']) || String(order.id || 'order');
  const who = orderWhoLabel(order);
  const total = numberField(order, 'totalPkr');
  const createdAt = textField(order, ['createdAt']);
  const acceptedAt = acceptedAtOf(order);
  const readyAt = textField(order, ['readyAt']);
  const printedAt = printedAtOf(order);

  const lines: string[] = [];
  if (eventType === 'order_created') {
    lines.push(`Naya order aaya hai. Order ${orderNumber}`);
    lines.push(`Kis ne order kiya: ${who}`);
    lines.push(`Order ka waqt: ${formatKarachiClock(createdAt)}`);
    const items = itemsSummary(order);
    if (items) lines.push(`Item: ${items}`);
    if (total > 0) lines.push(`Total: Rs ${Math.round(total).toLocaleString('en-PK')}`);
  } else if (eventType === 'order_accepted') {
    lines.push(`Order accept ho gaya. Order ${orderNumber}`);
    lines.push(`Kis ka order: ${who}`);
    lines.push(
      `Accept mein der: ${formatDurationMinutes(durationMinutes(createdAt, acceptedAt))}` +
        ` (order ${formatKarachiClock(createdAt)}, accept ${formatKarachiClock(acceptedAt)})`,
    );
  } else if (eventType === 'kitchen_ready') {
    lines.push(`Kitchen mein khana tayyar hai. Order ${orderNumber}`);
    lines.push(`Kis ka order: ${who}`);
    lines.push(
      `Kitchen banne mein time: ${formatDurationMinutes(
        durationMinutes(kitchenStartOf(order), readyAt),
      )} (tayyar ${formatKarachiClock(readyAt)})`,
    );
    const acceptMinutes = durationMinutes(createdAt, acceptedAt);
    if (acceptMinutes !== null) {
      lines.push(`Accept mein der thi: ${formatDurationMinutes(acceptMinutes)}`);
    }
  } else {
    lines.push(`Bill print ho gaya. Order ${orderNumber}`);
    lines.push(`Kis ka order: ${who}`);
    lines.push(`Print ka waqt: ${formatKarachiClock(printedAt)}`);
    if (total > 0) lines.push(`Total: Rs ${Math.round(total).toLocaleString('en-PK')}`);
  }
  return lines.join('\n');
}

export interface EveningReportOrderTiming {
  orderNumber: string;
  who: string;
  acceptMinutes: number | null;
  kitchenMinutes: number | null;
}

export interface EveningReportData {
  dateKey: string;
  generatedAtIso: string;
  totalSalePkr: number;
  refundedPkr: number;
  paidSalePkr: number;
  ordersCount: number;
  cancelledCount: number;
  avgAcceptMinutes: number | null;
  avgKitchenMinutes: number | null;
  lateAccept: EveningReportOrderTiming[];
  lateKitchen: EveningReportOrderTiming[];
  fastestKitchen: EveningReportOrderTiming | null;
  lowStock: {name: string; currentStock: number; unit: string; minThreshold: number; kami: number}[];
  bringList: {name: string; kami: number; unit: string}[];
  topItems: {name: string; qty: number; revPkr: number}[];
}

function average(values: number[]): number | null {
  if (!values.length) return null;
  return Math.round((values.reduce((s, v) => s + v, 0) / values.length) * 10) / 10;
}

export function buildEveningReportData(params: {
  orders: OrderLike[];
  inventory: InventoryLike[];
  dateKey?: string;
  now?: Date;
}): EveningReportData {
  const now = params.now ?? new Date();
  const dateKey = params.dateKey || karachiDateKey(now);
  const todays = (params.orders || []).filter((order) => {
    if (order.deletedAt) return false;
    const createdMs = parseTimeMs(order.createdAt);
    if (createdMs === null) return false;
    return karachiDateKey(new Date(createdMs)) === dateKey;
  });
  const isCancelledLike = (order: OrderLike) =>
    ['cancelled', 'rejected'].includes(String(order.status || '').toLowerCase());
  const valid = todays.filter((order) => !isCancelledLike(order));
  const cancelled = todays.filter(isCancelledLike);

  const acceptMinutesList: number[] = [];
  const kitchenMinutesList: number[] = [];
  const lateAccept: EveningReportOrderTiming[] = [];
  const lateKitchen: EveningReportOrderTiming[] = [];
  let fastestKitchen: EveningReportOrderTiming | null = null;

  for (const order of valid) {
    const acceptMinutes = durationMinutes(order.createdAt, acceptedAtOf(order));
    const kitchenMinutes = durationMinutes(kitchenStartOf(order), order.readyAt);
    if (acceptMinutes !== null) acceptMinutesList.push(acceptMinutes);
    if (kitchenMinutes !== null) kitchenMinutesList.push(kitchenMinutes);
    const timing: EveningReportOrderTiming = {
      orderNumber: textField(order, ['orderNumber']) || String(order.id || 'order'),
      who: orderWhoLabel(order),
      acceptMinutes,
      kitchenMinutes,
    };
    if (acceptMinutes !== null && acceptMinutes > ACCEPT_LATE_MINUTES) {
      lateAccept.push(timing);
    }
    // Target record mein na ho to late ka label nahi, farzi 30 minute nahi.
    const target =
      numberField(order, 'prepTargetMinutes') ||
      numberField(order, 'preparationTargetMinutes');
    if (kitchenMinutes !== null && target > 0 && kitchenMinutes > target) {
      lateKitchen.push(timing);
    }
    if (
      kitchenMinutes !== null &&
      (!fastestKitchen ||
        kitchenMinutes < (fastestKitchen.kitchenMinutes ?? Number.POSITIVE_INFINITY))
    ) {
      fastestKitchen = timing;
    }
  }
  lateAccept.sort((a, b) => (b.acceptMinutes ?? 0) - (a.acceptMinutes ?? 0));
  lateKitchen.sort((a, b) => (b.kitchenMinutes ?? 0) - (a.kitchenMinutes ?? 0));

  const lowStock = (params.inventory || [])
    .map((item) => {
      const currentStock = Number(item.currentStock);
      const minThreshold = Number(item.minThreshold);
      return {
        name: String(item.name || 'item'),
        currentStock,
        unit: String(item.unit || ''),
        minThreshold,
        kami: Math.max(0, Math.round((minThreshold - currentStock) * 100) / 100),
      };
    })
    .filter(
      (item) =>
        Number.isFinite(item.currentStock) &&
        Number.isFinite(item.minThreshold) &&
        item.currentStock <= item.minThreshold &&
        (item.minThreshold > 0 || item.currentStock < 0),
    )
    .sort((a, b) => b.kami - a.kami);

  const itemTotals = new Map<string, {name: string; qty: number; revPkr: number}>();
  for (const order of valid) {
    const items = Array.isArray(order.items) ? (order.items as OrderLike[]) : [];
    for (const item of items) {
      const name = String(item.name || 'item');
      const qty = Number(item.quantity) || 1;
      const rev =
        Number(item.lineTotalPkr) || (Number(item.unitPricePkr) || 0) * qty;
      const prev = itemTotals.get(name) || {name, qty: 0, revPkr: 0};
      prev.qty += qty;
      prev.revPkr += rev;
      itemTotals.set(name, prev);
    }
  }

  return {
    dateKey,
    generatedAtIso: now.toISOString(),
    totalSalePkr:
      valid.reduce((s, o) => s + Math.max(0, numberField(o, 'totalPkr')), 0) -
      valid.reduce((s, o) => s + Math.max(0, numberField(o, 'refundedPkr')), 0),
    refundedPkr: valid.reduce((s, o) => s + Math.max(0, numberField(o, 'refundedPkr')), 0),
    paidSalePkr: valid.reduce((s, o) => s + Math.max(0, numberField(o, 'paidPkr')), 0),
    ordersCount: valid.length,
    cancelledCount: cancelled.length,
    avgAcceptMinutes: average(acceptMinutesList),
    avgKitchenMinutes: average(kitchenMinutesList),
    lateAccept: lateAccept.slice(0, 10),
    lateKitchen: lateKitchen.slice(0, 10),
    fastestKitchen,
    lowStock: lowStock.slice(0, 20),
    bringList: lowStock
      .filter((item) => item.kami > 0)
      .map((item) => ({name: item.name, kami: item.kami, unit: item.unit})),
    topItems: Array.from(itemTotals.values())
      .sort((a, b) => b.qty - a.qty || b.revPkr - a.revPkr)
      .slice(0, 10),
  };
}

export function buildEveningReportSummaryText(report: EveningReportData): string {
  const lines = [
    `Sham report, ${report.dateKey}`,
    `Sale: Rs ${Math.round(report.totalSalePkr).toLocaleString('en-PK')} (paid Rs ${Math.round(report.paidSalePkr).toLocaleString('en-PK')})`,
    `Order: ${report.ordersCount} (cancel/reject ${report.cancelledCount})`,
    ...(report.refundedPkr > 0
      ? [`Refund: Rs ${Math.round(report.refundedPkr).toLocaleString('en-PK')} ghata kar sale upar wali hai`]
      : []),
    `Accept average der: ${formatDurationMinutes(report.avgAcceptMinutes)}, late accept ${report.lateAccept.length} order`,
    `Kitchen average time: ${formatDurationMinutes(report.avgKitchenMinutes)}, late kitchen ${report.lateKitchen.length} order`,
  ];
  if (report.fastestKitchen) {
    lines.push(
      `Sab se jaldi kitchen: order ${report.fastestKitchen.orderNumber}, ${formatDurationMinutes(report.fastestKitchen.kitchenMinutes)}`,
    );
  }
  lines.push(
    report.bringList.length
      ? `Lani wali cheez: ${report.bringList.map((i) => `${i.name} ${i.kami} ${i.unit}`.trim()).join(', ')}`
      : 'Lani wali cheez: koi nahi, stock theek hai',
  );
  lines.push('Poori tafseel PDF mein hai.');
  return lines.join('\n');
}

// Wahi jsPDF raasta jo src/lib/reports.ts mein hai, server par Buffer banta
// hai taake WhatsApp document message ja sake.
export async function buildEveningReportPdfBuffer(
  report: EveningReportData,
  restaurantName = 'Dera Shanwari',
): Promise<Buffer> {
  const {jsPDF} = await import('jspdf');
  const doc = new jsPDF();
  let y = 16;
  const line = (text: string, size = 10, bold = false) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    const wrapped = doc.splitTextToSize(text, 182) as string[];
    for (const part of wrapped) {
      if (y > 276) {
        doc.addPage();
        y = 16;
        doc.setFont('helvetica', bold ? 'bold' : 'normal');
        doc.setFontSize(size);
      }
      doc.text(part, 14, y);
      y += size * 0.55 + 2;
    }
  };

  line(`${restaurantName} - Sham Report (Admin Only)`, 15, true);
  line(
    `Date: ${report.dateKey} | Timezone: Asia/Karachi | Generated: ${formatKarachiClock(report.generatedAtIso)}`,
    9,
  );
  y += 3;

  line('1. Sale aur Order', 12, true);
  line(`Total sale: Rs ${Math.round(report.totalSalePkr).toLocaleString('en-PK')}`);
  line(`Paid sale: Rs ${Math.round(report.paidSalePkr).toLocaleString('en-PK')}`);
  line(`Order: ${report.ordersCount} | Cancel/Reject: ${report.cancelledCount}`);
  if (report.refundedPkr > 0) {
    line(`Refund: Rs ${Math.round(report.refundedPkr).toLocaleString('en-PK')} (sale mein ghata hua hai)`);
  }
  y += 2;

  line('2. Late aur Jaldi', 12, true);
  line(`Accept average der: ${formatDurationMinutes(report.avgAcceptMinutes)}`);
  line(`Kitchen average time: ${formatDurationMinutes(report.avgKitchenMinutes)}`);
  if (report.fastestKitchen) {
    line(
      `Sab se jaldi kitchen: order ${report.fastestKitchen.orderNumber} (${report.fastestKitchen.who}), ${formatDurationMinutes(report.fastestKitchen.kitchenMinutes)}`,
    );
  }
  if (report.lateAccept.length) {
    line(`Late accept order (${ACCEPT_LATE_MINUTES} minute se zyada):`, 10, true);
    for (const item of report.lateAccept) {
      line(`- ${item.orderNumber} (${item.who}): ${formatDurationMinutes(item.acceptMinutes)}`, 9);
    }
  } else {
    line('- Late accept koi nahi.');
  }
  if (report.lateKitchen.length) {
    line('Late kitchen order (target se zyada):', 10, true);
    for (const item of report.lateKitchen) {
      line(`- ${item.orderNumber} (${item.who}): ${formatDurationMinutes(item.kitchenMinutes)}`, 9);
    }
  } else {
    line('- Late kitchen koi nahi.');
  }
  y += 2;

  line('3. Sab se zyada bikne wale item', 12, true);
  if (report.topItems.length) {
    for (const item of report.topItems) {
      line(`- ${item.name}: ${item.qty} pcs, Rs ${Math.round(item.revPkr).toLocaleString('en-PK')}`, 9);
    }
  } else {
    line('- Aaj koi item sale record nahi.');
  }
  y += 2;

  line('4. Inventory aur lani wali cheez', 12, true);
  if (report.lowStock.length) {
    for (const item of report.lowStock) {
      line(
        `- KAM: ${item.name} (${item.currentStock} ${item.unit}, min ${item.minThreshold} ${item.unit}, kami ${item.kami} ${item.unit})`,
        9,
      );
    }
  } else {
    line('- Stock theek hai, kam stock koi nahi.');
  }
  if (report.bringList.length) {
    line(
      `Lani wali cheez: ${report.bringList.map((i) => `${i.name} ${i.kami} ${i.unit}`.trim()).join(', ')}`,
      10,
      true,
    );
  }

  return Buffer.from(doc.output('arraybuffer'));
}

export type WhatsAppFetch = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: unknown;
  },
) => Promise<{ok: boolean; status: number; json: () => Promise<unknown>}>;

export interface WhatsAppSendResult {
  sent: boolean;
  skipped: boolean;
  reason?: string;
  missing?: string[];
  messageId?: string;
}

interface SendDeps {
  env?: EnvLike;
  fetchImpl?: WhatsAppFetch;
}

function graphUrl(config: WhatsAppAdminConfig, pathSuffix: string): string {
  return `https://graph.facebook.com/${config.graphApiVersion}/${config.phoneNumberId}${pathSuffix}`;
}

async function postGraph(
  config: WhatsAppAdminConfig,
  env: EnvLike,
  pathSuffix: string,
  body: unknown,
  fetchImpl: WhatsAppFetch,
): Promise<WhatsAppSendResult> {
  try {
    const response = await fetchImpl(graphUrl(config, pathSuffix), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${String(env.WHATSAPP_CLOUD_API_TOKEN || '').trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    const payload = (await response.json().catch(() => null)) as
      | {messages?: {id?: string}[]; error?: {message?: string}}
      | null;
    if (!response.ok) {
      return {
        sent: false,
        skipped: false,
        reason: `WhatsApp Cloud API ne mana kiya (HTTP ${response.status}): ${payload?.error?.message || 'wajah nahi mili'}`,
      };
    }
    return {sent: true, skipped: false, messageId: payload?.messages?.[0]?.id};
  } catch (err) {
    return {
      sent: false,
      skipped: false,
      reason: `WhatsApp message nahi gaya: ${err instanceof Error ? err.message : 'network masla'}`,
    };
  }
}

export async function sendWhatsAppAdminText(
  text: string,
  deps: SendDeps & {templateParams?: string[]} = {},
): Promise<WhatsAppSendResult> {
  const env = deps.env ?? process.env;
  const config = getWhatsAppAdminConfig(env);
  if (!config.configured) {
    return {
      sent: false,
      skipped: true,
      reason: whatsAppAdminSetupError(config),
      missing: config.missing,
    };
  }
  const fetchImpl = deps.fetchImpl ?? (globalThis.fetch as unknown as WhatsAppFetch);
  if (config.orderAlertTemplate && deps.templateParams?.length) {
    // Template parameter mein newline nahi ja sakta, is liye params alag
    // saaf hisse hote hain. Template Meta se approve hona lazmi hai.
    return postGraph(
      config,
      env,
      '/messages',
      {
        messaging_product: 'whatsapp',
        to: config.adminNumber,
        type: 'template',
        template: {
          name: config.orderAlertTemplate,
          language: {code: config.orderAlertTemplateLanguage},
          components: [
            {
              type: 'body',
              parameters: deps.templateParams.map((value) => ({
                type: 'text',
                text: value.replace(/\s+/g, ' ').trim().slice(0, 200),
              })),
            },
          ],
        },
      },
      fetchImpl,
    );
  }
  return postGraph(
    config,
    env,
    '/messages',
    {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: config.adminNumber,
      type: 'text',
      text: {preview_url: false, body: text.slice(0, 4096)},
    },
    fetchImpl,
  );
}

export async function sendWhatsAppAdminPdf(
  pdf: Buffer,
  fileName: string,
  caption: string,
  deps: SendDeps = {},
): Promise<WhatsAppSendResult> {
  const env = deps.env ?? process.env;
  const config = getWhatsAppAdminConfig(env);
  if (!config.configured) {
    return {
      sent: false,
      skipped: true,
      reason: whatsAppAdminSetupError(config),
      missing: config.missing,
    };
  }
  const fetchImpl = deps.fetchImpl ?? (globalThis.fetch as unknown as WhatsAppFetch);
  try {
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', 'application/pdf');
    form.append(
      'file',
      new Blob([new Uint8Array(pdf)], {type: 'application/pdf'}),
      fileName,
    );
    const upload = await fetchImpl(graphUrl(config, '/media'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${String(env.WHATSAPP_CLOUD_API_TOKEN || '').trim()}`,
      },
      body: form,
    });
    const uploadPayload = (await upload.json().catch(() => null)) as
      | {id?: string; error?: {message?: string}}
      | null;
    if (!upload.ok || !uploadPayload?.id) {
      return {
        sent: false,
        skipped: false,
        reason: `PDF upload nahi hua (HTTP ${upload.status}): ${uploadPayload?.error?.message || 'media id nahi mila'}`,
      };
    }
    return postGraph(
      config,
      env,
      '/messages',
      {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: config.adminNumber,
        type: 'document',
        document: {
          id: uploadPayload.id,
          filename: fileName,
          caption: caption.slice(0, 1024),
        },
      },
      fetchImpl,
    );
  } catch (err) {
    return {
      sent: false,
      skipped: false,
      reason: `PDF nahi gaya: ${err instanceof Error ? err.message : 'network masla'}`,
    };
  }
}

const notifiedEvents = new Map<string, number>();

// Order flow ki hifazat: ye function kabhi throw nahi karta aur caller isay
// await kiye baghair chalata hai, is liye message fail ho to order nahi
// rukta. Aik hi event dobara aaye to duplicate message rokta hai.
export async function notifyAdminOrderEvent(
  order: OrderLike,
  eventType: WhatsAppAdminEventType,
  deps: SendDeps = {},
): Promise<WhatsAppSendResult & {message: string; duplicate?: boolean}> {
  const message = buildOrderEventMessage(order, eventType);
  try {
    const stamp =
      eventType === 'order_created'
        ? textField(order, ['createdAt'])
        : eventType === 'order_accepted'
          ? acceptedAtOf(order)
          : eventType === 'kitchen_ready'
            ? textField(order, ['readyAt'])
            : printedAtOf(order);
    const dedupKey = `${String(order.id || order.orderNumber || '')}:${eventType}:${stamp}`;
    const nowMs = Date.now();
    for (const [key, at] of notifiedEvents) {
      if (nowMs - at > 24 * 60 * 60 * 1000) notifiedEvents.delete(key);
    }
    if (notifiedEvents.has(dedupKey)) {
      return {sent: false, skipped: true, duplicate: true, reason: 'Ye event pehle bhejha ja chuka hai.', message};
    }
    notifiedEvents.set(dedupKey, nowMs);

    const orderNumber = textField(order, ['orderNumber']) || String(order.id || 'order');
    const result = await sendWhatsAppAdminText(message, {
      ...deps,
      templateParams: [
        orderNumber,
        orderWhoLabel(order),
        `Rs ${Math.round(numberField(order, 'totalPkr')).toLocaleString('en-PK')}`,
        formatKarachiClock(stamp || order.createdAt),
      ],
    });
    if (!result.sent) {
      // Fail ya band haalat mein dedup hata do taake setup ke baad dobara
      // koshish ho sake, lekin order par koi asar nahi.
      notifiedEvents.delete(dedupKey);
      console.warn('[WhatsAppAdminAgent] message nahi gaya:', result.reason);
    }
    return {...result, message};
  } catch (err) {
    console.warn(
      '[WhatsAppAdminAgent] notify fail, order mehfooz hai:',
      err instanceof Error ? err.message : err,
    );
    return {
      sent: false,
      skipped: false,
      reason: 'WhatsApp notify fail hua, order par asar nahi.',
      message,
    };
  }
}

export function isAdminReportRequest(text: unknown): boolean {
  const normalized = String(text ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return false;
  return /\b(report|sale|hisaab|hisab|inventory|stock)\b/.test(normalized) || /رپورٹ|سیل|انوینٹری/.test(normalized);
}

export function verifyWhatsAppWebhookChallenge(params: {
  mode?: string;
  token?: string;
  challenge?: string;
  env?: EnvLike;
}): {ok: boolean; challenge?: string; reason?: string} {
  const env = params.env ?? process.env;
  const expected = String(env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '').trim();
  if (!expected) {
    return {ok: false, reason: 'WHATSAPP_WEBHOOK_VERIFY_TOKEN set nahi hai.'};
  }
  if (params.mode !== 'subscribe' || params.token !== expected) {
    return {ok: false, reason: 'Webhook verify token match nahi hua.'};
  }
  return {ok: true, challenge: String(params.challenge ?? '')};
}

export function verifyWhatsAppWebhookSignature(params: {
  rawBody: Buffer | string;
  signatureHeader?: string;
  env?: EnvLike;
}): boolean {
  const env = params.env ?? process.env;
  const appSecret = String(env.WHATSAPP_APP_SECRET || '').trim();
  if (!appSecret || !params.signatureHeader) return false;
  const expected =
    'sha256=' +
    crypto
      .createHmac('sha256', appSecret)
      .update(params.rawBody)
      .digest('hex');
  const given = Buffer.from(params.signatureHeader);
  const wanted = Buffer.from(expected);
  return given.length === wanted.length && crypto.timingSafeEqual(given, wanted);
}

export interface WhatsAppWebhookDeps extends SendDeps {
  loadReportData: () => Promise<{orders: OrderLike[]; inventory: InventoryLike[]}>;
  now?: Date;
}

export interface WhatsAppWebhookResult {
  handled: boolean;
  action: 'report_sent' | 'report_failed' | 'ignored_non_admin' | 'ignored_not_report' | 'ignored_no_message';
  reason?: string;
  report?: EveningReportData;
}

// Webhook par sirf Admin number ki report darkhwast par PDF jata hai.
// Counter ya Waiter number se aaye to koi data nahi milta aur jawab bhi
// nahi jata, taake sale hisaab bahir na nikle.
export async function handleWhatsAppAdminWebhook(
  payload: unknown,
  deps: WhatsAppWebhookDeps,
): Promise<WhatsAppWebhookResult> {
  const env = deps.env ?? process.env;
  const config = getWhatsAppAdminConfig(env);
  const root = (payload ?? {}) as Record<string, unknown>;
  const entries = Array.isArray(root.entry) ? (root.entry as Record<string, unknown>[]) : [];

  let sawMessage = false;
  let sawAdminMessage = false;
  for (const entry of entries) {
    const changes = Array.isArray(entry.changes)
      ? (entry.changes as Record<string, unknown>[])
      : [];
    for (const change of changes) {
      const value = (change.value ?? {}) as Record<string, unknown>;
      const messages = Array.isArray(value.messages)
        ? (value.messages as Record<string, unknown>[])
        : [];
      for (const message of messages) {
        sawMessage = true;
        const from = String(message.from || '');
        const textBody = String(
          ((message.text ?? {}) as Record<string, unknown>).body || '',
        );
        // Pehla message ghair Admin ka ho to baad wala Admin message na
        // chhoote, saare message dekho. Ghair Admin ko jawab phir bhi nahi.
        if (!isAuthorizedAdminSender(from, config)) continue;
        sawAdminMessage = true;
        if (!isAdminReportRequest(textBody)) continue;
        if (!config.configured) {
          return {
            handled: true,
            action: 'report_failed',
            reason: whatsAppAdminSetupError(config),
          };
        }
        const data = await deps.loadReportData();
        const report = buildEveningReportData({
          orders: data.orders,
          inventory: data.inventory,
          now: deps.now,
        });
        const pdf = await buildEveningReportPdfBuffer(report);
        const summary = buildEveningReportSummaryText(report);
        const sent = await sendWhatsAppAdminPdf(
          pdf,
          `dera-shanwari-sham-report-${report.dateKey}.pdf`,
          summary,
          deps,
        );
        return {
          handled: true,
          action: sent.sent ? 'report_sent' : 'report_failed',
          reason: sent.reason,
          report,
        };
      }
    }
  }
  if (sawMessage && !sawAdminMessage) {
    return {
      handled: true,
      action: 'ignored_non_admin',
      reason: 'Bhejne wala Admin number nahi hai, report nahi di gayi.',
    };
  }
  if (sawAdminMessage) {
    return {
      handled: true,
      action: 'ignored_not_report',
      reason: 'Admin message report darkhwast nahi hai.',
    };
  }
  return {handled: false, action: 'ignored_no_message', reason: 'Webhook mein message nahi mila.'};
}
