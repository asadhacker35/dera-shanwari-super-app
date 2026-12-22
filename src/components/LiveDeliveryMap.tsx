import React, {Suspense, useEffect, useMemo, useState} from 'react';
import {AlertTriangle, ExternalLink, MapPin, Navigation, Truck} from 'lucide-react';
import {formatKarachiTime} from '../lib/format';
import {buildGoogleMapsUrl} from '../lib/locationSharing';
import {getLocationFreshness} from '../lib/orderStateMachine';

const LazyMapCanvas = React.lazy(() => import('./LiveDeliveryMapCanvas'));

export interface LiveDeliveryMapProps {
  riderLat?: number;
  riderLng?: number;
  riderName?: string;
  riderLocationUpdatedAt?: string;
  deliveryLat?: number;
  deliveryLng?: number;
  deliveryLabel?: string;
  heightClass?: string;
  theme?: 'dark' | 'light';
  showNavigateButton?: boolean;
}

const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
const DEFAULT_CENTER = {lat: 33.6844, lng: 73.0479};

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export const LiveDeliveryMap: React.FC<LiveDeliveryMapProps> = ({
  riderLat,
  riderLng,
  riderName,
  riderLocationUpdatedAt,
  deliveryLat,
  deliveryLng,
  deliveryLabel = 'Customer Delivery Location',
  heightClass = 'h-[260px] sm:h-[300px]',
  showNavigateButton = true,
}) => {
  const hasRider =
    typeof riderLat === 'number' &&
    Number.isFinite(riderLat) &&
    typeof riderLng === 'number' &&
    Number.isFinite(riderLng);
  const hasDelivery =
    typeof deliveryLat === 'number' &&
    Number.isFinite(deliveryLat) &&
    typeof deliveryLng === 'number' &&
    Number.isFinite(deliveryLng);
  const [mapsJsBlocked, setMapsJsBlocked] = useState(false);
  const [mapsAuthError, setMapsAuthError] = useState(false);

  useEffect(() => {
    const onQuotaError = () => setMapsJsBlocked(true);
    const onAuthError = () => {
      setMapsAuthError(true);
      setMapsJsBlocked(true);
    };
    window.addEventListener('gmp-quota-exceeded', onQuotaError);
    window.addEventListener('gmp-auth-error', onAuthError);
    return () => {
      window.removeEventListener('gmp-quota-exceeded', onQuotaError);
      window.removeEventListener('gmp-auth-error', onAuthError);
    };
  }, []);

  const center = useMemo(() => {
    if (hasRider && hasDelivery) {
      return {lat: (riderLat! + deliveryLat!) / 2, lng: (riderLng! + deliveryLng!) / 2};
    }
    if (hasRider) return {lat: riderLat!, lng: riderLng!};
    if (hasDelivery) return {lat: deliveryLat!, lng: deliveryLng!};
    return DEFAULT_CENTER;
  }, [hasRider, hasDelivery, riderLat, riderLng, deliveryLat, deliveryLng]);

  const distanceKm = useMemo(() => {
    if (!hasRider || !hasDelivery) return null;
    return haversineKm(riderLat!, riderLng!, deliveryLat!, deliveryLng!);
  }, [hasRider, hasDelivery, riderLat, riderLng, deliveryLat, deliveryLng]);

  const deliveryMapsUrl = useMemo(
    () => (hasDelivery ? buildGoogleMapsUrl(deliveryLat!, deliveryLng!) : null),
    [hasDelivery, deliveryLat, deliveryLng],
  );
  const riderMapsUrl = useMemo(
    () => (hasRider ? buildGoogleMapsUrl(riderLat!, riderLng!) : null),
    [hasRider, riderLat, riderLng],
  );
  const navUrl = deliveryMapsUrl || riderMapsUrl;

  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 15_000);
    return () => clearInterval(id);
  }, []);
  const gpsFreshness = useMemo(
    () => getLocationFreshness(riderLocationUpdatedAt, nowMs),
    [riderLocationUpdatedAt, nowMs],
  );

  if (!hasRider && !hasDelivery) {
    return (
      <div className="rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface)] p-4 text-xs text-[var(--ds-text-muted)] flex items-center gap-3">
        <MapPin className="w-4 h-4 shrink-0" />
        <span>Waiting for shared GPS location from rider or delivery pin...</span>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface)] overflow-hidden">
      <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs border-b border-[var(--ds-border)]">
        <div className="flex flex-wrap items-center gap-2 min-w-0 text-[var(--ds-text-muted)]">
          {hasRider && gpsFreshness.status === 'live' && (
            <span className="font-semibold text-[var(--ds-success)]">
              {riderName ? `${riderName} · Live GPS` : 'Rider · Live GPS'}
            </span>
          )}
          {hasRider && gpsFreshness.status === 'stale' && (
            <span className="inline-flex items-center gap-1 font-semibold text-[var(--ds-warning)]">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>
                {riderName ? `${riderName} · Last Snapshot` : 'Last Snapshot'} ({gpsFreshness.label})
              </span>
            </span>
          )}
          {hasRider && gpsFreshness.status === 'offline' && (
            <span className="font-semibold text-[var(--ds-text-muted)]">
              {riderName ? `${riderName} · Pin` : 'Rider · Pin'}
            </span>
          )}
          {distanceKm !== null && (
            <span className="tabular-nums text-[var(--ds-text)] font-medium">
              · {distanceKm < 1 ? `${Math.round(distanceKm * 1000)} m` : `${distanceKm.toFixed(1)} km`}
            </span>
          )}
          {riderLocationUpdatedAt && (
            <span className="tabular-nums">· {formatKarachiTime(riderLocationUpdatedAt)}</span>
          )}
        </div>

        {showNavigateButton && navUrl && (
          <a
            href={navUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-[var(--ds-surface-elevated)] border border-[var(--ds-border)] text-[var(--ds-text)] text-xs font-medium hover:border-[var(--ds-accent)] shrink-0"
          >
            <Navigation className="w-3.5 h-3.5" />
            <span>Open in Maps</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        )}
      </div>

      {MAPS_API_KEY && !mapsJsBlocked ? (
        <div className={`w-full ${heightClass} relative`}>
          <Suspense
            fallback={
              <div className="w-full h-full flex items-center justify-center text-xs text-[var(--ds-text-muted)] bg-[var(--ds-surface-elevated)]">
                Loading map...
              </div>
            }
          >
            <LazyMapCanvas
              apiKey={MAPS_API_KEY}
              center={center}
              hasRider={hasRider}
              riderLat={riderLat}
              riderLng={riderLng}
              riderName={riderName}
              hasDelivery={hasDelivery}
              deliveryLat={deliveryLat}
              deliveryLng={deliveryLng}
              deliveryLabel={deliveryLabel}
            />
          </Suspense>
        </div>
      ) : (
        <div className="p-3.5 space-y-2.5 text-xs bg-[var(--ds-surface-elevated)] text-[var(--ds-text)]">
          {mapsAuthError && (
            <p className="text-[11px] text-[var(--ds-text-muted)]">
              Interactive map unavailable — direct Google Maps links active.
            </p>
          )}
          {hasRider && riderMapsUrl && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Truck className="w-4 h-4 shrink-0 text-[var(--ds-text-muted)]" />
                <span className="font-mono tabular-nums truncate">
                  {riderLat!.toFixed(5)}, {riderLng!.toFixed(5)}
                </span>
              </div>
              <a
                href={riderMapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-[var(--ds-text)] underline underline-offset-4 hover:text-[var(--ds-accent)]"
              >
                <span>Open in Maps</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          )}
          {hasDelivery && deliveryMapsUrl && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <MapPin className="w-4 h-4 shrink-0 text-[var(--ds-accent)]" />
                <span className="font-mono tabular-nums truncate">
                  {deliveryLat!.toFixed(5)}, {deliveryLng!.toFixed(5)}
                </span>
              </div>
              <a
                href={deliveryMapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-[var(--ds-text)] underline underline-offset-4 hover:text-[var(--ds-accent)]"
              >
                <span>Open in Maps</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
