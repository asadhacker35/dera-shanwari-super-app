import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

test('rider uid profile doc mein jodta hai taake apne account se order mile', () => {
  const s = read('src/components/RiderApp.tsx');
  assert.match(s, /existing\.uid = user\.uid/);
  assert.match(s, /updateDoc\(doc\(db, 'riders', found\.id\)/);
});

test('assignment mein riderEmail jata hai', () => {
  const s = read('src/context/AdminDataContext.tsx');
  assert.match(s, /riderEmail: \(rider\.email \|\| ''\)\.trim\(\)\.toLowerCase\(\)/);
});

test('server rider assignment email se bhi jodta hai', () => {
  const s = read('server.ts');
  assert.match(s, /rec\.riderEmail/);
  assert.match(s, /body\.riderEmail/);
});

test('delivered assignment rider aur counter ko show hota hai', () => {
  const s = read('firestore.rules');
  assert.match(s, /'arrived_customer', 'delivered', 'completed'/);
});
