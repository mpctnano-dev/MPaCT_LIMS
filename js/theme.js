import { getTheme, setTheme } from './storage.js';

const THEME_ATTR = 'data-theme';

export function initTheme() {
  const stored = getTheme();
  const theme = stored ?? (systemPrefersDark() ? 'dark' : 'light');
  applyTheme(theme);
  return theme;
}

export function toggleTheme() {
  const current = document.documentElement.getAttribute(THEME_ATTR);
  const next = current === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  return next;
}

function applyTheme(theme) {
  document.documentElement.setAttribute(THEME_ATTR, theme);
  setTheme(theme);
}

function systemPrefersDark() {
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}
