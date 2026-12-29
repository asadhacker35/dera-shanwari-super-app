import {doc, runTransaction} from 'firebase/firestore';
import {db} from '../firebase';
import type {
  AiActionLog,
  AuthorizedStaffEmail,
  CashSession,
  DiningTable,
  OrderLineItem,
  OrderRecord,
  RiderRecord,
  StaffRoleOption,
  WaiterRecord,
} from '../types';
import {
  deleteAllDeliveriesAndCashInFirestore,
  deleteAllExpensesInFirestore,
  deleteAllNonOwnerAccountsInFirestore,
  deleteAllOrdersAndHistoryInFirestore,
  deleteAllRidersInFirestore,
  deleteStaffAccountCompletely,
  freshStartZeroEverythingInFirestore,
} from './adminResetActions';
import {isLockedOwnerEmail, normalizeEmailLower} from './adminResetHelpers';
import {getKarachiDateKey} from './format';
import {
  normalizeText,
  preprocessCommandText,
  type AgentStoragePort,
  type AiResetScope,
  type PrintOutcome,
  type PrinterStatusInfo,
  type UndoDescriptor,
} from './aiAgentEngine';

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj ?? {})) {
    if (v !== undefined && k !== 'pendingSync') {
      out[k] = v;
    }
  }
  return out;
}

export interface FirebaseAgentDeps {
  printerStatus: PrinterStatusInfo;
  ordersSnapshot: OrderRecord[];
  authorizedEmailsSnapshot?: AuthorizedStaffEmail[];
  waitersSnapshot?: WaiterRecord[];
  ridersSnapshot?: RiderRecord[];
  cashSessionsSnapshot?: CashSession[];
  safeSetDoc: (collectionName: string, docId: string, data: Record<string, unknown>) => Promise<void>;
  safeUpdateDoc?: (collectionName: string, docId: string, data: Record<string, unknown>) => Promise<void>;
  safeDeleteDoc?: (collectionName: string, docId: string) => Promise<void>;
  assignRiderToOrder: (order: OrderRecord, rider: RiderRecord) => Promise<void>;
  grantOrUpdateStaffEmail?: (input: {
    email: string;
    name: string;
    role: AuthorizedStaffEmail['role'];
    roles?: StaffRoleOption[];
    notes?: string;
  }) => Promise<void>;
  deleteOrderWithCleanup?: (order: OrderRecord, reason?: string) => Promise<void>;
  deleteRiderProfile?: (riderId: string, reason?: string) => Promise<{ok: boolean; message: string}>;
  deleteCustomerRecord?: (customerId: string, reason?: string) => Promise<{ok: boolean; message: string}>;
  refreshOrdersNow?: () => Promise<OrderRecord[]>;
  executeDirectPrint: (
    order: OrderRecord,
    mode?: 'both' | 'kitchen' | 'customer' | 'kitchen_addon',
  ) => Promise<boolean>;
  printOrderReceipts: (
    order: OrderRecord,
    mode?: 'both' | 'kitchen' | 'customer' | 'kitchen_addon',
  ) => Promise<boolean>;
}

export function createFirestoreAgentStorage(deps: FirebaseAgentDeps): AgentStoragePort {
  return {
    async createTableOrderTx({tableId, order, guestCount, actorEmail, eventNote}) {
      const nowIso = new Date().toISOString();
      try {
        const savedOrder = await runTransaction(db, async (tx) => {
          const tableRef = doc(db, 'tables', tableId);
          const tableSnap = await tx.get(tableRef);
          if (!tableSnap.exists()) {
            throw new Error(`Table record "${tableId}" no longer exists.`);
          }
          const tableData = tableSnap.data() as DiningTable;
          if (tableData.status === 'occupied' && tableData.activeOrderId) {
            const activeRef = doc(db, 'orders', tableData.activeOrderId);
            const activeSnap = await tx.get(activeRef);
            if (activeSnap.exists()) {
              const activeData = activeSnap.data() as OrderRecord;
              if (!['completed', 'delivered', 'cancelled'].includes(activeData.status)) {
                const err = new Error(
                  `Table ${tableData.number} was just occupied by active order #${activeData.orderNumber}.`,
                ) as Error & {conflictOrder?: OrderRecord};
                err.conflictOrder = {...activeData, id: activeSnap.id};
                throw err;
              }
            }
          }

          const orderRef = doc(db, 'orders', order.id);
          const eventRef = doc(db, `orders/${order.id}/events`, `evt_ai_${Date.now()}`);

          tx.set(orderRef, stripUndefined(order as unknown as Record<string, unknown>));
          tx.update(tableRef, {
            status: 'occupied',
            guestCount,
            activeOrderId: order.id,
          });
          tx.set(eventRef, {
            action: 'ai_order_created',
            toStatus: order.status,
            note: eventNote.slice(0, 380),
            actorEmail,
            createdAt: nowIso,
          });
          return order;
        });

        return {ok: true, order: savedOrder};
      } catch (err) {
        const conflictOrder = (err as {conflictOrder?: OrderRecord}).conflictOrder;
        return {
          ok: false,
          conflictOrder,
          error: err instanceof Error ? err.message : 'Transaction failed creating order.',
        };
      }
    },

    async addItemsToTableTx({tableId, orderId, addedLines, guestCount, actorEmail, taxPercent}) {
      const nowIso = new Date().toISOString();
      try {
        const updatedOrder = await runTransaction(db, async (tx) => {
          const tableRef = doc(db, 'tables', tableId);
          const orderRef = doc(db, 'orders', orderId);
          const [tableSnap, orderSnap] = await Promise.all([tx.get(tableRef), tx.get(orderRef)]);

          if (!tableSnap.exists() || !orderSnap.exists()) {
            throw new Error('Table or active order no longer exists.');
          }
          const current = {id: orderSnap.id, ...(orderSnap.data() as Omit<OrderRecord, 'id'>)} as OrderRecord;
          if (['completed', 'delivered', 'cancelled'].includes(current.status)) {
            throw new Error(`Order #${current.orderNumber} is already ${current.status}.`);
          }

          const mergedItems: OrderLineItem[] = [...(current.items || [])];
          for (const incoming of addedLines) {
            const idx = mergedItems.findIndex(
              (x) => x.itemId === incoming.itemId && x.name === incoming.name,
            );
            if (idx >= 0) {
              const nextQty = mergedItems[idx].quantity + incoming.quantity;
              mergedItems[idx] = {
                ...mergedItems[idx],
                quantity: nextQty,
                lineTotalPkr: nextQty * mergedItems[idx].unitPricePkr,
              };
            } else {
              mergedItems.push(incoming);
            }
          }

          const subtotalPkr = mergedItems.reduce((s, x) => s + x.lineTotalPkr, 0);
          const taxPkr =
            taxPercent > 0 ? Math.round((subtotalPkr * taxPercent) / 100) : current.taxPkr || 0;
          const totalPkr = Math.max(
            0,
            subtotalPkr - (current.discountPkr || 0) + taxPkr + (current.extraChargesPkr || 0),
          );
          const nextGuests = guestCount && guestCount > 0 ? guestCount : current.guestCount || 2;
          const addOnId = `addon_${Date.now()}`;

          tx.update(orderRef, {
            items: mergedItems,
            subtotalPkr,
            taxPkr,
            totalPkr,
            guestCount: nextGuests,
            lastAddOnId: addOnId,
            lastAddOnAt: nowIso,
            lastAddOnItems: addedLines,
            updatedAt: nowIso,
          });
          tx.update(tableRef, {
            status: 'occupied',
            guestCount: nextGuests,
            activeOrderId: orderId,
          });
          tx.set(doc(db, `orders/${orderId}/events`, `evt_add_${Date.now()}`), {
            action: 'ai_items_added',
            note: `Added ${addedLines.map((l) => `${l.quantity}x ${l.name}`).join(', ')}`.slice(0, 380),
            actorEmail,
            createdAt: nowIso,
          });

          return {
            ...current,
            items: mergedItems,
            subtotalPkr,
            taxPkr,
            totalPkr,
            guestCount: nextGuests,
            lastAddOnId: addOnId,
            lastAddOnAt: nowIso,
            lastAddOnItems: addedLines,
            updatedAt: nowIso,
          };
        });

        return {ok: true, order: updatedOrder};
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Transaction failed adding items.',
        };
      }
    },

    async updateOrRemoveTableItemsTx({orderId, itemsToRemove, actorEmail, taxPercent}) {
      const nowIso = new Date().toISOString();
      try {
        const result = await runTransaction(db, async (tx) => {
          const orderRef = doc(db, 'orders', orderId);
          const snap = await tx.get(orderRef);
          if (!snap.exists()) {
            throw new Error('Order no longer exists.');
          }
          const current = {id: snap.id, ...(snap.data() as Omit<OrderRecord, 'id'>)} as OrderRecord;
          if (current.paymentStatus === 'paid' || ['completed', 'cancelled'].includes(current.status)) {
            throw new Error(`Order #${current.orderNumber} is already settled/closed.`);
          }

          const nextItems = [...(current.items || [])];
          const removedLabels: string[] = [];

          for (const req of itemsToRemove) {
            const qtyToRemove = Math.max(1, Math.round(Number(req.quantity) || 1));
            const norm = normalizeText(preprocessCommandText(req.name || ''));
            const idx = nextItems.findIndex(
              (li) =>
                (req.menuItemId && li.itemId === req.menuItemId) ||
                normalizeText(li.name) === norm ||
                normalizeText(li.name).includes(norm),
            );
            if (idx >= 0) {
              const cur = nextItems[idx];
              if (cur.quantity <= qtyToRemove) {
                removedLabels.push(`Removed ${cur.quantity}x ${cur.name}`);
                nextItems.splice(idx, 1);
              } else {
                const remQty = cur.quantity - qtyToRemove;
                removedLabels.push(`Reduced ${qtyToRemove}x ${cur.name} (now ${remQty})`);
                nextItems[idx] = {
                  ...cur,
                  quantity: remQty,
                  lineTotalPkr: remQty * cur.unitPricePkr,
                };
              }
            }
          }

          if (removedLabels.length === 0) {
            throw new Error('Requested dish was not found on this active order.');
          }

          const subtotalPkr = nextItems.reduce((s, x) => s + x.lineTotalPkr, 0);
          const taxPkr = taxPercent > 0 ? Math.round((subtotalPkr * taxPercent) / 100) : current.taxPkr || 0;
          const totalPkr = Math.max(0, subtotalPkr - (current.discountPkr || 0) + taxPkr);

          tx.update(orderRef, {
            items: nextItems,
            subtotalPkr,
            taxPkr,
            totalPkr,
            updatedAt: nowIso,
          });
          tx.set(doc(db, `orders/${orderId}/events`, `evt_rm_${Date.now()}`), {
            action: 'ai_items_removed',
            note: removedLabels.join('; ').slice(0, 380),
            actorEmail,
            createdAt: nowIso,
          });

          return {
            order: {
              ...current,
              items: nextItems,
              subtotalPkr,
              taxPkr,
              totalPkr,
              updatedAt: nowIso,
            },
            removedLabels,
          };
        });

        return {ok: true, order: result.order, removedLabels: result.removedLabels};
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to update order items.',
        };
      }
    },

    async occupyTableTx({tableId, guestCount}) {
      try {
        const res = await runTransaction(db, async (tx) => {
          const tableRef = doc(db, 'tables', tableId);
          const snap = await tx.get(tableRef);
          if (!snap.exists()) {
            throw new Error('Table not found.');
          }
          const tableData = snap.data() as DiningTable;
          tx.update(tableRef, {
            status: 'occupied',
            guestCount,
          });
          return {previousGuestCount: tableData.guestCount || 0};
        });
        return {ok: true, previousGuestCount: res.previousGuestCount};
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to occupy table.',
        };
      }
    },

    async freeTableOnlyTx({tableId}) {
      try {
        await runTransaction(db, async (tx) => {
          const tableRef = doc(db, 'tables', tableId);
          const snap = await tx.get(tableRef);
          if (!snap.exists()) {
            throw new Error('Table not found.');
          }
          const tableData = snap.data() as DiningTable;
          if (tableData.activeOrderId) {
            const orderRef = doc(db, 'orders', tableData.activeOrderId);
            const orderSnap = await tx.get(orderRef);
            if (orderSnap.exists()) {
              const ord = {id: orderSnap.id, ...(orderSnap.data() as Omit<OrderRecord, 'id'>)} as OrderRecord;
              if (
                ord.paymentStatus !== 'paid' ||
                !['completed', 'cancelled', 'delivered'].includes(ord.status)
              ) {
                const err = new Error(
                  `Cannot free Table ${tableData.number}: unpaid active order #${ord.orderNumber} (Rs ${ord.totalPkr}).`,
                ) as Error & {unpaidOrder?: OrderRecord};
                err.unpaidOrder = ord;
                throw err;
              }
            }
          } else {
            const snapshotActive = deps.ordersSnapshot.find(
              (o) =>
                (o.tableId === tableId || o.tableLabel === `Table ${tableData.number}`) &&
                !['completed', 'delivered', 'cancelled'].includes(o.status),
            );
            if (snapshotActive) {
              const err = new Error(
                `Cannot free Table ${tableData.number}: unpaid active order #${snapshotActive.orderNumber} (Rs ${snapshotActive.totalPkr}).`,
              ) as Error & {unpaidOrder?: OrderRecord};
              err.unpaidOrder = snapshotActive;
              throw err;
            }
          }

          tx.update(tableRef, {
            status: 'free',
            guestCount: 0,
            activeOrderId: '',
            serverName: '',
          });
        });
        return {ok: true};
      } catch (err) {
        const unpaidOrder = (err as {unpaidOrder?: OrderRecord}).unpaidOrder;
        return {
          ok: false,
          unpaidOrder,
          error: err instanceof Error ? err.message : 'Failed to free table.',
        };
      }
    },

    async settleAndFreeTableTx({tableId, orderId, paymentMethod, actorEmail}) {
      const nowIso = new Date().toISOString();
      try {
        const settledOrder = await runTransaction(db, async (tx) => {
          const tableRef = doc(db, 'tables', tableId);
          const tableSnap = await tx.get(tableRef);
          if (!tableSnap.exists()) {
            throw new Error('Table not found.');
          }
          const tableData = tableSnap.data() as DiningTable;
          const resolvedOrderId = orderId || tableData.activeOrderId;
          let settled: OrderRecord | undefined;

          if (resolvedOrderId) {
            const orderRef = doc(db, 'orders', resolvedOrderId);
            const orderSnap = await tx.get(orderRef);
            if (orderSnap.exists()) {
              const current = {
                id: orderSnap.id,
                ...(orderSnap.data() as Omit<OrderRecord, 'id'>),
              } as OrderRecord;
              settled = {
                ...current,
                status: 'completed',
                paymentStatus: 'paid',
                paymentMethod,
                paidPkr: current.totalPkr,
                completedAt: nowIso,
                updatedAt: nowIso,
              };
              tx.update(orderRef, {
                status: 'completed',
                paymentStatus: 'paid',
                paymentMethod,
                paidPkr: current.totalPkr,
                completedAt: nowIso,
                updatedAt: nowIso,
              });
              tx.set(doc(db, `orders/${resolvedOrderId}/events`, `evt_settle_${Date.now()}`), {
                action: 'ai_order_settled',
                fromStatus: current.status,
                toStatus: 'completed',
                note: `Settled Rs ${current.totalPkr} via ${paymentMethod} & freed Table ${tableData.number}`,
                actorEmail,
                createdAt: nowIso,
              });
            }
          }

          tx.update(tableRef, {
            status: 'free',
            guestCount: 0,
            activeOrderId: '',
            serverName: '',
          });
          return settled;
        });

        return {ok: true, settledOrder};
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Settlement transaction failed.',
        };
      }
    },

    async shiftTableTx({fromTableId, toTableId, actorEmail}) {
      const nowIso = new Date().toISOString();
      try {
        const shiftedOrder = await runTransaction(db, async (tx) => {
          const fromRef = doc(db, 'tables', fromTableId);
          const toRef = doc(db, 'tables', toTableId);
          const [fromSnap, toSnap] = await Promise.all([tx.get(fromRef), tx.get(toRef)]);
          if (!fromSnap.exists() || !toSnap.exists()) {
            throw new Error('Source or destination table not found.');
          }
          const fromData = fromSnap.data() as DiningTable;
          const toData = toSnap.data() as DiningTable;

          if (toData.status === 'occupied' && toData.activeOrderId) {
            throw new Error(`Destination Table ${toData.number} is already occupied.`);
          }

          let updated: OrderRecord | undefined;
          if (fromData.activeOrderId) {
            const orderRef = doc(db, 'orders', fromData.activeOrderId);
            const orderSnap = await tx.get(orderRef);
            if (orderSnap.exists()) {
              const cur = {id: orderSnap.id, ...(orderSnap.data() as Omit<OrderRecord, 'id'>)} as OrderRecord;
              updated = {
                ...cur,
                tableId: toTableId,
                tableLabel: `Table ${toData.number}`,
                updatedAt: nowIso,
              };
              tx.update(orderRef, {
                tableId: toTableId,
                tableLabel: `Table ${toData.number}`,
                updatedAt: nowIso,
              });
              tx.set(doc(db, `orders/${cur.id}/events`, `evt_shift_${Date.now()}`), {
                action: 'ai_table_shifted',
                note: `Shifted from Table ${fromData.number} to Table ${toData.number}`,
                actorEmail,
                createdAt: nowIso,
              });
            }
          }

          tx.update(toRef, {
            status: 'occupied',
            guestCount: fromData.guestCount || updated?.guestCount || 2,
            activeOrderId: fromData.activeOrderId || '',
          });
          tx.update(fromRef, {
            status: 'free',
            guestCount: 0,
            activeOrderId: '',
          });

          return updated;
        });
        return {ok: true, shiftedOrder};
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Shift table transaction failed.',
        };
      }
    },

    async createWalkinOrder(order, actorEmail) {
      await deps.safeSetDoc('orders', order.id, stripUndefined(order as unknown as Record<string, unknown>));
      await deps.safeSetDoc(`orders/${order.id}/events`, `evt_ai_${Date.now()}`, {
        action: 'ai_order_created',
        toStatus: order.status,
        note: `Created ${order.orderType} order via AI Agent`,
        actorEmail,
        createdAt: new Date().toISOString(),
      });
    },

    async assignRiderAndNotify({order, rider}) {
      try {
        await deps.assignRiderToOrder(order, rider);
        return {ok: true, notified: true};
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to assign rider.',
        };
      }
    },

    async printOrder(order, mode): Promise<PrintOutcome> {
      const {printerStatus} = deps;
      if (printerStatus.serialConnected || printerStatus.bridgeOnline) {
        const ok = await deps.executeDirectPrint(order, mode);
        if (ok) {
          const isSerial = printerStatus.serialConnected;
          return {
            attempted: true,
            printerConnected: true,
            mode: isSerial ? 'usb_serial' : 'pos_bridge',
            message: isSerial
              ? `Printed to ${printerStatus.serialName || 'USB Thermal Printer'}`
              : 'Printed via POS80 Local Bridge',
          };
        }
        return {
          attempted: true,
          printerConnected: false,
          mode: 'manual_fallback',
          message: 'Direct thermal printer failed — system print / manual preview opened',
        };
      }

      // Honest disconnected printer reporting: open clean receipt preview for manual/system print
      await deps.printOrderReceipts(order, mode);
      return {
        attempted: true,
        printerConnected: false,
        mode: 'manual_fallback',
        message: 'Thermal printer not connected — manual print preview ready',
      };
    },

    async undoActionTx(undo: UndoDescriptor, actorEmail: string) {
      const nowIso = new Date().toISOString();
      try {
        if (undo.kind === 'unoccupy_empty_table' && undo.tableId) {
          await runTransaction(db, async (tx) => {
            const tableRef = doc(db, 'tables', undo.tableId!);
            const snap = await tx.get(tableRef);
            if (!snap.exists()) throw new Error('Table not found');
            const data = snap.data() as DiningTable;
            if (data.activeOrderId) {
              throw new Error('Cannot undo occupancy because an active order was placed on this table.');
            }
            tx.update(tableRef, {status: 'free', guestCount: 0});
          });
          return {ok: true, message: `Reverted Table ${undo.tableNumber} back to Free.`};
        }

        if (undo.kind === 'cancel_new_order' && undo.tableId && undo.orderId) {
          await runTransaction(db, async (tx) => {
            const tableRef = doc(db, 'tables', undo.tableId!);
            const orderRef = doc(db, 'orders', undo.orderId!);
            const orderSnap = await tx.get(orderRef);
            if (!orderSnap.exists()) throw new Error('Order not found');
            const ord = orderSnap.data() as OrderRecord;
            if (ord.paymentStatus === 'paid') {
              throw new Error('Cannot undo an already paid order.');
            }
            tx.update(orderRef, {
              status: 'cancelled',
              notes: `${ord.notes || ''} [Cancelled via AI Agent Undo by ${actorEmail}]`.trim(),
              updatedAt: nowIso,
            });
            tx.update(tableRef, {
              status: 'free',
              guestCount: 0,
              activeOrderId: '',
            });
            tx.set(doc(db, `orders/${undo.orderId}/events`, `evt_undo_${Date.now()}`), {
              action: 'ai_action_undone',
              fromStatus: ord.status,
              toStatus: 'cancelled',
              note: 'Compensating cancellation via AI Agent Undo (audit trail preserved)',
              actorEmail,
              createdAt: nowIso,
            });
          });
          return {ok: true, message: `Order cancelled safely and Table ${undo.tableNumber} freed (history preserved).`};
        }

        if (undo.kind === 'revert_added_items' && undo.orderId && undo.addedLineIds?.length) {
          await runTransaction(db, async (tx) => {
            const orderRef = doc(db, 'orders', undo.orderId!);
            const snap = await tx.get(orderRef);
            if (!snap.exists()) throw new Error('Order not found');
            const ord = snap.data() as OrderRecord;
            if (ord.paymentStatus === 'paid' || ord.status === 'completed') {
              throw new Error('Cannot undo items on a completed/paid order.');
            }
            const removeSet = new Set(undo.addedLineIds);
            const nextItems = (ord.items || []).filter((li) => !removeSet.has(li.lineId));
            const subtotalPkr = nextItems.reduce((s, x) => s + x.lineTotalPkr, 0);
            const totalPkr = Math.max(0, subtotalPkr - (ord.discountPkr || 0) + (ord.taxPkr || 0));
            tx.update(orderRef, {
              items: nextItems,
              subtotalPkr,
              totalPkr,
              updatedAt: nowIso,
            });
            tx.set(doc(db, `orders/${undo.orderId}/events`, `evt_undo_${Date.now()}`), {
              action: 'ai_addon_undone',
              note: 'Reverted AI-added item batch',
              actorEmail,
              createdAt: nowIso,
            });
          });
          return {ok: true, message: 'Added items batch reverted on active order.'};
        }

        return {ok: false, message: 'This action cannot be safely undone.'};
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : 'Undo failed.',
        };
      }
    },

    async updateOrderStatusTx({orderId, targetStatus, actorEmail, note}) {
      const nowIso = new Date().toISOString();
      try {
        const updatedOrder = await runTransaction(db, async (tx) => {
          const orderRef = doc(db, 'orders', orderId);
          const snap = await tx.get(orderRef);
          if (!snap.exists()) {
            throw new Error('Order not found in Firestore.');
          }
          const ord = snap.data() as OrderRecord;
          const patch: Record<string, unknown> = {
            status: targetStatus,
            updatedAt: nowIso,
          };
          if (targetStatus === 'preparing' && !ord.preparationStartedAt) {
            patch.preparationStartedAt = nowIso;
          }
          if (targetStatus === 'ready') {
            patch.readyAt = nowIso;
          }
          if (targetStatus === 'served') {
            patch.servedAt = nowIso;
            patch.tableStatusAfterServe = 'served';
          }
          if (targetStatus === 'completed') {
            patch.completedAt = nowIso;
          }
          tx.update(orderRef, patch);

          tx.set(
            doc(db, 'publicOrderTracking', orderId),
            stripUndefined({
              orderId,
              orderNumber: ord.orderNumber,
              status: targetStatus,
              orderType: ord.orderType,
              tableLabel: ord.tableLabel,
              updatedAt: nowIso,
            }),
            {merge: true},
          );

          tx.set(doc(db, `orders/${orderId}/events`, `evt_ai_status_${Date.now()}`), {
            action: 'ai_status_updated',
            fromStatus: ord.status,
            toStatus: targetStatus,
            note: note || `Updated to ${targetStatus} via AI Agent`,
            actorEmail,
            createdAt: nowIso,
          });

          return {...ord, ...patch} as OrderRecord;
        });
        return {ok: true, order: updatedOrder};
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Order status update failed.',
        };
      }
    },

    async verifyOrderPaymentTx({orderId, paymentMethod, tid, actorEmail, note}) {
      const nowIso = new Date().toISOString();
      try {
        const updatedOrder = await runTransaction(db, async (tx) => {
          const orderRef = doc(db, 'orders', orderId);
          const snap = await tx.get(orderRef);
          if (!snap.exists()) {
            throw new Error('Order not found in Firestore.');
          }
          const ord = snap.data() as OrderRecord;
          const nextMethod = paymentMethod || ord.paymentMethod || 'EasyPaisa';
          const patch: Record<string, unknown> = {
            paymentStatus: 'paid',
            paymentVerificationStatus: 'verified',
            paymentMethod: nextMethod,
            paidPkr: ord.totalPkr,
            paymentVerifiedAt: nowIso,
            paymentVerifiedBy: actorEmail,
            updatedAt: nowIso,
          };
          if (tid) {
            // K1: wahi TID doosre order par AI verify se bhi nahi lagegi.
            // Asal registry server order-create par hai, ye Admin screen ki
            // doosri jaanch hai (client registry rules se band hai).
            const normalizedTid = tid.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
            if (normalizedTid) {
              const clash = (deps.ordersSnapshot || []).find(
                (o) =>
                  o.id !== orderId &&
                  String(o.transactionId || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '') ===
                    normalizedTid,
              );
              if (clash) {
                throw new Error('This Transaction ID (TID) is already used on another order.');
              }
              patch.transactionIdNormalized = normalizedTid;
            }
            patch.transactionId = tid;
          }
          tx.update(orderRef, patch);

          tx.set(doc(db, `orders/${orderId}/events`, `evt_ai_pay_${Date.now()}`), {
            action: 'ai_payment_verified',
            toStatus: ord.status,
            note: note || `Payment verified (${nextMethod}${tid ? ` · TID ${tid}` : ''}) via AI Agent`,
            actorEmail,
            createdAt: nowIso,
          });

          return {...ord, ...patch} as OrderRecord;
        });
        return {ok: true, order: updatedOrder};
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Payment verification failed.',
        };
      }
    },

    async grantStaffAccessTx({email, name, roles, actorEmail}) {
      try {
        const cleanEmail = normalizeEmailLower(email);
        if (!cleanEmail || isLockedOwnerEmail(cleanEmail)) {
          return {ok: false, error: 'Invalid or protected email address.'};
        }
        const primaryRole: StaffRoleOption = roles[0] || 'counter';
        if (deps.grantOrUpdateStaffEmail) {
          await deps.grantOrUpdateStaffEmail({
            email: cleanEmail,
            name,
            role: primaryRole,
            roles,
            notes: `Granted via AI Agent by ${actorEmail}`,
          });
        } else {
          const nowIso = new Date().toISOString();
          await deps.safeSetDoc('authorizedEmails', cleanEmail, {
            email: cleanEmail,
            name,
            role: primaryRole,
            roles,
            status: 'active',
            active: true,
            notes: `Granted via AI Agent by ${actorEmail}`,
            createdBy: actorEmail,
            createdAt: nowIso,
            updatedAt: nowIso,
          });
        }
        return {
          ok: true,
          message: `${cleanEmail} now has active [${roles.join(', ')}] access.`,
        };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to grant staff access.',
        };
      }
    },

    async deleteStaffAccessTx({email}) {
      try {
        const cleanEmail = normalizeEmailLower(email);
        if (isLockedOwnerEmail(cleanEmail)) {
          return {ok: false, error: 'Master Super Admin account is permanently locked.'};
        }
        const matchedDoc = (deps.authorizedEmailsSnapshot || []).find(
          (a) => normalizeEmailLower(a.email || a.id) === cleanEmail,
        );
        const docId = matchedDoc?.id || cleanEmail;
        const res = await deleteStaffAccountCompletely({
          docId,
          email: cleanEmail,
          waiters: deps.waitersSnapshot || [],
          riders: deps.ridersSnapshot || [],
        });
        return {
          ok: true,
          message: `Permanently removed ${cleanEmail} (${res.deletedDocs} record${res.deletedDocs === 1 ? '' : 's'} deleted).`,
        };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to delete staff account.',
        };
      }
    },

    async deleteOrderTx({order, reason}) {
      try {
        if (deps.deleteOrderWithCleanup) {
          await deps.deleteOrderWithCleanup(order, reason);
        } else if (deps.safeDeleteDoc) {
          await deps.safeDeleteDoc('orders', order.id);
        } else {
          return {ok: false, error: 'Order deletion handler not available.'};
        }
        if (deps.refreshOrdersNow) {
          await deps.refreshOrdersNow().catch(() => {});
        }
        return {
          ok: true,
          message: `Order #${order.orderNumber} permanently deleted and linked table/rider cleaned up.`,
        };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to delete order.',
        };
      }
    },

    async deleteExpenseTx({expenseId, title}) {
      try {
        if (!deps.safeDeleteDoc) {
          return {ok: false, error: 'Expense deletion handler not available.'};
        }
        await deps.safeDeleteDoc('expenses', expenseId);
        return {
          ok: true,
          message: `Expense "${title}" permanently deleted from Firestore.`,
        };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to delete expense.',
        };
      }
    },

    async deleteRiderTx({riderId, riderName, reason}) {
      try {
        if (deps.deleteRiderProfile) {
          const res = await deps.deleteRiderProfile(riderId, reason);
          if (!res.ok) return {ok: false, error: res.message};
          return {ok: true, message: res.message};
        }
        if (deps.safeDeleteDoc) {
          await deps.safeDeleteDoc('riders', riderId);
          return {ok: true, message: `Rider "${riderName}" deleted.`};
        }
        return {ok: false, error: 'Rider deletion handler not available.'};
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to delete rider.',
        };
      }
    },

    async deleteCustomerTx({customerId, customerName, reason}) {
      try {
        if (deps.deleteCustomerRecord) {
          const res = await deps.deleteCustomerRecord(customerId, reason);
          if (!res.ok) return {ok: false, error: res.message};
          return {ok: true, message: res.message};
        }
        if (deps.safeDeleteDoc) {
          await deps.safeDeleteDoc('customers', customerId);
          return {ok: true, message: `Customer "${customerName}" deleted.`};
        }
        return {ok: false, error: 'Customer deletion handler not available.'};
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to delete customer.',
        };
      }
    },

    async resetRecordsTx({scope}: {scope: AiResetScope; actorEmail: string}) {
      try {
        let res;
        if (scope === 'expenses') {
          res = await deleteAllExpensesInFirestore();
        } else if (scope === 'deliveries_and_cash') {
          res = await deleteAllDeliveriesAndCashInFirestore();
        } else if (scope === 'riders') {
          res = await deleteAllRidersInFirestore();
        } else if (scope === 'orders') {
          res = await deleteAllOrdersAndHistoryInFirestore();
        } else if (scope === 'non_owner_accounts') {
          res = await deleteAllNonOwnerAccountsInFirestore();
        } else {
          res = await freshStartZeroEverythingInFirestore();
        }
        if (deps.refreshOrdersNow) {
          await deps.refreshOrdersNow().catch(() => {});
        }
        return {
          ok: true,
          deletedCount: res.deletedCount,
          message: `Cleared ${res.collectionsCleared.join(', ')} (${res.deletedCount} records deleted).`,
        };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Bulk reset failed.',
        };
      }
    },

    async addExpenseTx({title, amountPkr, category, actorEmail}) {
      try {
        const nowIso = new Date().toISOString();
        const expenseId = `exp_ai_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        await deps.safeSetDoc('expenses', expenseId, {
          title,
          category,
          amountPkr,
          dateKey: getKarachiDateKey(),
          notes: `Added via AI Agent by ${actorEmail}`,
          createdBy: actorEmail,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        return {
          ok: true,
          expenseId,
          message: `Saved expense "${title}" (${category}) in Firestore.`,
        };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to save expense.',
        };
      }
    },

    async updateMenuItemTx({menuItemId, name, pricePkr, available}) {
      try {
        const patch: Record<string, unknown> = {updatedAt: new Date().toISOString()};
        if (typeof pricePkr === 'number' && pricePkr > 0) patch.pricePkr = pricePkr;
        if (typeof available === 'boolean') patch.available = available;
        if (deps.safeUpdateDoc) {
          await deps.safeUpdateDoc('menuItems', menuItemId, patch);
        } else {
          await deps.safeSetDoc('menuItems', menuItemId, patch);
        }
        return {
          ok: true,
          message: `Updated "${name}" live in Firestore menu catalog.`,
        };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to update menu item.',
        };
      }
    },

    async setOpeningCashTx({amountPkr, actorEmail}) {
      try {
        const nowIso = new Date().toISOString();
        const safeAmount = Math.max(0, Math.round(amountPkr));

        // 1. Sync restaurantSettings/default AND private/config openingCashPkr (prevents reload drift)
        if (deps.safeUpdateDoc) {
          try {
            await deps.safeUpdateDoc('restaurantSettings', 'default', {
              openingCashPkr: safeAmount,
              updatedAt: nowIso,
            });
          } catch {
            await deps.safeSetDoc('restaurantSettings', 'default', {
              openingCashPkr: safeAmount,
              updatedAt: nowIso,
            });
          }
        } else {
          await deps.safeSetDoc('restaurantSettings', 'default', {
            openingCashPkr: safeAmount,
            updatedAt: nowIso,
          });
        }
        await deps
          .safeSetDoc('restaurantSettings/default/private', 'config', {
            openingCashPkr: safeAmount,
            updatedAt: nowIso,
          })
          .catch(() => {});

        // 2. Open or update active cashSessions drawer doc (deterministic daily ID prevents duplicate sessions)
        const openSession = (deps.cashSessionsSnapshot || []).find((s) => s.status === 'open');
        if (openSession) {
          if (deps.safeUpdateDoc) {
            await deps.safeUpdateDoc('cashSessions', openSession.id, {
              openingBalancePkr: safeAmount,
              updatedAt: nowIso,
            });
          } else {
            await deps.safeSetDoc('cashSessions', openSession.id, {
              ...openSession,
              openingBalancePkr: safeAmount,
            });
          }
          return {
            ok: true,
            sessionId: openSession.id,
            message: `Active Cash Drawer & Settings opening cash updated to Rs ${safeAmount.toLocaleString()}.`,
          };
        }

        const todayKey = getKarachiDateKey();
        const sessionId = `cash_${todayKey}`;
        const newSession: CashSession = {
          id: sessionId,
          openedBy: actorEmail,
          openingBalancePkr: safeAmount,
          cashInPkr: 0,
          cashOutPkr: 0,
          status: 'open',
          openedAt: nowIso,
        };
        await deps.safeSetDoc(
          'cashSessions',
          sessionId,
          newSession as unknown as Record<string, unknown>,
        );
        return {
          ok: true,
          sessionId,
          message: `Cash Drawer session (${sessionId}) set to Rs ${safeAmount.toLocaleString()} & Settings updated.`,
        };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to update opening cash.',
        };
      }
    },

    async writeAuditLog(log: AiActionLog) {
      await deps.safeSetDoc('aiActionLogs', log.id, stripUndefined(log as unknown as Record<string, unknown>));
    },
  };
}
