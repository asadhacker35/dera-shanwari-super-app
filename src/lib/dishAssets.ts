import bbqGrillImg from '../assets/dishes/bbq_grill.jpg';
import chaiSweetsImg from '../assets/dishes/chai_sweets.jpg';
import fastFoodImg from '../assets/dishes/fast_food.jpg';
import karahiHandiImg from '../assets/dishes/karahi_handi.jpg';
import ricePulaoImg from '../assets/dishes/rice_pulao.jpg';
import tandoorRotiImg from '../assets/dishes/tandoor_roti.jpg';
import sourceCatalog from '../data/sourceCatalog.json';
import {safeImageSrc} from './format';
import type {MenuCategory, MenuItem} from '../types';

export const CATEGORY_DISH_FALLBACKS = {
  karahiHandi: karahiHandiImg,
  bbqGrill: bbqGrillImg,
  ricePulao: ricePulaoImg,
  fastFood: fastFoodImg,
  tandoorRoti: tandoorRotiImg,
  chaiSweets: chaiSweetsImg,
} as const;

export function resolveDishFallbackImage(item: {
  name?: string;
  categoryName?: string;
  categoryId?: string;
  department?: string;
}): string {
  const text = `${item.name || ''} ${item.categoryName || ''} ${item.categoryId || ''} ${item.department || ''}`.toLowerCase();
  if (/roti|naan|paratha|kulcha|tandoor|sheermal|taftan|bread/i.test(text)) {
    return tandoorRotiImg;
  }
  if (/biryani|pulao|rice|kabuli|chawal/i.test(text)) {
    return ricePulaoImg;
  }
  if (/tikka|boti|kabab|bbq|bar b q|grill|chargha|malai|seekh|leg piece|chest piece/i.test(text)) {
    return bbqGrillImg;
  }
  if (/burger|pizza|shawarma|roll|wings|fries|nugget|pasta|zinger|deal|fast food|sandwich/i.test(text)) {
    return fastFoodImg;
  }
  if (/chai|tea|coffee|kheer|halwa|sweet|drink|cold drink|water|juice|shake|lassi|dessert|bar food/i.test(text)) {
    return chaiSweetsImg;
  }
  return karahiHandiImg;
}

export function resolveDishDisplayImage(item: {
  imageUrl?: string;
  name?: string;
  categoryName?: string;
  categoryId?: string;
  department?: string;
}): string {
  const safe = safeImageSrc(item.imageUrl);
  if (safe) return safe;
  return resolveDishFallbackImage(item);
}

/**
 * Compresses any device-uploaded image (JPG/PNG/WebP/HEIC-decoded) into a crisp
 * <= 420KB JPEG data URL so it saves reliably in Firestore without needing Firebase Storage.
 */
export async function compressImageFileToDataUrl(file: File, maxDim = 640): Promise<string> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read image file.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read selected photo from device.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Selected file is not a supported image format.'));
    image.src = rawDataUrl;
  });

  const renderAt = (limit: number, quality: number): string => {
    const scale = Math.min(1, limit / Math.max(img.naturalWidth || img.width || 1, img.naturalHeight || img.height || 1));
    const w = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
    const h = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas image compression is unavailable.');
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL('image/jpeg', quality);
  };

  let out = renderAt(maxDim, 0.78);
  if (out.length > 360000) {
    out = renderAt(520, 0.68);
  }
  if (out.length > 420000) {
    out = renderAt(420, 0.58);
  }
  return out;
}

async function assetSrcToPortableImageUrl(src: string): Promise<string> {
  if (/^https?:\/\//i.test(src)) return src;
  if (/^data:image\/(jpeg|jpg|png|webp);base64,/i.test(src) && src.length <= 440000) {
    return src;
  }
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image load failed'));
      el.src = src;
    });
    const maxDim = 600;
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return src;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const jpeg = canvas.toDataURL('image/jpeg', 0.78);
    return jpeg.length <= 440000 ? jpeg : src;
  } catch {
    return src;
  }
}

const STOP_WORDS = new Set([
  'special',
  'dera',
  'shanwari',
  'half',
  'full',
  'small',
  'medium',
  'large',
  'regular',
  'family',
  'plate',
  'with',
  'and',
  'the',
  'fresh',
  'hot',
  'spicy',
  'deal',
  '1',
  '2',
  '3',
  '4',
  'kg',
  'liter',
  'ltr',
  'ml',
]);

const HIGH_VALUE_FOOD_TERMS = new Set([
  'pizza',
  'zinger',
  'burger',
  'shawarma',
  'karahi',
  'handi',
  'mutton',
  'beef',
  'chicken',
  'tikka',
  'boti',
  'malai',
  'kabab',
  'seekh',
  'chargha',
  'biryani',
  'pulao',
  'rice',
  'naan',
  'roti',
  'paratha',
  'kulcha',
  'roll',
  'sandwich',
  'wings',
  'fries',
  'nuggets',
  'pasta',
  'chai',
  'tea',
  'coffee',
  'kheer',
  'halwa',
  'lassi',
  'shake',
  'drink',
  'pepsi',
  'coke',
  'sprite',
  'water',
  'daal',
  'sabzi',
  'raita',
  'salad',
  'fish',
  'nihari',
  'haleem',
  'paya',
]);

function tokenizeFood(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
}

interface CatalogPhotoCandidate {
  name: string;
  categoryName: string;
  imageUrl: string;
}

/**
 * Matches the closest real food photography for a dish name & category from
 * live menu items, the restaurant's source catalog (~100 real photos), or
 * bundled high-res studio dish photos (works 100% offline & on GitHub Pages).
 */
export async function autoGenerateDishImage(
  item: {
    name: string;
    categoryName?: string;
    categoryId?: string;
    department?: string;
  },
  existingMenuItems: MenuItem[] = [],
): Promise<{imageUrl: string; matchedLabel: string}> {
  const queryName = item.name.trim();
  const queryTokens = tokenizeFood(`${queryName} ${item.categoryName || ''}`);
  const nameTokens = tokenizeFood(queryName);

  const candidates: CatalogPhotoCandidate[] = [];
  const seenUrls = new Set<string>();

  const pushCandidate = (name: string, categoryName: string, url?: string) => {
    const safe = safeImageSrc(url);
    if (!safe || seenUrls.has(safe)) return;
    seenUrls.add(safe);
    candidates.push({name, categoryName, imageUrl: safe});
  };

  for (const m of existingMenuItems) {
    if (m.imageUrl) pushCandidate(m.name, m.categoryName || '', m.imageUrl);
  }
  const bundledItems = Array.isArray((sourceCatalog as {items?: unknown[]}).items)
    ? ((sourceCatalog as {items: {name?: string; categoryName?: string; imageUrl?: string}[]}).items)
    : [];
  for (const s of bundledItems) {
    if (s.imageUrl && s.name) pushCandidate(s.name, s.categoryName || '', s.imageUrl);
  }

  let bestCandidate: CatalogPhotoCandidate | null = null;
  let bestScore = 0;

  for (const cand of candidates) {
    const candNameLower = cand.name.toLowerCase();
    const candTokens = new Set(tokenizeFood(`${cand.name} ${cand.categoryName}`));
    let score = 0;

    if (queryName && candNameLower === queryName.toLowerCase()) {
      score += 50;
    } else if (queryName && (candNameLower.includes(queryName.toLowerCase()) || queryName.toLowerCase().includes(candNameLower))) {
      score += 20;
    }

    for (const tok of nameTokens) {
      if (candTokens.has(tok)) {
        score += HIGH_VALUE_FOOD_TERMS.has(tok) ? 12 : 5;
      }
    }
    for (const tok of queryTokens) {
      if (!nameTokens.includes(tok) && candTokens.has(tok)) {
        score += 3;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestCandidate = cand;
    }
  }

  if (bestCandidate && bestScore >= 12) {
    return {
      imageUrl: bestCandidate.imageUrl,
      matchedLabel: bestCandidate.name,
    };
  }

  const fallbackAsset = resolveDishFallbackImage(item);
  const portableUrl = await assetSrcToPortableImageUrl(fallbackAsset);
  return {
    imageUrl: portableUrl,
    matchedLabel: item.categoryName || 'Studio Dish Photo',
  };
}

/**
 * Picks the best matching category from the restaurant's live categories based on dish name.
 */
export function suggestMatchingCategory(
  dishName: string,
  categories: MenuCategory[],
): MenuCategory | undefined {
  if (!dishName.trim() || categories.length === 0) return undefined;
  const lower = dishName.toLowerCase();
  const tokens = tokenizeFood(dishName);

  // Direct category keyword match
  let best: MenuCategory | undefined;
  let bestScore = 0;
  for (const cat of categories) {
    const cLower = cat.name.toLowerCase();
    const cTokens = tokenizeFood(cat.name);
    let score = 0;
    for (const t of tokens) {
      if (cTokens.includes(t)) score += 10;
      else if (cLower.includes(t)) score += 6;
    }
    // Culinary heuristics
    if (/mutton/i.test(lower) && /karahi/i.test(lower) && /mutton.*karahi/i.test(cLower)) score += 25;
    if (/chicken/i.test(lower) && /karahi/i.test(lower) && /chicken.*karahi/i.test(cLower)) score += 25;
    if (/beef/i.test(lower) && /karahi/i.test(lower) && /beef.*karahi/i.test(cLower)) score += 25;
    if (/handi/i.test(lower) && /handi/i.test(cLower)) score += 20;
    if (/tikka|boti|kabab|chargha|malai|seekh/i.test(lower) && /bar b q|bbq/i.test(cLower)) score += 20;
    if (/pizza/i.test(lower) && /pizza/i.test(cLower)) score += 25;
    if (/burger|zinger/i.test(lower) && /burger|fast/i.test(cLower)) score += 20;
    if (/shawarma|roll|paratha/i.test(lower) && /shawarma|roll|fast/i.test(cLower)) score += 18;
    if (/biryani|pulao|rice/i.test(lower) && /rice|biryani|pulao/i.test(cLower)) score += 20;
    if (/roti|naan|kulcha|tandoor/i.test(lower) && /tandoor|naan|roti/i.test(cLower)) score += 22;
    if (/drink|pepsi|coke|sprite|water|juice|shake|lassi/i.test(lower) && /drink|beverage/i.test(cLower)) score += 22;
    if (/chai|tea|coffee/i.test(lower) && /tea|chai|hot/i.test(cLower)) score += 22;
    if (/kheer|halwa|sweet|gulab/i.test(lower) && /sweet|dessert/i.test(cLower)) score += 22;
    if (/daal|sabzi|chana/i.test(lower) && /daal|sabzi/i.test(cLower)) score += 22;

    if (score > bestScore) {
      bestScore = score;
      best = cat;
    }
  }
  return bestScore >= 10 ? best : undefined;
}

export function suggestDishDescription(item: {
  name: string;
  categoryName?: string;
  pricePkr?: number;
}): string {
  const n = item.name.trim();
  const cat = (item.categoryName || '').trim();
  const lower = `${n} ${cat}`.toLowerCase();

  if (/karahi/i.test(lower)) {
    return `Freshly wok-cooked ${n} prepared in authentic Dera Shanwari style with vine tomatoes, crushed garlic, ginger & green chilies.`;
  }
  if (/handi/i.test(lower)) {
    return `Tender boneless ${n} simmered in a clay pot with rich aromatic spices, butter & creamy gravy.`;
  }
  if (/tikka|boti|kabab|bbq|bar b q|chargha|piece/i.test(lower)) {
    return `Charcoal-grilled ${n} marinated in signature Pakistani spices, served sizzling with fresh mint chutney.`;
  }
  if (/biryani|pulao|rice/i.test(lower)) {
    return `Aromatic long-grain basmati ${n} slow-cooked with saffron spices & caramelized onions.`;
  }
  if (/burger|zinger/i.test(lower)) {
    return `Crispy golden ${n} layered with fresh iceberg lettuce & signature garlic mayo in a toasted brioche bun.`;
  }
  if (/pizza/i.test(lower)) {
    return `Freshly baked hand-tossed ${n} topped with melted mozzarella cheese, bell peppers & house pizza sauce.`;
  }
  if (/shawarma|roll|paratha/i.test(lower)) {
    return `Warm freshly made ${n} stuffed with seasoned grilled chicken, crisp veggies & creamy house garlic sauce.`;
  }
  if (/naan|roti|kulcha/i.test(lower)) {
    return `Freshly baked clay-tandoor ${n} served hot and crisp straight from the oven.`;
  }
  if (/chai|tea|coffee/i.test(lower)) {
    return `Rich slow-brewed ${n} infused with aromatic green cardamom & creamy fresh milk.`;
  }
  if (/kheer|halwa|sweet/i.test(lower)) {
    return `Traditional homestyle ${n} prepared with pure milk, slow-roasted flavor & crushed pistachios.`;
  }
  if (/drink|water|juice|shake|soda/i.test(lower)) {
    return `Chilled refreshing ${n} served cold to pair with your meal.`;
  }
  if (/daal|sabzi/i.test(lower)) {
    return `Hearty homestyle ${n} slow-simmered with garlic, cumin & aromatic desi tadka.`;
  }
  return `Freshly prepared ${n}${cat ? ` (${cat})` : ''} crafted with authentic Dera Shanwari spices & quality ingredients.`;
}

export async function requestAiDishDescription(
  item: Pick<MenuItem, 'name' | 'categoryName' | 'pricePkr'>,
  idToken?: string,
): Promise<string> {
  if (idToken) {
    try {
      const {safeApiJsonFetch} = await import('./apiClient');
      const res = await safeApiJsonFetch<{description?: string}>('/api/ai/enrich-menu-item', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          name: item.name,
          categoryName: item.categoryName || '',
          pricePkr: item.pricePkr || 0,
        }),
      });
      if (res.ok && res.data?.description && res.data.description.trim()) {
        return res.data.description.trim();
      }
    } catch {
      // Static GitHub Pages or offline fallback below
    }
  }
  return suggestDishDescription(item);
}
