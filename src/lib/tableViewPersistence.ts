export type FloorPlanViewMode = 'hall' | 'grid';

const VIEW_MODE_STORAGE_PREFIX = 'dera_table_view_mode_';

export function readPersistedFloorPlanViewMode(
  persistKey: string | undefined,
  fallback: FloorPlanViewMode,
  storage?: Pick<Storage, 'getItem'> | null,
): FloorPlanViewMode {
  if (!persistKey) return fallback;
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    if (!store) return fallback;
    const saved = store.getItem(`${VIEW_MODE_STORAGE_PREFIX}${persistKey}`);
    return saved === 'hall' || saved === 'grid' ? saved : fallback;
  } catch {
    return fallback;
  }
}

export function savePersistedFloorPlanViewMode(
  persistKey: string | undefined,
  mode: FloorPlanViewMode,
  storage?: Pick<Storage, 'setItem'> | null,
): void {
  if (!persistKey) return;
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    if (!store) return;
    store.setItem(`${VIEW_MODE_STORAGE_PREFIX}${persistKey}`, mode);
  } catch {
    // Ignore storage quota or restricted WebView errors
  }
}
