import assert from 'node:assert/strict';
import test from 'node:test';
import {isLocalhostHost, resolveTestMode} from '../../src/lib/testMode.ts';

test('test mode sirf localhost par on hota hai', () => {
  assert.equal(resolveTestMode('localhost', '', null), true);
  assert.equal(resolveTestMode('127.0.0.1', '', null), true);
  assert.equal(resolveTestMode('derashanwariss.cc.cd', '', null), false);
  assert.equal(resolveTestMode('derashanwariss.cc.cd', '?test=1', 'on'), false);
  assert.equal(resolveTestMode('example.com', '?test=1', null), false);
});

test('aik switch se lock wapas lagta hai', () => {
  assert.equal(resolveTestMode('localhost', '?test=0', null), false);
  assert.equal(resolveTestMode('localhost', '', 'off'), false);
  assert.equal(resolveTestMode('localhost', '?test=1', 'off'), true);
  assert.equal(isLocalhostHost('localhost.evil.com'), false);
});
