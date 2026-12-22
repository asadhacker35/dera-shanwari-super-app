import React, {useEffect} from 'react';
import {
  AdvancedMarker,
  APIProvider,
  Map as GoogleMap,
  Pin,
  useMap,
} from '@vis.gl/react-google-maps';
import {Truck} from 'lucide-react';

interface LiveDeliveryMapCanvasProps {
  apiKey: string;
  center: {lat: number; lng: number};
  hasRider: boolean;
  riderLat?: number;
  riderLng?: number;
  riderName?: string;
  hasDelivery: boolean;
  deliveryLat?: number;
  deliveryLng?: number;
  deliveryLabel: string;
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

    const gMaps = (
      window as unknown as {
        google?: {maps?: {LatLngBounds?: new () => {extend: (pt: {lat: number; lng: number}) => void}}};
      }
    ).google?.maps;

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

export const LiveDeliveryMapCanvas: React.FC<LiveDeliveryMapCanvasProps> = ({
  apiKey,
  center,
  hasRider,
  riderLat,
  riderLng,
  riderName,
  hasDelivery,
  deliveryLat,
  deliveryLng,
  deliveryLabel,
}) => (
  <APIProvider apiKey={apiKey} libraries={['marker']} region="PK" language="en">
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
        <AdvancedMarker position={{lat: deliveryLat!, lng: deliveryLng!}} title={deliveryLabel}>
          <Pin background="#C9A24B" borderColor="#0A0A0B" glyphColor="#0A0A0B" />
        </AdvancedMarker>
      )}
      {hasRider && (
        <AdvancedMarker
          position={{lat: riderLat!, lng: riderLng!}}
          title={riderName ? `Rider: ${riderName}` : 'Delivery Rider'}
        >
          <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-full bg-[#0A0A0B] text-white border-2 border-[#C9A24B] shadow-lg text-[11px] font-semibold whitespace-nowrap">
            <Truck className="w-3.5 h-3.5 shrink-0 text-[#C9A24B]" />
            <span>{riderName || 'Rider'}</span>
          </div>
        </AdvancedMarker>
      )}
    </GoogleMap>
  </APIProvider>
);

export default LiveDeliveryMapCanvas;
