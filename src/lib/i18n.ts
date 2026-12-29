import type {LanguageMode} from '../types';

/**
 * Team G, 27 Dec 2026. Zahid hukum: app mein sirf do language,
 * English aur Urdu script (Nastaliq). Roman Urdu app text mein nahi.
 * Choice localStorage mein yaad rehti hai, har portal wahi choice parhta hai.
 */
export const LANGUAGE_STORAGE_KEY = 'dera_language_v1';
export const LANGUAGE_CHANGE_EVENT = 'dera-language-change';

export type AppLanguage = LanguageMode;

export interface LanguageStorage {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

function defaultStorage(): LanguageStorage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch {
    // storage band ho to app English par chalti rahe
  }
  return null;
}

export function normalizeLanguage(value: unknown): AppLanguage {
  return value === 'ur' ? 'ur' : 'en';
}

export function readStoredLanguage(storage?: LanguageStorage | null): AppLanguage {
  const store = storage === undefined ? defaultStorage() : storage;
  if (!store) return 'en';
  try {
    return normalizeLanguage(store.getItem(LANGUAGE_STORAGE_KEY));
  } catch {
    return 'en';
  }
}

export function storeLanguage(language: AppLanguage, storage?: LanguageStorage | null): AppLanguage {
  const lang = normalizeLanguage(language);
  const store = storage === undefined ? defaultStorage() : storage;
  if (store) {
    try {
      store.setItem(LANGUAGE_STORAGE_KEY, lang);
    } catch {
      // choice save na ho to bhi is session mein language badal jati hai
    }
  }
  return lang;
}

export function directionForLanguage(language: AppLanguage): 'rtl' | 'ltr' {
  return language === 'ur' ? 'rtl' : 'ltr';
}

export interface LanguageDocument {
  documentElement: {lang: string; dir: string; dataset?: Record<string, string>};
}

export function applyLanguageToDocument(
  language: AppLanguage,
  doc?: LanguageDocument | null,
): AppLanguage {
  const lang = normalizeLanguage(language);
  const target =
    doc === undefined
      ? typeof document !== 'undefined'
        ? (document as unknown as LanguageDocument)
        : null
      : doc;
  if (target) {
    target.documentElement.lang = lang;
    target.documentElement.dir = directionForLanguage(lang);
    if (target.documentElement.dataset) target.documentElement.dataset.language = lang;
  }
  return lang;
}

/** Choice save karo, page direction badlo, baqi portal hisso ko khabar do. */
export function setAppLanguage(language: AppLanguage): AppLanguage {
  const lang = storeLanguage(language);
  applyLanguageToDocument(lang);
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(LANGUAGE_CHANGE_EVENT, {detail: {language: lang}}));
    }
  } catch {
    // event na jaye to bhi localStorage choice agli load par lagegi
  }
  return lang;
}

export function pickText(language: AppLanguage, en: string, ur: string): string {
  return language === 'ur' ? ur : en;
}

const COMMON_EN = {
  language: 'Language',
  english: 'English',
  urdu: 'اردو',
  addItem: 'ADD ITEM',
  printBill: 'PRINT BILL',
  clearTable: 'CLEAR TABLE',
  billPrinted: 'BILL PRINTED',
  retryPrint: 'RETRY PRINT',
  orderNow: 'Order now',
  addToCart: 'Add to cart',
  checkout: 'Checkout',
  cancel: 'Cancel',
  confirm: 'Confirm',
  save: 'Save',
  close: 'Close',
  retry: 'Retry',
  loadingMenu: 'Loading menu...',
  somethingWentWrong: 'Something went wrong. Please try again.',
  connectionInterrupted: 'Connection interrupted. Check your internet connection and retry.',
  permissionDenied: 'You do not have permission for this action.',
  sessionExpired: 'Your sign-in session expired. Please sign in again.',
  directions: 'Directions',
  openNow: 'Open',
  closesAt: 'Closes 12 am',
  pickup: 'Pickup',
  delivery: 'Delivery',
  orderOnline: 'Order online',
  location: 'Location',
  openingHours: 'Opening hours',
} as const;

export type CommonTextKey = keyof typeof COMMON_EN;

const COMMON_UR: Record<CommonTextKey, string> = {
  language: 'زبان',
  english: 'English',
  urdu: 'اردو',
  addItem: 'آئٹم شامل کریں',
  printBill: 'بل پرنٹ کریں',
  clearTable: 'ٹیبل خالی کریں',
  billPrinted: 'بل پرنٹ ہو گیا',
  retryPrint: 'دوبارہ پرنٹ کریں',
  orderNow: 'ابھی آرڈر کریں',
  addToCart: 'کارٹ میں شامل کریں',
  checkout: 'آرڈر مکمل کریں',
  cancel: 'منسوخ کریں',
  confirm: 'تصدیق کریں',
  save: 'محفوظ کریں',
  close: 'بند کریں',
  retry: 'دوبارہ کوشش کریں',
  loadingMenu: 'مینو لوڈ ہو رہا ہے...',
  somethingWentWrong: 'کچھ مسئلہ ہو گیا ہے۔ دوبارہ کوشش کریں۔',
  connectionInterrupted: 'رابطہ منقطع ہو گیا ہے۔ انٹرنیٹ چیک کر کے دوبارہ کوشش کریں۔',
  permissionDenied: 'آپ کو اس عمل کی اجازت نہیں ہے۔',
  sessionExpired: 'آپ کا سائن ان سیشن ختم ہو گیا ہے۔ دوبارہ سائن ان کریں۔',
  directions: 'راستہ دیکھیں',
  openNow: 'کھلا ہے',
  closesAt: 'رات 12 بجے بند ہوتا ہے',
  pickup: 'خود لے جائیں',
  delivery: 'ڈیلیوری',
  orderOnline: 'آن لائن آرڈر',
  location: 'مقام',
  openingHours: 'کھلنے کے اوقات',
};

export function commonText(key: CommonTextKey, language: AppLanguage = 'en'): string {
  return language === 'ur' ? COMMON_UR[key] : COMMON_EN[key];
}

const ORDER_STATUS_EN: Record<string, string> = {
  new: 'New',
  pending: 'Pending',
  accepted: 'Accepted',
  confirmed: 'Confirmed',
  preparing: 'Preparing',
  ready: 'Ready',
  rider_assigned: 'Rider assigned',
  assigned: 'Rider assigned',
  out_for_delivery: 'On the way',
  on_way: 'On the way',
  picked_up: 'Picked up',
  served: 'Served',
  delivered: 'Delivered',
  delivered_cod_due: 'Delivered (COD due)',
  completed: 'Completed',
  cancelled: 'Cancelled',
  bumped: 'Incomplete',
  incomplete: 'Incomplete',
};

const ORDER_STATUS_UR: Record<string, string> = {
  new: 'نیا',
  pending: 'زیر التوا',
  accepted: 'قبول شدہ',
  confirmed: 'تصدیق شدہ',
  preparing: 'تیار ہو رہا ہے',
  ready: 'تیار ہے',
  rider_assigned: 'رائیڈر تفویض ہو گیا',
  assigned: 'رائیڈر تفویض ہو گیا',
  out_for_delivery: 'راستے میں',
  on_way: 'راستے میں',
  picked_up: 'اٹھا لیا',
  served: 'پیش کر دیا',
  delivered: 'پہنچ گیا',
  delivered_cod_due: 'پہنچ گیا (کیش باقی)',
  completed: 'مکمل',
  cancelled: 'منسوخ',
  bumped: 'نامکمل',
  incomplete: 'نامکمل',
};

/** Order status hamesha English ya Urdu script mein, Roman Urdu kabhi nahi. */
export function orderStatusLabel(
  status: string | null | undefined,
  language: AppLanguage = 'en',
): string {
  const code = String(status || 'new').trim().toLowerCase().replace(/[\s-]+/g, '_');
  const table = language === 'ur' ? ORDER_STATUS_UR : ORDER_STATUS_EN;
  return table[code] || table.new;
}

/**
 * Admin/portal AI ke liye sakht hidayat: jawab sirf chuni hui language mein.
 * Operator Roman Urdu mein sawal kare to bhi jawab Roman Urdu mein nahi hoga.
 */
export function aiReplyLanguageInstruction(language: AppLanguage): string {
  return language === 'ur'
    ? 'Reply only in Urdu script (Nastaliq). Never reply in Roman Urdu, even if the operator writes or speaks Roman Urdu. Dish names, numbers and prices may stay as recorded.'
    : 'Reply only in English. Never reply in Roman Urdu, even if the operator writes or speaks Roman Urdu. Dish names, numbers and prices may stay as recorded.';
}

const URDU_SCRIPT_RE = /[\u0600-\u06FF]/;

export function containsUrduScript(text: string): boolean {
  return URDU_SCRIPT_RE.test(text);
}

const ROMAN_URDU_MARKERS =
  /\b(nahi|nahin|karo|karein|kijiye|batao|bataein|chahiye|lazmi|ho gaya|ho gayi|roka gaya|dobara koshish|mehfooz|baqi hai|raha hai|rahi hai|ke liye hai|mein hai|par hai|se hai|kar do|de do|le lo|lagao|bhejo|samajh gaya|galat hai|sahi hai|theek karo|band karo|kholo|dekho)\b/i;

/**
 * Screen par dikhane se pehle jaanch: ye likhai Roman Urdu lagti hai ya nahi.
 * Operator ka Roman Urdu input samajhna alag baat hai, woh band nahi hota.
 * Sirf jawab aur error screen par English ya Urdu script mein jayega.
 */
export function looksLikeRomanUrdu(text: string): boolean {
  if (!text || containsUrduScript(text)) return false;
  return ROMAN_URDU_MARKERS.test(text);
}
