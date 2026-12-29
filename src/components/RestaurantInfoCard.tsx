import React from 'react';
import {Clock, MapPin, Navigation} from 'lucide-react';
import {useAppLanguage} from '../hooks/useAppLanguage';
import {commonText} from '../lib/i18n';
import {
  RESTAURANT_INFO,
  restaurantArea,
  restaurantName,
  restaurantServiceLabels,
  restaurantTimingLabel,
} from '../lib/restaurantInfo';

/**
 * Team G: asal Maps location, timing aur service. Directions dabane se
 * Google Maps link khulta hai aur raasta wahi se milta hai.
 */
export const RestaurantInfoCard: React.FC<{className?: string}> = ({className = ''}) => {
  const {language} = useAppLanguage();
  const isUrdu = language === 'ur';

  return (
    <section
      data-restaurant-info="maps"
      aria-label={commonText('location', language)}
      className={`rounded-2xl border border-white/10 bg-white/5 p-4 text-start ${className}`}
    >
      <div className="flex items-start gap-3">
        <span className="mt-0.5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-orange-600/15 text-orange-500">
          <MapPin className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className={`text-base font-bold ${isUrdu ? 'font-urdu leading-[1.9]' : ''}`}>
            {restaurantName(language)}
          </h2>
          <p className={`text-sm opacity-80 ${isUrdu ? 'font-urdu leading-[1.9]' : ''}`}>
            {restaurantArea(language)}
          </p>
          <p
            className={`mt-1 flex items-center gap-1.5 text-sm font-medium ${
              isUrdu ? 'font-urdu leading-[1.9]' : ''
            }`}
          >
            <Clock className="h-4 w-4 shrink-0 text-orange-500" aria-hidden="true" />
            {restaurantTimingLabel(language)}
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {restaurantServiceLabels(language).map((label) => (
              <span
                key={label}
                className={`rounded-full border border-white/15 px-2.5 py-1 text-xs font-semibold ${
                  isUrdu ? 'font-urdu leading-[1.8]' : ''
                }`}
              >
                {label}
              </span>
            ))}
          </div>
        </div>
      </div>
      <a
        href={RESTAURANT_INFO.mapsUrl}
        target="_blank"
        rel="noopener noreferrer"
        data-maps-directions="google"
        className={`mt-3 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-orange-600 px-4 text-sm font-bold text-white transition-colors hover:bg-orange-500 ${
          isUrdu ? 'font-urdu leading-[1.9]' : ''
        }`}
      >
        <Navigation className="h-4 w-4" aria-hidden="true" />
        {commonText('directions', language)}
      </a>
    </section>
  );
};

export default RestaurantInfoCard;
