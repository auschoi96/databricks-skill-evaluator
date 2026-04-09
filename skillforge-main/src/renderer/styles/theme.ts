export type ThemeMode = 'neon' | 'light' | 'dbx-dark';

// -- App themes (oklch values matching tailwind.css @theme) --

export const neonAppTheme = {
  bgL0: 'oklch(0.08 0.03 260)',
  bgL1: 'oklch(0.12 0.04 260)',
  bgL2: 'oklch(0.16 0.05 260)',
  bgL3: 'oklch(0.20 0.06 260)',
  bgL4: 'oklch(0.16 0.05 260)',
  textPrimary: 'oklch(0.96 0.02 260)',
  textSecondary: 'oklch(0.62 0.06 260)',
  textMuted: 'oklch(0.45 0.08 260)',
  textLink: 'oklch(0.68 0.18 230)',
  textDisabled: 'oklch(0.35 0.05 260)',
  accent: 'oklch(0.88 0.18 165)',
  accentHover: 'oklch(0.75 0.16 165)',
  success: 'oklch(0.88 0.18 165)',
  warning: 'oklch(0.62 0.28 330)',
  error: 'oklch(0.62 0.24 10)',
  info: 'oklch(0.68 0.18 230)',
  border: 'oklch(0.16 0.05 260)',
} as const;

export const dbxDarkAppTheme = {
  bgL0: '#11171c',
  bgL1: '#1f272d',
  bgL2: '#283035',
  bgL3: '#34414b',
  bgL4: '#37444f',
  textPrimary: '#e8ecf0',
  textSecondary: '#92a4b3',
  textMuted: '#5f7281',
  textLink: '#8acaff',
  textDisabled: '#3a474f',
  accent: '#4299e0',
  accentHover: '#8acaff',
  success: '#3ba65e',
  warning: '#de7921',
  error: '#e65b77',
  info: '#4299e0',
  border: '#1f272d',
} as const;

export const lightAppTheme = {
  bgL0: '#FFFFFF',
  bgL1: '#F7F9FC',
  bgL2: '#F0F2F5',
  bgL3: '#E8EBF0',
  bgL4: '#E5E7EB',
  textPrimary: '#1A1A1A',
  textSecondary: '#6B7280',
  textMuted: '#9CA3AF',
  textLink: '#2563EB',
  textDisabled: '#D1D5DB',
  accent: '#FF6A00',
  accentHover: '#FF8A33',
  success: '#16A34A',
  warning: '#CA8A04',
  error: '#DC2626',
  info: '#2563EB',
  border: '#E5E7EB',
} as const;

// -- Theme cycle order --

export const THEME_ORDER: ThemeMode[] = ['dbx-dark', 'neon', 'light'];

export const THEME_LABELS: Record<ThemeMode, string> = {
  'dbx-dark': 'DBX Dark',
  'neon': 'Neon',
  'light': 'Light',
};

export function nextTheme(current: ThemeMode): ThemeMode {
  const idx = THEME_ORDER.indexOf(current);
  return THEME_ORDER[(idx + 1) % THEME_ORDER.length];
}

export function getAppTheme(mode: ThemeMode) {
  switch (mode) {
    case 'neon': return neonAppTheme;
    case 'dbx-dark': return dbxDarkAppTheme;
    case 'light': return lightAppTheme;
  }
}

/** Apply theme CSS variables to :root */
export function applyThemeToDOM(mode: ThemeMode): void {
  const t = getAppTheme(mode);
  const root = document.documentElement;
  root.style.setProperty('--color-background', t.bgL0);
  root.style.setProperty('--color-surface', t.bgL1);
  root.style.setProperty('--color-surface-raised', t.bgL2);
  root.style.setProperty('--color-surface-hover', t.bgL3);
  root.style.setProperty('--color-surface-border', t.bgL4);
  root.style.setProperty('--color-text-primary', t.textPrimary);
  root.style.setProperty('--color-text-secondary', t.textSecondary);
  root.style.setProperty('--color-text-muted', t.textMuted);
  root.style.setProperty('--color-accent', t.accent);
  root.style.setProperty('--color-accent-hover', t.accentHover);
  root.style.setProperty('--color-success', t.success);
  root.style.setProperty('--color-warning', t.warning);
  root.style.setProperty('--color-error', t.error);
  root.style.setProperty('--color-info', t.info);
  root.style.setProperty('--bg-l0', t.bgL0);
  root.style.setProperty('--bg-l1', t.bgL1);
  root.style.setProperty('--bg-l2', t.bgL2);
  root.style.setProperty('--bg-l3', t.bgL3);
  root.style.setProperty('--bg-l4', t.bgL4);
  root.style.setProperty('--text-primary', t.textPrimary);
  root.style.setProperty('--text-secondary', t.textSecondary);
  root.style.setProperty('--text-muted', t.textMuted);
  root.style.setProperty('--text-link', t.textLink);
  root.style.setProperty('--text-disabled', t.textDisabled);
  root.style.setProperty('--accent', t.accent);
  root.style.setProperty('--accent-hover', t.accentHover);
  root.style.setProperty('--success', t.success);
  root.style.setProperty('--warning', t.warning);
  root.style.setProperty('--error', t.error);
  root.style.setProperty('--info', t.info);
  root.style.setProperty('--border', t.border);
  root.setAttribute('data-theme', mode);
}
