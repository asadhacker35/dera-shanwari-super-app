// Fix Team E 29 Dec: client reservation migration. reservedFor ka
// guestName/phone table doc mein kabhi nahi, sirf
// tables/{tableId}/private/reservation mein. Staff listener merge kare,
// QR customer ko naam/phone kabhi na mile, reserved table par QR verified
// chale aur activeOrderId mile.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  mergeTablesWithPrivateReservations,
  normalizeTableReservation,
  privateReservationDocData,
  publicQrTableFromDoc,
  qrTableHasActiveBill,
  reservationFromPrivateDoc,
  splitTableReservationWrite,
  stripTableReservation,
  TABLE_PRIVATE_RESERVATION_DOC_ID,
  tablePrivateReservationPath,
} from '../../src/lib/tableReservationPrivate';
import type {DiningTable} from '../../src/types';

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

const reservation = {guestName: 'Ahmed Raza', phone: '03001234567', time: '8:30 PM', partySize: 4};

test('split: guestName/phone table doc se bahir, private doc mein', () => {
  const split = splitTableReservationWrite({
    status: 'reserved',
    reservedFor: reservation,
    updatedAt: '2026-12-29T12:00:00.000Z',
  });
  assert.equal(split.hasReservationField, true);
  assert.deepEqual(split.reservation, reservation);
  assert.equal('reservedFor' in split.tableData, false);
  assert.equal(JSON.stringify(split.tableData).includes('Ahmed'), false);
  assert.equal(JSON.stringify(split.tableData).includes('03001234567'), false);
  assert.equal(tablePrivateReservationPath('table_5'), 'tables/table_5/private');
  assert.equal(TABLE_PRIVATE_RESERVATION_DOC_ID, 'reservation');
  assert.deepEqual(privateReservationDocData(reservation, 't'), {
    reservedFor: reservation,
    updatedAt: 't',
  });
  assert.deepEqual(reservationFromPrivateDoc({reservedFor: reservation}), reservation);
});

test('split: cancel par private delete, aam table patch reservation ko haath nahi lagata', () => {
  const cancel = splitTableReservationWrite({status: 'free', reservedFor: undefined});
  assert.equal(cancel.hasReservationField, true);
  assert.equal(cancel.reservation, null);
  assert.equal('reservedFor' in cancel.tableData, false);

  const plain = splitTableReservationWrite({status: 'occupied', activeOrderId: 'ord_1'});
  assert.equal(plain.hasReservationField, false);
  assert.equal(plain.reservation, null);
  assert.equal(plain.tableData.activeOrderId, 'ord_1');

  // Naam ke baghair reservation private doc mein bhi nahi jayegi.
  assert.equal(normalizeTableReservation({phone: '0300'}), null);
  assert.equal(normalizeTableReservation(null), null);
});

test('staff merge: private reservation reserved table par, baqi par naam/phone gayab', () => {
  const base: DiningTable = {
    id: 'table_5',
    floorId: 'hall',
    number: '5',
    shape: 'square',
    seats: 6,
    status: 'reserved',
    activeOrderId: 'ord_9',
  };
  const merged = mergeTablesWithPrivateReservations([base], {table_5: reservation});
  assert.deepEqual(merged[0].reservedFor, reservation);
  assert.equal(merged[0].activeOrderId, 'ord_9');

  const occupied = mergeTablesWithPrivateReservations(
    [{...base, status: 'occupied', reservedFor: reservation}],
    {table_5: reservation},
  );
  assert.equal(occupied[0].reservedFor, undefined);

  // Purani legacy reservation migration tak staff ko dikhegi.
  const legacy = mergeTablesWithPrivateReservations(
    [{...base, reservedFor: reservation}],
    {table_5: null},
  );
  assert.deepEqual(legacy[0].reservedFor, reservation);

  assert.equal(stripTableReservation({...base, reservedFor: reservation}).reservedFor, undefined);
});

test('QR customer: reserved table verified, activeOrderId mile, naam/phone kabhi nahi', () => {
  const qr = publicQrTableFromDoc('table_5', {
    floorId: 'hall',
    floorName: 'Hall',
    number: '5',
    label: 'Table 5',
    shape: 'square',
    seats: 6,
    status: 'reserved',
    guestCount: 4,
    activeOrderId: 'ord_9',
    reservedFor: reservation,
    serverName: 'Ali Waiter',
    updatedBy: 'staff@example.com',
  });
  assert.equal(qr.status, 'reserved');
  assert.equal(qr.activeOrderId, 'ord_9');
  assert.equal(qr.reservedFor, undefined);
  assert.equal(qr.serverName, undefined);
  assert.equal(qr.updatedBy, undefined);
  assert.equal(JSON.stringify(qr).includes('Ahmed'), false);
  assert.equal(JSON.stringify(qr).includes('03001234567'), false);
  assert.equal(qrTableHasActiveBill(qr), true);
  assert.equal(qrTableHasActiveBill({...qr, status: 'free'}), false);
  assert.equal(qrTableHasActiveBill({...qr, activeOrderId: undefined}), false);
});

test('wiring: central write split, staff private listener merge, legacy migration', () => {
  const ctx = read('src/context/AdminDataContext.tsx');
  // Reserve save/cancel dono central safeSet/safeUpdate split se guzarte hain.
  assert.match(ctx, /collectionName === 'tables' \? splitTableReservationWrite\(data\)/);
  assert.match(ctx, /batch\.update\(doc\(db, 'tables', docId\), \{\.\.\.clean, reservedFor: deleteField\(\)\}\)/);
  assert.match(ctx, /doc\(db, 'tables', tableId, 'private', TABLE_PRIVATE_RESERVATION_DOC_ID\)/);
  assert.match(ctx, /mergeTablesWithPrivateReservations\(tables, privateTableReservations\)/);
  assert.match(ctx, /tables: mergedTables/);
  // Purani table doc reservation private mein ja kar table doc saaf hota hai.
  assert.match(ctx, /legacyReservationMigrationRef/);
  assert.match(ctx, /batch\.update\(doc\(db, 'tables', tbl\.id\), \{reservedFor: deleteField\(\)/);
  // Offline queue private op alag hai, purani queued tables op bhi split hoti hai.
  assert.match(ctx, /enqueueTableWriteWithReservation/);
  assert.match(ctx, /tablePrivateReservationPath\(tableId\)/);
  // Snapshot cache mein naam/phone nahi.
  assert.match(ctx, /tables: tables\.map\(\(tbl\) => stripTableReservation\(tbl\)\)/);

  const panel = read('src/components/CounterTablesPanel.tsx');
  assert.match(panel, /onLocalTableUpdate\(activeState\.table\.id, \{status: 'reserved', reservedFor: payload\}\)/);
  assert.match(panel, /onLocalTableUpdate\(activeState\.table\.id, \{status: 'free', reservedFor: undefined\}\)/);

  const customer = read('src/components/CustomerApp.tsx');
  assert.match(customer, /publicQrTableFromDoc\(snap\.id, raw, dineInTable\)/);
  assert.match(customer, /publicQrTableFromDoc\(liveSnap\.id, lr, resolved\.number\)/);
  assert.match(customer, /qrTableHasActiveBill\(verifiedQrTable\)/);
  assert.equal(customer.includes('reservedFor'), false);
});
