import React from 'react';
import {Moon, Sun} from 'lucide-react';
import {
  THEME_STORAGE_KEY as DS_THEME_STORAGE_KEY,
  applyThemePreference,
  setStoredThemePreference,
  readStoredThemePreference,
  useThemeMode,
  type ThemePreference,
  type ResolvedTheme,
} from '../design/theme';

export type AppThemeMode = ResolvedTheme;
export const THEME_STORAGE_KEY = DS_THEME_STORAGE_KEY;

export function readStoredTheme(fallback: AppThemeMode = 'dark'): AppThemeMode {
  const pref = readStoredThemePreference(fallback);
  if (pref === 'dark' || pref === 'light') return pref;
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return fallback;
}

export function applyThemeToDocument(mode: AppThemeMode): void {
  applyThemePreference(mode);
}

export function setAppTheme(mode: AppThemeMode): void {
  setStoredThemePreference(mode);
}

export function useAppTheme(defaultMode: ThemePreference = 'dark') {
  const {theme, isDark, setTheme, toggleTheme, preference} = useThemeMode(defaultMode);
  return {theme, isDark, preference, setTheme, toggleTheme};
}

interface ThemeToggleButtonProps {
  defaultMode?: ThemePreference;
  className?: string;
  showLabel?: boolean;
}

/** Accessible 40-44px Dark / Light toggle button using the unified design system */
export const ThemeToggleButton: React.FC<ThemeToggleButtonProps> = ({
  defaultMode = 'dark',
  className = '',
  showLabel = false,
}) => {
  const {isDark, toggleTheme} = useThemeMode(defaultMode);
  const label = isDark ? 'Switch to light theme' : 'Switch to dark theme';

  return React.createElement(
    'button',
    {
      type: 'button',
      onClick: toggleTheme,
      'aria-label': label,
      title: label,
      'aria-pressed': isDark,
      className:
        className ||
        'inline-flex items-center justify-center gap-1.5 min-h-[40px] min-w-[40px] sm:min-h-[44px] sm:min-w-[44px] px-2.5 rounded-lg border transition cursor-pointer shrink-0 bg-[var(--ds-surface)] text-[var(--ds-text)] border-[var(--ds-border)] hover:bg-[var(--ds-surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ds-accent)]',
    },
    isDark
      ? React.createElement(Sun, {className: 'w-4 h-4 shrink-0 text-[var(--ds-accent)]', 'aria-hidden': true})
      : React.createElement(Moon, {className: 'w-4 h-4 shrink-0', 'aria-hidden': true}),
    showLabel
      ? React.createElement(
          'span',
          {className: 'text-xs font-medium whitespace-nowrap'},
          isDark ? 'Light' : 'Dark',
        )
      : null,
  );
};
