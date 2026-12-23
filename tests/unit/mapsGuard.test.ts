import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyMapsErrorMessage,
  isPlausibleMapsApiKey,
} from '../../src/lib/mapsGuard';

test('classifyMapsErrorMessage distinguishes auth/key errors from quota and unrelated errors', () => {
  assert.equal(
    classifyMapsErrorMessage('Google Maps JavaScript API error: InvalidKeyMapError'),
    'auth',
  );
  assert.equal(
    classifyMapsErrorMessage('Google Maps JavaScript API error: ApiNotActivatedMapError'),
    'auth',
  );
  assert.equal(
    classifyMapsErrorMessage('Google Maps JavaScript API error: RefererNotAllowedMapError'),
    'auth',
  );
  assert.equal(
    classifyMapsErrorMessage('Google Maps JavaScript API error: ApiProjectMapError'),
    'auth',
  );
  assert.equal(
    classifyMapsErrorMessage('Google Maps JavaScript API error: BillingNotEnabledMapError'),
    'auth',
  );
  assert.equal(
    classifyMapsErrorMessage('Google Maps JavaScript API error: ExpiredKeyMapError'),
    'auth',
  );
  assert.equal(
    classifyMapsErrorMessage('Google Maps JavaScript API error: MissingKeyMapError'),
    'auth',
  );
  assert.equal(
    classifyMapsErrorMessage(
      "TypeError: Cannot read properties of undefined (reading 'keys')",
      'https://maps.googleapis.com/maps-api-v3/api/js/67/5c/main.js',
    ),
    'auth',
  );
  assert.equal(
    classifyMapsErrorMessage('Google Maps JavaScript API error: OverQuotaMapError'),
    'quota',
  );
  assert.equal(classifyMapsErrorMessage('QuotaExceededError'), 'quota');
  assert.equal(
    classifyMapsErrorMessage("TypeError: Cannot read properties of undefined (reading 'keys')"),
    null,
  );
  assert.equal(classifyMapsErrorMessage('Network request failed'), null);
});

test('isPlausibleMapsApiKey rejects empty, placeholder, whitespace, and short strings', () => {
  assert.equal(isPlausibleMapsApiKey(''), false);
  assert.equal(isPlausibleMapsApiKey('   '), false);
  assert.equal(isPlausibleMapsApiKey('short-key'), false);
  assert.equal(isPlausibleMapsApiKey('YOUR_API_KEY_1234567890'), false);
  assert.equal(isPlausibleMapsApiKey('AIzaSyTest key with space'), false);
  assert.equal(isPlausibleMapsApiKey('REPLACE_ME_WITH_REAL_MAPS_KEY'), false);
  assert.equal(isPlausibleMapsApiKey('fake-example-token-1234567890abcdef'), true);
});
