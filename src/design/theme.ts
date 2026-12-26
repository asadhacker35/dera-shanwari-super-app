import React, {useCallback, useEffect, useState} from 'react';
import {Monitor, Moon, Sun} from 'lucide-react';

export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'dera_theme_mode_v2';
export const LEGACY_THEME_STORAGE_KEY = 'dera_theme_mode_v1';
const THEME_EVENT_NAME = 'dera-theme-change';

export function isValidThemePreference(val: unknown): val is ThemePreference {
  return val === 'light' || val === 'dark' || val === 'system';
}

export function resolveEffectiveTheme(
  preference: ThemePreference,
  systemPrefersDark: boolean,
): ResolvedTheme {
  if (preference === 'system') return systemPrefersDark ? 'dark' : 'light';
  return preference;
}

function getSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  } catch {
    return false;
  }
}

export function readStoredThemePreference(fallback: ThemePreference = 'dark'): ThemePreference {
  if (typeof window === 'undefined') return fallback;
  try {
    const v2 = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (isValidThemePreference(v2)) return v2;
    const v1 = window.localStorage.getItem(LEGACY_THEME_STORAGE_KEY);
    if (isValidThemePreference(v1)) {
      // Migrate legacy theme preference seamlessly to v2
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, v1);
      } catch {
        // ignore migration write failure
      }
      return v1;
    }
  } catch {
    // ignore storage errors
  }
  return fallback;
}

export function applyThemePreference(preference: ThemePreference): ResolvedTheme {
  const resolved = resolveEffectiveTheme(preference, getSystemPrefersDark());
  if (typeof document === 'undefined') return resolved;
  const root = document.documentElement;
  const bgColor = resolved === 'dark' ? '#0B0F14' : '#F5F7FA';
  if (resolved === 'dark') {
    root.classList.add('dark');
    root.dataset.theme = 'dark';
    root.style.colorScheme = 'dark';
  } else {
    root.classList.remove('dark');
    root.dataset.theme = 'light';
    root.style.colorScheme = 'light';
  }
  root.style.backgroundColor = bgColor;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', bgColor);
  }
  const tileMeta = document.querySelector('meta[name="msapplication-TileColor"]');
  if (tileMeta) {
    tileMeta.setAttribute('content', bgColor);
  }
  return resolved;
}

export function setStoredThemePreference(preference: ThemePreference): ResolvedTheme {
  const resolved = applyThemePreference(preference);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, preference);
      window.localStorage.setItem(LEGACY_THEME_STORAGE_KEY, resolved);
    } catch {
      // ignore storage errors
    }
    window.dispatchEvent(new CustomEvent<ThemePreference>(THEME_EVENT_NAME, {detail: preference}));
  }
  return resolved;
}

export function useThemeMode(defaultPreference: ThemePreference = 'dark'): {
  preference: ThemePreference;
  theme: ResolvedTheme;
  isDark: boolean;
  setTheme: (next: ThemePreference) => void;
  toggleTheme: () => void;
} {
  const [preference, setPreferenceState] = useState<ThemePreference>(() =>
    readStoredThemePreference(defaultPreference),
  );
  const [resolved, setResolved] = useState<ResolvedTheme>(() =>
    resolveEffectiveTheme(readStoredThemePreference(defaultPreference), getSystemPrefersDark()),
  );

  useEffect(() => {
    setResolved(applyThemePreference(preference));
  }, [preference]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onThemeEvent = (ev: Event) => {
      const next = (ev as CustomEvent<ThemePreference>).detail;
      if (isValidThemePreference(next)) {
        setPreferenceState(next);
        setResolved(resolveEffectiveTheme(next, getSystemPrefersDark()));
      }
    };
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === THEME_STORAGE_KEY && isValidThemePreference(ev.newValue)) {
        setPreferenceState(ev.newValue);
        setResolved(applyThemePreference(ev.newValue));
      }
    };
    const mql = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
    const onMediaChange = () => {
      if (preference === 'system') {
        setResolved(applyThemePreference('system'));
      }
    };
    window.addEventListener(THEME_EVENT_NAME, onThemeEvent);
    window.addEventListener('storage', onStorage);
    mql?.addEventListener?.('change', onMediaChange);
    return () => {
      window.removeEventListener(THEME_EVENT_NAME, onThemeEvent);
      window.removeEventListener('storage', onStorage);
      mql?.removeEventListener?.('change', onMediaChange);
    };
  }, [preference]);

  const setTheme = useCallback((next: ThemePreference) => {
    setPreferenceState(next);
    setResolved(setStoredThemePreference(next));
  }, []);

  const toggleTheme = useCallback(() => {
    setPreferenceState((prev) => {
      const currentResolved = resolveEffectiveTheme(prev, getSystemPrefersDark());
      const next: ThemePreference = currentResolved === 'dark' ? 'light' : 'dark';
      setResolved(setStoredThemePreference(next));
      return next;
    });
  }, []);

  return {
    preference,
    theme: resolved,
    isDark: resolved === 'dark',
    setTheme,
    toggleTheme,
  };
}

/** Three-option segmented theme switcher: Dark / Light / System */
export const ThemeSegmentedControl: React.FC<{className?: string}> = ({className = ''}) => {
  const {preference, setTheme} = useThemeMode('dark');
  const options: Array<{id: ThemePreference; label: string; icon: React.ReactNode}> = [
    {id: 'dark', label: 'Dark', icon: React.createElement(Moon, {className: 'w-3.5 h-3.5 shrink-0'})},
    {id: 'light', label: 'Light', icon: React.createElement(Sun, {className: 'w-3.5 h-3.5 shrink-0'})},
    {id: 'system', label: 'System', icon: React.createElement(Monitor, {className: 'w-3.5 h-3.5 shrink-0'})},
  ];
  return React.createElement(
    'div',
    {
      role: 'group',
      'aria-label': 'Theme mode',
      className:
        `inline-flex items-center gap-0.5 p-1 rounded-lg bg-[var(--ds-surface-elevated)] border border-[var(--ds-border)] ${className}`.trim(),
    },
    options.map((opt) => {
      const active = preference === opt.id;
      return React.createElement(
        'button',
        {
          key: opt.id,
          type: 'button',
          onClick: () => setTheme(opt.id),
          'aria-pressed': active,
          'aria-label': `${opt.label} theme`,
          title: `${opt.label} theme`,
          className: [
            'flex-1 inline-flex items-center justify-center gap-1.5 min-h-[34px] min-w-[34px] px-2 sm:px-2.5 rounded-md text-xs font-medium transition cursor-pointer whitespace-nowrap shrink-0',
            active
              ? 'bg-[var(--ds-surface)] text-[var(--ds-text)] border border-[var(--ds-border)] shadow-xs'
              : 'text-[var(--ds-text-muted)] hover:text-[var(--ds-text)] border border-transparent',
          ].join(' '),
        },
        opt.icon,
        React.createElement('span', {className: 'hidden sm:inline'}, opt.label),
      );
    }),
  );
};
