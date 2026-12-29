import assert from 'node:assert/strict';
import {describe, test} from 'node:test';
import {isRestaurantOpenAt, restaurantTimingLabel} from '../../src/lib/restaurantInfo';
// PKT = UTC+5, khulna 10:00 PKT, band 00:00 PKT
describe('restaurant open now, Instagram concept se seekha', () => {
  test('subah 9 PKT band, 10 PKT khula, raat 11 PKT khula, 1 baje band', () => {
    assert.equal(isRestaurantOpenAt(new Date('2026-12-27T04:00:00Z')), false);
    assert.equal(isRestaurantOpenAt(new Date('2026-12-27T05:00:00Z')), true);
    assert.equal(isRestaurantOpenAt(new Date('2026-12-27T18:00:00Z')), true);
    assert.equal(isRestaurantOpenAt(new Date('2026-12-27T20:00:00Z')), false);
  });
  test('label English Urdu script', () => {
    assert.match(restaurantTimingLabel('en', new Date('2026-12-27T05:00:00Z')), /Closes 12 am/);
    assert.match(restaurantTimingLabel('en', new Date('2026-12-27T04:00:00Z')), /Closed/);
    assert.match(restaurantTimingLabel('ur', new Date('2026-12-27T04:00:00Z')), /بند ہے/);
  });
});
