import React, {useEffect, useRef, useState} from 'react';
import {
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  MapPin,
  MessageCircle,
  Share2,
} from 'lucide-react';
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

/**
 * Single unified "Share location" control with an inline menu for
 * Open in Google Maps, WhatsApp, Share, and Copy Link.
 */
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
  compact = false,
  onFeedback,
  testIdPrefix,
}) => {
  const [copied, setCopied] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [actionHint, setActionHint] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onEsc);
    };
  }, [menuOpen]);

  const hasValidCoords = isValidLatLng(lat, lng);
  const resolvedUrl = hasValidCoords
    ? buildGoogleMapsUrl(lat as number, lng as number)
    : normalizeGoogleMapsUrl(mapUrl);

  if (!resolvedUrl) return null;

  const accuracyLabel = formatLocationAccuracy(accuracyMeters);

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(resolvedUrl);
    setMenuOpen(false);
    if (ok) {
      setCopied(true);
      setActionHint('Google Maps link copied.');
      onFeedback?.('Google Maps location link copied.');
      window.setTimeout(() => {
        setCopied(false);
        setActionHint(null);
      }, 2400);
    } else {
      setActionHint('Copy failed — use Open in Google Maps instead.');
    }
  };

  const handleShare = async () => {
    setMenuOpen(false);
    if (hasValidCoords) {
      const res = await shareLocationAction({
        lat: lat as number,
        lng: lng as number,
        title: orderNumber ? `${label} · Order #${orderNumber}` : label,
        text: orderNumber ? `${label} for Order #${orderNumber}` : label,
      });
      if (res.outcome === 'shared') {
        setActionHint('Location shared.');
        onFeedback?.('Location shared.');
      } else if (res.outcome === 'copied') {
        setCopied(true);
        setActionHint('Link copied to clipboard.');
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
      setActionHint('Link copied to clipboard.');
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

  const statusMeta = (() => {
    if (trackingStatus === 'live_tracking') {
      return {text: 'Live', dotCls: 'bg-[#16A34A] animate-pulse'};
    }
    if (trackingStatus === 'stopped') {
      return {text: 'Stopped', dotCls: 'bg-[var(--ds-text-muted)]'};
    }
    if (trackingStatus === 'single_snapshot') {
      return {text: 'Snapshot', dotCls: 'bg-[#C9A24B]'};
    }
    return null;
  })();

  return (
    <div
      data-testid={testIdPrefix ? `${testIdPrefix}-container` : undefined}
      className={`rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-2)] text-[var(--ds-text)] ${
        compact ? 'p-2.5 space-y-2' : 'p-3 space-y-2.5'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <MapPin className="w-4 h-4 shrink-0 text-[#C9A24B]" />
          <div className="min-w-0">
            <div className={`font-semibold truncate ${compact ? 'text-xs' : 'text-sm'}`}>
              {label}
            </div>
            {(hasValidCoords || accuracyLabel || timestamp) && (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--ds-text-muted)] font-mono">
                {hasValidCoords && (
                  <span data-testid={testIdPrefix ? `${testIdPrefix}-coords` : undefined}>
                    {formatCoordinates(lat as number, lng as number)}
                  </span>
                )}
                {accuracyLabel && <span>±{accuracyLabel}</span>}
                {timestamp && <span className="font-sans">{formatKarachiTime(timestamp)}</span>}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {statusMeta && (
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--ds-text-muted)]">
              <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotCls}`} />
              <span>{statusMeta.text}</span>
            </span>
          )}

          {/* Single unified "Share location" button + dropdown menu */}
          <div ref={menuRef} className="relative inline-flex items-center">
            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-expanded={menuOpen}
              aria-haspopup="menu"
              data-testid={testIdPrefix ? `${testIdPrefix}-menu-btn` : undefined}
              className="min-h-[40px] px-3 rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface)] hover:bg-[var(--ds-surface-2)] text-[var(--ds-text)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Share2 className="w-3.5 h-3.5 text-[#C9A24B]" />
              <span>Share location</span>
              <ChevronDown className={`w-3.5 h-3.5 transition-transform ${menuOpen ? 'rotate-180' : ''}`} />
            </button>

            {menuOpen && (
              <div
                role="menu"
                className="absolute right-0 top-full mt-1.5 z-40 w-52 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface)] shadow-xl p-1 space-y-0.5"
              >
                <a
                  href={resolvedUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  role="menuitem"
                  onClick={() => setMenuOpen(false)}
                  data-testid={testIdPrefix ? `${testIdPrefix}-maps-link` : undefined}
                  className="min-h-[40px] px-3 rounded-lg hover:bg-[var(--ds-surface-2)] text-[var(--ds-text)] text-xs font-medium flex items-center gap-2.5 transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-[#C9A24B] shrink-0" />
                  <span>Open in Google Maps</span>
                </a>

                <a
                  href={waUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  role="menuitem"
                  onClick={() => setMenuOpen(false)}
                  data-testid={testIdPrefix ? `${testIdPrefix}-whatsapp-link` : undefined}
                  className="min-h-[40px] px-3 rounded-lg hover:bg-[var(--ds-surface-2)] text-[var(--ds-text)] text-xs font-medium flex items-center gap-2.5 transition-colors"
                >
                  <MessageCircle className="w-3.5 h-3.5 text-[#16A34A] shrink-0" />
                  <span>Send via WhatsApp</span>
                </a>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void handleShare()}
                  data-testid={testIdPrefix ? `${testIdPrefix}-share-btn` : undefined}
                  className="w-full min-h-[40px] px-3 rounded-lg hover:bg-[var(--ds-surface-2)] text-[var(--ds-text)] text-xs font-medium flex items-center gap-2.5 cursor-pointer transition-colors"
                >
                  <Share2 className="w-3.5 h-3.5 text-[var(--ds-text-muted)] shrink-0" />
                  <span>Share via Device</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void handleCopy()}
                  data-testid={testIdPrefix ? `${testIdPrefix}-copy-btn` : undefined}
                  className="w-full min-h-[40px] px-3 rounded-lg hover:bg-[var(--ds-surface-2)] text-[var(--ds-text)] text-xs font-medium flex items-center gap-2.5 cursor-pointer transition-colors"
                >
                  {copied ? (
                    <Check className="w-3.5 h-3.5 text-[#16A34A] shrink-0" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-[var(--ds-text-muted)] shrink-0" />
                  )}
                  <span>{copied ? 'Link copied' : 'Copy Maps link'}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {actionHint && (
        <div className="text-[11px] font-medium text-[#16A34A]">{actionHint}</div>
      )}
    </div>
  );
};
