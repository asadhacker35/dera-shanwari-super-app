import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  MAX_TABLE_SEATS,
  MIN_TABLE_SEATS,
  buildNewTableRecord,
  buildTableMetadataPatch,
  clampSeatCount,
  computeRoundSeatLayout,
  computeSquareSeatLayout,
  computeTableSeatLayout,
  distributeSquareSeats,
  hasLayoutCollision,
  normalizeTableShape,
  resolveFloorTablePosition,
} from '../../src/components/tables/TableSeatLayout';
import {
  getTableServingMeta,
  resolveTableServingStatus,
  summarizeTableServingCounts,
  type ResolvedTableState,
} from '../../src/lib/tableOperations';
import type {DiningTable, Floor, OrderRecord} from '../../src/types';

const REQUIRED_EXACT_SEAT_COUNTS = [2, 3, 4, 5, 6, 8, 10];
const SAMPLE_FLOORS: Floor[] = [
  {id: 'hall', name: 'Main Hall', sortOrder: 1, active: true},
  {id: 'second_floor', name: '2nd Floor', sortOrder: 2, active: true},
];

test('Round 3D tables render the exact chair count for 2, 3, 4, 5, 6, 8, 10 seats with even circular spacing and zero collisions', () => {
  for (const seats of REQUIRED_EXACT_SEAT_COUNTS) {
    const layout = computeRoundSeatLayout(seats, 150);
    assert.equal(layout.shape, 'round');
    assert.equal(layout.seatCount, seats);
    assert.equal(layout.chairs.length, seats, `Round table must render exactly ${seats} chairs`);
    assert.equal(hasLayoutCollision(layout), false, `Round table (${seats} seats) must have zero chair collisions`);

    // Verify circular even spacing (angle step = 360 / seats)
    const expectedStep = 360 / seats;
    for (let i = 1; i < layout.chairs.length; i++) {
      const prevAngle = layout.chairs[i - 1].angleDeg;
      const currAngle = layout.chairs[i].angleDeg;
      const diff = (currAngle - prevAngle + 360) % 360;
      assert.ok(
        Math.abs(diff - expectedStep) < 0.01,
        `Round table (${seats} seats) expected angle step ${expectedStep}, got ${diff}`,
      );
    }

    // Verify every chair sits cleanly outside the circular tabletop radius
    const tableRadius = layout.tableWidth / 2;
    for (const chair of layout.chairs) {
      const dist = Math.hypot(chair.x, chair.y);
      assert.ok(
        dist > tableRadius,
        `Chair #${chair.index} on ${seats}-seat round table must sit outside tabletop radius (${dist} <= ${tableRadius})`,
      );
    }
  }
});

test('Square 3D tables distribute chairs evenly across 4 sides with exact counts for 2, 3, 4, 5, 6, 8, 10 seats and zero collisions', () => {
  assert.deepEqual(distributeSquareSeats(1), [1, 0, 0, 0]);
  assert.deepEqual(distributeSquareSeats(2), [1, 0, 1, 0]);
  assert.deepEqual(distributeSquareSeats(3), [1, 1, 1, 0]);
  assert.deepEqual(distributeSquareSeats(4), [1, 1, 1, 1]);
  assert.deepEqual(distributeSquareSeats(5), [2, 1, 1, 1]);
  assert.deepEqual(distributeSquareSeats(6), [2, 1, 2, 1]);
  assert.deepEqual(distributeSquareSeats(7), [2, 2, 2, 1]);
  assert.deepEqual(distributeSquareSeats(8), [2, 2, 2, 2]);
  assert.deepEqual(distributeSquareSeats(10), [3, 2, 3, 2]);

  for (const seats of REQUIRED_EXACT_SEAT_COUNTS) {
    const layout = computeSquareSeatLayout(seats, 150);
    assert.equal(layout.shape, 'square');
    assert.equal(layout.seatCount, seats);
    assert.equal(layout.chairs.length, seats, `Square table must render exactly ${seats} chairs`);
    assert.equal(hasLayoutCollision(layout), false, `Square table (${seats} seats) must have zero chair collisions`);
  }
});

test('Exact seat count & zero-overlap holds across the entire supported range (1..40 seats) for both Round and Square tables', () => {
  for (let seats = MIN_TABLE_SEATS; seats <= MAX_TABLE_SEATS; seats++) {
    const roundLayout = computeTableSeatLayout('round', seats, 160);
    assert.equal(roundLayout.chairs.length, seats, `Round ${seats} seats`);
    assert.equal(hasLayoutCollision(roundLayout), false, `Round ${seats} collision check`);

    const squareLayout = computeTableSeatLayout('square', seats, 160);
    assert.equal(squareLayout.chairs.length, seats, `Square ${seats} seats`);
    assert.equal(hasLayoutCollision(squareLayout), false, `Square ${seats} collision check`);
  }
});

test('Seat count validation clamps out-of-range and invalid inputs safely', () => {
  assert.equal(clampSeatCount(0), MIN_TABLE_SEATS);
  assert.equal(clampSeatCount(-12), MIN_TABLE_SEATS);
  assert.equal(clampSeatCount(Number.NaN), 4);
  assert.equal(clampSeatCount(41), MAX_TABLE_SEATS);
  assert.equal(clampSeatCount(250), MAX_TABLE_SEATS);
  assert.equal(clampSeatCount(5.6), 6);
});

test('Table shape normalization & switching preserves existing table ID, status, and activeOrderId', () => {
  assert.equal(normalizeTableShape('round'), 'round');
  assert.equal(normalizeTableShape('square'), 'square');
  assert.equal(normalizeTableShape('rect'), 'square');
  assert.equal(normalizeTableShape(undefined), 'square');

  const existing: DiningTable = {
    id: 'table_hall_2',
    floorId: 'hall',
    floorName: 'Main Hall',
    number: '2',
    label: 'VIP 2',
    shape: 'square',
    seats: 4,
    status: 'occupied',
    activeOrderId: 'order_abc123',
    guestCount: 4,
  };

  const patch = buildTableMetadataPatch({
    existing,
    number: '2',
    label: 'VIP Round 2',
    floorId: 'hall',
    floors: SAMPLE_FLOORS,
    shape: 'round',
    seats: 6,
    rotationDeg: 45,
  });

  // Patch must ONLY update metadata/3D fields and never wipe activeOrderId or status
  assert.equal(patch.shape, 'round');
  assert.equal(patch.seats, 6);
  assert.equal(patch.rotationDeg, 45);
  assert.equal('id' in patch, false);
  assert.equal('status' in patch, false);
  assert.equal('activeOrderId' in patch, false);

  const merged = {...existing, ...patch};
  assert.equal(merged.id, 'table_hall_2');
  assert.equal(merged.status, 'occupied');
  assert.equal(merged.activeOrderId, 'order_abc123');
});

test('Firebase backward compatibility: legacy tables without posX/posY/rotationDeg resolve cleanly and new tables flag duplicates & avoid colliding IDs', () => {
  const legacyTable: DiningTable = {
    id: 'table_hall_1',
    floorId: 'hall',
    floorName: 'Main Hall',
    number: '1',
    shape: 'round',
    seats: 4,
    status: 'free',
  };

  const fallbackPos = resolveFloorTablePosition(legacyTable, 0, 6);
  assert.ok(fallbackPos.posX >= 10 && fallbackPos.posX <= 90);
  assert.ok(fallbackPos.posY >= 10 && fallbackPos.posY <= 90);
  assert.equal(fallbackPos.rotationDeg, 0);
  assert.equal(fallbackPos.isDefaultLayout, true);

  const customTable: DiningTable = {
    ...legacyTable,
    posX: 62.5,
    posY: 41.2,
    rotationDeg: 90,
  };
  const customPos = resolveFloorTablePosition(customTable, 0, 6);
  assert.equal(customPos.posX, 62.5);
  assert.equal(customPos.posY, 41.2);
  assert.equal(customPos.rotationDeg, 90);
  assert.equal(customPos.isDefaultLayout, false);

  // Duplicate number on same floor is flagged and generates non-colliding ID
  const dupResult = buildNewTableRecord({
    number: '1',
    floorId: 'hall',
    floors: SAMPLE_FLOORS,
    shape: 'round',
    seats: 4,
    existingTables: [legacyTable],
  });
  assert.equal(dupResult.isDuplicateNumber, true);
  assert.notEqual(dupResult.record.id, legacyTable.id);

  // Unique table creates clean record with free status and exact seats
  const okResult = buildNewTableRecord({
    number: '11',
    label: 'Family Corner',
    floorId: 'hall',
    floors: SAMPLE_FLOORS,
    shape: 'round',
    seats: 8,
    rotationDeg: 0,
    existingTables: [legacyTable],
  });
  assert.equal(okResult.isDuplicateNumber, false);
  assert.equal(okResult.record.id, 'table_11');
  assert.equal(okResult.record.shape, 'round');
  assert.equal(okResult.record.seats, 8);
  assert.equal(okResult.record.status, 'free');
});

test('Portal integration & scope boundaries: Counter, Waiter, and Admin share 3D components while Waiter stays role-restricted and Customer/Rider remain untouched', () => {
  const root = process.cwd();
  const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

  const counterPanel = read('src/components/CounterTablesPanel.tsx');
  assert.match(counterPanel, /TableFloorPlan/);
  assert.match(counterPanel, /Table3DRenderer/);
  assert.match(counterPanel, /TableCustomizerModal/);

  const waiterApp = read('src/components/WaiterApp.tsx');
  assert.match(waiterApp, /TableFloorPlan/);
  assert.match(waiterApp, /canEditLayout=\{false\}/);
  assert.match(waiterApp, /showFinancialTotal=\{false\}/);
  assert.match(waiterApp, /showReservationDetails=\{false\}/);

  const adminDashboard = read('src/components/DashboardView.tsx');
  assert.match(adminDashboard, /TableFloorPlan/);
  assert.match(adminDashboard, /Table3DRenderer/);
  assert.match(adminDashboard, /TableCustomizerModal/);

  const adminSettings = read('src/components/SettingsView.tsx');
  assert.match(adminSettings, /Table3DRenderer/);
  assert.match(adminSettings, /TableCustomizerModal/);

  // Scope preservation: Customer Website and Rider App must NOT import 3D table floor components
  const customerApp = read('src/components/CustomerApp.tsx');
  const riderApp = read('src/components/RiderApp.tsx');
  assert.doesNotMatch(customerApp, /TableFloorPlan|Table3DRenderer|RestaurantTable3D/);
  assert.doesNotMatch(riderApp, /TableFloorPlan|Table3DRenderer|RestaurantTable3D/);
});

test('Serving status resolution and summary aggregation track guest counts, served, ready, and not-served accurately', () => {
  const makeTable = (id: string, num: string, status: DiningTable['status'], guestCount?: number): DiningTable => ({
    id,
    floorId: 'hall',
    floorName: 'Main Hall',
    number: num,
    shape: 'round',
    seats: 4,
    status,
    guestCount,
  });

  const makeOrder = (status: OrderRecord['status'], isServed?: boolean, guestCount?: number) =>
    ({id: `ord_${status}_${isServed}`, status, isServed, guestCount} as unknown as OrderRecord);

  const states: ResolvedTableState[] = [
    {table: makeTable('t1', '1', 'free'), visualStatus: 'free', activeOrder: null, isOrphan: false, elapsedMinutes: 0},
    {table: makeTable('t2', '2', 'occupied', 4), visualStatus: 'occupied', activeOrder: makeOrder('preparing', false, 4), isOrphan: false, elapsedMinutes: 12},
    {table: makeTable('t3', '3', 'occupied', 2), visualStatus: 'occupied', activeOrder: makeOrder('ready', false, 2), isOrphan: false, elapsedMinutes: 20},
    {table: makeTable('t4', '4', 'occupied', 6), visualStatus: 'occupied', activeOrder: makeOrder('preparing', true, 6), isOrphan: false, elapsedMinutes: 30},
    {table: makeTable('t5', '5', 'reserved', 4), visualStatus: 'reserved', activeOrder: null, isOrphan: false, elapsedMinutes: 0},
  ];

  assert.equal(resolveTableServingStatus(states[0]), 'none');
  assert.equal(resolveTableServingStatus(states[1]), 'not_served');
  assert.equal(resolveTableServingStatus(states[2]), 'ready_to_serve');
  assert.equal(resolveTableServingStatus(states[3]), 'served');
  assert.equal(resolveTableServingStatus(states[4]), 'none');

  assert.equal(getTableServingMeta('served').shortLabel, 'Served');
  assert.equal(getTableServingMeta('ready_to_serve').shortLabel, 'Ready');
  assert.equal(getTableServingMeta('not_served').shortLabel, 'Waiting');

  const summary = summarizeTableServingCounts(states);
  assert.equal(summary.total, 5);
  assert.equal(summary.free, 1);
  assert.equal(summary.occupied, 3);
  assert.equal(summary.reserved, 1);
  assert.equal(summary.seatedGuests, 12);
  assert.equal(summary.notServed, 1);
  assert.equal(summary.readyToServe, 1);
  assert.equal(summary.served, 1);
});

test('Dedicated Tables section separation and safe Delete Table controls are wired without weakening Firestore rules', () => {
  const root = process.cwd();
  const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

  const waiterApp = read('src/components/WaiterApp.tsx');
  assert.match(waiterApp, /waiter-tab-tables/);
  assert.match(waiterApp, /waiter-dedicated-tables-view/);
  assert.match(waiterApp, /waiter-quick-table-strip/);
  assert.match(waiterApp, /waiter-table-detail-modal/);
  // Menu view must NOT embed TableFloorPlan directly inside the quick table strip
  const menuStripIdx = waiterApp.indexOf('waiter-quick-table-strip');
  const afterMenuStrip = waiterApp.slice(menuStripIdx, menuStripIdx + 2500);
  assert.doesNotMatch(afterMenuStrip, /<TableFloorPlan/);
  // Waiter must never be given Delete Table action
  assert.doesNotMatch(waiterApp, /delete-table-btn|onDeleteTable/);

  const counterApp = read('src/components/CounterApp.tsx');
  assert.match(counterApp, /counter-open-tables-btn/);
  assert.match(counterApp, /canDeleteTables=/);
  assert.match(counterApp, /onDeleteTable=/);
  assert.doesNotMatch(counterApp, /<Table3DRenderer/);

  const counterPanel = read('src/components/CounterTablesPanel.tsx');
  assert.match(counterPanel, /counter-delete-table-btn/);
  assert.match(counterPanel, /counter-confirm-delete-table-btn/);
  assert.match(counterPanel, /not_served/);
  assert.match(counterPanel, /ready_to_serve/);
  assert.match(counterPanel, /Settle or transfer active order before deleting/);

  const customizer = read('src/components/tables/TableCustomizerModal.tsx');
  assert.match(customizer, /delete-table-btn/);
  assert.match(customizer, /confirm-delete-table-btn/);
  assert.match(customizer, /Clear or transfer active order before deleting/);

  const dashboard = read('src/components/DashboardView.tsx');
  assert.match(dashboard, /handleDeleteAdminTable/);
  assert.match(dashboard, /onDelete=\{handleDeleteAdminTable\}/);

  const settings = read('src/components/SettingsView.tsx');
  assert.match(settings, /handleDeleteSettingsTable/);
  assert.match(settings, /onDelete=\{handleDeleteSettingsTable\}/);

  // Firestore rules must keep table delete strictly restricted to Admin.
  // Team G 29 Dec: purana non-greedy regex pehle band brace par ruk jata
  // tha, Team B ki tableHasPrivateReservation function beech mein aane se
  // asal allow delete line match se bahir reh gayi. Ab poora tables block
  // brace balance se nikalo, nested private reservation block alag karo,
  // phir table doc par delete dene wali HAR allow line gin kar pin karo:
  // sirf aik, sirf delete, sirf isAdmin(). allow write bhi delete deta
  // hai, woh bhi ginti mein hai. Bandish dheeli nahi, aur sakht hai.
  const bracedRange = (src: string, openBraceIdx: number) => {
    assert.ok(openBraceIdx >= 0, 'opening brace must exist');
    let depth = 0;
    let inString = false;
    let escaped = false;
    let inLineComment = false;
    for (let i = openBraceIdx; i < src.length; i += 1) {
      const ch = src[i];
      const next = src[i + 1] || '';
      if (inLineComment) {
        if (ch === '\n') inLineComment = false;
        continue;
      }
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === "'") inString = false;
        continue;
      }
      if (ch === '/' && next === '/') { inLineComment = true; continue; }
      if (ch === "'") { inString = true; continue; }
      if (ch === '{') depth += 1;
      if (ch === '}') {
        depth -= 1;
        if (depth === 0) return {inner: src.slice(openBraceIdx + 1, i), endIdx: i};
      }
    }
    assert.fail('unbalanced braces in firestore rules');
  };
  const deleteAllows = (block: string) => [...block.matchAll(/allow\s+([^:;]+):\s*if\s+([^;]+);/g)]
    .map((m) => ({
      ops: m[1].replace(/\s+/g, ' ').trim(),
      condition: m[2].replace(/\s+/g, ' ').trim(),
    }))
    .filter(({ops}) => ops.split(',').map((op) => op.trim()).some((op) => op === 'delete' || op === 'write'));

  for (const rulesFile of ['firestore.rules', 'firestore.rules.proposed']) {
    const rules = read(rulesFile);

    // isAdmin ka matlab sirf owner/admin hai, counter/manager/cashier/
    // waiter/kitchen/rider is mein ghus nahi sakte.
    const isAdminIdx = rules.indexOf('function isAdmin()');
    assert.ok(isAdminIdx >= 0, `${rulesFile}: isAdmin function must exist`);
    const isAdminBody = bracedRange(rules, rules.indexOf('{', isAdminIdx)).inner;
    assert.match(isAdminBody, /staffHasRole\('admin'\)/, `${rulesFile}: isAdmin must include admin role`);
    assert.doesNotMatch(
      isAdminBody,
      /staffHasRole\('(counter|manager|cashier|waiter|kitchen|rider)'\)/,
      `${rulesFile}: isAdmin must not include non-admin staff roles`,
    );

    const tablesIdx = rules.indexOf('match /tables/{tableId}');
    assert.ok(tablesIdx >= 0, `${rulesFile}: tables rule block must exist`);
    const tablesOpen = rules.indexOf('} {', tablesIdx);
    assert.ok(tablesOpen >= 0, `${rulesFile}: tables block opening brace must exist`);
    let tablesBlock = bracedRange(rules, tablesOpen + 2).inner;

    // Team B private reservation subdoc alag pin hai: us ka delete
    // Admin/Counter hai, lekin woh table doc ka delete nahi hai.
    const privateIdx = tablesBlock.indexOf('match /private/{privateId}');
    assert.ok(privateIdx >= 0, `${rulesFile}: private reservation block must exist`);
    const privateOpen = tablesBlock.indexOf('} {', privateIdx);
    const privateRange = bracedRange(tablesBlock, privateOpen + 2);
    assert.deepEqual(
      deleteAllows(privateRange.inner),
      [{ops: 'create, update, delete', condition: 'isAdmin() || isCounter()'}],
      `${rulesFile}: private reservation delete pin`,
    );
    tablesBlock = tablesBlock.slice(0, privateIdx) + tablesBlock.slice(privateRange.endIdx + 1);
    assert.doesNotMatch(tablesBlock, /\bmatch\s+\//, `${rulesFile}: no other nested match may hide a table delete`);

    // Table doc par delete dene wali sirf aik allow line, sirf Admin.
    assert.deepEqual(
      deleteAllows(tablesBlock),
      [{ops: 'delete', condition: 'isAdmin()'}],
      `${rulesFile}: table delete must be Admin only`,
    );
  }
});
