import React, {useCallback, useEffect, useState} from 'react';
import {Moon, Sun} from 'lucide-react';

export type AppThemeMode = 'dark' | 'light';

export const THEME_STORAGE_KEY = 'dera_theme_mode_v1';
const THEME_EVENT_NAME = 'dera-theme-change';

function isValidTheme(val: unknown): val is AppThemeMode {
  return val === 'dark' || val === 'light';
}

export function readStoredTheme(fallback: AppThemeMode = 'dark'): AppThemeMode {
  if (typeof window === 'undefined') return fallback;
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (isValidTheme(saved)) return saved;
  } catch {
    // ignore storage errors
  }
  return fallback;
}

export function applyThemeToDocument(mode: AppThemeMode): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (mode === 'dark') {
    root.classList.add('dark');
    root.dataset.theme = 'dark';
    root.style.colorScheme = 'dark';
  } else {
    root.classList.remove('dark');
    root.dataset.theme = 'light';
    root.style.colorScheme = 'light';
  }

  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) {
    themeMeta.setAttribute('content', mode === 'dark' ? '#070b14' : '#ffffff');
  }
}

export function setAppTheme(mode: AppThemeMode): void {
  applyThemeToDocument(mode);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, mode);
    } catch {
      // ignore storage errors
    }
    window.dispatchEvent(new CustomEvent<AppThemeMode>(THEME_EVENT_NAME, {detail: mode}));
  }
}

export function useAppTheme(defaultMode: AppThemeMode = 'dark'): {
  theme: AppThemeMode;
  isDark: boolean;
  setTheme: (next: AppThemeMode) => void;
  toggleTheme: () => void;
} {
  const [theme, setThemeState] = useState<AppThemeMode>(() => {
    const resolved = readStoredTheme(defaultMode);
    applyThemeToDocument(resolved);
    return resolved;
  });

  useEffect(() => {
    applyThemeToDocument(theme);
  }, [theme]);

  useEffect(() => {
    const onThemeEvent = (ev: Event) => {
      const custom = ev as CustomEvent<AppThemeMode>;
      if (isValidTheme(custom.detail)) {
        setThemeState(custom.detail);
      }
    };
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === THEME_STORAGE_KEY && isValidTheme(ev.newValue)) {
        setThemeState(ev.newValue);
        applyThemeToDocument(ev.newValue);
      }
    };
    window.addEventListener(THEME_EVENT_NAME, onThemeEvent);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(THEME_EVENT_NAME, onThemeEvent);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const setTheme = useCallback((next: AppThemeMode) => {
    setThemeState(next);
    setAppTheme(next);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => {
      const next: AppThemeMode = prev === 'dark' ? 'light' : 'dark';
      setAppTheme(next);
      return next;
    });
  }, []);

  return {
    theme,
    isDark: theme === 'dark',
    setTheme,
    toggleTheme,
  };
}

interface ThemeToggleButtonProps {
  defaultMode?: AppThemeMode;
  className?: string;
  showLabel?: boolean;
}

/**
 * Accessible Sun / Moon Theme Switch:
 * - Dark/Black theme shows a Sun icon -> clicking switches to Light/White theme and displays Moon.
 * - Light/White theme shows a Moon icon -> clicking switches to Dark/Black theme and displays Sun.
 */
export const ThemeToggleButton: React.FC<ThemeToggleButtonProps> = ({
  defaultMode = 'dark',
  className = '',
  showLabel = false,
}) => {
  const {isDark, toggleTheme} = useAppTheme(defaultMode);
  const label = isDark ? 'Switch to light theme' : 'Switch to dark theme';

  return React.createElement(
    'button',
    {
      type: 'button',
      onClick: toggleTheme,
      'aria-label': label,
      title: label,
      'aria-pressed': !isDark,
      className:
        className ||
        'inline-flex items-center justify-center gap-1.5 h-9 min-w-[36px] px-2.5 rounded-2xl border transition cursor-pointer shrink-0 bg-white text-slate-800 border-slate-300 hover:border-amber-500 hover:text-amber-600 dark:bg-slate-900/90 dark:text-amber-300 dark:border-slate-700/80 dark:hover:border-amber-400/70 dark:hover:text-amber-200',
    },
    isDark
      ? React.createElement(Sun, {className: 'w-4 h-4 shrink-0 text-amber-300', 'aria-hidden': true})
      : React.createElement(Moon, {className: 'w-4 h-4 shrink-0 text-slate-700', 'aria-hidden': true}),
    showLabel
      ? React.createElement(
          'span',
          {className: 'text-xs font-semibold whitespace-nowrap'},
          isDark ? 'Light' : 'Dark',
        )
      : null,
  );
};
