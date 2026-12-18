export type LocationErrorKind =
  | 'permission_denied'
  | 'position_unavailable'
  | 'timeout'
  | 'unsupported'
  | 'network_error'
  | 'unknown';

export type LocationShareMode = 'single_snapshot' | 'live_tracking';
export type LocationTrackingStatus = 'idle' | 'single_snapshot' | 'live_tracking' | 'stopped' | 'error';

export interface LocationSnapshot {
  lat: number;
  lng: number;
  accuracy?: number;
  timestamp: string;
  mapUrl: string;
  mode: LocationShareMode;
}

export interface RequestLocationSuccess {
  ok: true;
  location: LocationSnapshot;
}

export interface RequestLocationFailure {
  ok: false;
  errorKind: LocationErrorKind;
  message: string;
}

export type RequestLocationResult = RequestLocationSuccess | RequestLocationFailure;

export interface GeolocationPositionLike {
  coords: {
    latitude: number;
    longitude: number;
    accuracy?: number | null;
  };
  timestamp?: number;
}

export interface GeolocationErrorLike {
  code?: number;
  message?: string;
}

export interface GeolocationProviderLike {
  getCurrentPosition: (
    successCallback: (pos: GeolocationPositionLike) => void,
    errorCallback?: (err: GeolocationErrorLike) => void,
    options?: PositionOptions,
  ) => void;
}

export function isValidLatLng(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function formatCoordinateSegment(value: number): string {
  return String(Number(value.toFixed(6)));
}

export function buildGoogleMapsUrl(lat: number, lng: number): string {
  if (!isValidLatLng(lat, lng)) {
    throw new Error('Invalid latitude or longitude coordinates.');
  }
  return `https://www.google.com/maps?q=${formatCoordinateSegment(lat)},${formatCoordinateSegment(lng)}`;
}

export function normalizeGoogleMapsUrl(
  existingUrl: string | undefined,
  lat?: number,
  lng?: number,
): string | null {
  if (isValidLatLng(lat, lng)) {
    return buildGoogleMapsUrl(lat as number, lng as number);
  }
  const trimmed = (existingUrl || '').trim();
  if (!trimmed) return null;
  const qMatch = trimmed.match(/[?&](?:q|query|ll)=(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/i);
  if (qMatch) {
    const parsedLat = Number(qMatch[1]);
    const parsedLng = Number(qMatch[2]);
    if (isValidLatLng(parsedLat, parsedLng)) {
      return buildGoogleMapsUrl(parsedLat, parsedLng);
    }
  }
  return trimmed;
}

export function formatCoordinates(lat: number, lng: number): string {
  if (!isValidLatLng(lat, lng)) return 'Invalid coordinates';
  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

export function formatLocationAccuracy(accuracyMeters?: number | null): string | null {
  if (typeof accuracyMeters !== 'number' || !Number.isFinite(accuracyMeters) || accuracyMeters < 0) {
    return null;
  }
  return `±${Math.round(accuracyMeters)}m`;
}

export function buildWhatsAppLocationUrl(params: {
  lat: number;
  lng: number;
  label?: string;
  orderNumber?: string;
  phone?: string;
  customText?: string;
}): string {
  const mapUrl = buildGoogleMapsUrl(params.lat, params.lng);
  const defaultParts = [
    params.label ? `${params.label}` : 'Shared Location',
    params.orderNumber ? `(Order #${params.orderNumber})` : '',
    `Coordinates: ${formatCoordinates(params.lat, params.lng)}`,
    mapUrl,
  ].filter(Boolean);
  const message = (params.customText || defaultParts.join('\n')).trim();
  const cleanPhone = (params.phone || '').replace(/[^\d]/g, '');
  return cleanPhone
    ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`
    : `https://wa.me/?text=${encodeURIComponent(message)}`;
}

export function classifyGeolocationError(err: GeolocationErrorLike | null | undefined): {
  errorKind: LocationErrorKind;
  message: string;
} {
  const code = err?.code;
  const rawMsg = (err?.message || '').toLowerCase();

  if (code === 1 || rawMsg.includes('denied') || rawMsg.includes('permission')) {
    return {
      errorKind: 'permission_denied',
      message:
        'Location permission denied. Please allow GPS access in your browser/device settings or enter your address manually.',
    };
  }
  if (rawMsg.includes('network') || rawMsg.includes('offline')) {
    return {
      errorKind: 'network_error',
      message: 'Network error while resolving GPS location. Check your connection or retry.',
    };
  }
  if (code === 2 || rawMsg.includes('unavailable')) {
    return {
      errorKind: 'position_unavailable',
      message:
        'GPS signal is currently unavailable. Move near an open window, enable device Location/GPS, or enter address manually.',
    };
  }
  if (code === 3 || rawMsg.includes('timeout')) {
    return {
      errorKind: 'timeout',
      message: 'GPS location request timed out. Please tap Share Location again or use a manual address.',
    };
  }
  return {
    errorKind: 'unknown',
    message: err?.message?.trim() || 'Unable to get your current GPS location right now.',
  };
}

export function createLocationSnapshot(params: {
  lat: number;
  lng: number;
  accuracy?: number | null;
  timestampMs?: number;
  mode?: LocationShareMode;
}): LocationSnapshot {
  if (!isValidLatLng(params.lat, params.lng)) {
    throw new Error('Cannot create location snapshot with invalid coordinates.');
  }
  const tsMs =
    typeof params.timestampMs === 'number' && Number.isFinite(params.timestampMs) && params.timestampMs > 0
      ? params.timestampMs
      : Date.now();
  const accuracy =
    typeof params.accuracy === 'number' && Number.isFinite(params.accuracy) && params.accuracy >= 0
      ? Math.round(params.accuracy)
      : undefined;

  return {
    lat: params.lat,
    lng: params.lng,
    ...(accuracy !== undefined ? {accuracy} : {}),
    timestamp: new Date(tsMs).toISOString(),
    mapUrl: buildGoogleMapsUrl(params.lat, params.lng),
    mode: params.mode || 'single_snapshot',
  };
}

export async function requestCurrentLocation(options?: {
  geolocation?: GeolocationProviderLike | null;
  enableHighAccuracy?: boolean;
  timeout?: number;
  maximumAge?: number;
  mode?: LocationShareMode;
}): Promise<RequestLocationResult> {
  const geo =
    options?.geolocation !== undefined
      ? options.geolocation
      : typeof navigator !== 'undefined' && navigator.geolocation
        ? navigator.geolocation
        : null;

  if (!geo || typeof geo.getCurrentPosition !== 'function') {
    return {
      ok: false,
      errorKind: 'unsupported',
      message: 'Geolocation is not supported on this browser/device. You can still enter a delivery address manually.',
    };
  }

  return new Promise<RequestLocationResult>((resolve) => {
    geo.getCurrentPosition(
      (pos) => {
        try {
          const snapshot = createLocationSnapshot({
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracy: pos.coords.accuracy,
            timestampMs: pos.timestamp,
            mode: options?.mode || 'single_snapshot',
          });
          resolve({ok: true, location: snapshot});
        } catch (err) {
          resolve({
            ok: false,
            errorKind: 'position_unavailable',
            message: err instanceof Error ? err.message : 'Received invalid GPS coordinates.',
          });
        }
      },
      (err) => {
        const classified = classifyGeolocationError(err);
        resolve({ok: false, ...classified});
      },
      {
        enableHighAccuracy: options?.enableHighAccuracy ?? true,
        timeout: options?.timeout ?? 14_000,
        maximumAge: options?.maximumAge ?? 0,
      },
    );
  });
}

export async function copyTextToClipboard(
  text: string,
  deps?: {
    clipboard?: {writeText: (value: string) => Promise<void>} | null;
  },
): Promise<boolean> {
  if (!text) return false;
  const clipboard =
    deps?.clipboard !== undefined
      ? deps.clipboard
      : typeof navigator !== 'undefined'
        ? navigator.clipboard
        : null;

  if (clipboard && typeof clipboard.writeText === 'function') {
    try {
      await clipboard.writeText(text);
      return true;
    } catch {
      // fall through to DOM fallback
    }
  }

  if (typeof document !== 'undefined' && document.body) {
    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', 'true');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const copied = document.execCommand('copy');
      document.body.removeChild(textarea);
      return Boolean(copied);
    } catch {
      return false;
    }
  }
  return false;
}

export async function shareLocationAction(
  params: {
    lat: number;
    lng: number;
    title?: string;
    text?: string;
  },
  deps?: {
    share?: ((data: ShareData) => Promise<void>) | null;
    clipboard?: {writeText: (value: string) => Promise<void>} | null;
  },
): Promise<{outcome: 'shared' | 'copied' | 'cancelled' | 'failed'; url: string}> {
  const url = buildGoogleMapsUrl(params.lat, params.lng);
  const shareText = params.text || `Location Pin (${formatCoordinates(params.lat, params.lng)})`;
  const shareFn =
    deps?.share !== undefined
      ? deps.share
      : typeof navigator !== 'undefined' && typeof navigator.share === 'function'
        ? navigator.share.bind(navigator)
        : null;

  if (shareFn) {
    try {
      await shareFn({
        title: params.title || 'Shared Delivery Location',
        text: `${shareText}\n${url}`,
        url,
      });
      return {outcome: 'shared', url};
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'AbortError') {
        return {outcome: 'cancelled', url};
      }
      // Fall through to clipboard fallback if Web Share throws NotAllowedError or similar
    }
  }

  const copied = await copyTextToClipboard(url, {clipboard: deps?.clipboard});
  return {outcome: copied ? 'copied' : 'failed', url};
}

export function resolveLocationTrackingStatus(params: {
  hasCoordinates: boolean;
  isLiveActive: boolean;
  wasStopped?: boolean;
  hasError?: boolean;
}): LocationTrackingStatus {
  if (params.hasError) return 'error';
  if (params.wasStopped && !params.isLiveActive) return 'stopped';
  if (params.isLiveActive) return 'live_tracking';
  if (params.hasCoordinates) return 'single_snapshot';
  return 'idle';
}

export function shouldAutoStopRiderLiveSharing(params: {
  isLiveActive: boolean;
  activeAssignmentCount: number;
  transitionedStatus?: string;
}): boolean {
  if (!params.isLiveActive) return false;
  if (
    params.transitionedStatus === 'delivered' ||
    params.transitionedStatus === 'failed' ||
    params.transitionedStatus === 'declined' ||
    params.transitionedStatus === 'cancelled' ||
    params.transitionedStatus === 'completed'
  ) {
    return true;
  }
  return params.activeAssignmentCount <= 0;
}

export function canViewRiderLocationForOrder(params: {
  viewerRole: 'customer' | 'rider' | 'counter' | 'admin' | 'anonymous';
  viewerUid?: string | null;
  orderId: string;
  orderStatus?: string;
  trackingOrderId?: string | null;
  customerOwnedOrderIds?: string[];
  assignmentRiderId?: string | null;
}): boolean {
  if (!params.orderId) return false;
  if (params.viewerRole === 'admin' || params.viewerRole === 'counter') {
    return true;
  }
  if (params.viewerRole === 'rider') {
    return Boolean(params.viewerUid && params.assignmentRiderId && params.viewerUid === params.assignmentRiderId);
  }
  if (params.viewerRole === 'customer') {
    const ownedMatch =
      (params.trackingOrderId && params.trackingOrderId === params.orderId) ||
      Boolean(params.customerOwnedOrderIds && params.customerOwnedOrderIds.includes(params.orderId));
    if (!ownedMatch) return false;
    if (
      params.orderStatus === 'delivered' ||
      params.orderStatus === 'completed' ||
      params.orderStatus === 'cancelled'
    ) {
      return false;
    }
    return true;
  }
  return false;
}
