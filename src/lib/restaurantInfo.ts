import {commonText, pickText, type AppLanguage} from './i18n';

/**
 * Team G, 27 Dec 2026. Zahid ki di hui Google Maps location.
 * Timing aur service wahi jo Zahid ne batayi: Open, closes 12 am,
 * Order online, Pickup, Delivery. Price yahan nahi, asal menu data sach hai.
 */
export const RESTAURANT_MAPS_URL = 'https://maps.app.goo.gl/eii1WuNZviRA1JZZ6';

export const RESTAURANT_INFO = {
  nameEn: 'Dera Shanwari',
  nameUr: 'ڈیرہ شنواری',
  areaEn: 'Seeray, Mandi Bahauddin',
  areaUr: 'سیرے، منڈی بہاؤالدین',
  mapsUrl: RESTAURANT_MAPS_URL,
  opensAtHour24: 10,
  closesAtHour24: 0,
  services: ['order_online', 'pickup', 'delivery'] as const,
} as const;

export function restaurantName(language: AppLanguage): string {
  return pickText(language, RESTAURANT_INFO.nameEn, RESTAURANT_INFO.nameUr);
}

export function restaurantArea(language: AppLanguage): string {
  return pickText(language, RESTAURANT_INFO.areaEn, RESTAURANT_INFO.areaUr);
}

export function isRestaurantOpenAt(now: Date = new Date()): boolean {
  try {
    const hour = Number(new Intl.DateTimeFormat('en-GB', {timeZone: 'Asia/Karachi', hour: '2-digit', hourCycle: 'h23'}).format(now));
    return hour >= RESTAURANT_INFO.opensAtHour24;
  } catch {
    return now.getHours() >= RESTAURANT_INFO.opensAtHour24;
  }
}

export function restaurantTimingLabel(language: AppLanguage, now: Date = new Date()): string {
  if (isRestaurantOpenAt(now)) {
    return `${commonText('openNow', language)} · ${commonText('closesAt', language)}`;
  }
  return pickText(language, 'Closed · Opens 10:00 AM', 'بند ہے · صبح 10 بجے کھلتا ہے');
}

export function restaurantServiceLabels(language: AppLanguage): string[] {
  return [
    commonText('orderOnline', language),
    commonText('pickup', language),
    commonText('delivery', language),
  ];
}
