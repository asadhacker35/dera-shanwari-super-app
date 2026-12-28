import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const read = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');

test('RiderApp writes riderLat/riderLng/riderLocationUpdatedAt instead of overwriting customer deliveryLat/deliveryLng', () => {
  const src = read('src/components/RiderApp.tsx');
  const gpsStart = src.indexOf('const pushLiveGpsCoords');
  assert.ok(gpsStart >= 0, 'pushLiveGpsCoords should exist in RiderApp.tsx');
  const gpsBlock = src.slice(gpsStart, gpsStart + 3500);

  assert.match(gpsBlock, /\/api\/rider\/phone\/online/);
  assert.match(gpsBlock, /\/api\/automation\/riders\/heartbeat/);
  assert.match(gpsBlock, /orderIds:\s*activeOrderIds/);
  assert.doesNotMatch(gpsBlock, /doc\(db,\s*'publicOrderTracking'/);
  assert.doesNotMatch(
    gpsBlock,
    /doc\(db,\s*'publicOrderTracking'[\s\S]{0,160}deliveryLat:\s*lat/,
    'Rider GPS updates must never overwrite customer deliveryLat',
  );
  assert.doesNotMatch(
    gpsBlock,
    /doc\(db,\s*'publicOrderTracking'[\s\S]{0,160}deliveryLng:\s*lng/,
    'Rider GPS updates must never overwrite customer deliveryLng',
  );
});

test('Supabase tracking API exposes rider GPS & delivery coordinates and enriches missing rider phone/GPS', () => {
  const sbSrc = read('server/supabaseAdmin.ts');
  assert.match(sbSrc, /function toFiniteCoord/);
  assert.match(sbSrc, /riderLat:\s*toFiniteCoord\(metadata\.riderLat\)/);
  assert.match(sbSrc, /riderLng:\s*toFiniteCoord\(metadata\.riderLng\)/);
  assert.match(sbSrc, /deliveryLat:\s*toFiniteCoord\(row\.delivery_lat \?\? metadata\.deliveryLat\)/);
  assert.match(sbSrc, /deliveryLng:\s*toFiniteCoord\(row\.delivery_lng \?\? metadata\.deliveryLng\)/);
  assert.match(sbSrc, /\.from\('rider_availability'\)/);
  assert.match(sbSrc, /export async function syncActiveRiderGpsToSupabaseOrders/);

  const trackFnStart = sbSrc.indexOf('export async function getSupabasePublicOrderTracking');
  const trackFnBlock = sbSrc.slice(trackFnStart, trackFnStart + 6500);
  assert.match(trackFnBlock, /riderPhone,/);
  assert.match(trackFnBlock, /riderLat:\s*!isFinished \? riderLat : undefined/);
  assert.match(trackFnBlock, /riderLng:\s*!isFinished \? riderLng : undefined/);
  assert.match(trackFnBlock, /riderLocationUpdatedAt:\s*!isFinished \? riderLocationUpdatedAt : undefined/);
  assert.match(trackFnBlock, /NO_AVAILABLE_RIDER/);
});

test('server.ts propagates live rider GPS to active orders and enriches /api/sql/public-tracking/:id', () => {
  const srv = read('server.ts');
  const sb = read('server/supabaseAdmin.ts');
  assert.match(srv, /syncActiveRiderGpsToSupabaseOrders/);
  assert.match(srv, /patch\.lastLocationAt\s*=\s*nowIso/);
  assert.match(`${srv}\n${sb}`, /riderLocationMapUrl/);
  assert.match(srv, /res\.json\(\{ok:\s*true,\s*tracking:\s*enriched\}\)/);
  assert.doesNotMatch(srv, /adminDb\s*\.collection\('publicOrderTracking'\)\.doc\([^)]+\)\.(?:set|update)\(/);
});

test('AdminDataContext passes rider GPS fields & clears stale NO_AVAILABLE_RIDER exception on assign', () => {
  const ctx = read('src/context/AdminDataContext.tsx');
  const assignStart = ctx.indexOf('const riderLocTimestamp = rider.lastLocationAt || rider.lastSeenAt');
  assert.ok(assignStart >= 0, 'assignRider should compute riderLocTimestamp');
  const block = ctx.slice(assignStart, assignStart + 2500);
  assert.match(block, /riderLat:\s*riderHasCoords \? rider\.lastLat : undefined/);
  assert.match(block, /riderLng:\s*riderHasCoords \? rider\.lastLng : undefined/);
  assert.match(block, /riderLocationUpdatedAt:\s*riderHasCoords \? riderLocTimestamp : undefined/);
  assert.match(block, /automationException:\s*''/);
});

test('CustomerApp prevents ## order number, merges rider tracking updates safely, hides stale NO_AVAILABLE_RIDER banner, and shows phone/location states', () => {
  const cust = read('src/components/CustomerApp.tsx');
  assert.match(cust, /#\{String\(activeOrderSummary\.orderNumber \|\| ''\)\.replace\(\/\^#\+\/,\s*''\)\}/);
  assert.match(cust, /#\{String\(ord\.orderNumber \|\| ''\)\.replace\(\/\^#\+\/,\s*''\)\}/);
  assert.match(cust, /const isSameRider =/);
  assert.match(cust, /riderPhone:\s*rec\.riderPhone/);
  assert.match(cust, /data-testid="customer-assigned-rider-card"/);
  assert.match(cust, /Track Rider Live/);
  assert.match(cust, /Rider phone number syncing/);
  assert.match(cust, /Waiting for \{displayRiderName\} to share live GPS location/);
  assert.match(
    cust,
    /liveTracking\.automationException === 'NO_AVAILABLE_RIDER' &&\s*\(liveTracking\?\.riderId \|\| liveTracking\?\.riderName \|\| activeOrderSummary\.riderName\)/,
  );
});
