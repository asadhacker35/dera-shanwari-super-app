import React, {useEffect, useMemo, useState} from 'react';
import {
  AdvancedMarker,
  APIProvider,
  Map as GoogleMap,
  Pin,
  useMap,
} from '@vis.gl/react-google-maps';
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

const BoundsFitter: React.FC<{
  riderLat?: number;
  riderLng?: number;
  deliveryLat?: number;
  deliveryLng?: number;
}> = ({riderLat, riderLng, deliveryLat, deliveryLng}) => {
  const map = useMap();

  useEffect(() => {
    if (!map) return;
    const hasRider = typeof riderLat === 'number' && typeof riderLng === 'number';
    const hasDelivery = typeof deliveryLat === 'number' && typeof deliveryLng === 'number';

    const gMaps = (window as unknown as {
      google?: {maps?: {LatLngBounds?: new () => {extend: (pt: {lat: number; lng: number}) => void}}};
    }).google?.maps;

    if (hasRider && hasDelivery && gMaps?.LatLngBounds) {
      const bounds = new gMaps.LatLngBounds();
      bounds.extend({lat: riderLat, lng: riderLng});
      bounds.extend({lat: deliveryLat, lng: deliveryLng});
      map.fitBounds(bounds as unknown as Parameters<typeof map.fitBounds>[0], 64);
    } else if (hasRider) {
      map.panTo({lat: riderLat, lng: riderLng});
      map.setZoom(15);
    } else if (hasDelivery) {
      map.panTo({lat: deliveryLat, lng: deliveryLng});
      map.setZoom(15);
    }
  }, [map, riderLat, riderLng, deliveryLat, deliveryLng]);

  return null;
};

export const LiveDeliveryMap: React.FC<LiveDeliveryMapProps> = ({
  riderLat,
  riderLng,
  riderName,
  riderLocationUpdatedAt,
  deliveryLat,
  deliveryLng,
  deliveryLabel = 'Customer Delivery Location',
  heightClass = 'h-[260px] sm:h-[300px]',
  theme = 'light',
  showNavigateButton = true,
}) => {
  const hasRider = typeof riderLat === 'number' && Number.isFinite(riderLat) && typeof riderLng === 'number' && Number.isFinite(riderLng);
  const hasDelivery = typeof deliveryLat === 'number' && Number.isFinite(deliveryLat) && typeof deliveryLng === 'number' && Number.isFinite(deliveryLng);
  const [mapsJsBlocked, setMapsJsBlocked] = useState(false);

  useEffect(() => {
    const onQuotaOrAuthError = () => setMapsJsBlocked(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaOrAuthError);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaOrAuthError);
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

  const isDark = theme === 'dark';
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
      <div
        className={`rounded-2xl border p-4 text-xs flex items-center gap-3 ${
          isDark
            ? 'bg-slate-900/70 border-slate-800 text-slate-300'
            : 'bg-stone-50 border-stone-200 text-stone-600'
        }`}
      >
        <MapPin className="w-4 h-4 text-emerald-500 shrink-0" />
        <span>Waiting for shared GPS location from rider or customer delivery pin...</span>
      </div>
    );
  }

  return (
    <div
      className={`rounded-2xl border overflow-hidden ${
        isDark ? 'bg-slate-950 border-slate-800' : 'bg-white border-stone-200 shadow-xs'
      }`}
    >
      {/* Header strip */}
      <div
        className={`px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs border-b ${
          isDark ? 'border-slate-800 bg-slate-900/80 text-slate-200' : 'border-stone-100 bg-stone-50 text-stone-800'
        }`}
      >
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {hasRider && gpsFreshness.status === 'live' && (
            <span className="inline-flex items-center gap-1.5 font-bold text-emerald-500">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              <span>{riderName ? `${riderName} · LIVE GPS` : 'Rider LIVE GPS'}</span>
            </span>
          )}
          {hasRider && gpsFreshness.status === 'stale' && (
            <span className="inline-flex items-center gap-1.5 font-bold text-amber-500">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>
                {riderName ? `${riderName} · Last Snapshot` : 'Last Snapshot'} ({gpsFreshness.label})
              </span>
            </span>
          )}
          {hasRider && gpsFreshness.status === 'offline' && (
            <span className="inline-flex items-center gap-1.5 font-bold text-slate-400">
              <span className="w-2 h-2 rounded-full bg-slate-400" />
              <span>{riderName ? `${riderName} · Location Pin` : 'Rider Location Pin'}</span>
            </span>
          )}
          {distanceKm !== null && (
            <span
              className={`px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums ${
                isDark ? 'bg-cyan-500/15 text-cyan-200' : 'bg-orange-100 text-orange-800'
              }`}
            >
              ~{distanceKm < 1 ? `${Math.round(distanceKm * 1000)} m` : `${distanceKm.toFixed(1)} km`} away
            </span>
          )}
          {riderLocationUpdatedAt && (
            <span className={isDark ? 'text-[11px] text-slate-400' : 'text-[11px] text-stone-500'}>
              Last fix {formatKarachiTime(riderLocationUpdatedAt)}
            </span>
          )}
        </div>

        {showNavigateButton && navUrl && (
          <a
            href={navUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold shrink-0"
          >
            <Navigation className="w-3.5 h-3.5" />
            <span>Open in Google Maps</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        )}
      </div>

      {/* Map Viewport when API key is configured & unblocked; clean direct-link coordinate fallback otherwise */}
      {MAPS_API_KEY && !mapsJsBlocked ? (
        <div className={`w-full ${heightClass} relative`}>
          <APIProvider apiKey={MAPS_API_KEY} libraries={['marker']} region="PK" language="en">
            <GoogleMap
              mapId="DEMO_MAP_ID"
              defaultCenter={center}
              defaultZoom={15}
              gestureHandling="greedy"
              streetViewControl={false}
              mapTypeControl={false}
              internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
              style={{width: '100%', height: '100%'}}
            >
              <BoundsFitter
                riderLat={hasRider ? riderLat : undefined}
                riderLng={hasRider ? riderLng : undefined}
                deliveryLat={hasDelivery ? deliveryLat : undefined}
                deliveryLng={hasDelivery ? deliveryLng : undefined}
              />

              {hasDelivery && (
                <AdvancedMarker
                  position={{lat: deliveryLat!, lng: deliveryLng!}}
                  title={deliveryLabel}
                >
                  <Pin background="#EA580C" borderColor="#9A3412" glyphColor="#FFFFFF" />
                </AdvancedMarker>
              )}

              {hasRider && (
                <AdvancedMarker
                  position={{lat: riderLat!, lng: riderLng!}}
                  title={riderName ? `Rider: ${riderName}` : 'Delivery Rider'}
                >
                  <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-full bg-emerald-600 text-white border-2 border-white shadow-lg text-[11px] font-extrabold whitespace-nowrap">
                    <Truck className="w-3.5 h-3.5 shrink-0" />
                    <span>{riderName || 'Rider'}</span>
                  </div>
                </AdvancedMarker>
              )}
            </GoogleMap>
          </APIProvider>
        </div>
      ) : (
        <div
          className={`p-3.5 space-y-2 text-xs ${
            isDark ? 'text-slate-300 bg-slate-950' : 'text-stone-700 bg-stone-50'
          }`}
        >
          {hasRider && riderMapsUrl && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Truck className="w-4 h-4 text-emerald-500 shrink-0" />
                <span>
                  Rider Location: <strong className="font-mono">{riderLat!.toFixed(5)}, {riderLng!.toFixed(5)}</strong>
                </span>
              </div>
              <a
                href={riderMapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-600 hover:underline"
              >
                <span>Open Rider in Google Maps</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          )}
          {hasDelivery && deliveryMapsUrl && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MapPin className="w-4 h-4 text-orange-500 shrink-0" />
                <span>
                  Customer Pin: <strong className="font-mono">{deliveryLat!.toFixed(5)}, {deliveryLng!.toFixed(5)}</strong>
                </span>
              </div>
              <a
                href={deliveryMapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[11px] font-bold text-orange-600 hover:underline"
              >
                <span>Open Pin in Google Maps</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          )}
        </div>
      )}

      {/* Legend Footer */}
      <div
        className={`px-3.5 py-2 flex flex-wrap items-center gap-4 text-[11px] border-t ${
          isDark ? 'border-slate-800 text-slate-400' : 'border-stone-100 text-stone-500'
        }`}
      >
        {hasRider && (
          <span className="inline-flex items-center gap-1.5">
            <span
              className={`w-2.5 h-2.5 rounded-full inline-block ${
                gpsFreshness.status === 'live'
                  ? 'bg-emerald-500'
                  : gpsFreshness.status === 'stale'
                    ? 'bg-amber-500'
                    : 'bg-slate-400'
              }`}
            />
            <span>
              {gpsFreshness.status === 'live'
                ? 'Rider Live GPS (<=2m)'
                : gpsFreshness.status === 'stale'
                  ? `Rider Last Known Pin (STALE — ${gpsFreshness.label})`
                  : 'Rider Last Known Pin (No Timestamp)'}
            </span>
          </span>
        )}
        {hasDelivery && (
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-orange-600 inline-block" />
            <span>{deliveryLabel}</span>
          </span>
        )}
      </div>
    </div>
  );
};
