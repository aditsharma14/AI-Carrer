// Light/dark theme. The person's choice is 'light', 'dark' or 'system' (follow the operating system). It is stored in localStorage,
// and applied as `data-theme` on <html> (see styles/tokens.css) before the first paint by the small script in index.html, so a
// dark-mode visitor never sees a white flash. This module is the same logic for the running app.
export const STORAGE_KEY = 'theme';
const CHOICES = ['light', 'dark', 'system'];

/** @param {string} preference @param {boolean} systemPrefersDark */
export function resolveTheme(preference, systemPrefersDark) {
  if (preference === 'light' || preference === 'dark') return preference;
  return systemPrefersDark ? 'dark' : 'light';
}

export function readPreference() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored && CHOICES.includes(stored) ? stored : 'system';
  } catch {
    return 'system'; // storage blocked (private mode, policy): follow the system
  }
}

/** @param {string} preference */
export function writePreference(preference) {
  try {
    if (preference === 'system') localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, preference);
  } catch {
    // The choice still applies to this page view; it just is not remembered.
  }
}

/** @param {'light' | 'dark'} theme */
export function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
}

/** @param {string} preference */
export function nextPreference(preference) {
  return CHOICES[(CHOICES.indexOf(preference) + 1) % CHOICES.length];
}

export const systemPrefersDark = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-color-scheme: dark)').matches;

// A tiny store, so every control that shows or changes the theme (the toggle button, the command palette) reads the same value.
// The stored choice is the single source of truth: getPreference reads it, setPreference writes it, applies it and tells subscribers.
const listeners = new Set();
export const getPreference = readPreference;
/** @param {() => void} listener */
export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
/** @param {string} preference */
export function setPreference(preference) {
  writePreference(preference);
  applyTheme(/** @type {'light' | 'dark'} */ (resolveTheme(preference, systemPrefersDark())));
  listeners.forEach((listener) => listener());
}
