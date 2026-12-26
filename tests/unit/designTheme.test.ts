import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LEGACY_THEME_STORAGE_KEY,
  THEME_STORAGE_KEY,
  isValidThemePreference,
  readStoredThemePreference,
  resolveEffectiveTheme,
} from '../../src/design/theme';

test('resolveEffectiveTheme resolves explicit light/dark and system preference', () => {
  assert.equal(resolveEffectiveTheme('light', true), 'light');
  assert.equal(resolveEffectiveTheme('dark', false), 'dark');
  assert.equal(resolveEffectiveTheme('system', true), 'dark');
  assert.equal(resolveEffectiveTheme('system', false), 'light');
});

test('theme defaults to dark when no stored preference exists', () => {
  assert.equal(THEME_STORAGE_KEY, 'dera_theme_mode_v2');
  assert.equal(LEGACY_THEME_STORAGE_KEY, 'dera_theme_mode_v1');
  assert.equal(readStoredThemePreference(), 'dark');
  assert.equal(isValidThemePreference('dark'), true);
  assert.equal(isValidThemePreference('light'), true);
  assert.equal(isValidThemePreference('system'), true);
  assert.equal(isValidThemePreference('neon'), false);
});
