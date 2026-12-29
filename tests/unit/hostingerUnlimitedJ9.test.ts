import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  checkCronSecret,
  CronTickGuard,
  CronTickTimeoutError,
  cronTickDeadlineMs,
  isHostingerUnlimitedMode,
  parseCronJobs,
  presentedCronSecret,
  withCronDeadline,
} from '../../server/cronTick';

const root = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
// Test-only value, asal secret nahi hai.
const TEST_SECRET = 'j9-test-only-secret-value-0123456789';

test('J9 cron secret: env ghayab ya chhota ho to endpoint band (503), ghalat secret 401', () => {
  assert.deepEqual(checkCronSecret(undefined, TEST_SECRET).ok, false);
  const missing = checkCronSecret(undefined, TEST_SECRET);
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.status, 503);
  const short = checkCronSecret('short', 'short');
  assert.equal(short.ok, false);
  if (!short.ok) assert.equal(short.status, 503);
  const wrong = checkCronSecret(TEST_SECRET, 'wrong-value-wrong-value-wrong');
  assert.equal(wrong.ok, false);
  if (!wrong.ok) assert.equal(wrong.status, 401);
  assert.equal(checkCronSecret(TEST_SECRET, undefined).ok, false);
  assert.equal(checkCronSecret(TEST_SECRET, TEST_SECRET).ok, true);
});

test('J9 cron secret sirf header se: x-cron-secret ya Bearer, query raasta nahi', () => {
  assert.equal(presentedCronSecret({'x-cron-secret': TEST_SECRET}), TEST_SECRET);
  assert.equal(presentedCronSecret({authorization: `Bearer ${TEST_SECRET}`}), TEST_SECRET);
  assert.equal(presentedCronSecret({}), undefined);
  const server = read('server.ts');
  assert.match(server, /app\.post\('\/api\/cron\/tick'/);
  assert.doesNotMatch(server, /cron\/tick[^\n]*req\.query/);
});

test('J9 deadline 120 second had se pehle: default 90s, zyada value 100s par band', () => {
  assert.equal(cronTickDeadlineMs(undefined), 90_000);
  assert.equal(cronTickDeadlineMs('999999'), 100_000);
  assert.equal(cronTickDeadlineMs('10'), 5_000);
  assert.equal(cronTickDeadlineMs('45000'), 45_000);
  assert.ok(cronTickDeadlineMs('999999') < 120_000);
});

test('J9 deadline guzre to timeout error, kaam idempotent agli tick par', async () => {
  await assert.rejects(
    withCronDeadline(new Promise((resolve) => setTimeout(resolve, 200)), 20),
    CronTickTimeoutError,
  );
  assert.equal(await withCronDeadline(Promise.resolve('ok'), 1_000), 'ok');
});

test('J9 duplicate tick: doosri tick naya kaam shuru nahi karti, wohi nateeja milta hai', async () => {
  const guard = new CronTickGuard();
  let runs = 0;
  const work = async () => {
    runs += 1;
    await new Promise((resolve) => setTimeout(resolve, 40));
    return runs;
  };
  const [first, second] = await Promise.all([guard.run(work), guard.run(work)]);
  assert.equal(runs, 1);
  assert.equal(first.deduped, false);
  assert.equal(second.deduped, true);
  assert.equal(first.result, second.result);
  // Pehli tick khatam honay ke baad agli tick chal sakti hai.
  const third = await guard.run(work);
  assert.equal(third.deduped, false);
  assert.equal(runs, 2);
});

test('J9 WhatsApp report din mein aik dafa, fail par dobara koshish khulti hai', () => {
  const guard = new CronTickGuard();
  assert.equal(guard.claimWhatsAppReport('2026-12-27'), true);
  assert.equal(guard.claimWhatsAppReport('2026-12-27'), false);
  assert.equal(guard.claimWhatsAppReport('2026-12-28'), true);
  guard.releaseWhatsAppReport('2026-12-28');
  assert.equal(guard.claimWhatsAppReport('2026-12-28'), true);
});

test('J9 job list: default sirf automation, WhatsApp sirf saaf maang par, farzi job reject', () => {
  assert.deepEqual(parseCronJobs(undefined), {ok: true, jobs: ['automation']});
  assert.deepEqual(parseCronJobs({}), {ok: true, jobs: ['automation']});
  assert.deepEqual(parseCronJobs({jobs: ['whatsapp-report']}), {
    ok: true,
    jobs: ['whatsapp-report'],
  });
  assert.deepEqual(parseCronJobs({jobs: ['automation', 'automation']}), {
    ok: true,
    jobs: ['automation'],
  });
  assert.equal(parseCronJobs({jobs: ['delete-everything']}).ok, false);
  assert.equal(parseCronJobs({jobs: []}).ok, false);
});

test('J9 Hostinger mode mein background interval aur Firestore listener band', () => {
  assert.equal(isHostingerUnlimitedMode({HOSTING_MODE: 'hostinger-unlimited'}), true);
  assert.equal(isHostingerUnlimitedMode({HOSTINGER_UNLIMITED: 'true'}), true);
  assert.equal(isHostingerUnlimitedMode({}), false);
  const server = read('server.ts');
  assert.match(server, /isHostingerUnlimitedMode\(process\.env\)/);
  assert.match(server, /background automation interval band hai/);
  // Asal interval engine mein hai, lekin Hostinger mode usay start nahi karta.
  const engine = read('server/onlineAutomationEngine.ts');
  assert.match(engine, /schedulerHandle = setInterval/);
  assert.match(engine, /if \(cycleRunningPromise\)/);
});

test('J9 polling raasta maujood hai: staff 4s, customer tracking 4s, offline retry 12s', () => {
  const adminData = read('src/context/AdminDataContext.tsx');
  assert.match(adminData, /sqlPollTimer = setInterval/);
  assert.match(adminData, /\}, 4000\);/);
  assert.match(adminData, /visibilityState === 'hidden'/);
  assert.match(adminData, /12_000/);
  const customer = read('src/components/CustomerApp.tsx');
  assert.match(customer, /pollSqlTracking/);
  // Inbound WebSocket server par nahi hai, polling hi raasta hai.
  const server = read('server.ts');
  assert.doesNotMatch(server, /WebSocketServer|socket\.io/);
});

test('J9 env misaal mein sirf naam hain, asal secret value nahi', () => {
  const envExample = read('.env.example');
  assert.match(envExample, /^HOSTING_MODE=/m);
  assert.match(envExample, /^CRON_SECRET=/m);
  assert.match(envExample, /^CRON_TICK_DEADLINE_MS=/m);
  assert.doesNotMatch(envExample, new RegExp(TEST_SECRET));
});
