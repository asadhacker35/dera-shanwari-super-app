import React, {useState} from 'react';
import {Check, Copy, ExternalLink, MapPin, MessageCircle, Share2} from 'lucide-react';
import {formatKarachiTime} from '../lib/format';
import {
  buildGoogleMapsUrl,
  buildWhatsAppLocationUrl,
  copyTextToClipboard,
  formatCoordinates,
  formatLocationAccuracy,
  isValidLatLng,
  normalizeGoogleMapsUrl,
  shareLocationAction,
  type LocationTrackingStatus,
} from '../lib/locationSharing';

export interface LocationShareControlsProps {
  lat?: number;
  lng?: number;
  mapUrl?: string;
  accuracyMeters?: number;
  timestamp?: string;
  label?: string;
  orderNumber?: string;
  whatsappPhone?: string;
  trackingStatus?: LocationTrackingStatus;
  theme?: 'light' | 'dark';
  compact?: boolean;
  onFeedback?: (msg: string) => void;
  testIdPrefix?: string;
}

export const LocationShareControls: React.FC<LocationShareControlsProps> = ({
  lat,
  lng,
  mapUrl,
  accuracyMeters,
  timestamp,
  label = 'Shared Location',
  orderNumber,
  whatsappPhone,
  trackingStatus,
  theme = 'light',
  compact = false,
  onFeedback,
  testIdPrefix,
}) => {
  const [copied, setCopied] = useState(false);
  const [actionHint, setActionHint] = useState<string | null>(null);

  const hasValidCoords = isValidLatLng(lat, lng);
  const resolvedUrl = hasValidCoords
    ? buildGoogleMapsUrl(lat as number, lng as number)
    : normalizeGoogleMapsUrl(mapUrl);

  if (!resolvedUrl) return null;

  const accuracyLabel = formatLocationAccuracy(accuracyMeters);
  const isDark = theme === 'dark';

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(resolvedUrl);
    if (ok) {
      setCopied(true);
      setActionHint('Google Maps link copied!');
      onFeedback?.('Google Maps location link copied.');
      window.setTimeout(() => {
        setCopied(false);
        setActionHint(null);
      }, 2400);
    } else {
      setActionHint('Copy failed — use Open in Maps instead.');
    }
  };

  const handleShare = async () => {
    if (hasValidCoords) {
      const res = await shareLocationAction({
        lat: lat as number,
        lng: lng as number,
        title: orderNumber ? `${label} · Order #${orderNumber}` : label,
        text: orderNumber ? `${label} for Order #${orderNumber}` : label,
      });
      if (res.outcome === 'shared') {
        setActionHint('Shared location!');
        onFeedback?.('Location shared.');
      } else if (res.outcome === 'copied') {
        setCopied(true);
        setActionHint('Web Share unavailable — link copied to clipboard!');
        onFeedback?.('Google Maps link copied to clipboard.');
        window.setTimeout(() => {
          setCopied(false);
          setActionHint(null);
        }, 2600);
      }
      return;
    }

    const copiedFallback = await copyTextToClipboard(resolvedUrl);
    if (copiedFallback) {
      setCopied(true);
      setActionHint('Link copied to clipboard!');
      window.setTimeout(() => {
        setCopied(false);
        setActionHint(null);
      }, 2400);
    }
  };

  const waUrl = hasValidCoords
    ? buildWhatsAppLocationUrl({
        lat: lat as number,
        lng: lng as number,
        label,
        orderNumber,
        phone: whatsappPhone,
      })
    : `https://wa.me/${(whatsappPhone || '').replace(/[^\d]/g, '')}?text=${encodeURIComponent(
        `${label}${orderNumber ? ` (Order #${orderNumber})` : ''}: ${resolvedUrl}`,
      )}`;

  const statusBadge = (() => {
    if (trackingStatus === 'live_tracking') {
      return {
        text: 'Live Tracking Active',
        cls: isDark
          ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40'
          : 'bg-emerald-100 text-emerald-800 border-emerald-200',
        dotCls: 'bg-emerald-500 animate-pulse',
      };
    }
    if (trackingStatus === 'stopped') {
      return {
        text: 'Sharing Stopped',
        cls: isDark
          ? 'bg-slate-800 text-slate-300 border-slate-700'
          : 'bg-stone-200 text-stone-700 border-stone-300',
        dotCls: 'bg-slate-400',
      };
    }
    if (trackingStatus === 'single_snapshot') {
      return {
        text: 'Single Snapshot Shared',
        cls: isDark
          ? 'bg-cyan-500/15 text-cyan-200 border-cyan-400/40'
          : 'bg-sky-100 text-sky-800 border-sky-200',
        dotCls: 'bg-sky-500',
      };
    }
    return null;
  })();

  return (
    <div
      data-testid={testIdPrefix ? `${testIdPrefix}-container` : undefined}
      className={`rounded-xl border ${compact ? 'p-2 space-y-1.5' : 'p-3 space-y-2'} ${
        isDark
          ? 'bg-slate-900/80 border-slate-700/80 text-slate-200'
          : 'bg-stone-50 border-stone-200 text-stone-800'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <MapPin className={`w-3.5 h-3.5 shrink-0 ${isDark ? 'text-emerald-400' : 'text-emerald-600'}`} />
          <span className={`font-bold truncate ${compact ? 'text-[11px]' : 'text-xs'}`}>
            {label}
          </span>
        </div>
        {statusBadge && (
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-bold ${statusBadge.cls}`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${statusBadge.dotCls}`} />
            <span>{statusBadge.text}</span>
          </span>
        )}
      </div>

      {(hasValidCoords || accuracyLabel || timestamp) && (
        <div
          className={`flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono ${
            compact ? 'text-[10px]' : 'text-[11px]'
          } ${isDark ? 'text-slate-300' : 'text-stone-600'}`}
        >
          {hasValidCoords && (
            <span data-testid={testIdPrefix ? `${testIdPrefix}-coords` : undefined}>
              {formatCoordinates(lat as number, lng as number)}
            </span>
          )}
          {accuracyLabel && <span>Accuracy {accuracyLabel}</span>}
          {timestamp && (
            <span className="font-sans">
              Updated {formatKarachiTime(timestamp)}
            </span>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        <a
          href={resolvedUrl}
          target="_blank"
          rel="noopener noreferrer"
          data-testid={testIdPrefix ? `${testIdPrefix}-maps-link` : undefined}
          className={`inline-flex items-center gap-1 rounded-lg font-bold transition ${
            compact ? 'px-2 py-1 text-[10px]' : 'px-2.5 py-1.5 text-[11px]'
          } bg-emerald-600 hover:bg-emerald-500 text-white`}
        >
          <ExternalLink className="w-3 h-3" />
          <span>Open in Google Maps</span>
        </a>

        <a
          href={waUrl}
          target="_blank"
          rel="noopener noreferrer"
          data-testid={testIdPrefix ? `${testIdPrefix}-whatsapp-link` : undefined}
          className={`inline-flex items-center gap-1 rounded-lg font-bold transition ${
            compact ? 'px-2 py-1 text-[10px]' : 'px-2.5 py-1.5 text-[11px]'
          } bg-green-600 hover:bg-green-500 text-white`}
        >
          <MessageCircle className="w-3 h-3" />
          <span>WhatsApp</span>
        </a>

        <button
          type="button"
          onClick={() => void handleShare()}
          data-testid={testIdPrefix ? `${testIdPrefix}-share-btn` : undefined}
          className={`inline-flex items-center gap-1 rounded-lg font-bold border cursor-pointer transition ${
            compact ? 'px-2 py-1 text-[10px]' : 'px-2.5 py-1.5 text-[11px]'
          } ${
            isDark
              ? 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-100'
              : 'bg-white hover:bg-stone-100 border-stone-300 text-stone-800'
          }`}
        >
          <Share2 className="w-3 h-3" />
          <span>Share</span>
        </button>

        <button
          type="button"
          onClick={() => void handleCopy()}
          data-testid={testIdPrefix ? `${testIdPrefix}-copy-btn` : undefined}
          className={`inline-flex items-center gap-1 rounded-lg font-bold border cursor-pointer transition ${
            compact ? 'px-2 py-1 text-[10px]' : 'px-2.5 py-1.5 text-[11px]'
          } ${
            copied
              ? isDark
                ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                : 'bg-emerald-100 border-emerald-300 text-emerald-800'
              : isDark
                ? 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-100'
                : 'bg-white hover:bg-stone-100 border-stone-300 text-stone-800'
          }`}
        >
          {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
          <span>{copied ? 'Copied!' : 'Copy Link'}</span>
        </button>
      </div>

      {actionHint && (
        <div className={`text-[10px] font-semibold ${isDark ? 'text-emerald-300' : 'text-emerald-700'}`}>
          {actionHint}
        </div>
      )}
    </div>
  );
};
