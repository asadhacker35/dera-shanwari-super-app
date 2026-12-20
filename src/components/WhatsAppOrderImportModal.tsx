import React, {useMemo, useState} from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardPaste,
  Edit3,
  Eye,
  FileSearch,
  MessageSquare,
  Minus,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {formatPkr} from '../lib/format';
import {
  checkDuplicateWhatsAppImport,
  createMatchedWhatsAppLineFromMenuItem,
  parseWhatsAppOrderText,
  recalculateWhatsAppOrderTotals,
  validateAndBuildWhatsAppOrderItems,
  type ParsedWhatsAppOrder,
  type WhatsAppParsedItemLine,
} from '../lib/whatsappOrderParser';
import {
  getSelectableDishOptions,
  type DiningTable,
  type MenuItem,
  type OrderLineItem,
  type OrderRecord,
  type OrderType,
} from '../types';

export interface ConfirmedWhatsAppImportPayload {
  orderType: OrderType;
  tableId?: string;
  tableLabel?: string;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  deliveryInstructions?: string;
  locationMapUrl?: string;
  deliveryLat?: number;
  deliveryLng?: number;
  items: OrderLineItem[];
  subtotalPkr: number;
  discountPkr: number;
  deliveryFeePkr: number;
  taxPkr: number;
  totalPkr: number;
  paymentMethod: string;
  transactionId?: string;
  notes?: string;
  sourceOrderNumber?: string;
  fingerprint: string;
  idempotencyKey: string;
  rawMessage: string;
}

interface WhatsAppOrderImportModalProps {
  open: boolean;
  onClose: () => void;
  menuItems: MenuItem[];
  tables: DiningTable[];
  existingOrders: OrderRecord[];
  defaultDeliveryFeePkr: number;
  isDark: boolean;
  isOnline: boolean;
  onNotify: (type: 'success' | 'error' | 'warning' | 'info', msg: string) => void;
  onConfirmCreateOrder: (payload: ConfirmedWhatsAppImportPayload) => Promise<void>;
}

const PAYMENT_OPTIONS = [
  'Cash on Delivery',
  'Cash',
  'EasyPaisa',
  'JazzCash',
  'Bank Transfer',
] as const;

export const WhatsAppOrderImportModal: React.FC<WhatsAppOrderImportModalProps> = ({
  open,
  onClose,
  menuItems,
  tables,
  existingOrders,
  defaultDeliveryFeePkr,
  isDark,
  isOnline,
  onNotify,
  onConfirmCreateOrder,
}) => {
  const [rawText, setRawText] = useState('');
  const [step, setStep] = useState<'input' | 'preview'>('input');
  const [parsedMeta, setParsedMeta] = useState<ParsedWhatsAppOrder | null>(null);

  // Editable draft fields (never invent fake values if missing)
  const [orderType, setOrderType] = useState<OrderType>('delivery');
  const [tableId, setTableId] = useState<string>('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [deliveryInstructions, setDeliveryInstructions] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<string>('Cash on Delivery');
  const [transactionId, setTransactionId] = useState('');
  const [deliveryFeePkr, setDeliveryFeePkr] = useState<number>(defaultDeliveryFeePkr);
  const [discountPkr, setDiscountPkr] = useState<number>(0);
  const [taxPkr, setTaxPkr] = useState<number>(0);
  const [notes, setNotes] = useState('');
  const [parsedLines, setParsedLines] = useState<WhatsAppParsedItemLine[]>([]);

  // Inline menu search for resolving "Item Not Found" or adding a menu item
  const [matchingRowId, setMatchingRowId] = useState<string | null>(null);
  const [menuPickerQuery, setMenuPickerQuery] = useState('');
  const [addingMenuItem, setAddingMenuItem] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const availableMenuItems = useMemo(
    () => menuItems.filter((m) => m.available !== false),
    [menuItems],
  );

  const filteredMenuPickerItems = useMemo(() => {
    const q = menuPickerQuery.trim().toLowerCase();
    if (!q) return availableMenuItems.slice(0, 18);
    return availableMenuItems
      .filter(
        (m) =>
          m.name.toLowerCase().includes(q) ||
          (m.categoryName || '').toLowerCase().includes(q),
      )
      .slice(0, 18);
  }, [availableMenuItems, menuPickerQuery]);

  const totals = useMemo(
    () =>
      recalculateWhatsAppOrderTotals(parsedLines, {
        orderType,
        deliveryFeePkr,
        discountPkr,
        taxPkr,
      }),
    [parsedLines, orderType, deliveryFeePkr, discountPkr, taxPkr],
  );

  const unmatchedCount = useMemo(
    () => parsedLines.filter((l) => l.status !== 'matched' || !l.matchedMenuItemId).length,
    [parsedLines],
  );

  const duplicateCheck = useMemo(() => {
    if (!parsedMeta?.fingerprint) return {isDuplicate: false};
    return checkDuplicateWhatsAppImport(parsedMeta.fingerprint, existingOrders);
  }, [parsedMeta?.fingerprint, existingOrders]);

  if (!open) return null;

  const surface = isDark
    ? {
        backdrop: 'bg-black/75',
        modal: 'bg-[#0b0f17] text-[#f8fafc] border-white/12',
        header: 'bg-[#131b29]/95 border-white/10',
        card: 'bg-[#131b29] border-white/10',
        inner: 'bg-[#0b0f17] border-white/10',
        input: 'bg-[#131b29] text-[#f8fafc] border-white/15 placeholder:text-[#64748b] focus:border-[#22c55e]',
        muted: 'text-[#94a3b8]',
        neutralBtn: 'bg-[#1b2538] text-[#f8fafc] border-white/10 hover:bg-[#24324b]',
      }
    : {
        backdrop: 'bg-slate-950/60',
        modal: 'bg-[#f8fafc] text-[#0f172a] border-slate-300',
        header: 'bg-white border-slate-200',
        card: 'bg-white border-slate-200',
        inner: 'bg-slate-50 border-slate-200',
        input: 'bg-white text-[#0f172a] border-slate-300 placeholder:text-slate-400 focus:border-[#16a34a]',
        muted: 'text-slate-500',
        neutralBtn: 'bg-slate-100 text-slate-800 border-slate-300 hover:bg-slate-200',
      };

  const applyParsedResult = (textToParse: string): ParsedWhatsAppOrder | null => {
    const clean = textToParse.trim();
    if (!clean) {
      onNotify('warning', 'Paste a WhatsApp order message first.');
      return null;
    }
    const parsed = parseWhatsAppOrderText(clean, availableMenuItems, defaultDeliveryFeePkr);
    setParsedMeta(parsed);
    setOrderType(parsed.orderType);
    setCustomerName(parsed.customerName);
    setCustomerPhone(parsed.customerPhone);
    setDeliveryAddress(parsed.deliveryAddress);
    setDeliveryInstructions(parsed.deliveryInstructions || '');
    setPaymentMethod(parsed.paymentMethod || 'Cash on Delivery');
    setTransactionId(parsed.transactionId || '');
    setDeliveryFeePkr(parsed.deliveryFeePkr);
    setDiscountPkr(parsed.discountPkr);
    setTaxPkr(parsed.taxPkr);
    setNotes(parsed.notes || '');
    setParsedLines(parsed.parsedLines);
    setMatchingRowId(null);
    setAddingMenuItem(false);

    if (parsed.orderType === 'dine_in' && parsed.tableLabel) {
      const tableNum = parsed.tableLabel.replace(/[^0-9a-z]/gi, '').toLowerCase();
      const matchedTable = tables.find(
        (t) =>
          `table${t.number}`.toLowerCase() === tableNum ||
          String(t.number).toLowerCase() === tableNum,
      );
      setTableId(matchedTable?.id || '');
    } else {
      setTableId('');
    }

    const dup = checkDuplicateWhatsAppImport(parsed.fingerprint, existingOrders);
    if (dup.isDuplicate) {
      onNotify(
        'warning',
        `Duplicate WhatsApp order detected! Already imported as #${dup.existingOrderNumber || dup.existingOrderId}.`,
      );
    } else if (parsed.unmatchedLines.length > 0) {
      onNotify(
        'warning',
        `Order read: ${parsed.items.length} matched, ${parsed.unmatchedLines.length} marked "Item Not Found" — select from menu below.`,
      );
    } else {
      onNotify(
        'success',
        `Read ${parsed.items.length} menu item(s) cleanly from WhatsApp message.`,
      );
    }
    return parsed;
  };

  const handlePasteFromClipboard = async () => {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
        const clip = await navigator.clipboard.readText();
        if (clip && clip.trim()) {
          setRawText(clip);
          onNotify('info', 'Pasted WhatsApp message from clipboard. Tap "Read Order" to extract.');
          return;
        }
        onNotify('warning', 'Clipboard is empty — copy the WhatsApp order first.');
        return;
      }
      onNotify('info', 'Long-press the text box or press Ctrl+V to paste the WhatsApp message.');
    } catch {
      onNotify('info', 'Clipboard access blocked — long-press inside the text box (or Ctrl+V) to paste.');
    }
  };

  const handleClearAll = () => {
    setRawText('');
    setParsedMeta(null);
    setParsedLines([]);
    setCustomerName('');
    setCustomerPhone('');
    setDeliveryAddress('');
    setDeliveryInstructions('');
    setPaymentMethod('Cash on Delivery');
    setTransactionId('');
    setDeliveryFeePkr(defaultDeliveryFeePkr);
    setDiscountPkr(0);
    setTaxPkr(0);
    setNotes('');
    setTableId('');
    setMatchingRowId(null);
    setAddingMenuItem(false);
    setStep('input');
  };

  const handleOpenPreview = () => {
    let linesToCheck = parsedLines;
    if (!parsedMeta && rawText.trim()) {
      const parsed = applyParsedResult(rawText);
      if (!parsed) return;
      linesToCheck = parsed.parsedLines;
    }
    if (linesToCheck.length === 0) {
      onNotify('warning', 'Read the WhatsApp message or add at least one menu item before previewing.');
      return;
    }
    const validation = validateAndBuildWhatsAppOrderItems(linesToCheck);
    if (!validation.ok) {
      onNotify('warning', validation.message);
      return;
    }
    setStep('preview');
  };

  const handleResolveLineWithMenuItem = (rowId: string, item: MenuItem) => {
    setParsedLines((prev) =>
      prev.map((line) => {
        if (line.rowId !== rowId) return line;
        return createMatchedWhatsAppLineFromMenuItem(item, {
          rowId: line.rowId,
          rawLine: line.rawLine,
          rawDishName: line.rawDishName,
          quantity: line.quantity,
          selectedVariation: line.selectedVariation,
          specialInstruction: line.specialInstruction,
          addOns: line.addOns,
          messageUnitPricePkr: line.messageUnitPricePkr,
          messageLineTotalPkr: line.messageLineTotalPkr,
        });
      }),
    );
    setMatchingRowId(null);
    setMenuPickerQuery('');
  };

  const handleAddManualMenuItem = (item: MenuItem) => {
    setParsedLines((prev) => [...prev, createMatchedWhatsAppLineFromMenuItem(item, {quantity: 1})]);
    setAddingMenuItem(false);
    setMenuPickerQuery('');
  };

  const handleChangeLineQty = (rowId: string, delta: number) => {
    setParsedLines((prev) =>
      prev
        .map((line) => {
          if (line.rowId !== rowId) return line;
          const nextQty = line.quantity + delta;
          if (nextQty <= 0) return null;
          return {
            ...line,
            quantity: nextQty,
            lineTotalPkr: line.status === 'matched' ? line.menuUnitPricePkr * nextQty : 0,
          };
        })
        .filter((l): l is WhatsAppParsedItemLine => l !== null),
    );
  };

  const handleChangeLineVariation = (rowId: string, variationLabel: string) => {
    setParsedLines((prev) =>
      prev.map((line) => {
        if (line.rowId !== rowId || !line.matchedMenuItemId) return line;
        const menuItem = availableMenuItems.find((m) => m.id === line.matchedMenuItemId);
        if (!menuItem) return line;
        return createMatchedWhatsAppLineFromMenuItem(menuItem, {
          rowId: line.rowId,
          rawLine: line.rawLine,
          rawDishName: line.rawDishName,
          quantity: line.quantity,
          selectedVariation: variationLabel,
          specialInstruction: line.specialInstruction,
          addOns: line.addOns,
          messageUnitPricePkr: line.messageUnitPricePkr,
          messageLineTotalPkr: line.messageLineTotalPkr,
        });
      }),
    );
  };

  const handleChangeLineInstruction = (rowId: string, instruction: string) => {
    setParsedLines((prev) =>
      prev.map((line) =>
        line.rowId === rowId ? {...line, specialInstruction: instruction} : line,
      ),
    );
  };

  const handleRemoveLine = (rowId: string) => {
    setParsedLines((prev) => prev.filter((l) => l.rowId !== rowId));
  };

  const handleConfirmCreate = async () => {
    if (submitting) return;
    if (duplicateCheck.isDuplicate) {
      onNotify(
        'error',
        `Duplicate import blocked — this WhatsApp order was already created (#${duplicateCheck.existingOrderNumber || duplicateCheck.existingOrderId}).`,
      );
      return;
    }

    const validation = validateAndBuildWhatsAppOrderItems(parsedLines);
    if (!validation.ok) {
      onNotify('error', validation.message);
      setStep('input');
      return;
    }

    if (orderType !== 'dine_in' && !customerName.trim()) {
      onNotify('warning', 'Please enter Customer Name before creating the order.');
      setStep('input');
      return;
    }
    if (orderType !== 'dine_in' && !customerPhone.trim()) {
      onNotify('warning', 'Please enter Customer Phone before creating the order.');
      setStep('input');
      return;
    }
    if (orderType === 'delivery' && !deliveryAddress.trim() && !parsedMeta?.locationMapUrl) {
      onNotify('warning', 'Please enter Complete Delivery Address before creating a Delivery order.');
      setStep('input');
      return;
    }

    const selectedTable =
      orderType === 'dine_in' && tableId ? tables.find((t) => t.id === tableId) : undefined;

    setSubmitting(true);
    try {
      await onConfirmCreateOrder({
        orderType,
        tableId: selectedTable?.id,
        tableLabel: selectedTable
          ? `Table ${selectedTable.number}`
          : parsedMeta?.tableLabel,
        customerName:
          customerName.trim() ||
          (selectedTable ? `Table ${selectedTable.number} Guest` : 'Dine-In Guest'),
        customerPhone: customerPhone.trim(),
        deliveryAddress: orderType === 'delivery' ? deliveryAddress.trim() : '',
        deliveryInstructions: deliveryInstructions.trim() || undefined,
        locationMapUrl: parsedMeta?.locationMapUrl,
        deliveryLat: parsedMeta?.deliveryLat,
        deliveryLng: parsedMeta?.deliveryLng,
        items: validation.items,
        subtotalPkr: totals.subtotalPkr,
        discountPkr: totals.discountPkr,
        deliveryFeePkr: totals.deliveryFeePkr,
        taxPkr: totals.taxPkr,
        totalPkr: totals.totalPkr,
        paymentMethod: paymentMethod || 'Cash on Delivery',
        transactionId: transactionId.trim() || undefined,
        notes: notes.trim() || undefined,
        sourceOrderNumber: parsedMeta?.orderNumber,
        fingerprint: parsedMeta?.fingerprint || `wa_manual_${Date.now()}`,
        idempotencyKey: parsedMeta?.idempotencyKey || `wa_imp_manual_${Date.now()}`,
        rawMessage: rawText,
      });
      handleClearAll();
      onClose();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to create WhatsApp order.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className={`fixed inset-0 z-50 ${surface.backdrop} backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4`}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Import WhatsApp Order"
        data-testid="whatsapp-import-modal"
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-[760px] max-h-[92vh] rounded-t-[24px] sm:rounded-[24px] border flex flex-col overflow-hidden shadow-2xl ${surface.modal}`}
      >
        {/* Modal Header */}
        <div className={`flex items-center justify-between px-4 py-3.5 border-b shrink-0 ${surface.header}`}>
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#25D366]/18 border border-[#25D366]/40 text-[#25D366] flex items-center justify-center shrink-0">
              <MessageSquare className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-extrabold leading-tight truncate">
                Import WhatsApp Order
              </h2>
              <p className={`text-[11px] truncate ${surface.muted}`}>
                {step === 'input'
                  ? 'Paste WhatsApp message, match live menu items & verify details'
                  : 'Review recalculated order preview before creating'}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close Import WhatsApp Order"
            onClick={onClose}
            className={`w-[34px] h-[34px] rounded-[11px] border flex items-center justify-center cursor-pointer ${surface.neutralBtn}`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* Duplicate Warning Banner */}
          {duplicateCheck.isDuplicate && (
            <div
              role="alert"
              data-testid="whatsapp-duplicate-alert"
              className="p-3 rounded-2xl bg-rose-500/15 border border-rose-500/45 text-rose-300 flex items-start gap-2.5 text-xs"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
              <div>
                <div className="font-extrabold">Duplicate WhatsApp Order Detected</div>
                <p className="opacity-90 mt-0.5">
                  This exact WhatsApp message was already imported as Order{' '}
                  <strong>#{duplicateCheck.existingOrderNumber || duplicateCheck.existingOrderId}</strong>.
                  Duplicate creation is blocked automatically.
                </p>
              </div>
            </div>
          )}

          {step === 'input' ? (
            <>
              {/* Step 1: Large Paste Box & Action Controls */}
              <div className={`p-3.5 rounded-2xl border space-y-2.5 ${surface.card}`}>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label
                    htmlFor="wa-order-paste-input"
                    className="text-xs font-extrabold tracking-wide"
                  >
                    WhatsApp Order Message
                  </label>
                  <span className={`text-[11px] ${surface.muted}`}>
                    Supports English, Roman Urdu &amp; Customer Website format
                  </span>
                </div>

                <textarea
                  id="wa-order-paste-input"
                  data-testid="whatsapp-paste-textarea"
                  value={rawText}
                  onChange={(e) => setRawText(e.target.value)}
                  rows={6}
                  placeholder={`Paste complete WhatsApp order here...\nExample:\nName: Ali Khan\nPhone: 03001234567\nAddress: House 12, Street 4, F-10/2, Islamabad\nItems:\n- 1x Chicken Karahi (Full)\n- 4x Garlic Naan\nPayment: Cash on Delivery`}
                  className={`w-full rounded-xl border px-3 py-2.5 text-xs font-mono leading-relaxed outline-none resize-y ${surface.input}`}
                />

                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => void handlePasteFromClipboard()}
                    className={`h-9 px-3 rounded-xl border text-xs font-extrabold flex items-center gap-1.5 cursor-pointer ${surface.neutralBtn}`}
                  >
                    <ClipboardPaste className="w-3.5 h-3.5 text-[#25D366]" />
                    <span>Paste</span>
                  </button>
                  <button
                    type="button"
                    data-testid="whatsapp-read-order-btn"
                    onClick={() => applyParsedResult(rawText)}
                    className="h-9 px-3.5 rounded-xl bg-[#25D366] hover:bg-[#1fb857] text-slate-950 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    <FileSearch className="w-3.5 h-3.5" />
                    <span>Read Order</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleClearAll}
                    className={`h-9 px-3 rounded-xl border text-xs font-bold flex items-center gap-1.5 cursor-pointer ${surface.neutralBtn}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Clear</span>
                  </button>
                  <button
                    type="button"
                    data-testid="whatsapp-preview-order-btn"
                    onClick={handleOpenPreview}
                    disabled={duplicateCheck.isDuplicate || unmatchedCount > 0}
                    className="ml-auto h-9 px-3.5 rounded-xl bg-[#f97316] hover:bg-[#ea580c] disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Preview Order</span>
                  </button>
                </div>
              </div>

              {/* Step 2: Extracted Menu Items & "Item Not Found" Resolution */}
              {(parsedMeta || parsedLines.length > 0) && (
                <>
                  <div className={`p-3.5 rounded-2xl border space-y-3 ${surface.card}`}>
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div>
                        <h3 className="text-xs font-extrabold">
                          Matched Menu Items ({parsedLines.length})
                        </h3>
                        <p className={`text-[11px] ${surface.muted}`}>
                          Prices are automatically recalculated from current restaurant menu prices.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setAddingMenuItem((v) => !v);
                          setMatchingRowId(null);
                          setMenuPickerQuery('');
                        }}
                        className="h-8 px-2.5 rounded-xl bg-[#f97316]/15 border border-[#f97316]/40 text-[#fb923c] text-[11px] font-extrabold flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add Menu Item</span>
                      </button>
                    </div>

                    {addingMenuItem && (
                      <div className={`p-2.5 rounded-xl border space-y-2 ${surface.inner}`}>
                        <div className="flex items-center gap-2">
                          <Search className={`w-3.5 h-3.5 shrink-0 ${surface.muted}`} />
                          <input
                            type="text"
                            value={menuPickerQuery}
                            onChange={(e) => setMenuPickerQuery(e.target.value)}
                            placeholder="Search menu item to add..."
                            className={`flex-1 px-2.5 py-1.5 rounded-lg border text-xs outline-none ${surface.input}`}
                          />
                          <button
                            type="button"
                            onClick={() => setAddingMenuItem(false)}
                            className="text-xs font-bold px-2 py-1 cursor-pointer"
                          >
                            Close
                          </button>
                        </div>
                        <div className="max-h-40 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                          {filteredMenuPickerItems.map((m) => (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => handleAddManualMenuItem(m)}
                              className={`text-left px-2.5 py-1.5 rounded-lg border text-xs flex items-center justify-between gap-2 cursor-pointer ${surface.neutralBtn}`}
                            >
                              <span className="truncate font-semibold">{m.name}</span>
                              <span className="text-[#f97316] font-extrabold shrink-0">
                                {formatPkr(m.pricePkr)}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {parsedLines.length === 0 ? (
                      <div className={`p-3 rounded-xl border text-center text-xs ${surface.inner} ${surface.muted}`}>
                        No menu items extracted yet. Tap &quot;Add Menu Item&quot; to add dishes manually.
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {parsedLines.map((line) => {
                          const matchedMenu = line.matchedMenuItemId
                            ? availableMenuItems.find((m) => m.id === line.matchedMenuItemId)
                            : undefined;
                          const variantOptions = matchedMenu ? getSelectableDishOptions(matchedMenu) : [];
                          const isPicking = matchingRowId === line.rowId;

                          return (
                            <div
                              key={line.rowId}
                              data-testid={`whatsapp-item-row-${line.status}`}
                              className={`p-2.5 rounded-xl border space-y-2 ${
                                line.status === 'not_found'
                                  ? 'bg-rose-500/10 border-rose-500/45'
                                  : surface.inner
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    {line.status === 'matched' ? (
                                      <span className="px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-400 text-[10px] font-extrabold">
                                        MATCHED
                                      </span>
                                    ) : (
                                      <span className="px-1.5 py-0.5 rounded-md bg-rose-500/20 text-rose-300 text-[10px] font-extrabold">
                                        Item Not Found
                                      </span>
                                    )}
                                    <span className="text-xs font-extrabold truncate">
                                      {line.status === 'matched'
                                        ? line.matchedMenuItemName
                                        : line.rawDishName}
                                    </span>
                                  </div>
                                  {line.status === 'not_found' ? (
                                    <p className="text-[11px] text-rose-300 mt-0.5">
                                      Original line: &quot;{line.rawLine}&quot; — select the real menu
                                      item below or remove it.
                                    </p>
                                  ) : (
                                    <div className={`text-[11px] mt-0.5 flex items-center gap-2 flex-wrap ${surface.muted}`}>
                                      <span>Menu price: {formatPkr(line.menuUnitPricePkr)}</span>
                                      {line.messageUnitPricePkr &&
                                        line.messageUnitPricePkr !== line.menuUnitPricePkr && (
                                          <span className="text-amber-400">
                                            (WhatsApp text said {formatPkr(line.messageUnitPricePkr)} — using live menu price)
                                          </span>
                                        )}
                                      {line.addOns.length > 0 && (
                                        <span>
                                          Add-ons: {line.addOns.map((a) => a.name).join(', ')}
                                        </span>
                                      )}
                                    </div>
                                  )}
                                </div>

                                {/* Quantity & Remove Controls */}
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    aria-label={`Decrease quantity for ${line.matchedMenuItemName || line.rawDishName}`}
                                    onClick={() => handleChangeLineQty(line.rowId, -1)}
                                    className={`w-7 h-7 rounded-lg border flex items-center justify-center cursor-pointer ${surface.neutralBtn}`}
                                  >
                                    <Minus className="w-3 h-3" />
                                  </button>
                                  <span className="w-6 text-center text-xs font-extrabold">
                                    {line.quantity}
                                  </span>
                                  <button
                                    type="button"
                                    aria-label={`Increase quantity for ${line.matchedMenuItemName || line.rawDishName}`}
                                    onClick={() => handleChangeLineQty(line.rowId, 1)}
                                    className={`w-7 h-7 rounded-lg border flex items-center justify-center cursor-pointer ${surface.neutralBtn}`}
                                  >
                                    <Plus className="w-3 h-3" />
                                  </button>
                                  <span className="min-w-[64px] text-right text-xs font-extrabold text-[#f97316]">
                                    {line.status === 'matched' ? formatPkr(line.lineTotalPkr) : '—'}
                                  </span>
                                  <button
                                    type="button"
                                    aria-label={`Remove ${line.matchedMenuItemName || line.rawDishName}`}
                                    onClick={() => handleRemoveLine(line.rowId)}
                                    className="w-7 h-7 rounded-lg border border-rose-500/30 text-rose-400 hover:bg-rose-500/15 flex items-center justify-center cursor-pointer"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                </div>
                              </div>

                              {/* Variation + Special Instruction + Manual Menu Select */}
                              <div className="flex items-center gap-2 flex-wrap">
                                {line.status === 'matched' && variantOptions.length > 0 && (
                                  <select
                                    aria-label={`Variation for ${line.matchedMenuItemName}`}
                                    value={line.selectedVariation || variantOptions[0].label}
                                    onChange={(e) =>
                                      handleChangeLineVariation(line.rowId, e.target.value)
                                    }
                                    className={`h-8 px-2 rounded-lg border text-[11px] font-bold outline-none ${surface.input}`}
                                  >
                                    {variantOptions.map((opt) => (
                                      <option key={opt.label} value={opt.label}>
                                        {opt.label} ({formatPkr(opt.pricePkr)})
                                      </option>
                                    ))}
                                  </select>
                                )}

                                {line.status === 'matched' && (
                                  <input
                                    type="text"
                                    value={line.specialInstruction || ''}
                                    onChange={(e) =>
                                      handleChangeLineInstruction(line.rowId, e.target.value)
                                    }
                                    placeholder="Item special instruction (e.g. kam mirch)"
                                    className={`flex-1 min-w-[160px] h-8 px-2.5 rounded-lg border text-[11px] outline-none ${surface.input}`}
                                  />
                                )}

                                <button
                                  type="button"
                                  onClick={() => {
                                    setMatchingRowId(isPicking ? null : line.rowId);
                                    setAddingMenuItem(false);
                                    setMenuPickerQuery(
                                      line.status === 'not_found' ? '' : line.matchedMenuItemName || '',
                                    );
                                  }}
                                  className={`h-8 px-2.5 rounded-lg text-[11px] font-extrabold cursor-pointer ${
                                    line.status === 'not_found'
                                      ? 'bg-rose-500 text-white'
                                      : `border ${surface.neutralBtn}`
                                  }`}
                                >
                                  {isPicking
                                    ? 'Hide Menu Picker'
                                    : line.status === 'not_found'
                                      ? 'Select Menu Item'
                                      : 'Change Item'}
                                </button>
                              </div>

                              {isPicking && (
                                <div className={`p-2 rounded-xl border space-y-2 ${surface.card}`}>
                                  <div className="flex items-center gap-2">
                                    <Search className={`w-3.5 h-3.5 shrink-0 ${surface.muted}`} />
                                    <input
                                      type="text"
                                      value={menuPickerQuery}
                                      onChange={(e) => setMenuPickerQuery(e.target.value)}
                                      placeholder="Search restaurant menu item..."
                                      className={`flex-1 px-2.5 py-1.5 rounded-lg border text-xs outline-none ${surface.input}`}
                                    />
                                  </div>
                                  <div className="max-h-36 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                    {filteredMenuPickerItems.map((m) => (
                                      <button
                                        key={m.id}
                                        type="button"
                                        onClick={() => handleResolveLineWithMenuItem(line.rowId, m)}
                                        className={`text-left px-2.5 py-1.5 rounded-lg border text-xs flex items-center justify-between gap-2 cursor-pointer ${surface.neutralBtn}`}
                                      >
                                        <span className="truncate font-semibold">{m.name}</span>
                                        <span className="text-[#f97316] font-extrabold shrink-0">
                                          {formatPkr(m.pricePkr)}
                                        </span>
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Step 3: Editable Customer, Address, Type & Charges */}
                  <div className={`p-3.5 rounded-2xl border space-y-3 ${surface.card}`}>
                    <h3 className="text-xs font-extrabold">
                      Customer, Delivery &amp; Payment Details (Editable)
                    </h3>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div>
                        <label className={`text-[11px] font-bold block mb-1 ${surface.muted}`}>
                          Order Type
                        </label>
                        <select
                          aria-label="WhatsApp Order Type"
                          value={orderType}
                          onChange={(e) => {
                            const next = e.target.value as OrderType;
                            setOrderType(next);
                            if (next !== 'delivery') setDeliveryFeePkr(0);
                            else if (deliveryFeePkr === 0) setDeliveryFeePkr(defaultDeliveryFeePkr);
                          }}
                          className={`w-full h-9 px-2.5 rounded-xl border text-xs font-bold outline-none ${surface.input}`}
                        >
                          <option value="delivery">Delivery</option>
                          <option value="takeaway">Takeaway</option>
                          <option value="dine_in">Dine-In</option>
                        </select>
                      </div>

                      <div>
                        <label className={`text-[11px] font-bold block mb-1 ${surface.muted}`}>
                          Customer Name{' '}
                          {orderType !== 'dine_in' && !customerName.trim() && (
                            <span className="text-amber-400">(Missing)</span>
                          )}
                        </label>
                        <input
                          type="text"
                          aria-label="Customer Name"
                          value={customerName}
                          onChange={(e) => setCustomerName(e.target.value)}
                          placeholder="Enter customer name"
                          className={`w-full h-9 px-2.5 rounded-xl border text-xs outline-none ${surface.input}`}
                        />
                      </div>

                      <div>
                        <label className={`text-[11px] font-bold block mb-1 ${surface.muted}`}>
                          Phone Number{' '}
                          {orderType !== 'dine_in' && !customerPhone.trim() && (
                            <span className="text-amber-400">(Missing)</span>
                          )}
                        </label>
                        <input
                          type="tel"
                          aria-label="Customer Phone"
                          value={customerPhone}
                          onChange={(e) => setCustomerPhone(e.target.value)}
                          placeholder="03XX-XXXXXXX"
                          className={`w-full h-9 px-2.5 rounded-xl border text-xs outline-none ${surface.input}`}
                        />
                      </div>
                    </div>

                    {orderType === 'dine_in' && (
                      <div>
                        <label className={`text-[11px] font-bold block mb-1 ${surface.muted}`}>
                          Table Selection
                        </label>
                        <select
                          aria-label="Select Table"
                          value={tableId}
                          onChange={(e) => setTableId(e.target.value)}
                          className={`w-full h-9 px-2.5 rounded-xl border text-xs font-bold outline-none ${surface.input}`}
                        >
                          <option value="">-- Select Table (Optional) --</option>
                          {tables.map((t) => (
                            <option key={t.id} value={t.id}>
                              Table {t.number} ({t.floorName || 'Hall'}) — {t.status}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {orderType === 'delivery' && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className={`text-[11px] font-bold block mb-1 ${surface.muted}`}>
                            Complete Delivery Address{' '}
                            {!deliveryAddress.trim() && !parsedMeta?.locationMapUrl && (
                              <span className="text-amber-400">(Missing)</span>
                            )}
                          </label>
                          <input
                            type="text"
                            aria-label="Complete Delivery Address"
                            value={deliveryAddress}
                            onChange={(e) => setDeliveryAddress(e.target.value)}
                            placeholder="House, Street, Sector, City"
                            className={`w-full h-9 px-2.5 rounded-xl border text-xs outline-none ${surface.input}`}
                          />
                        </div>
                        <div>
                          <label className={`text-[11px] font-bold block mb-1 ${surface.muted}`}>
                            Delivery Instructions / Landmark
                          </label>
                          <input
                            type="text"
                            aria-label="Delivery Instructions"
                            value={deliveryInstructions}
                            onChange={(e) => setDeliveryInstructions(e.target.value)}
                            placeholder="Near mosque, call on arrival..."
                            className={`w-full h-9 px-2.5 rounded-xl border text-xs outline-none ${surface.input}`}
                          />
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      <div>
                        <label className={`text-[11px] font-bold block mb-1 ${surface.muted}`}>
                          Payment Method
                        </label>
                        <select
                          aria-label="Payment Method"
                          value={paymentMethod}
                          onChange={(e) => setPaymentMethod(e.target.value)}
                          className={`w-full h-9 px-2.5 rounded-xl border text-xs font-bold outline-none ${surface.input}`}
                        >
                          {PAYMENT_OPTIONS.map((pm) => (
                            <option key={pm} value={pm}>
                              {pm}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className={`text-[11px] font-bold block mb-1 ${surface.muted}`}>
                          Delivery Charges
                        </label>
                        <input
                          type="number"
                          min={0}
                          disabled={orderType !== 'delivery'}
                          value={orderType === 'delivery' ? deliveryFeePkr : 0}
                          onChange={(e) =>
                            setDeliveryFeePkr(Math.max(0, Number(e.target.value) || 0))
                          }
                          className={`w-full h-9 px-2.5 rounded-xl border text-xs outline-none disabled:opacity-50 ${surface.input}`}
                        />
                      </div>

                      <div>
                        <label className={`text-[11px] font-bold block mb-1 ${surface.muted}`}>
                          Discount (PKR)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={discountPkr}
                          onChange={(e) => setDiscountPkr(Math.max(0, Number(e.target.value) || 0))}
                          className={`w-full h-9 px-2.5 rounded-xl border text-xs outline-none ${surface.input}`}
                        />
                      </div>

                      <div>
                        <label className={`text-[11px] font-bold block mb-1 ${surface.muted}`}>
                          Transaction ID (Opt)
                        </label>
                        <input
                          type="text"
                          value={transactionId}
                          onChange={(e) => setTransactionId(e.target.value)}
                          placeholder="TID"
                          className={`w-full h-9 px-2.5 rounded-xl border text-xs outline-none ${surface.input}`}
                        />
                      </div>
                    </div>

                    <div>
                      <label className={`text-[11px] font-bold block mb-1 ${surface.muted}`}>
                        Kitchen / Special Order Notes
                      </label>
                      <input
                        type="text"
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder="Spice level, cutlery, extra notes..."
                        className={`w-full h-9 px-2.5 rounded-xl border text-xs outline-none ${surface.input}`}
                      />
                    </div>

                    {/* Recalculated Totals Strip */}
                    <div className={`p-3 rounded-xl border flex items-center justify-between gap-3 flex-wrap ${surface.inner}`}>
                      <div className="text-xs space-x-3">
                        <span>
                          Subtotal: <strong>{formatPkr(totals.subtotalPkr)}</strong>
                        </span>
                        {totals.discountPkr > 0 && (
                          <span className="text-emerald-400">
                            Discount: -{formatPkr(totals.discountPkr)}
                          </span>
                        )}
                        {totals.deliveryFeePkr > 0 && (
                          <span>Delivery: {formatPkr(totals.deliveryFeePkr)}</span>
                        )}
                      </div>
                      <div className="text-sm font-black text-[#f97316]">
                        Grand Total: {formatPkr(totals.totalPkr)}
                      </div>
                    </div>
                  </div>
                </>
              )}
            </>
          ) : (
            /* Step 4: Order Preview Screen before Confirmation */
            <div data-testid="whatsapp-order-preview" className={`p-4 rounded-2xl border space-y-3.5 ${surface.card}`}>
              <div className="flex items-center justify-between gap-2 flex-wrap border-b border-current/10 pb-2.5">
                <div>
                  <span className="px-2 py-0.5 rounded-md bg-[#25D366]/18 text-[#25D366] text-[10px] font-extrabold uppercase">
                    Source: WhatsApp
                  </span>
                  <h3 className="text-sm font-black mt-1">
                    {orderType.replace('_', ' ').toUpperCase()} ORDER PREVIEW
                  </h3>
                </div>
                <span className={`text-[11px] font-bold ${isOnline ? 'text-emerald-400' : 'text-amber-400'}`}>
                  {isOnline
                    ? 'Will sync immediately to Admin & Counter'
                    : 'Offline: Will save locally & auto-sync on reconnect'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                <div>
                  <span className={surface.muted}>Customer: </span>
                  <strong>{customerName || '(Not provided)'}</strong>
                </div>
                <div>
                  <span className={surface.muted}>Phone: </span>
                  <strong>{customerPhone || '(Not provided)'}</strong>
                </div>
                {orderType === 'delivery' && (
                  <div className="sm:col-span-2">
                    <span className={surface.muted}>Delivery Address: </span>
                    <strong>{deliveryAddress || parsedMeta?.locationMapUrl || '(Missing)'}</strong>
                  </div>
                )}
                {deliveryInstructions && (
                  <div className="sm:col-span-2">
                    <span className={surface.muted}>Delivery Instructions: </span>
                    <span>{deliveryInstructions}</span>
                  </div>
                )}
                <div>
                  <span className={surface.muted}>Payment: </span>
                  <strong>
                    {paymentMethod}
                    {transactionId ? ` (TID: ${transactionId})` : ''}
                  </strong>
                </div>
                {notes && (
                  <div>
                    <span className={surface.muted}>Notes: </span>
                    <span>{notes}</span>
                  </div>
                )}
              </div>

              <div className={`rounded-xl border divide-y divide-current/10 ${surface.inner}`}>
                {parsedLines.map((line) => (
                  <div key={line.rowId} className="px-3 py-2 flex items-start justify-between gap-2 text-xs">
                    <div>
                      <div className="font-bold">
                        {line.quantity}x {line.matchedMenuItemName}
                        {line.selectedVariation ? ` (${line.selectedVariation})` : ''}
                      </div>
                      {line.addOns.length > 0 && (
                        <div className={`text-[11px] ${surface.muted}`}>
                          + {line.addOns.map((a) => a.name).join(', ')}
                        </div>
                      )}
                      {line.specialInstruction && (
                        <div className="text-[11px] text-amber-400">
                          Note: {line.specialInstruction}
                        </div>
                      )}
                    </div>
                    <strong className="shrink-0">{formatPkr(line.lineTotalPkr)}</strong>
                  </div>
                ))}
              </div>

              <div className="space-y-1 text-xs border-t border-current/10 pt-2.5">
                <div className="flex justify-between">
                  <span className={surface.muted}>Subtotal</span>
                  <span>{formatPkr(totals.subtotalPkr)}</span>
                </div>
                {totals.discountPkr > 0 && (
                  <div className="flex justify-between text-emerald-400">
                    <span>Discount</span>
                    <span>-{formatPkr(totals.discountPkr)}</span>
                  </div>
                )}
                {totals.deliveryFeePkr > 0 && (
                  <div className="flex justify-between">
                    <span className={surface.muted}>Delivery Charges</span>
                    <span>{formatPkr(totals.deliveryFeePkr)}</span>
                  </div>
                )}
                <div className="flex justify-between text-base font-black text-[#f97316] pt-1">
                  <span>Grand Total</span>
                  <span>{formatPkr(totals.totalPkr)}</span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className={`px-4 py-3 border-t flex items-center justify-between gap-2 flex-wrap shrink-0 ${surface.header}`}>
          <button
            type="button"
            onClick={onClose}
            className={`h-10 px-4 rounded-xl border text-xs font-extrabold cursor-pointer ${surface.neutralBtn}`}
          >
            Cancel
          </button>

          {step === 'input' ? (
            <button
              type="button"
              onClick={handleOpenPreview}
              disabled={parsedLines.length === 0 || unmatchedCount > 0 || duplicateCheck.isDuplicate}
              className="h-10 px-5 rounded-xl bg-[#f97316] hover:bg-[#ea580c] disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
            >
              <Eye className="w-4 h-4" />
              <span>
                {unmatchedCount > 0
                  ? `Resolve ${unmatchedCount} Unmatched Item(s)`
                  : 'Preview Order'}
              </span>
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setStep('input')}
                className={`h-10 px-4 rounded-xl border text-xs font-extrabold flex items-center gap-1.5 cursor-pointer ${surface.neutralBtn}`}
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Edit Order</span>
              </button>
              <button
                type="button"
                data-testid="whatsapp-confirm-create-btn"
                disabled={submitting || duplicateCheck.isDuplicate || unmatchedCount > 0}
                onClick={() => void handleConfirmCreate()}
                className="h-10 px-5 rounded-xl bg-[#22c55e] hover:bg-[#16a34a] disabled:opacity-50 text-slate-950 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{submitting ? 'Creating Order...' : 'Confirm & Create Order'}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
