import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildGoogleMapsUrl,
  buildWhatsAppLocationUrl,
  canViewRiderLocationForOrder,
  classifyGeolocationError,
  copyTextToClipboard,
  formatCoordinates,
  formatLocationAccuracy,
  normalizeGoogleMapsUrl,
  requestCurrentLocation,
  resolveLocationTrackingStatus,
  shareLocationAction,
  shouldAutoStopRiderLiveSharing,
} from '../src/lib/locationSharing';
import {parseWhatsAppOrderText} from '../src/lib/whatsappOrderParser';

test('buildGoogleMapsUrl formats exact Google Maps URL without API dependency', () => {
  const url = buildGoogleMapsUrl(33.6844, 73.0479);
  assert.equal(url, 'https://www.google.com/maps?q=33.6844,73.0479');

  const highPrecision = buildGoogleMapsUrl(33.68441234, -73.04799876);
  assert.equal(highPrecision, 'https://www.google.com/maps?q=33.684412,-73.047999');

  assert.throws(() => buildGoogleMapsUrl(95, 73.0), /Invalid latitude/);
  assert.throws(() => buildGoogleMapsUrl(33.6, 185), /Invalid latitude/);
});

test('normalizeGoogleMapsUrl upgrades legacy URLs to standard https://www.google.com/maps?q=LAT,LNG', () => {
  assert.equal(
    normalizeGoogleMapsUrl('https://maps.google.com/?q=33.6844,73.0479'),
    'https://www.google.com/maps?q=33.6844,73.0479',
  );
  assert.equal(
    normalizeGoogleMapsUrl(undefined, 33.6844, 73.0479),
    'https://www.google.com/maps?q=33.6844,73.0479',
  );
});

test('Test 1: GPS permission granted captures lat, lng, accuracy, timestamp, and Google Maps link', async () => {
  const mockGeo = {
    getCurrentPosition(success: (pos: {coords: {latitude: number; longitude: number; accuracy: number}; timestamp: number}) => void) {
      success({
        coords: {latitude: 33.7077, longitude: 73.0501, accuracy: 14.6},
        timestamp: 1734400000000,
      });
    },
  };

  const result = await requestCurrentLocation({geolocation: mockGeo});
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.location.lat, 33.7077);
    assert.equal(result.location.lng, 73.0501);
    assert.equal(result.location.accuracy, 15);
    assert.equal(result.location.timestamp, new Date(1734400000000).toISOString());
    assert.equal(result.location.mapUrl, 'https://www.google.com/maps?q=33.7077,73.0501');
    assert.equal(result.location.mode, 'single_snapshot');
    assert.equal(formatCoordinates(result.location.lat, result.location.lng), '33.70770, 73.05010');
    assert.equal(formatLocationAccuracy(result.location.accuracy), '±15m');
  }
});

test('Test 2: GPS permission denied, unavailable, timeout, network, and unsupported errors are classified cleanly', async () => {
  const denied = await requestCurrentLocation({
    geolocation: {
      getCurrentPosition: (_s, error) => error?.({code: 1, message: 'User denied Geolocation'}),
    },
  });
  assert.equal(denied.ok, false);
  if (!denied.ok) {
    assert.equal(denied.errorKind, 'permission_denied');
    assert.match(denied.message, /permission denied/i);
  }

  const unavailable = await requestCurrentLocation({
    geolocation: {
      getCurrentPosition: (_s, error) => error?.({code: 2, message: 'Position unavailable'}),
    },
  });
  assert.equal(unavailable.ok, false);
  if (!unavailable.ok) {
    assert.equal(unavailable.errorKind, 'position_unavailable');
  }

  const timedOut = await requestCurrentLocation({
    geolocation: {
      getCurrentPosition: (_s, error) => error?.({code: 3, message: 'Timeout expired'}),
    },
  });
  assert.equal(timedOut.ok, false);
  if (!timedOut.ok) {
    assert.equal(timedOut.errorKind, 'timeout');
  }

  const networkErr = classifyGeolocationError({code: 2, message: 'Network location provider failed'});
  assert.equal(networkErr.errorKind, 'network_error');

  const unsupported = await requestCurrentLocation({geolocation: null});
  assert.equal(unsupported.ok, false);
  if (!unsupported.ok) {
    assert.equal(unsupported.errorKind, 'unsupported');
  }
});

test('Test 4 & 5: WhatsApp share URL, native Web Share API, and clipboard copy fallback', async () => {
  const waUrl = buildWhatsAppLocationUrl({
    lat: 33.6844,
    lng: 73.0479,
    label: 'Rider Delivery Location',
    orderNumber: 'DS-1234',
    phone: '923001234567',
  });
  assert.ok(waUrl.startsWith('https://wa.me/923001234567?text='));
  const decoded = decodeURIComponent(waUrl.split('?text=')[1]);
  assert.match(decoded, /DS-1234/);
  assert.match(decoded, /https:\/\/www\.google\.com\/maps\?q=33\.6844,73\.0479/);

  let sharedTitle = '';
  const nativeShareRes = await shareLocationAction(
    {lat: 33.6844, lng: 73.0479, title: 'Customer Delivery Pin', text: 'Deliver here'},
    {
      share: async (data) => {
        sharedTitle = data.title || '';
      },
      clipboard: {
        writeText: async () => {
          throw new Error('should not fall back when share succeeds');
        },
      },
    },
  );
  assert.equal(nativeShareRes.outcome, 'shared');
  assert.equal(sharedTitle, 'Customer Delivery Pin');

  let copiedValue = '';
  const fallbackRes = await shareLocationAction(
    {lat: 33.6844, lng: 73.0479, title: 'Rider Pin'},
    {
      share: null,
      clipboard: {
        writeText: async (txt) => {
          copiedValue = txt;
        },
      },
    },
  );
  assert.equal(fallbackRes.outcome, 'copied');
  assert.equal(copiedValue, 'https://www.google.com/maps?q=33.6844,73.0479');

  let directCopied = '';
  const copyOk = await copyTextToClipboard('https://www.google.com/maps?q=33.6844,73.0479', {
    clipboard: {
      writeText: async (txt) => {
        directCopied = txt;
      },
    },
  });
  assert.equal(copyOk, true);
  assert.equal(directCopied, 'https://www.google.com/maps?q=33.6844,73.0479');
});

test('Test 6: WhatsApp order parser preserves https://www.google.com/maps?q=LAT,LNG delivery link & coordinates', () => {
  const parsed = parseWhatsAppOrderText(
    [
      'Order #: WA-9001',
      'Type: DELIVERY',
      'Name: Ali Khan',
      'Phone: 03001234567',
      'Address: House 14, Street 9, F-10/2, Islamabad',
      'GPS Pin: https://www.google.com/maps?q=33.693812,73.012456',
      'Items:',
      '- 1x Special Chicken Karahi (Full) @ Rs 2400 = Rs 2400',
      'Total: Rs 2550',
    ].join('\n'),
    [],
    150,
  );
  assert.equal(parsed.deliveryLat, 33.693812);
  assert.equal(parsed.deliveryLng, 73.012456);
  assert.equal(parsed.locationMapUrl, 'https://www.google.com/maps?q=33.693812,73.012456');
});

test('Test 7: Rider location is visible only to authorized users for the matching order', () => {
  // Owning customer tracking active order -> ALLOWED
  assert.equal(
    canViewRiderLocationForOrder({
      viewerRole: 'customer',
      orderId: 'order_101',
      orderStatus: 'dispatched',
      trackingOrderId: 'order_101',
    }),
    true,
  );

  // Unrelated customer or mismatched order -> DENIED
  assert.equal(
    canViewRiderLocationForOrder({
      viewerRole: 'customer',
      orderId: 'order_101',
      orderStatus: 'dispatched',
      trackingOrderId: 'order_999',
      customerOwnedOrderIds: ['order_888'],
    }),
    false,
  );

  // Completed / delivered order -> rider live location hidden from customer
  assert.equal(
    canViewRiderLocationForOrder({
      viewerRole: 'customer',
      orderId: 'order_101',
      orderStatus: 'delivered',
      trackingOrderId: 'order_101',
    }),
    false,
  );

  // Assigned rider -> ALLOWED; unrelated rider -> DENIED
  assert.equal(
    canViewRiderLocationForOrder({
      viewerRole: 'rider',
      viewerUid: 'rider_a',
      orderId: 'order_101',
      assignmentRiderId: 'rider_a',
    }),
    true,
  );
  assert.equal(
    canViewRiderLocationForOrder({
      viewerRole: 'rider',
      viewerUid: 'rider_b',
      orderId: 'order_101',
      assignmentRiderId: 'rider_a',
    }),
    false,
  );

  // Admin & Counter -> ALLOWED
  assert.equal(canViewRiderLocationForOrder({viewerRole: 'admin', orderId: 'order_101'}), true);
  assert.equal(canViewRiderLocationForOrder({viewerRole: 'counter', orderId: 'order_101'}), true);
});

test('Test 8: Honest single snapshot vs live tracking status & auto-stop after delivery completion', () => {
  // Never claim live tracking if only a single snapshot exists
  assert.equal(
    resolveLocationTrackingStatus({
      hasCoordinates: true,
      isLiveActive: false,
      wasStopped: false,
    }),
    'single_snapshot',
  );

  assert.equal(
    resolveLocationTrackingStatus({
      hasCoordinates: true,
      isLiveActive: true,
      wasStopped: false,
    }),
    'live_tracking',
  );

  assert.equal(
    resolveLocationTrackingStatus({
      hasCoordinates: true,
      isLiveActive: false,
      wasStopped: true,
    }),
    'stopped',
  );

  // Stop live sharing when rider completes delivery or has zero active assignments
  assert.equal(
    shouldAutoStopRiderLiveSharing({
      isLiveActive: true,
      activeAssignmentCount: 1,
      transitionedStatus: 'delivered',
    }),
    true,
  );
  assert.equal(
    shouldAutoStopRiderLiveSharing({
      isLiveActive: true,
      activeAssignmentCount: 0,
    }),
    true,
  );
  assert.equal(
    shouldAutoStopRiderLiveSharing({
      isLiveActive: true,
      activeAssignmentCount: 1,
      transitionedStatus: 'picked_up',
    }),
    false,
  );
});
