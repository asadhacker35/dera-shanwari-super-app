// Team L: Counter tez search + pasandeeda upar.
// Purani search sirf poori query ka includes dekhti thi, "ch kar" jaisi
// tez typing par kuch nahi milta tha. Ab har lafz alag match hota hai,
// naam ke shuru wala match sab se upar, phir zyada bikne wala item.
export interface CounterSearchItem {
  name: string;
  categoryName?: string;
  description?: string;
  urduName?: string;
  tags?: string[];
  orderCount?: number;
  sortOrder?: number;
}

export function normalizeCounterSearch(value: string): string {
  return String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\u0600-\u06ff]+/g, ' ')
    .trim();
}

function tokenScore(item: CounterSearchItem, token: string): number {
  const name = normalizeCounterSearch(item.name);
  const words = name.split(' ').filter(Boolean);
  if (name.startsWith(token)) return 100;
  if (words.some((w) => w.startsWith(token))) return 80;
  if (name.includes(token)) return 60;
  if (normalizeCounterSearch(item.urduName || '').includes(token)) return 50;
  if (normalizeCounterSearch(item.categoryName || '').includes(token)) return 30;
  if ((item.tags || []).some((t) => normalizeCounterSearch(t).includes(token))) return 25;
  if (normalizeCounterSearch(item.description || '').includes(token)) return 10;
  return -1;
}

export function counterSearchScore(item: CounterSearchItem, query: string): number {
  const tokens = normalizeCounterSearch(query).split(' ').filter(Boolean);
  if (!tokens.length) return 0;
  let total = 0;
  for (const token of tokens) {
    const score = tokenScore(item, token);
    if (score < 0) return -1;
    total += score;
  }
  return total;
}

function favouriteBoost(item: CounterSearchItem): number {
  const tags = (item.tags || []).map((t) => normalizeCounterSearch(t));
  const tagged = tags.some((t) => t.includes('bestseller') || t.includes('popular') || t.includes('favourite') || t.includes('favorite')) ? 1 : 0;
  return tagged * 100000 + Math.max(0, Number(item.orderCount || 0));
}

// Query ho to match score pehle, pasandeeda tie-break. Query na ho to
// sirf asal orderCount/tag wala pasandeeda upar aata hai, baqi asal
// tartib waisi rehti hai (farzi pasandeeda nahi banta).
export function rankCounterMenu<T extends CounterSearchItem>(items: T[], query: string): T[] {
  const q = normalizeCounterSearch(query);
  const decorated = items.map((item, index) => ({item, index}));
  if (q) {
    return decorated
      .map((d) => ({...d, score: counterSearchScore(d.item, q)}))
      .filter((d) => d.score >= 0)
      .sort((a, b) => b.score - a.score || favouriteBoost(b.item) - favouriteBoost(a.item) || a.index - b.index)
      .map((d) => d.item);
  }
  const anyFavourite = items.some((item) => favouriteBoost(item) > 0);
  if (!anyFavourite) return [...items];
  return decorated
    .sort((a, b) => favouriteBoost(b.item) - favouriteBoost(a.item) || a.index - b.index)
    .map((d) => d.item);
}
