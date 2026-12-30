import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import {
  buildIsolatedSessionUrl,
  buildScopedKey,
  detectPortalFromLocation,
  isValidWorkspaceAccent,
  resolveSessionContext,
  sanitizeSessionSlot,
  WORKSPACE_ACCENT_PRESETS,
} from '../../src/lib/multiSessionAuth.ts';

describe('multiSessionAuth', () => {
  it('sanitizes session slots safely and rejects reserved values', () => {
    assert.equal(sanitizeSessionSlot('Ali_2'), 'ali_2');
    assert.equal(sanitizeSessionSlot('  ../../bad!slot  '), 'badslot');
    assert.equal(sanitizeSessionSlot('default'), null);
    assert.equal(sanitizeSessionSlot(''), null);
    assert.equal(sanitizeSessionSlot(null), null);
    assert.equal(sanitizeSessionSlot('a'.repeat(50))?.length, 24);
  });

  it('gives each portal a distinct Firebase App instance so different Gmails do not collide', () => {
    const portals = ['admin', 'counter', 'waiter', 'rider', 'kitchen', 'customer'] as const;
    const appNames = new Set(portals.map((p) => resolveSessionContext({portal: p}).firebaseAppName));
    assert.equal(appNames.size, portals.length);
    assert.equal(resolveSessionContext({portal: 'admin'}).firebaseAppName, '[DEFAULT]');
    assert.equal(resolveSessionContext({portal: 'waiter'}).firebaseAppName, 'ds-portal-waiter');
    assert.equal(resolveSessionContext({portal: 'counter'}).firebaseAppName, 'ds-portal-counter');
  });

  it('isolates two users on the same portal when explicit ?session=<slot> is provided', () => {
    const userA = resolveSessionContext({portal: 'admin', rawSession: 'owner1'});
    const userB = resolveSessionContext({portal: 'admin', rawSession: 'manager2'});
    assert.notEqual(userA.firebaseAppName, userB.firebaseAppName);
    assert.notEqual(userA.storageScope, userB.storageScope);
    assert.equal(userA.useTabSessionPersistence, true);
    assert.equal(userB.useTabSessionPersistence, true);
  });

  it('detects portal accurately from path and query params', () => {
    assert.equal(detectPortalFromLocation('/', '?mode=waiter'), 'waiter');
    assert.equal(detectPortalFromLocation('/counter', ''), 'counter');
    assert.equal(detectPortalFromLocation('/delivery', ''), 'rider');
    assert.equal(detectPortalFromLocation('/admin', ''), 'admin');
    assert.equal(detectPortalFromLocation('/', '?mode=customer'), 'customer');
    assert.equal(detectPortalFromLocation('/', ''), 'customer');
  });

  it('builds isolated session URLs preserving origin and stripping legacy portal suffixes', () => {
    const url = buildIsolatedSessionUrl({
      baseHref: 'https://example.com/admin?mode=admin&demo=1',
      portal: 'waiter',
      slot: 'ali01',
    });
    assert.equal(url, 'https://example.com/?mode=waiter&session=ali01');

    const custUrl = buildIsolatedSessionUrl({
      baseHref: 'https://example.com/?mode=counter',
      portal: 'customer',
      slot: 'guest2',
    });
    assert.equal(custUrl, 'https://example.com/?session=guest2');
  });

  it('scopes storage keys cleanly without colliding across portals or slots', () => {
    assert.equal(buildScopedKey('dera_fast_session_v1_admin', 'admin'), 'dera_fast_session_v1_admin');
    assert.notEqual(
      buildScopedKey('dera_session', 'waiter'),
      buildScopedKey('dera_session', 'waiter__slot_ali'),
    );
  });

  it('validates workspace accent presets', () => {
    assert.equal(isValidWorkspaceAccent('ember'), true);
    assert.equal(isValidWorkspaceAccent('emerald'), true);
    assert.equal(isValidWorkspaceAccent('royal'), true);
    assert.equal(isValidWorkspaceAccent('gold'), true);
    assert.equal(isValidWorkspaceAccent('neon-pink'), false);
    assert.equal(WORKSPACE_ACCENT_PRESETS.ember.swatch, '#EA580C');
  });
});
