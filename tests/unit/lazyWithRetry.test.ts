import assert from 'node:assert/strict';
import test from 'node:test';
import {isTransientModuleFetchError, retryDynamicImport} from '../../src/lib/lazyWithRetry.ts';

test('isTransientModuleFetchError matches dynamic import and chunk load errors only', () => {
  assert.equal(
    isTransientModuleFetchError(
      new TypeError('Failed to fetch dynamically imported module: https://example.com/src/context/AdminDataContext.tsx'),
    ),
    true,
  );
  assert.equal(isTransientModuleFetchError(new Error('ChunkLoadError: Loading chunk 4 failed.')), true);
  assert.equal(isTransientModuleFetchError(new Error('PERMISSION_DENIED')), false);
});

test('retryDynamicImport resolves immediately on first success', async () => {
  let calls = 0;
  const result = await retryDynamicImport(async () => {
    calls += 1;
    return {ok: true};
  });
  assert.deepEqual(result, {ok: true});
  assert.equal(calls, 1);
});

test('retryDynamicImport retries transient dynamic import errors and succeeds', async () => {
  let calls = 0;
  const delays: number[] = [];
  const result = await retryDynamicImport(
    async () => {
      calls += 1;
      if (calls < 3) {
        throw new TypeError('Failed to fetch dynamically imported module: /src/context/AdminDataContext.tsx');
      }
      return 'loaded';
    },
    {
      retries: 2,
      baseDelayMs: 10,
      sleep: async (ms) => {
        delays.push(ms);
      },
    },
  );
  assert.equal(result, 'loaded');
  assert.equal(calls, 3);
  assert.deepEqual(delays, [10, 20]);
});

test('retryDynamicImport does not retry non-transient errors', async () => {
  let calls = 0;
  await assert.rejects(
    retryDynamicImport(
      async () => {
        calls += 1;
        throw new Error('SyntaxError: Unexpected token');
      },
      {retries: 2, sleep: async () => {}},
    ),
    /Unexpected token/,
  );
  assert.equal(calls, 1);
});
