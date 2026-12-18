import React, {useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ClipboardPaste,
  ExternalLink,
  MapPin,
  MessageCircle,
  Plus,
  Printer,
  Send,
  Sparkles,
  Trash2,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import {useAdminData} from '../context/AdminDataContext';
import {
  formatKarachiTime,
  formatPkr,
  generateOrderNumber,
  normalizePkPhone,
  sanitizeId,
  toWhatsAppNumber,
} from '../lib/format';
import {buildGoogleMapsUrl} from '../lib/locationSharing';
import {parseWhatsAppOrderText, type ParsedWhatsAppOrder} from '../lib/whatsappOrderParser';
import type {AdminTab, CustomerRecord, OrderLineItem, OrderRecord, OrderType} from '../types';

interface BotMessageEntry {
  id: string;
  createdAt: string;
  rawText: string;
  status: 'created' | 'draft' | 'error';
  order?: OrderRecord;
  customerAction?: 'created' | 'updated' | 'skipped';
  draft?: ParsedWhatsAppOrder;
  noteText: string;
}

const SAMPLE_WHATSAPP_ORDER = `*DERA SHANWARI — NEW ORDER*
Order #: WA-4821-709
Type: DELIVERY
Name: Bilal Ahmed
Phone: 03001234567
Address: House 14, Street 5, Gulshan Block 4
Landmark: Near Al-Noor Masjid
GPS Pin: https://www.google.com/maps?q=24.9204,67.0882

*Items:*
- 1x Special Mutton Karahi (Half) @ Rs 2,300 = Rs 2,300
- 3x Garlic Naan @ Rs 80 = Rs 240

Subtotal: Rs 2,540
Delivery Fee: Rs 150
*Total: Rs 2,690*
Payment: Cash on Delivery
Note: Spice: Medium · Make fresh`;

export const WhatsAppOrderBotView: React.FC<{onNavigate?: (tab: AdminTab) => void}> = ({onNavigate}) => {
  const {
    user,
    customers,
    menuItems,
    tables,
    orders,
    settings,
    safeSetDoc,
    safeUpdateDoc,
    printOrderReceipts,
    playAlertSound,
    pushToast,
  } = useAdminData();

  const [pasteInput, setPasteInput] = useState('');
  const [autoCreateOnPaste, setAutoCreateOnPaste] = useState(true);
  const [autoAcceptIntoKitchen, setAutoAcceptIntoKitchen] = useState(true);
  const [autoPrintOnBotCreate, setAutoPrintOnBotCreate] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [chatFeed, setChatFeed] = useState<BotMessageEntry[]>([]);
  const [extraItemId, setExtraItemId] = useState('');
  const pasteBoxRef = useRef<HTMLTextAreaElement | null>(null);

  const recentWaOrders = useMemo(
    () => orders.filter((o) => o.channel === 'whatsapp').slice(0, 8),
    [orders],
  );

  const commitParsedOrderToSystem = async (
    parsed: ParsedWhatsAppOrder,
    rawText: string,
  ): Promise<{order: OrderRecord; customerAction: 'created' | 'updated' | 'skipped'}> => {
    const nowIso = new Date().toISOString();
    const normPhone =
      parsed.customerPhone && !/^table-/i.test(parsed.customerPhone)
        ? normalizePkPhone(parsed.customerPhone)
        : '';

    let customerId: string | undefined;
    let customerAction: 'created' | 'updated' | 'skipped' = 'skipped';

    if (normPhone.length >= 7) {
      const custId = `cust_${sanitizeId(normPhone)}`;
      const existingCust = customers.find(
        (c) => c.id === custId || (c.phone && normalizePkPhone(c.phone) === normPhone),
      );
      customerId = existingCust?.id || custId;
      customerAction = existingCust ? 'updated' : 'created';

      const custRecord: Record<string, unknown> = {
        id: customerId,
        phone: normPhone,
        name: (parsed.customerName || existingCust?.name || 'WhatsApp Customer').trim().slice(0, 120),
        address: (parsed.deliveryAddress || existingCust?.address || '').trim().slice(0, 400),
        totalOrders: (existingCust?.totalOrders || 0) + 1,
        khataBalancePkr: existingCust?.khataBalancePkr || 0,
        source: existingCust?.source || 'whatsapp',
        lastOrderAt: nowIso,
        updatedAt: nowIso,
      };
      if (parsed.deliveryInstructions) {
        custRecord.deliveryInstructions = parsed.deliveryInstructions.slice(0, 300);
      }
      if (typeof parsed.deliveryLat === 'number' && typeof parsed.deliveryLng === 'number') {
        custRecord.lastLat = parsed.deliveryLat;
        custRecord.lastLng = parsed.deliveryLng;
        custRecord.locationMapUrl = buildGoogleMapsUrl(parsed.deliveryLat, parsed.deliveryLng);
        custRecord.locationUpdatedAt = nowIso;
      } else if (parsed.locationMapUrl) {
        custRecord.locationMapUrl = parsed.locationMapUrl.slice(0, 400);
      }

      await safeSetDoc('customers', customerId, custRecord as unknown as CustomerRecord & Record<string, unknown>);
    }

    const orderId = sanitizeId(`wa_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
    const orderNumber = parsed.orderNumber || generateOrderNumber().replace(/^DS-/, 'WA-');
    const items: OrderLineItem[] =
      parsed.items.length > 0
        ? parsed.items
        : [
            {
              lineId: `wa_line_${Date.now()}`,
              itemId: 'wa_custom_order',
              name: 'WhatsApp Custom Order',
              unitPricePkr: parsed.totalPkr || 0,
              quantity: 1,
              lineTotalPkr: parsed.totalPkr || 0,
              addedAt: nowIso,
            },
          ];

    const subtotalPkr = items.reduce((s, i) => s + (i.lineTotalPkr || 0), 0);
    const deliveryFeePkr = parsed.orderType === 'delivery' ? Math.max(0, parsed.deliveryFeePkr || 0) : 0;
    const taxPkr = Math.max(0, parsed.taxPkr || 0);
    const totalPkr = Math.max(0, subtotalPkr + deliveryFeePkr + taxPkr);

    let matchedTable = undefined;
    if (parsed.orderType === 'dine_in' && parsed.tableLabel) {
      const cleanedTbl = parsed.tableLabel.toLowerCase().replace(/^table\s*/i, '').trim();
      matchedTable = tables.find(
        (tb) =>
          tb.number.toLowerCase() === cleanedTbl ||
          `table ${tb.number}`.toLowerCase() === parsed.tableLabel?.toLowerCase(),
      );
    }

    const initialStatus: OrderRecord['status'] = autoAcceptIntoKitchen ? 'accepted' : 'pending';
    const isDigital = /easypaisa|jazzcash|bank/i.test(parsed.paymentMethod) && Boolean(parsed.transactionId);

    const orderRecord: OrderRecord = {
      id: orderId,
      orderNumber,
      idempotencyKey: orderId,
      channel: 'whatsapp',
      orderType: parsed.orderType,
      status: initialStatus,
      tableId: matchedTable?.id,
      tableLabel: parsed.orderType === 'dine_in' ? parsed.tableLabel || 'Table 1' : undefined,
      customerId,
      customerName: (parsed.customerName || 'WhatsApp Customer').slice(0, 120),
      customerPhone: normPhone || parsed.customerPhone || '',
      deliveryAddress: parsed.orderType === 'delivery' ? parsed.deliveryAddress.slice(0, 400) : undefined,
      deliveryLat: parsed.deliveryLat,
      deliveryLng: parsed.deliveryLng,
      locationMapUrl: parsed.locationMapUrl,
      deliveryInstructions: parsed.deliveryInstructions,
      items,
      subtotalPkr,
      discountPkr: 0,
      taxPkr,
      deliveryFeePkr,
      extraChargesPkr: 0,
      totalPkr,
      paidPkr: 0,
      paymentMethod: parsed.paymentMethod || 'Cash on Delivery',
      paymentStatus: isDigital ? 'partial' : 'unpaid',
      transactionId: parsed.transactionId,
      notes: parsed.notes || `Imported via WhatsApp Bot (${rawText.slice(0, 80)})`,
      preparationStartedAt: autoAcceptIntoKitchen ? nowIso : undefined,
      preparationTargetMinutes: settings.prepTargetMinutes || 20,
      createdBy: user?.email || 'whatsapp-bot',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await safeSetDoc('orders', orderId, orderRecord as unknown as Record<string, unknown>);
    await safeSetDoc(`orders/${orderId}/events`, `evt_${Date.now()}`, {
      action: 'whatsapp_bot_created',
      toStatus: initialStatus,
      note: `Auto-created from pasted WhatsApp order (${items.length} items)`,
      actorEmail: user?.email || 'whatsapp-bot',
      createdAt: nowIso,
    });

    if (matchedTable) {
      await safeUpdateDoc('tables', matchedTable.id, {
        status: 'occupied',
        activeOrderId: orderId,
      });
    }

    playAlertSound('new_order');
    if (autoPrintOnBotCreate) {
      void printOrderReceipts(orderRecord, 'both');
    }

    pushToast(
      'success',
      `Order #${orderRecord.orderNumber} & Customer ${orderRecord.customerName} created automatically!`,
    );

    return {order: orderRecord, customerAction};
  };

  const processPastedText = async (textToParse: string, allowAutoCommit = true) => {
    const clean = textToParse.trim();
    if (!clean) {
      pushToast('warning', 'Paste a customer WhatsApp order message first.');
      return;
    }
    setProcessing(true);
    const parsed = parseWhatsAppOrderText(clean, menuItems, settings.defaultDeliveryFeePkr || 150);
    const entryId = `bot_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    const canAutoCreate =
      allowAutoCommit &&
      autoCreateOnPaste &&
      parsed.items.length > 0 &&
      (parsed.orderType === 'dine_in' ||
        (Boolean(parsed.customerName.trim()) &&
          (Boolean(parsed.customerPhone.trim()) || parsed.orderType === 'takeaway')));

    if (canAutoCreate) {
      try {
        const {order, customerAction} = await commitParsedOrderToSystem(parsed, clean);
        setChatFeed((prev) => [
          {
            id: entryId,
            createdAt: new Date().toISOString(),
            rawText: clean,
            status: 'created',
            order,
            customerAction,
            noteText: `Auto-created Order #${order.orderNumber} for ${order.customerName} (${formatPkr(order.totalPkr)})`,
          },
          ...prev,
        ]);
        setPasteInput('');
      } catch (err) {
        setChatFeed((prev) => [
          {
            id: entryId,
            createdAt: new Date().toISOString(),
            rawText: clean,
            status: 'draft',
            draft: parsed,
            noteText:
              err instanceof Error
                ? `Auto-save paused (${err.message}) — review & click Confirm below.`
                : 'Review parsed order & click Confirm below.',
          },
          ...prev,
        ]);
      } finally {
        setProcessing(false);
      }
      return;
    }

    setChatFeed((prev) => [
      {
        id: entryId,
        createdAt: new Date().toISOString(),
        rawText: clean,
        status: 'draft',
        draft: parsed,
        noteText:
          parsed.warnings.length > 0
            ? `Parsed with ${parsed.warnings.length} item(s) to double-check — edit if needed & click Confirm.`
            : 'Parsed preview ready — click Confirm to create Customer & Order.',
      },
      ...prev,
    ]);
    setPasteInput('');
    setProcessing(false);
  };

  const handlePasteFromClipboard = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (!clip.trim()) {
        pushToast('warning', 'Clipboard is empty — copy the customer WhatsApp order first.');
        return;
      }
      await processPastedText(clip, true);
    } catch {
      pasteBoxRef.current?.focus();
      pushToast('info', 'Tap the box below and paste (Ctrl+V / Paste) — Bot will auto-run!');
    }
  };

  const updateDraft = (entryId: string, updater: (prev: ParsedWhatsAppOrder) => ParsedWhatsAppOrder) => {
    setChatFeed((prev) =>
      prev.map((entry) => {
        if (entry.id !== entryId || !entry.draft) return entry;
        const nextDraft = updater(entry.draft);
        const subtotal = nextDraft.items.reduce((s, i) => s + i.lineTotalPkr, 0);
        const fee = nextDraft.orderType === 'delivery' ? nextDraft.deliveryFeePkr : 0;
        return {
          ...entry,
          draft: {
            ...nextDraft,
            subtotalPkr: subtotal,
            deliveryFeePkr: fee,
            totalPkr: Math.max(0, subtotal + fee + nextDraft.taxPkr),
          },
        };
      }),
    );
  };

  const handleConfirmDraft = async (entry: BotMessageEntry) => {
    if (!entry.draft) return;
    setProcessing(true);
    try {
      const {order, customerAction} = await commitParsedOrderToSystem(entry.draft, entry.rawText);
      setChatFeed((prev) =>
        prev.map((e) =>
          e.id === entry.id
            ? {
                ...e,
                status: 'created',
                order,
                customerAction,
                draft: undefined,
                noteText: `Confirmed & created Order #${order.orderNumber} for ${order.customerName} (${formatPkr(order.totalPkr)})`,
              }
            : e,
        ),
      );
    } finally {
      setProcessing(false);
    }
  };

  const sendCustomerConfirmationWa = (order: OrderRecord) => {
    const waTarget = toWhatsAppNumber(order.customerPhone || '');
    if (!waTarget) {
      pushToast('warning', 'Customer phone number not available for WhatsApp reply.');
      return;
    }
    const msg = [
      `Assalam-o-Alaikum ${order.customerName || ''},`,
      `Your *${settings.name}* order *#${order.orderNumber}* is CONFIRMED!`,
      `Total: ${formatPkr(order.totalPkr)} (${order.paymentMethod})`,
      order.orderType === 'delivery' && order.deliveryAddress ? `Delivery to: ${order.deliveryAddress}` : '',
      `Thank you for ordering from ${settings.name}!`,
    ]
      .filter(Boolean)
      .join('\n');
    const link = document.createElement('a');
    link.href = `https://wa.me/${waTarget}?text=${encodeURIComponent(msg)}`;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.click();
  };

  return (
    <div className="space-y-5">
      {/* Top Bot Header & Automation Controls */}
      <div className="glass-panel rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <Bot className="w-5 h-5 text-emerald-400" />
              <span>WhatsApp Order Auto-Bot (Copy-Paste → Auto Customer &amp; Order)</span>
            </h2>
            <p className="text-xs text-slate-400 max-w-2xl">
              Copy any order sent from your Customer Website on WhatsApp and paste it below. The bot automatically extracts the customer&apos;s Name, Phone, Address, GPS pin, Items &amp; Total — saving the customer profile and creating the live kitchen order in one step.
            </p>
          </div>

          <div className="flex flex-wrap gap-2 text-xs">
            <button
              type="button"
              onClick={handlePasteFromClipboard}
              disabled={processing}
              className="px-4 py-2.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <ClipboardPaste className="w-4 h-4" />
              <span>Paste from Clipboard &amp; Run Bot</span>
            </button>
            <button
              type="button"
              onClick={() => setPasteInput(SAMPLE_WHATSAPP_ORDER)}
              className="px-3 py-2.5 rounded-xl bg-slate-900 border border-slate-700 hover:border-cyan-400/50 text-cyan-200 font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Load Sample Order</span>
            </button>
          </div>
        </div>

        {/* Automation Toggles */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          <label className="clay-card rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2 cursor-pointer">
            <span className="text-slate-200 font-medium">Auto-Create Immediately on Paste</span>
            <input
              type="checkbox"
              checked={autoCreateOnPaste}
              onChange={(e) => setAutoCreateOnPaste(e.target.checked)}
              className="w-4 h-4 accent-emerald-400"
            />
          </label>
          <label className="clay-card rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2 cursor-pointer">
            <span className="text-slate-200 font-medium">Auto-Accept Directly to Kitchen (KDS)</span>
            <input
              type="checkbox"
              checked={autoAcceptIntoKitchen}
              onChange={(e) => setAutoAcceptIntoKitchen(e.target.checked)}
              className="w-4 h-4 accent-cyan-400"
            />
          </label>
          <label className="clay-card rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2 cursor-pointer">
            <span className="text-slate-200 font-medium">Auto-Print Receipt &amp; KOT</span>
            <input
              type="checkbox"
              checked={autoPrintOnBotCreate}
              onChange={(e) => setAutoPrintOnBotCreate(e.target.checked)}
              className="w-4 h-4 accent-amber-400"
            />
          </label>
        </div>

        {/* Paste Box */}
        <div className="space-y-2">
          <textarea
            ref={pasteBoxRef}
            rows={5}
            value={pasteInput}
            onChange={(e) => setPasteInput(e.target.value)}
            onPaste={(e) => {
              if (!autoCreateOnPaste) return;
              const pasted = e.clipboardData?.getData('text');
              if (pasted && pasted.trim()) {
                e.preventDefault();
                void processPastedText(pasted, true);
              }
            }}
            placeholder="Paste WhatsApp order message here (Ctrl+V or long-press Paste)... With Auto-Create ON, pasting automatically creates the Customer & Order!"
            className="w-full px-4 py-3 rounded-2xl bg-slate-950 border border-slate-800 focus:border-emerald-400/60 text-xs text-white placeholder:text-slate-500 font-mono leading-relaxed focus:outline-none"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-slate-400">
              Supports Website WhatsApp orders AND normal typed WhatsApp orders (e.g. Name, 03XX-XXXXXXX, Address, 2x Chicken Karahi).
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={processing || !pasteInput.trim()}
                onClick={() => void processPastedText(pasteInput, false)}
                className="px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs font-semibold text-slate-200 cursor-pointer disabled:opacity-50"
              >
                Preview First
              </button>
              <button
                type="button"
                disabled={processing || !pasteInput.trim()}
                onClick={() => void processPastedText(pasteInput, true)}
                className="px-4 py-2 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-slate-950 font-bold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{processing ? 'Processing...' : 'Create Customer & Order'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Main Grid: Bot Conversation Stream + Recent WhatsApp Orders */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Bot Stream */}
        <div className="lg:col-span-8 space-y-4">
          {chatFeed.length === 0 ? (
            <div className="glass-panel rounded-2xl py-14 px-6 text-center space-y-2">
              <Bot className="w-10 h-10 text-emerald-400/70 mx-auto" />
              <div className="text-sm font-bold text-white">WhatsApp Order Bot Ready</div>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                Paste any WhatsApp order above (or click &ldquo;Load Sample Order&rdquo;) to watch the bot automatically create the Customer profile, GPS pin, and live Kitchen order.
              </p>
            </div>
          ) : (
            chatFeed.map((entry) => (
              <div key={entry.id} className="glass-panel rounded-2xl p-5 space-y-4">
                {/* User Pasted Bubble */}
                <div className="rounded-2xl bg-cyan-500/10 border border-cyan-400/25 p-3.5 text-[11px] font-mono text-slate-200 whitespace-pre-wrap">
                  <div className="text-[10px] font-sans font-bold uppercase tracking-wider text-cyan-300 mb-1">
                    Pasted WhatsApp Message · {formatKarachiTime(entry.createdAt)}
                  </div>
                  {entry.rawText}
                </div>

                {/* Bot Reply Card */}
                {entry.status === 'created' && entry.order ? (
                  <div className="rounded-2xl bg-emerald-950/35 border border-emerald-500/40 p-4 space-y-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-bold text-emerald-300 text-sm">
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        <span>Order #{entry.order.orderNumber} Created!</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {entry.customerAction === 'created' && (
                          <span className="px-2.5 py-0.5 rounded-full bg-cyan-500/20 text-cyan-200 text-[10px] font-bold inline-flex items-center gap-1">
                            <UserPlus className="w-3 h-3" />
                            <span>New Customer Saved</span>
                          </span>
                        )}
                        {entry.customerAction === 'updated' && (
                          <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-200 text-[10px] font-bold inline-flex items-center gap-1">
                            <UserCheck className="w-3 h-3" />
                            <span>Customer Profile Updated</span>
                          </span>
                        )}
                        <span className="px-2.5 py-0.5 rounded-full bg-slate-800 text-white text-[10px] font-bold uppercase">
                          {entry.order.status}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-slate-300 bg-slate-950/60 rounded-xl p-3 border border-slate-800">
                      <div>
                        <span className="text-slate-400">Customer:</span>{' '}
                        <strong className="text-white">{entry.order.customerName}</strong>
                      </div>
                      <div>
                        <span className="text-slate-400">Phone:</span>{' '}
                        <strong className="font-mono text-cyan-300">{entry.order.customerPhone || '—'}</strong>
                      </div>
                      <div>
                        <span className="text-slate-400">Type:</span>{' '}
                        <strong className="text-white uppercase">
                          {entry.order.orderType}
                          {entry.order.tableLabel ? ` · ${entry.order.tableLabel}` : ''}
                        </strong>
                      </div>
                      <div>
                        <span className="text-slate-400">Payment:</span>{' '}
                        <strong className="text-white">{entry.order.paymentMethod}</strong>
                      </div>
                      {entry.order.deliveryAddress && (
                        <div className="sm:col-span-2">
                          <span className="text-slate-400">Address:</span>{' '}
                          <span className="text-white">{entry.order.deliveryAddress}</span>
                        </div>
                      )}
                      {entry.order.locationMapUrl && (
                        <div className="sm:col-span-2">
                          <a
                            href={entry.order.locationMapUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-cyan-300 hover:underline font-semibold"
                          >
                            <MapPin className="w-3.5 h-3.5" />
                            <span>Open Customer GPS Pin</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        </div>
                      )}
                    </div>

                    <div className="space-y-1">
                      {entry.order.items.map((li) => (
                        <div key={li.lineId} className="flex justify-between text-slate-200">
                          <span>
                            {li.quantity}x {li.name}
                          </span>
                          <span className="font-mono tabular-nums">{formatPkr(li.lineTotalPkr)}</span>
                        </div>
                      ))}
                      <div className="flex justify-between font-bold text-emerald-300 pt-1.5 border-t border-emerald-500/25 text-sm">
                        <span>Total (incl. delivery {formatPkr(entry.order.deliveryFeePkr)})</span>
                        <span className="tabular-nums">{formatPkr(entry.order.totalPkr)}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => void printOrderReceipts(entry.order!, 'both')}
                        className="px-3 py-2 rounded-xl bg-cyan-400 text-slate-950 font-bold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>Print Receipt &amp; KOT</span>
                      </button>
                      {entry.order.customerPhone && (
                        <button
                          type="button"
                          onClick={() => sendCustomerConfirmationWa(entry.order!)}
                          className="px-3 py-2 rounded-xl bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          <span>Send Confirmation Reply</span>
                        </button>
                      )}
                      {onNavigate && (
                        <>
                          <button
                            type="button"
                            onClick={() => onNavigate('orders')}
                            className="px-3 py-2 rounded-xl bg-slate-800 text-slate-200 font-semibold cursor-pointer"
                          >
                            Open Orders
                          </button>
                          <button
                            type="button"
                            onClick={() => onNavigate('customers')}
                            className="px-3 py-2 rounded-xl bg-slate-800 text-slate-200 font-semibold cursor-pointer"
                          >
                            Open Customers
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ) : entry.draft ? (
                  <div className="rounded-2xl bg-amber-950/25 border border-amber-400/40 p-4 space-y-3 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="font-bold text-amber-200 flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        <span>{entry.noteText}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setChatFeed((prev) => prev.filter((e) => e.id !== entry.id))}
                        className="text-slate-400 hover:text-rose-300"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    {entry.draft.warnings.length > 0 && (
                      <ul className="list-disc ps-5 text-amber-300 space-y-0.5">
                        {entry.draft.warnings.map((w, idx) => (
                          <li key={idx}>{w}</li>
                        ))}
                      </ul>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        type="text"
                        value={entry.draft.customerName}
                        onChange={(e) =>
                          updateDraft(entry.id, (d) => ({...d, customerName: e.target.value}))
                        }
                        placeholder="Customer Name"
                        className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
                      />
                      <input
                        type="tel"
                        value={entry.draft.customerPhone}
                        onChange={(e) =>
                          updateDraft(entry.id, (d) => ({...d, customerPhone: e.target.value}))
                        }
                        placeholder="Phone (03XXXXXXXXX)"
                        className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white font-mono"
                      />
                      <select
                        value={entry.draft.orderType}
                        onChange={(e) =>
                          updateDraft(entry.id, (d) => ({
                            ...d,
                            orderType: e.target.value as OrderType,
                          }))
                        }
                        className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
                      >
                        <option value="delivery">Delivery</option>
                        <option value="takeaway">Takeaway</option>
                        <option value="dine_in">Dine-In</option>
                      </select>
                    </div>

                    {entry.draft.orderType === 'delivery' && (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <input
                          type="text"
                          value={entry.draft.deliveryAddress}
                          onChange={(e) =>
                            updateDraft(entry.id, (d) => ({...d, deliveryAddress: e.target.value}))
                          }
                          placeholder="Delivery Address"
                          className="sm:col-span-2 px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
                        />
                        <input
                          type="number"
                          min={0}
                          value={entry.draft.deliveryFeePkr}
                          onChange={(e) =>
                            updateDraft(entry.id, (d) => ({
                              ...d,
                              deliveryFeePkr: Math.max(0, Number(e.target.value) || 0),
                            }))
                          }
                          placeholder="Delivery Fee PKR"
                          className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white font-mono"
                        />
                      </div>
                    )}

                    {/* Editable Items List */}
                    <div className="space-y-1.5 bg-slate-950/70 rounded-xl p-3 border border-slate-800">
                      <div className="font-bold text-slate-300">Extracted Items</div>
                      {entry.draft.items.map((li, idx) => (
                        <div key={li.lineId} className="flex items-center justify-between gap-2">
                          <span className="text-white truncate flex-1">{li.name}</span>
                          <input
                            type="number"
                            min={1}
                            value={li.quantity}
                            onChange={(e) => {
                              const q = Math.max(1, Number(e.target.value) || 1);
                              updateDraft(entry.id, (d) => ({
                                ...d,
                                items: d.items.map((it, i) =>
                                  i === idx ? {...it, quantity: q, lineTotalPkr: it.unitPricePkr * q} : it,
                                ),
                              }));
                            }}
                            className="w-14 px-2 py-1 rounded bg-slate-900 border border-slate-700 text-white text-center font-mono"
                          />
                          <input
                            type="number"
                            min={0}
                            value={li.unitPricePkr}
                            onChange={(e) => {
                              const u = Math.max(0, Number(e.target.value) || 0);
                              updateDraft(entry.id, (d) => ({
                                ...d,
                                items: d.items.map((it, i) =>
                                  i === idx ? {...it, unitPricePkr: u, lineTotalPkr: u * it.quantity} : it,
                                ),
                              }));
                            }}
                            className="w-20 px-2 py-1 rounded bg-slate-900 border border-slate-700 text-white text-right font-mono"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              updateDraft(entry.id, (d) => ({
                                ...d,
                                items: d.items.filter((_, i) => i !== idx),
                              }))
                            }
                            className="text-rose-400 hover:text-rose-300 p-1"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}

                      <div className="flex gap-1.5 pt-1">
                        <select
                          value={extraItemId}
                          onChange={(e) => setExtraItemId(e.target.value)}
                          className="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white"
                        >
                          <option value="">+ Add menu item manually...</option>
                          {menuItems.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name} ({formatPkr(m.pricePkr)})
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => {
                            const m = menuItems.find((x) => x.id === extraItemId);
                            if (!m) return;
                            updateDraft(entry.id, (d) => ({
                              ...d,
                              items: [
                                ...d.items,
                                {
                                  lineId: `${m.id}_${Date.now()}`,
                                  itemId: m.id,
                                  name: m.name,
                                  unitPricePkr: m.pricePkr,
                                  quantity: 1,
                                  lineTotalPkr: m.pricePkr,
                                },
                              ],
                            }));
                            setExtraItemId('');
                          }}
                          className="px-3 py-1.5 rounded-lg bg-cyan-400 text-slate-950 font-bold"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      <div className="font-bold text-white text-sm">
                        Grand Total: <span className="text-emerald-300">{formatPkr(entry.draft.totalPkr)}</span>
                      </div>
                      <button
                        type="button"
                        disabled={processing}
                        onClick={() => void handleConfirmDraft(entry)}
                        className="px-4 py-2 rounded-xl bg-emerald-400 text-slate-950 font-bold cursor-pointer disabled:opacity-60"
                      >
                        Confirm &amp; Create Customer + Order
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            ))
          )}
        </div>

        {/* Right Column: Recent WhatsApp Channel Orders */}
        <div className="lg:col-span-4 glass-panel rounded-2xl p-4 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <MessageCircle className="w-4 h-4 text-emerald-400" />
              <span>Recent WhatsApp Orders</span>
            </h3>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('orders')}
                className="text-cyan-300 hover:underline font-semibold cursor-pointer"
              >
                View All
              </button>
            )}
          </div>
          {recentWaOrders.length === 0 ? (
            <p className="text-slate-400 py-6 text-center">No WhatsApp orders recorded yet.</p>
          ) : (
            <div className="space-y-2">
              {recentWaOrders.map((ord) => (
                <div key={ord.id} className="clay-card rounded-xl p-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-white">#{ord.orderNumber}</span>
                    <span className="font-mono font-bold text-emerald-300">{formatPkr(ord.totalPkr)}</span>
                  </div>
                  <div className="text-slate-200 font-semibold">
                    {ord.customerName || 'Customer'} · {ord.customerPhone || '—'}
                  </div>
                  <div className="text-[11px] text-slate-400 truncate">
                    {ord.items.map((i) => `${i.quantity}x ${i.name}`).join(', ')}
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-slate-500 pt-0.5">
                    <span>{formatKarachiTime(ord.createdAt)}</span>
                    <span className="uppercase font-bold text-cyan-300">{ord.status}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
