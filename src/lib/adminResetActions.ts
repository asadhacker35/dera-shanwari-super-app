import {collection, deleteDoc, doc, getDocs, writeBatch} from 'firebase/firestore';
import {db} from '../firebase';
import {clearAdminOrderCache} from './adminOrderCache';
import {recordDeletedOrderTombstones} from './deletedOrderTombstones';
import {sqlDeleteOrder} from './sqlOrdersClient';
import type {RiderRecord, WaiterRecord} from '../types';
import {
  chunkItems,
  isLockedOwnerEmail,
  matchAccountRiderIds,
  matchAccountWaiterIds,
} from './adminResetHelpers';

export interface ResetOperationResult {
  deletedCount: number;
  skippedOwnerCount: number;
  collectionsCleared: string[];
}

/**
 * Deletes every document in a Firestore collection in bounded <=400 writeBatches.
 * Strictly refuses to delete derashanwariresturantfastfood@gmail.com from authorizedEmails.
 */
export async function deleteCollectionDocuments(
  collectionName: string,
  shouldDelete?: (docId: string, data: Record<string, unknown>) => boolean,
): Promise<{deleted: number; skippedOwner: number}> {
  const snap = await getDocs(collection(db, collectionName));
  if (snap.empty) return {deleted: 0, skippedOwner: 0};

  let skippedOwner = 0;
  const targets = snap.docs.filter((d) => {
    const data = d.data() as Record<string, unknown>;
    if (collectionName === 'authorizedEmails') {
      const emailField = typeof data.email === 'string' ? data.email : '';
      if (isLockedOwnerEmail(d.id) || isLockedOwnerEmail(emailField)) {
        skippedOwner += 1;
        return false;
      }
    }
    if (shouldDelete) return shouldDelete(d.id, data);
    return true;
  });

  if (targets.length === 0) return {deleted: 0, skippedOwner};

  let deleted = 0;
  const batches = chunkItems(targets, 400);
  for (const chunk of batches) {
    const batch = writeBatch(db);
    for (const d of chunk) {
      batch.delete(doc(db, collectionName, d.id));
    }
    await batch.commit();
    deleted += chunk.length;
  }

  return {deleted, skippedOwner};
}

/**
 * Permanently deletes a single non-owner staff account from authorizedEmails
 * and removes any matching waiter/rider profile documents so re-login requires fresh approval.
 */
export async function deleteStaffAccountCompletely(input: {
  docId: string;
  email: string;
  waiters: ReadonlyArray<Pick<WaiterRecord, 'id' | 'email'>>;
  riders: ReadonlyArray<Pick<RiderRecord, 'id' | 'email'>>;
}): Promise<{deletedDocs: number; waiterIds: string[]; riderIds: string[]}> {
  if (isLockedOwnerEmail(input.email) || isLockedOwnerEmail(input.docId)) {
    throw new Error('The Master Super Admin account is permanently protected and cannot be deleted.');
  }

  const batch = writeBatch(db);
  batch.delete(doc(db, 'authorizedEmails', input.docId));
  let deletedDocs = 1;

  const waiterIds = matchAccountWaiterIds(input.email, input.waiters);
  for (const wid of waiterIds) {
    batch.delete(doc(db, 'waiters', wid));
    deletedDocs += 1;
  }

  const riderIds = matchAccountRiderIds(input.email, input.riders);
  for (const rid of riderIds) {
    batch.delete(doc(db, 'riders', rid));
    deletedDocs += 1;
  }

  await batch.commit();

  // Best-effort cleanup of rider device heartbeat records
  for (const rid of riderIds) {
    await deleteDoc(doc(db, 'riderDevices', rid)).catch(() => {});
  }

  return {deletedDocs, waiterIds, riderIds};
}

export async function deleteAllRidersInFirestore(): Promise<ResetOperationResult> {
  const res = await deleteCollectionDocuments('riders');
  const devRes = await deleteCollectionDocuments('riderDevices').catch(() => ({deleted: 0, skippedOwner: 0}));
  return {
    deletedCount: res.deleted + devRes.deleted,
    skippedOwnerCount: 0,
    collectionsCleared: ['riders', 'riderDevices'],
  };
}

export async function deleteAllDeliveriesAndCashInFirestore(): Promise<ResetOperationResult> {
  const a = await deleteCollectionDocuments('riderAssignments');
  const s = await deleteCollectionDocuments('riderSOS');
  const c = await deleteCollectionDocuments('cashSessions');
  return {
    deletedCount: a.deleted + s.deleted + c.deleted,
    skippedOwnerCount: 0,
    collectionsCleared: ['riderAssignments', 'riderSOS', 'cashSessions'],
  };
}

export async function deleteAllExpensesInFirestore(): Promise<ResetOperationResult> {
  const e = await deleteCollectionDocuments('expenses');
  return {
    deletedCount: e.deleted,
    skippedOwnerCount: 0,
    collectionsCleared: ['expenses'],
  };
}

export async function deleteAllNonOwnerAccountsInFirestore(): Promise<ResetOperationResult> {
  const authRes = await deleteCollectionDocuments('authorizedEmails');
  const waiterRes = await deleteCollectionDocuments('waiters');
  const riderRes = await deleteCollectionDocuments('riders');
  await deleteCollectionDocuments('riderDevices').catch(() => ({deleted: 0, skippedOwner: 0}));
  return {
    deletedCount: authRes.deleted + waiterRes.deleted + riderRes.deleted,
    skippedOwnerCount: authRes.skippedOwner,
    collectionsCleared: ['authorizedEmails (non-owner)', 'waiters', 'riders'],
  };
}

export async function deleteAllOrdersAndHistoryInFirestore(): Promise<ResetOperationResult> {
  const existingSnap = await getDocs(collection(db, 'orders'));
  const existingIds = existingSnap.docs.map((d) => d.id);
  if (existingIds.length > 0) {
    recordDeletedOrderTombstones(existingIds);
    await Promise.allSettled(existingIds.map((id) => sqlDeleteOrder(id)));
  }
  const o = await deleteCollectionDocuments('orders');
  const t = await deleteCollectionDocuments('publicOrderTracking');
  const k = await deleteCollectionDocuments('khataTransactions');
  const h = await deleteCollectionDocuments('heldSales');
  const tablesSnap = await getDocs(collection(db, 'tables')).catch(() => null);
  if (tablesSnap && !tablesSnap.empty) {
    const nowIso = new Date().toISOString();
    const occupiedTables = tablesSnap.docs.filter((d) => {
      const data = d.data() as Record<string, unknown>;
      return data.status === 'occupied' || Boolean(data.activeOrderId);
    });
    for (const chunk of chunkItems(occupiedTables, 400)) {
      const batch = writeBatch(db);
      for (const tblDoc of chunk) {
        batch.update(doc(db, 'tables', tblDoc.id), {
          status: 'free',
          activeOrderId: '',
          guestCount: 0,
          occupiedSince: '',
          serverName: '',
          updatedAt: nowIso,
        });
      }
      await batch.commit().catch(() => {});
    }
  }
  await clearAdminOrderCache().catch(() => {});
  return {
    deletedCount: o.deleted + t.deleted + k.deleted + h.deleted,
    skippedOwnerCount: 0,
    collectionsCleared: ['orders', 'publicOrderTracking', 'khataTransactions', 'heldSales'],
  };
}

export async function deleteOrdersByIds(orderDocIds: readonly string[]): Promise<number> {
  if (orderDocIds.length === 0) return 0;
  recordDeletedOrderTombstones(orderDocIds);
  const deletedSet = new Set(orderDocIds.map((id) => String(id || '').trim()).filter(Boolean));
  let deleted = 0;
  for (const chunk of chunkItems(orderDocIds, 200)) {
    const batch = writeBatch(db);
    for (const id of chunk) {
      batch.delete(doc(db, 'orders', id));
      batch.delete(doc(db, 'publicOrderTracking', id));
    }
    await batch.commit();
    await Promise.allSettled(chunk.map((id) => sqlDeleteOrder(id)));
    deleted += chunk.length;
  }
  const tablesSnap = await getDocs(collection(db, 'tables')).catch(() => null);
  if (tablesSnap && !tablesSnap.empty) {
    const nowIso = new Date().toISOString();
    const staleTables = tablesSnap.docs.filter((d) => {
      const data = d.data() as Record<string, unknown>;
      const activeId = String(data.activeOrderId || '').trim();
      return Boolean(activeId && deletedSet.has(activeId));
    });
    for (const chunk of chunkItems(staleTables, 400)) {
      const batch = writeBatch(db);
      for (const tblDoc of chunk) {
        batch.update(doc(db, 'tables', tblDoc.id), {
          status: 'free',
          activeOrderId: '',
          guestCount: 0,
          occupiedSince: '',
          serverName: '',
          updatedAt: nowIso,
        });
      }
      await batch.commit().catch(() => {});
    }
  }
  return deleted;
}

export async function freshStartZeroEverythingInFirestore(): Promise<ResetOperationResult> {
  const r1 = await deleteAllOrdersAndHistoryInFirestore();
  const r2 = await deleteAllDeliveriesAndCashInFirestore();
  const r3 = await deleteAllExpensesInFirestore();
  const r4 = await deleteAllNonOwnerAccountsInFirestore();
  return {
    deletedCount: r1.deletedCount + r2.deletedCount + r3.deletedCount + r4.deletedCount,
    skippedOwnerCount: r4.skippedOwnerCount,
    collectionsCleared: [
      ...r1.collectionsCleared,
      ...r2.collectionsCleared,
      ...r3.collectionsCleared,
      ...r4.collectionsCleared,
    ],
  };
}
