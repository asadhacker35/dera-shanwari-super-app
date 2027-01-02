import React, {useCallback, useEffect, useState} from 'react';
import {Monitor, Moon, Sun} from 'lucide-react';
import {
  getActiveSessionFromWindow,
  isValidWorkspaceAccent,
  WORKSPACE_ACCENT_KEYS,
  WORKSPACE_ACCENT_PRESETS,
  type WorkspaceAccent,
} from '../lib/multiSessionAuth';

export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'dera_theme_mode_v2';
export const LEGACY_THEME_STORAGE_KEY = 'dera_theme_mode_v1';
export const ACCENT_STORAGE_KEY = 'dera_workspace_accent_v1';
const THEME_EVENT_NAME = 'dera-theme-change';
const ACCENT_EVENT_NAME = 'dera-accent-change';

export function getActiveThemeScope(): string {
  try {
    return getActiveSessionFromWindow().storageScope || 'customer';
  } catch {
    return 'customer';
  }
}

export function getScopedThemeStorageKey(scope?: string): string {
  return `${THEME_STORAGE_KEY}:${scope || getActiveThemeScope()}`;
}

export function getScopedAccentStorageKey(scope?: string): string {
  return `${ACCENT_STORAGE_KEY}:${scope || getActiveThemeScope()}`;
}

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

export function readStoredThemePreference(fallback: ThemePreference = 'light'): ThemePreference {
  if (typeof window === 'undefined') return fallback;
  try {
    const scopedKey = getScopedThemeStorageKey();
    const scoped = window.localStorage.getItem(scopedKey);
    if (isValidThemePreference(scoped)) return scoped;
    const v2 = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (isValidThemePreference(v2)) return v2;
    const v1 = window.localStorage.getItem(LEGACY_THEME_STORAGE_KEY);
    if (isValidThemePreference(v1)) return v1;
  } catch {
    // ignore storage errors
  }
  return fallback;
}

export function readStoredAccentPreference(fallback: WorkspaceAccent = 'ember'): WorkspaceAccent {
  if (typeof window === 'undefined') return fallback;
  try {
    const scopedKey = getScopedAccentStorageKey();
    const scoped = window.localStorage.getItem(scopedKey);
    if (isValidWorkspaceAccent(scoped)) return scoped;
    const saved = window.localStorage.getItem(ACCENT_STORAGE_KEY);
    if (isValidWorkspaceAccent(saved)) return saved;
  } catch {
    // ignore storage errors
  }
  return fallback;
}

export function applyAccentPreference(accent: WorkspaceAccent): WorkspaceAccent {
  const safe: WorkspaceAccent = isValidWorkspaceAccent(accent) ? accent : 'ember';
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.accent = safe;
  }
  return safe;
}

export function setStoredAccentPreference(accent: WorkspaceAccent): WorkspaceAccent {
  const safe = applyAccentPreference(accent);
  if (typeof window !== 'undefined') {
    const scopedKey = getScopedAccentStorageKey();
    try {
      window.localStorage.setItem(scopedKey, safe);
    } catch {
      // ignore storage errors
    }
    window.dispatchEvent(new CustomEvent<WorkspaceAccent>(ACCENT_EVENT_NAME, {detail: safe}));
  }
  return safe;
}

export function applyThemePreference(preference: ThemePreference): ResolvedTheme {
  const resolved = resolveEffectiveTheme(preference, getSystemPrefersDark());
  if (typeof document === 'undefined') return resolved;
  const root = document.documentElement;
  if (resolved === 'dark') {
    root.classList.add('dark');
    root.dataset.theme = 'dark';
    root.style.colorScheme = 'dark';
  } else {
    root.classList.remove('dark');
    root.dataset.theme = 'light';
    root.style.colorScheme = 'light';
  }
  applyAccentPreference(readStoredAccentPreference('ember'));
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', resolved === 'dark' ? '#0B1120' : '#F7F8FA');
  }
  return resolved;
}

export function setStoredThemePreference(preference: ThemePreference): ResolvedTheme {
  const resolved = applyThemePreference(preference);
  if (typeof window !== 'undefined') {
    const scopedKey = getScopedThemeStorageKey();
    try {
      window.localStorage.setItem(scopedKey, preference);
    } catch {
      // ignore storage errors
    }
    window.dispatchEvent(new CustomEvent<ThemePreference>(THEME_EVENT_NAME, {detail: preference}));
  }
  return resolved;
}

export function useThemeMode(defaultPreference: ThemePreference = 'light'): {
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
    const scopedKey = getScopedThemeStorageKey();
    const onThemeEvent = (ev: Event) => {
      const next = (ev as CustomEvent<ThemePreference>).detail;
      if (isValidThemePreference(next)) {
        setPreferenceState(next);
        setResolved(resolveEffectiveTheme(next, getSystemPrefersDark()));
      }
    };
    const onStorage = (ev: StorageEvent) => {
      // Strictly ignore theme updates from other portals/session tabs on the same origin
      if (ev.key === scopedKey && isValidThemePreference(ev.newValue)) {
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

export function useWorkspaceAccent(defaultAccent: WorkspaceAccent = 'ember'): {
  accent: WorkspaceAccent;
  setAccent: (next: WorkspaceAccent) => void;
} {
  const [accent, setAccentState] = useState<WorkspaceAccent>(() =>
    readStoredAccentPreference(defaultAccent),
  );

  useEffect(() => {
    applyAccentPreference(accent);
  }, [accent]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const scopedKey = getScopedAccentStorageKey();
    const onAccentEvent = (ev: Event) => {
      const next = (ev as CustomEvent<WorkspaceAccent>).detail;
      if (isValidWorkspaceAccent(next)) {
        setAccentState(next);
        applyAccentPreference(next);
      }
    };
    const onStorage = (ev: StorageEvent) => {
      // Strictly ignore accent updates from other portals/session tabs on the same origin
      if (ev.key === scopedKey && isValidWorkspaceAccent(ev.newValue)) {
        setAccentState(ev.newValue);
        applyAccentPreference(ev.newValue);
      }
    };
    window.addEventListener(ACCENT_EVENT_NAME, onAccentEvent);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(ACCENT_EVENT_NAME, onAccentEvent);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const setAccent = useCallback((next: WorkspaceAccent) => {
    setAccentState(next);
    setStoredAccentPreference(next);
  }, []);

  return {accent, setAccent};
}

/** Three-option segmented theme switcher: Light / Dark / System */
export const ThemeSegmentedControl: React.FC<{className?: string}> = ({className = ''}) => {
  const {preference, setTheme} = useThemeMode('light');
  const options: Array<{id: ThemePreference; label: string; icon: React.ReactNode}> = [
    {id: 'light', label: 'Light', icon: React.createElement(Sun, {className: 'w-3.5 h-3.5 shrink-0'})},
    {id: 'dark', label: 'Dark', icon: React.createElement(Moon, {className: 'w-3.5 h-3.5 shrink-0'})},
    {id: 'system', label: 'System', icon: React.createElement(Monitor, {className: 'w-3.5 h-3.5 shrink-0'})},
  ];
  return React.createElement(
    'div',
    {
      role: 'group',
      'aria-label': 'Theme mode',
      className:
        `inline-flex items-center p-1 gap-0.5 rounded-xl bg-[var(--ds-surface-elevated)] border border-[var(--ds-border)] ${className}`.trim(),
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
            'inline-flex items-center justify-center gap-1.5 min-h-[34px] min-w-[34px] px-2.5 rounded-lg text-xs font-medium transition cursor-pointer whitespace-nowrap shrink-0',
            active
              ? 'bg-[var(--ds-surface-solid)] text-[var(--ds-text)] shadow-xs border border-[var(--ds-border)]'
              : 'text-[var(--ds-text-muted)] hover:text-[var(--ds-text)] border border-transparent',
          ].join(' '),
        },
        opt.icon,
        React.createElement('span', {className: 'hidden sm:inline'}, opt.label),
      );
    }),
  );
};

/** Adaptive workspace accent swatch picker: Ember / Emerald / Royal / Gold */
export const AccentSwatchPicker: React.FC<{className?: string; compact?: boolean}> = ({
  className = '',
  compact = false,
}) => {
  const {accent, setAccent} = useWorkspaceAccent('ember');
  return React.createElement(
    'div',
    {
      role: 'group',
      'aria-label': 'Workspace accent color',
      className: `inline-flex items-center gap-1.5 ${className}`.trim(),
    },
    WORKSPACE_ACCENT_KEYS.map((key) => {
      const preset = WORKSPACE_ACCENT_PRESETS[key];
      const active = accent === key;
      return React.createElement(
        'button',
        {
          key,
          type: 'button',
          onClick: () => setAccent(key),
          'aria-pressed': active,
          'aria-label': `${preset.label} accent`,
          title: `${preset.label} accent`,
          className: [
            compact ? 'w-6 h-6' : 'h-7 px-2 gap-1.5',
            'rounded-full border inline-flex items-center justify-center text-[11px] font-medium transition cursor-pointer shrink-0',
            active
              ? 'border-[var(--ds-text)] bg-[var(--ds-surface-solid)] text-[var(--ds-text)] shadow-xs'
              : 'border-[var(--ds-border)] bg-[var(--ds-surface-2)] text-[var(--ds-text-muted)] hover:border-[var(--ds-text-muted)]',
          ].join(' '),
        },
        React.createElement('span', {
          className: 'w-3 h-3 rounded-full shrink-0',
          style: {backgroundColor: preset.swatch},
          'aria-hidden': 'true',
        }),
        !compact ? React.createElement('span', null, preset.label) : null,
      );
    }),
  );
};
