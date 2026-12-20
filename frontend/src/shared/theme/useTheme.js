import { useEffect, useSyncExternalStore } from 'react';
import {
  applyTheme,
  getPreference,
  resolveTheme,
  setPreference,
  subscribe,
  systemPrefersDark,
} from './theme';

// The current choice ('light', 'dark' or 'system') and a setter. Also applies it to the page, and while it is 'system' follows the
// operating system as it changes.
export function useThemePreference() {
  const preference = useSyncExternalStore(subscribe, getPreference, () => 'system');

  useEffect(() => {
    applyTheme(/** @type {'light' | 'dark'} */ (resolveTheme(preference, systemPrefersDark())));
    if (preference !== 'system' || !window.matchMedia) return undefined;
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyTheme(query.matches ? 'dark' : 'light');
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, [preference]);

  return /** @type {[string, (preference: string) => void]} */ ([preference, setPreference]);
}
