/**
 * Client-only UI preferences (no DB migration). Applied on <html> via data-*
 * attributes for CSS.
 */

export const KT_UI_THEME = 'kt-ui-theme';
export const KT_UI_TIPS = 'kt-ui-tips';

export type UiTheme = 'dark' | 'light';

export function getUiTheme(): UiTheme {
  if (typeof window === 'undefined') return 'dark';
  const v = localStorage.getItem(KT_UI_THEME);
  return v === 'light' ? 'light' : 'dark';
}

export function getUiTipsEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  return localStorage.getItem(KT_UI_TIPS) !== '0';
}

export function setUiTheme(theme: UiTheme): void {
  if (typeof document === 'undefined') return;
  localStorage.setItem(KT_UI_THEME, theme);
  document.documentElement.dataset.theme = theme;
}

export function setUiTipsEnabled(on: boolean): void {
  if (typeof document === 'undefined') return;
  localStorage.setItem(KT_UI_TIPS, on ? '1' : '0');
  document.documentElement.dataset.tooltips = on ? 'on' : 'off';
}

/** Call once on the client to hydrate data-* from localStorage. */
export function applyUiPreferencesFromStorage(): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = getUiTheme();
  document.documentElement.dataset.tooltips = getUiTipsEnabled() ? 'on' : 'off';
}
