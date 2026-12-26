import assert from 'node:assert/strict';
import test from 'node:test';
import {resolveEffectiveTheme} from '../../src/design/theme';

test('resolveEffectiveTheme resolves explicit light/dark and system preference', () => {
  assert.equal(resolveEffectiveTheme('light', true), 'light');
  assert.equal(resolveEffectiveTheme('dark', false), 'dark');
  assert.equal(resolveEffectiveTheme('system', true), 'dark');
  assert.equal(resolveEffectiveTheme('system', false), 'light');
});
