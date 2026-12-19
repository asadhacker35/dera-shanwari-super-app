/**
 * Live Menu, Categories, Daily Offers, and Public Store Settings module.
 */
import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  where,
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js';
import { db, escapeHtml, formatPkr, safeUrl } from './firebase.js';

const CACHE_KEY = 'ds_customer_catalog_v1';

export function readCachedCatalog() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? JSON.parse(raw) : { settings: {}, categories: [], items: [], offers: [] };
  } catch {
    return { settings: {}, categories: [], items: [], offers: [] };
  }
}

export function writeCachedCatalog(data) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(data));
  } catch {
    // ignore quota errors
  }
}

export async function loadPublicStoreSettings() {
  try {
    const snap = await getDoc(doc(db, 'publicSettings', 'default'));
    return snap.exists() ? snap.data() : {};
  } catch {
    return {};
  }
}

export function subscribePublicMenu({ onCategories, onItems, onOffers }) {
  const unsubs = [];

  unsubs.push(
    onSnapshot(
      collection(db, 'menuCategories'),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter((c) => c.active !== false)
          .sort((a, b) => (a.sortOrder ?? 99) - (b.sortOrder ?? 99));
        onCategories(list);
      },
      () => {},
    ),
  );

  unsubs.push(
    onSnapshot(
      collection(db, 'menuItems'),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter((i) => i.available !== false);
        onItems(list);
      },
      () => {},
    ),
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'dailyOffers'), where('published', '==', true)),
      (snap) => {
        const now = Date.now();
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter((o) => {
            if (o.available === false) return false;
            const exp = o.expiresAt ? Date.parse(o.expiresAt) : 0;
            return !exp || exp > now;
          });
        onOffers(list);
      },
      () => {},
    ),
  );

  return () => unsubs.forEach((fn) => fn());
}

export async function fetchTableForQr(tableId) {
  const snap = await getDoc(doc(db, 'tables', tableId));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

export function renderCategoryChips(container, categories, activeId, onSelect) {
  const chips = [{ id: 'all', name: 'All' }, ...categories];
  container.innerHTML = chips
    .map(
      (c) =>
        `<button type="button" class="chip ${c.id === activeId ? 'active' : ''}" data-cat="${escapeHtml(c.id)}">${escapeHtml(c.name || c.id)}</button>`,
    )
    .join('');
  container.querySelectorAll('[data-cat]').forEach((btn) => {
    btn.addEventListener('click', () => onSelect(btn.dataset.cat));
  });
}

export function renderMenuCards(container, items, search, categoryId, onAdd) {
  const q = String(search || '').trim().toLowerCase();
  const filtered = items.filter((item) => {
    if (categoryId !== 'all' && item.categoryId !== categoryId) return false;
    if (!q) return true;
    return (
      String(item.name || '').toLowerCase().includes(q) ||
      String(item.categoryName || '').toLowerCase().includes(q) ||
      String(item.description || '').toLowerCase().includes(q)
    );
  });

  if (filtered.length === 0) {
    container.innerHTML = `<div class="empty-state">No matching menu items found.</div>`;
    return;
  }

  container.innerHTML = filtered
    .map((item) => {
      const imgUrl = safeUrl(item.imageUrl) || './assets/customer-icon-192.png';
      const price = Math.round(Number(item.pricePkr ?? item.price ?? 0));
      return `
        <article class="menu-card">
          <img class="menu-card-img" src="${escapeHtml(imgUrl)}" alt="${escapeHtml(item.name)}" loading="lazy" />
          <div class="menu-card-body">
            <h3>${escapeHtml(item.name)}</h3>
            <p class="small muted">${escapeHtml(item.description || item.categoryName || '')}</p>
          </div>
          <div class="menu-card-footer">
            <span class="price">${formatPkr(price)}</span>
            <button type="button" class="btn btn-primary btn-sm" data-add-item="${escapeHtml(item.id)}">Add +</button>
          </div>
        </article>
      `;
    })
    .join('');

  container.querySelectorAll('[data-add-item]').forEach((btn) => {
    const found = filtered.find((i) => i.id === btn.dataset.addItem);
    if (found) btn.addEventListener('click', () => onAdd(found));
  });
}

export function renderOfferCards(section, container, offers, onAddOffer) {
  if (!offers || offers.length === 0) {
    section.classList.add('hidden');
    container.innerHTML = '';
    return;
  }
  section.classList.remove('hidden');
  container.innerHTML = offers
    .map((offer) => {
      const imgUrl = safeUrl(offer.imageUrl) || './assets/customer-icon-192.png';
      const reg = Math.round(Number(offer.regularPricePkr || 0));
      const disc = Math.round(Number(offer.discountedPricePkr || 0));
      return `
        <article class="menu-card">
          <img class="menu-card-img" src="${escapeHtml(imgUrl)}" alt="${escapeHtml(offer.title)}" loading="lazy" />
          <div class="menu-card-body">
            <span class="badge badge-accent">Save ${formatPkr(Math.max(0, reg - disc))}</span>
            <h3>${escapeHtml(offer.title)}</h3>
            <p class="small muted">${escapeHtml(offer.description || '')}</p>
          </div>
          <div class="menu-card-footer">
            <div>
              ${reg > disc ? `<span class="price-strike">${formatPkr(reg)}</span>` : ''}
              <span class="price">${formatPkr(disc)}</span>
            </div>
            <button type="button" class="btn btn-primary btn-sm" data-add-offer="${escapeHtml(offer.id)}">Add Deal</button>
          </div>
        </article>
      `;
    })
    .join('');

  container.querySelectorAll('[data-add-offer]').forEach((btn) => {
    const found = offers.find((o) => o.id === btn.dataset.addOffer);
    if (found) btn.addEventListener('click', () => onAddOffer(found));
  });
}

export async function refreshCatalogOnce() {
  const [catSnap, itemSnap] = await Promise.all([
    getDocs(collection(db, 'menuCategories')),
    getDocs(collection(db, 'menuItems')),
  ]);
  return {
    categories: catSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
    items: itemSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
  };
}
