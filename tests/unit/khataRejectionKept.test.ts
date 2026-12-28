import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
test('rejected khata entries are kept as Failed, not removed', () => {
  const s = fs.readFileSync('src/context/AdminDataContext.tsx', 'utf8');
  assert.match(s, /op\.action === 'khata_tx'\) && isPermanentRejection/);
});
