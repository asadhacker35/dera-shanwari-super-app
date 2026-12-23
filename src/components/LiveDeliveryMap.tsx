import React, {useEffect, useMemo, useState} from 'react';
import {AlertTriangle, ExternalLink, MapPin, Navigation, Truck} from 'lucide-react';
import {formatKarachiTime} from '../lib/format';
import {buildGoogleMapsUrl} from '../lib/locationSharing';
import {getLocationFreshness} from '../lib/orderStateMachine';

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

/**
 * Clean GPS pin card with direct "Open in Google Maps" actions.
 * Embedded interactive map canvases/iframes are intentionally omitted to avoid
 * blank boxes, slow loads, and Google Maps JS API key errors inside portals.
 */
export const LiveDeliveryMap: React.FC<LiveDeliveryMapProps> = ({
  riderLat,
  riderLng,
  riderName,
  riderLocationUpdatedAt,
  deliveryLat,
  deliveryLng,
  deliveryLabel = 'Customer Delivery Location',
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
      <div className="rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface)] p-3.5 text-xs text-[var(--ds-text-muted)] flex items-center gap-2.5">
        <MapPin className="w-4 h-4 shrink-0" />
        <span>No GPS pin shared yet for this order.</span>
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
                {riderName ? `${riderName} · Last Pin` : 'Last Pin'} ({gpsFreshness.label})
              </span>
            </span>
          )}
          {hasRider && gpsFreshness.status === 'offline' && (
            <span className="font-semibold text-[var(--ds-text-muted)]">
              {riderName ? `${riderName} · Pin` : 'Rider · Pin'}
            </span>
          )}
          {!hasRider && hasDelivery && (
            <span className="font-semibold text-[var(--ds-text)]">Pinned Location</span>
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
      </div>

      <div className="p-3.5 space-y-2.5 text-xs bg-[var(--ds-surface-elevated)] text-[var(--ds-text)]">
        {hasDelivery && deliveryMapsUrl && (
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-start gap-2 min-w-0">
              <MapPin className="w-4 h-4 shrink-0 text-[var(--ds-accent)] mt-0.5" />
              <div className="min-w-0">
                <div className="font-semibold text-[var(--ds-text)] truncate">{deliveryLabel}</div>
                <div className="font-mono text-[11px] text-[var(--ds-text-muted)] tabular-nums truncate">
                  {deliveryLat!.toFixed(5)}, {deliveryLng!.toFixed(5)}
                </div>
              </div>
            </div>
            {showNavigateButton && (
              <a
                href={deliveryMapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-[var(--ds-accent)] hover:opacity-90 text-white text-xs font-semibold shrink-0 whitespace-nowrap"
              >
                <Navigation className="w-3.5 h-3.5" />
                <span>Open in Google Maps</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
        )}

        {hasRider && riderMapsUrl && (
          <div
            className={`flex flex-wrap items-center justify-between gap-2.5 ${
              hasDelivery ? 'pt-2.5 border-t border-[var(--ds-border)]' : ''
            }`}
          >
            <div className="flex items-start gap-2 min-w-0">
              <Truck className="w-4 h-4 shrink-0 text-[var(--ds-text-muted)] mt-0.5" />
              <div className="min-w-0">
                <div className="font-semibold text-[var(--ds-text)] truncate">
                  {riderName ? `Rider: ${riderName}` : 'Rider GPS Pin'}
                </div>
                <div className="font-mono text-[11px] text-[var(--ds-text-muted)] tabular-nums truncate">
                  {riderLat!.toFixed(5)}, {riderLng!.toFixed(5)}
                </div>
              </div>
            </div>
            {showNavigateButton && (
              <a
                href={riderMapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-[var(--ds-surface)] border border-[var(--ds-border)] hover:border-[var(--ds-accent)] text-[var(--ds-text)] text-xs font-semibold shrink-0 whitespace-nowrap"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open in Google Maps</span>
              </a>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
