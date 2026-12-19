/**
 * Checkout module:
 * - Authenticates customer (Google or Anonymous guest UID).
 * - Creates compliant customer_web order doc matching firestore.rules.
 * - Writes orders/{id} and publicOrderTracking/{id} atomically using writeBatch.
 * - Supports standard Google Maps URL sharing without requiring an API key.
 * - Queues genuinely offline orders and guards against permission errors.
 */
import {
  doc,
  runTransaction,
  writeBatch,
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js';
import { ensureCustomerAuthUid } from './auth.js';
import { buildGoogleMapsUrl, db, sanitizeId } from './firebase.js';

const QUEUE_KEY = 'ds_customer_offline_queue_v1';

export function readOfflineQueue() {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function saveOfflineQueue(queue) {
  try {
    if (!queue || queue.length === 0) localStorage.removeItem(QUEUE_KEY);
    else localStorage.setItem(QUEUE_KEY, JSON.stringify(queue.slice(-20)));
  } catch {
    // ignore
  }
}

export function captureCurrentGps() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('GPS location is not supported by this browser.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        resolve({
          lat,
          lng,
          accuracy: Math.round(pos.coords.accuracy || 0),
          capturedAt: new Date().toISOString(),
          mapUrl: buildGoogleMapsUrl(lat, lng),
        });
      },
      (err) => reject(new Error(err.message || 'Location permission denied.')),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 },
    );
  });
}

function isOfflineError(err) {
  if (!navigator.onLine) return true;
  const code = String(err?.code || '').toLowerCase();
  if (
    code.includes('permission-denied') ||
    code.includes('unauthenticated') ||
    code.includes('operation-not-allowed') ||
    code.includes('invalid-argument')
  ) {
    return false;
  }
  const msg = String(err?.message || '').toLowerCase();
  if (msg.includes('permission') || msg.includes('anonymous') || msg.includes('guest checkout')) {
    return false;
  }
  return code.includes('unavailable') || msg.includes('network') || msg.includes('failed to fetch');
}

export async function submitCustomerOrder(params) {
  const {
    lines,
    totals,
    orderType,
    customerName,
    customerPhone,
    tableNumber,
    guestCount,
    deliveryAddress,
    gps,
    paymentMethod,
    transactionId,
    note,
  } = params;

  if (!lines || lines.length === 0) throw new Error('Your cart is empty.');
  if (orderType !== 'dine_in') {
    if (!customerName.trim()) throw new Error('Please enter your name.');
    if (!customerPhone.trim()) throw new Error('Please enter your mobile number.');
    if (orderType === 'delivery' && !deliveryAddress.trim()) {
      throw new Error('Please enter your delivery address or tap Share Location.');
    }
  }

  const isDigital = ['EasyPaisa', 'JazzCash', 'Bank Transfer'].includes(paymentMethod);
  if (isDigital && !transactionId.trim()) {
    throw new Error(`Please enter the ${paymentMethod} Transaction ID (TID).`);
  }

  const nowIso = new Date().toISOString();
  const rand = Math.random().toString(36).slice(2, 8);
  const orderId = sanitizeId(`web_${Date.now()}_${rand}`);
  const orderNumber = `DS-${String(Date.now()).slice(-4)}-${Math.floor(100 + Math.random() * 899)}`;
  const effectiveTable = String(tableNumber || '1').replace(/^table[\s_-]*/i, '').trim() || '1';
  const tableId = orderType === 'dine_in' ? sanitizeId(`table_${effectiveTable}`) : '';
  const paymentMethodLabel =
    paymentMethod === 'Cash on Delivery' && orderType !== 'delivery' ? 'Cash' : paymentMethod;

  const orderDoc = {
    id: orderId,
    orderNumber,
    idempotencyKey: orderId,
    channel: 'customer_web',
    orderType,
    status: 'pending',
    customerName: (customerName.trim() || `Table ${effectiveTable} Guest`).slice(0, 120),
    customerPhone: (customerPhone.trim() || `Table-${effectiveTable}`).slice(0, 32),
    items: lines.map((l) => ({
      lineId: l.lineId,
      itemId: l.itemId,
      name: l.name,
      unitPricePkr: l.unitPricePkr,
      quantity: l.quantity,
      lineTotalPkr: l.lineTotalPkr,
      source: 'customer_qr',
      addedAt: nowIso,
    })),
    subtotalPkr: totals.grossSubtotalPkr,
    discountPkr: totals.discountPkr,
    taxPkr: totals.taxPkr,
    deliveryFeePkr: totals.deliveryFeePkr,
    extraChargesPkr: 0,
    totalPkr: totals.totalPkr,
    paidPkr: 0,
    paymentMethod: paymentMethodLabel,
    paymentStatus: isDigital && transactionId.trim() ? 'partial' : 'unpaid',
    paymentVerificationStatus: isDigital ? 'pending_verification' : 'not_required',
    codCollectionStatus:
      orderType === 'delivery' && paymentMethodLabel === 'Cash on Delivery' ? 'pending' : 'not_applicable',
    notes: String(note || '').slice(0, 300),
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  if (orderType === 'dine_in') {
    orderDoc.tableId = tableId;
    orderDoc.tableLabel = `Table ${effectiveTable}`.slice(0, 40);
    orderDoc.guestCount = Math.min(40, Math.max(1, Math.round(Number(guestCount) || 2)));
  }
  if (orderType === 'delivery') {
    orderDoc.deliveryAddress = deliveryAddress.trim().slice(0, 400);
    if (gps && Number.isFinite(gps.lat) && Number.isFinite(gps.lng)) {
      orderDoc.deliveryLat = gps.lat;
      orderDoc.deliveryLng = gps.lng;
      orderDoc.locationMapUrl = gps.mapUrl;
    }
  }
  if (transactionId.trim()) {
    orderDoc.transactionId = transactionId.trim().slice(0, 80);
  }

  const trackingDoc = {
    id: orderId,
    orderNumber,
    orderType,
    status: 'pending',
    paymentMethod: paymentMethodLabel,
    paymentStatus: orderDoc.paymentStatus,
    paymentVerificationStatus: orderDoc.paymentVerificationStatus,
    paidPkr: 0,
    totalPkr: totals.totalPkr,
    ...(orderType === 'dine_in'
      ? { tableId, tableLabel: orderDoc.tableLabel, guestCount: orderDoc.guestCount }
      : {}),
    ...(orderType === 'delivery' && gps ? { deliveryLat: gps.lat, deliveryLng: gps.lng } : {}),
    updatedAt: nowIso,
  };

  let savedOffline = !navigator.onLine;
  if (!savedOffline) {
    try {
      const authSession = await ensureCustomerAuthUid();
      orderDoc.customerUid = authSession.uid;

      if (orderType === 'dine_in' && tableId) {
        await runTransaction(db, async (tx) => {
          const tableRef = doc(db, 'tables', tableId);
          const tableSnap = await tx.get(tableRef);
          const tableData = tableSnap.exists() ? tableSnap.data() : null;

          tx.set(doc(db, 'orders', orderId), orderDoc);
          tx.set(doc(db, 'publicOrderTracking', orderId), trackingDoc);
          if (tableSnap.exists() && tableData && tableData.status === 'free') {
            tx.update(tableRef, {
              status: 'occupied',
              activeOrderId: orderId,
              guestCount: orderDoc.guestCount,
              updatedAt: nowIso,
            });
          }
          tx.set(doc(db, `orders/${orderId}/events`, `evt_qr_${Date.now()}`), {
            action: 'customer_qr_order_created',
            note: `Dine-in order placed for ${orderDoc.tableLabel} (${orderDoc.guestCount} guests)`,
            actorEmail: authSession.actorEmail,
            createdAt: nowIso,
          });
        });
      } else {
        const batch = writeBatch(db);
        batch.set(doc(db, 'orders', orderId), orderDoc);
        batch.set(doc(db, 'publicOrderTracking', orderId), trackingDoc);
        await batch.commit();
      }
    } catch (err) {
      if (isOfflineError(err)) {
        savedOffline = true;
      } else {
        throw err;
      }
    }
  }

  if (savedOffline) {
    const queue = readOfflineQueue();
    queue.push({ orderDoc, trackingDoc });
    saveOfflineQueue(queue);
  }

  return { orderDoc, trackingDoc, savedOffline };
}

export async function flushCustomerOfflineQueue() {
  if (!navigator.onLine) return 0;
  const queue = readOfflineQueue();
  if (queue.length === 0) return 0;

  const authSession = await ensureCustomerAuthUid();
  const remaining = [];
  let synced = 0;

  for (const entry of queue) {
    const orderId = String(entry?.orderDoc?.id || '');
    if (!orderId) continue;
    const existingUid = String(entry.orderDoc.customerUid || '');
    if (existingUid && existingUid !== authSession.uid) {
      remaining.push(entry);
      continue;
    }
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'orders', orderId), { ...entry.orderDoc, customerUid: authSession.uid });
      batch.set(doc(db, 'publicOrderTracking', orderId), entry.trackingDoc);
      await batch.commit();
      synced += 1;
    } catch {
      remaining.push(entry);
    }
  }

  saveOfflineQueue(remaining);
  return synced;
}
