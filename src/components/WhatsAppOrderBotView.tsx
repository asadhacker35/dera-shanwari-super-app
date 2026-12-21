import React, {useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  CheckCircle2,
  ClipboardPaste,
  ExternalLink,
  MapPin,
  MessageCircle,
  Plus,
  Printer,
  RotateCcw,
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
import {
  computeWhatsAppOrderFingerprint,
  parseWhatsAppOrderText,
  type ParsedWhatsAppOrder,
} from '../lib/whatsappOrderParser';
import {patchSyncHistoryEntry, recordSyncHistoryEntry} from '../lib/offlineSyncEngine';
import {triggerNewOrderPushNotification} from '../lib/pushNotifications';
import type {AdminTab, CustomerRecord, OrderLineItem, OrderRecord, OrderType} from '../types';

const IMPORTED_FINGERPRINTS_KEY = 'dera_wa_imported_fingerprints_v1';

function readImportedFingerprints(): Record<string, {orderNumber: string; importedAt: string}> {
  try {
    const raw = localStorage.getItem(IMPORTED_FINGERPRINTS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveImportedFingerprint(fingerprint: string, orderNumber: string): void {
  try {
    const current = readImportedFingerprints();
    current[fingerprint] = {orderNumber, importedAt: new Date().toISOString()};
    const keys = Object.keys(current);
    if (keys.length > 250) {
      keys
        .sort((a, b) => (current[a]?.importedAt || '').localeCompare(current[b]?.importedAt || ''))
        .slice(0, keys.length - 250)
        .forEach((k) => {
          delete current[k];
        });
    }
    localStorage.setItem(IMPORTED_FINGERPRINTS_KEY, JSON.stringify(current));
  } catch {
    // ignore storage errors
  }
}

interface BotMessageEntry {
  id: string;
  createdAt: string;
  rawText: string;
  status: 'created' | 'draft' | 'duplicate' | 'error';
  order?: OrderRecord;
  customerAction?: 'created' | 'updated' | 'skipped';
  draft?: ParsedWhatsAppOrder;
  noteText: string;
  duplicateOrderNumber?: string;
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

export const WhatsAppOrderBotView: React.FC<{
  onNavigate?: (tab: AdminTab) => void;
  embeddedInCounter?: boolean;
  onClose?: () => void;
}> = ({onNavigate, embeddedInCounter = false, onClose}) => {
  const {
    user,
    customers,
    menuItems,
    tables,
    orders,
    settings,
    isOnline,
    safeSetDoc,
    safeUpdateDoc,
    printOrderReceipts,
    playAlertSound,
    pushToast,
  } = useAdminData();

  const [pasteInput, setPasteInput] = useState('');
  const [autoCreateOnPaste, setAutoCreateOnPaste] = useState(!embeddedInCounter);
  const [autoAcceptIntoKitchen, setAutoAcceptIntoKitchen] = useState(true);
  const [autoPrintOnBotCreate, setAutoPrintOnBotCreate] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [chatFeed, setChatFeed] = useState<BotMessageEntry[]>([]);
  const [extraItemId, setExtraItemId] = useState('');
  const [unresolvedSelections, setUnresolvedSelections] = useState<Record<string, string>>({});
  const pasteBoxRef = useRef<HTMLTextAreaElement | null>(null);

  const recentWaOrders = useMemo(
    () => orders.filter((o) => o.channel === 'whatsapp' && !o.deletedAt).slice(0, 10),
    [orders],
  );

  const findDuplicateOrderNumber = (fingerprint: string): string | null => {
    const idempKey = `wa_fp_${fingerprint}`;
    const existingOrder = orders.find(
      (o) => !o.deletedAt && (o.idempotencyKey === idempKey || o.id === idempKey),
    );
    if (existingOrder) return existingOrder.orderNumber;
    const stored = readImportedFingerprints()[fingerprint];
    return stored?.orderNumber || null;
  };

  const commitParsedOrderToSystem = async (
    parsed: ParsedWhatsAppOrder,
    rawText: string,
  ): Promise<{order: OrderRecord; customerAction: 'created' | 'updated' | 'skipped'}> => {
    const fingerprint = parsed.messageFingerprint || computeWhatsAppOrderFingerprint(rawText);
    const dupOrderNo = findDuplicateOrderNumber(fingerprint);
    if (dupOrderNo) {
      throw new Error(`Duplicate WhatsApp message already imported as Order #${dupOrderNo}.`);
    }
    if (parsed.unresolvedItems && parsed.unresolvedItems.length > 0) {
      throw new Error(
        `Please map or remove ${parsed.unresolvedItems.length} unmatched item(s) before confirming.`,
      );
    }
    if (parsed.items.length === 0) {
      throw new Error('Add at least one verified menu item before creating the order.');
    }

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
    const idempotencyKey = `wa_fp_${fingerprint}`;
    const orderNumber = parsed.orderNumber || generateOrderNumber().replace(/^DS-/, 'WA-');
    const items: OrderLineItem[] = parsed.items.map((item) => ({
      ...item,
      addedAt: item.addedAt || nowIso,
    }));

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
      idempotencyKey,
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

    const syncPortal = embeddedInCounter ? 'counter' : 'admin';
    await recordSyncHistoryEntry({
      eventId: orderId,
      localRecordId: orderId,
      orderNumber,
      portal: syncPortal,
      operationType: 'whatsapp_import',
      source: 'whatsapp',
      tableLabel: orderRecord.tableLabel,
      deviceId: 'whatsapp-bot',
      syncStatus: isOnline ? 'syncing' : 'waiting_for_internet',
      printStatus: 'not_printed',
      bumpSyncStatus: 'none',
      retryCount: 0,
      createdAt: nowIso,
    });

    try {
      await safeSetDoc('orders', orderId, orderRecord as unknown as Record<string, unknown>);
      await safeSetDoc(`orders/${orderId}/events`, `evt_${Date.now()}`, {
        action: 'whatsapp_bot_created',
        toStatus: initialStatus,
        note: `Imported from WhatsApp Bot (${items.length} items)`,
        actorEmail: user?.email || 'whatsapp-bot',
        createdAt: nowIso,
      });

      if (matchedTable) {
        await safeUpdateDoc('tables', matchedTable.id, {
          status: 'occupied',
          activeOrderId: orderId,
        });
      }

      saveImportedFingerprint(fingerprint, orderNumber);
      await patchSyncHistoryEntry(orderId, {
        serverRecordId: orderId,
        syncStatus: isOnline ? 'synced_to_admin' : 'waiting_for_internet',
        failureReason: undefined,
      });
      if (isOnline) {
        void (async () => {
          const idToken = await user?.getIdToken().catch(() => null);
          await triggerNewOrderPushNotification({
            orderId,
            orderNumber,
            orderSource: 'whatsapp',
            orderType: orderRecord.orderType,
            customerName: orderRecord.customerName,
            idToken,
          });
        })();
      }
    } catch (err) {
      await patchSyncHistoryEntry(orderId, {
        syncStatus: isOnline ? 'sync_failed' : 'waiting_for_internet',
        failureReason: err instanceof Error ? err.message : 'Sync failed',
      });
      throw err;
    }

    playAlertSound('new_order');
    if (autoPrintOnBotCreate) {
      const printed = await printOrderReceipts(orderRecord, 'both');
      await patchSyncHistoryEntry(orderId, {
        printStatus: printed ? 'printed_locally' : 'print_failed',
      });
    }

    pushToast(
      'success',
      `WhatsApp Order #${orderRecord.orderNumber} created for ${orderRecord.customerName}.`,
    );

    return {order: orderRecord, customerAction};
  };

  const processPastedText = async (textToParse: string, allowAutoCommit = false) => {
    const clean = textToParse.trim();
    if (!clean) {
      pushToast('warning', 'Paste a customer WhatsApp order message first.');
      return;
    }
    setProcessing(true);
    const parsed = parseWhatsAppOrderText(clean, menuItems, settings.defaultDeliveryFeePkr || 150);
    const entryId = `bot_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const dupOrderNo = findDuplicateOrderNumber(parsed.messageFingerprint);

    if (dupOrderNo) {
      pushToast(
        'warning',
        `Duplicate WhatsApp order prevented — this message was already imported as Order #${dupOrderNo}.`,
      );
      setChatFeed((prev) => [
        {
          id: entryId,
          createdAt: new Date().toISOString(),
          rawText: clean,
          status: 'duplicate',
          duplicateOrderNumber: dupOrderNo,
          noteText: `Duplicate prevented: this exact WhatsApp message was already imported as Order #${dupOrderNo}.`,
        },
        ...prev,
      ]);
      setProcessing(false);
      return;
    }

    const hasUnresolved = (parsed.unresolvedItems?.length || 0) > 0;
    const canAutoCreate =
      allowAutoCommit &&
      autoCreateOnPaste &&
      !hasUnresolved &&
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
            noteText: `Order #${order.orderNumber} created for ${order.customerName}`,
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
                ? `Review required (${err.message})`
                : 'Review parsed order & click Confirm & Create Order below.',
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
        noteText: hasUnresolved
          ? `${parsed.unresolvedItems.length} item(s) could not be matched to the catalog — map them below before confirming.`
          : parsed.warnings.length > 0
            ? `Parsed with ${parsed.warnings.length} note(s) to double-check — edit if needed & click Confirm & Create Order.`
            : 'Order preview ready — review & click Confirm & Create Order.',
      },
      ...prev,
    ]);
    setProcessing(false);
  };

  const handlePasteFromClipboard = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (!clip.trim()) {
        pushToast('warning', 'Clipboard is empty — copy the customer WhatsApp order first.');
        return;
      }
      setPasteInput(clip);
      await processPastedText(clip, autoCreateOnPaste);
    } catch {
      pasteBoxRef.current?.focus();
      pushToast('info', 'Tap the input box below and paste (Ctrl+V / Paste), then click Parse Order.');
    }
  };

  const handleClearInput = () => {
    setPasteInput('');
    pasteBoxRef.current?.focus();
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

  const handleMapUnresolvedItem = (entryId: string, unresolvedIndex: number, menuItemId: string) => {
    const matchedMenu = menuItems.find((m) => m.id === menuItemId);
    if (!matchedMenu) return;
    updateDraft(entryId, (d) => {
      const unresolved = d.unresolvedItems[unresolvedIndex];
      if (!unresolved) return d;
      const qty = Math.max(1, unresolved.quantity || 1);
      const unitPrice = matchedMenu.pricePkr;
      return {
        ...d,
        items: [
          ...d.items,
          {
            lineId: `${matchedMenu.id}_${Date.now()}_${unresolvedIndex}`,
            itemId: matchedMenu.id,
            name: matchedMenu.name,
            unitPricePkr: unitPrice,
            quantity: qty,
            lineTotalPkr: unitPrice * qty,
            addedAt: new Date().toISOString(),
          },
        ],
        unresolvedItems: d.unresolvedItems.filter((_, idx) => idx !== unresolvedIndex),
      };
    });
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
                noteText: `Confirmed & created Order #${order.orderNumber} for ${order.customerName}`,
              }
            : e,
        ),
      );
      setPasteInput('');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to create order.');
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
    <div
      data-testid="whatsapp-order-import-screen"
      className={embeddedInCounter ? 'space-y-4 max-w-6xl mx-auto p-4 sm:p-6' : 'space-y-5'}
    >
      {/* Top Bot Header & Automation Controls */}
      <div className="glass-panel rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              {embeddedInCounter && onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 hover:border-cyan-400/50 text-slate-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back to Counter</span>
                </button>
              )}
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <Bot className="w-5 h-5 text-emerald-400" />
                <span>WhatsApp Order Import</span>
              </h2>
            </div>
            <p className="text-xs text-slate-400 max-w-2xl">
              Paste an incoming customer WhatsApp order message below to extract customer name, phone, delivery address, GPS pin, and menu items using live catalog pricing, then confirm to create the live kitchen &amp; Admin order.
            </p>
          </div>

          <div className="flex flex-wrap gap-2 text-xs">
            <button
              type="button"
              onClick={() => void handlePasteFromClipboard()}
              disabled={processing}
              className="px-4 py-2.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <ClipboardPaste className="w-4 h-4" />
              <span>Paste Order</span>
            </button>
            <button
              type="button"
              onClick={handleClearInput}
              disabled={processing || !pasteInput}
              className="px-3 py-2.5 rounded-xl bg-slate-900 border border-slate-700 hover:border-rose-400/50 text-slate-200 font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
            <button
              type="button"
              onClick={() => setPasteInput(SAMPLE_WHATSAPP_ORDER)}
              className="px-3 py-2.5 rounded-xl bg-slate-900 border border-slate-700 hover:border-cyan-400/50 text-cyan-200 font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Load Sample</span>
            </button>
          </div>
        </div>

        {/* Automation Toggles */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          <label className="clay-card rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2 cursor-pointer">
            <span className="text-slate-200 font-medium">Auto-Create on Paste (when all items match)</span>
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
            rows={6}
            value={pasteInput}
            onChange={(e) => setPasteInput(e.target.value)}
            onPaste={(e) => {
              if (!autoCreateOnPaste) return;
              const pasted = e.clipboardData?.getData('text');
              if (pasted && pasted.trim()) {
                e.preventDefault();
                setPasteInput(pasted);
                void processPastedText(pasted, true);
              }
            }}
            placeholder="Paste customer WhatsApp order conversation here (Name, Phone, Address, Items, Notes)..."
            className="w-full px-4 py-3 rounded-2xl bg-slate-950 border border-slate-800 focus:border-emerald-400/60 text-xs text-white placeholder:text-slate-500 font-mono leading-relaxed focus:outline-none"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-slate-400">
              Supports Website WhatsApp orders and typed WhatsApp chats. Unmatched items are flagged for manual catalog mapping; duplicate pastes are blocked.
            </span>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={processing || !pasteInput.trim()}
                onClick={() => void processPastedText(pasteInput, false)}
                className="px-4 py-2 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-slate-950 font-bold text-xs cursor-pointer disabled:opacity-50"
              >
                Parse Order
              </button>
              <button
                type="button"
                disabled={processing || !pasteInput.trim()}
                onClick={() => void processPastedText(pasteInput, true)}
                className="px-4 py-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{processing ? 'Processing...' : 'Confirm & Create Order'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Main Grid: Order Preview / Feed + Recent WhatsApp Orders */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Bot Stream */}
        <div className="lg:col-span-8 space-y-4">
          {chatFeed.length === 0 ? (
            <div className="glass-panel rounded-2xl py-14 px-6 text-center space-y-2">
              <Bot className="w-10 h-10 text-emerald-400/70 mx-auto" />
              <div className="text-sm font-bold text-white">Order Preview Ready</div>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                Click &ldquo;Paste Order&rdquo; or paste a customer WhatsApp message above and click &ldquo;Parse Order&rdquo; to preview customer details, delivery address, and verified catalog items before creating the order.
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

                {/* Duplicate Prevented Card */}
                {entry.status === 'duplicate' ? (
                  <div className="rounded-2xl bg-amber-950/35 border border-amber-400/40 p-4 text-xs text-amber-200 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 font-semibold">
                      <AlertTriangle className="w-4 h-4 shrink-0 text-amber-300" />
                      <span>{entry.noteText}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setChatFeed((prev) => prev.filter((e) => e.id !== entry.id))}
                      className="text-slate-400 hover:text-rose-300 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ) : entry.status === 'created' && entry.order ? (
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
                            <span>Customer Updated</span>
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
                        <span>Order Total (incl. delivery {formatPkr(entry.order.deliveryFeePkr)})</span>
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
                        className="text-slate-400 hover:text-rose-300 cursor-pointer"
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

                    {/* Unresolved Items Mapping Section */}
                    {entry.draft.unresolvedItems && entry.draft.unresolvedItems.length > 0 && (
                      <div className="rounded-xl bg-rose-950/40 border border-rose-500/40 p-3 space-y-2">
                        <div className="font-bold text-rose-200">
                          Unmatched Items Requiring Catalog Selection ({entry.draft.unresolvedItems.length})
                        </div>
                        {entry.draft.unresolvedItems.map((u, uIdx) => {
                          const selKey = `${entry.id}_${uIdx}`;
                          return (
                            <div key={selKey} className="flex flex-wrap items-center gap-2 bg-slate-950/70 rounded-lg p-2">
                              <div className="flex-1 min-w-[160px]">
                                <div className="font-semibold text-white">
                                  {u.quantity}x {u.rawName}
                                </div>
                                <div className="text-[10px] text-rose-300">
                                  Not found in menu catalog ({u.rawLine})
                                </div>
                              </div>
                              <select
                                value={unresolvedSelections[selKey] || ''}
                                onChange={(e) =>
                                  setUnresolvedSelections((prev) => ({...prev, [selKey]: e.target.value}))
                                }
                                className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white text-xs"
                              >
                                <option value="">Select catalog item...</option>
                                {menuItems.map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {m.name} ({formatPkr(m.pricePkr)})
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                disabled={!unresolvedSelections[selKey]}
                                onClick={() => {
                                  handleMapUnresolvedItem(entry.id, uIdx, unresolvedSelections[selKey]);
                                  setUnresolvedSelections((prev) => {
                                    const next = {...prev};
                                    delete next[selKey];
                                    return next;
                                  });
                                }}
                                className="px-2.5 py-1.5 rounded-lg bg-emerald-400 text-slate-950 font-bold disabled:opacity-40 cursor-pointer"
                              >
                                Map
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  updateDraft(entry.id, (d) => ({
                                    ...d,
                                    unresolvedItems: d.unresolvedItems.filter((_, i) => i !== uIdx),
                                  }))
                                }
                                className="px-2 py-1.5 rounded-lg bg-slate-800 text-slate-300 hover:text-rose-300 cursor-pointer"
                              >
                                Dismiss
                              </button>
                            </div>
                          );
                        })}
                      </div>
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
                      <div className="font-bold text-slate-300">Matched Catalog Items</div>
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
                          <span className="w-24 text-right font-mono text-slate-300 tabular-nums">
                            {formatPkr(li.lineTotalPkr)}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              updateDraft(entry.id, (d) => ({
                                ...d,
                                items: d.items.filter((_, i) => i !== idx),
                              }))
                            }
                            className="text-rose-400 hover:text-rose-300 p-1 cursor-pointer"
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
                          <option value="">+ Add menu item from catalog...</option>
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
                          className="px-3 py-1.5 rounded-lg bg-cyan-400 text-slate-950 font-bold cursor-pointer"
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
                        disabled={
                          processing ||
                          entry.draft.items.length === 0 ||
                          (entry.draft.unresolvedItems?.length || 0) > 0
                        }
                        onClick={() => void handleConfirmDraft(entry)}
                        className="px-4 py-2 rounded-xl bg-emerald-400 text-slate-950 font-bold cursor-pointer disabled:opacity-50"
                      >
                        Confirm &amp; Create Order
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
              <span>Recent WhatsApp Imports</span>
            </h3>
            {onNavigate && !embeddedInCounter && (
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
            <p className="text-slate-400 py-6 text-center">No WhatsApp orders imported yet.</p>
          ) : (
            <div className="space-y-2">
              {recentWaOrders.map((ord) => (
                <div key={ord.id} className="clay-card rounded-xl p-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-white">#{ord.orderNumber}</span>
                    {!embeddedInCounter ? (
                      <span className="font-mono font-bold text-emerald-300">{formatPkr(ord.totalPkr)}</span>
                    ) : (
                      <span className="uppercase font-bold text-[10px] text-cyan-300">{ord.status}</span>
                    )}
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

